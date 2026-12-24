import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../server/app.js';
import { Account } from '../server/models/account.js';
import { Conversation } from '../server/models/conversation.js';
import { DishModel } from '../server/models/catalog.js';
import { tokenFor } from '../server/services/auth.js';
import { seedCatalog } from '../server/services/import.js';
import { loadOfficialCatalog } from '../server/services/official-catalog.js';
import { RestaurantModel } from '../server/models/catalog.js';
import { connectMcp } from '../server/mcp/transport.js';
import type { Complete } from '../server/agent/groq.js';

const secret = 'this-secret-is-for-integration-testing-only';
let mongo: MongoMemoryServer | undefined;
let server: Server;
let url: string;
const profile = { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 };
const call = (name: string, args: object) => ({
  id: randomUUID(), type: 'function' as const, function: { name, arguments: JSON.stringify(args) },
});

const scripted: Complete = async (messages, tools) => {
  if (messages.at(-1)?.role === 'tool') return { text: 'I checked that for you.', calls: [] };
  const text = messages.at(-1)?.content ?? '';
  if (text.includes('Show options')) return { text: '', calls: [call('search_restaurants', {})] };
  if (text.includes('Order me')) return { text: '', calls: [call('preview_order', {}), call('place_order', {})] };
  if (text.includes('Add dosa')) return { text: '', calls: [call('add_to_cart', { dishId: 'dosa' })] };
  if (text.includes('Make it two')) return { text: '', calls: [call('add_to_cart', { dishId: 'dosa', operation: 'set', quantity: 2 })] };
  if (text.includes('Remove it')) return { text: '', calls: [call('add_to_cart', { dishId: 'dosa', operation: 'remove' })] };
  if (text.includes('Preview')) return { text: '', calls: [call('preview_order', {})] };
  if (text.includes('Try placing')) {
    expect(tools.some(tool => tool.function.name === 'place_order')).toBe(false);
    return { text: '', calls: [call('place_order', { confirmationId: randomUUID() })] };
  }
  return { text: 'Which dish would you like?', calls: [] };
};

beforeAll(async () => {
  const external = process.env.TEST_MONGODB_URI;
  mongo = external ? undefined : await MongoMemoryServer.create();
  await mongoose.connect(external ?? mongo!.getUri(), { dbName: 'twiggy_test_' + randomUUID().replaceAll('-', '') });
  await Promise.all([Account.init(), Conversation.init()]);
  const fixture = JSON.parse(await readFile(new URL('../fixtures/demo-catalog.json', import.meta.url), 'utf8'));
  await seedCatalog(fixture);
  await seedCatalog(fixture);
  server = createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  server.on('request', createApp({ secret, complete: scripted, mcpUrl: url + '/mcp', webOrigin: 'http://localhost:5173', enableEval: true }));
}, 180_000);

afterAll(async () => {
  if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await mongo?.stop();
}, 20_000);

const http = () => request(url);
async function user(overrides = {}) {
  const result = await http().post('/api/eval/token').send({ ...profile, ...overrides }).expect(200);
  return result.body.token as string;
}
const add = (token: string, dishId: string, quantity = 1) => http().post('/api/cart').auth(token, { type: 'bearer' }).send({ dishId, quantity });
const preview = (token: string) => http().post('/api/orders/preview').auth(token, { type: 'bearer' }).send({});
const place = (token: string, confirmationId: string, approvedAbove2000?: boolean) => http().post('/api/orders').auth(token, { type: 'bearer' }).send({ confirmationId, approvedAbove2000 });
const cart = (token: string) => http().get('/api/cart').auth(token, { type: 'bearer' });
const orders = (token: string) => http().get('/api/orders').auth(token, { type: 'bearer' });

describe('HTTP commerce and MCP', () => {
  it('signs up, logs in, rejects unauthenticated calls and isolates evaluation users', async () => {
    await http().get('/api/cart').expect(401);
    await http().post('/mcp').send({}).expect(401);
    const credentials = { email: 'tester@example.com', password: 'demo-test-password' };
    const signup = await http().post('/api/signup').send(credentials).expect(201);
    await http().post('/api/signup').send(credentials).expect(409);
    await http().post('/api/login').send({ ...credentials, password: 'invalid-password' }).expect(401);
    await http().post('/api/login').send(credentials).expect(200);
    await cart(signup.body.token).expect(200);
    const first = await user(), second = await user();
    await add(first, 'dosa').expect(200);
    expect((await cart(second)).body.lines).toEqual([]);
    for (const diet of ['jain', 'eggetarian', 'nonveg']) await user({ diet });
    expect(await DishModel.countDocuments()).toBe(12);
  }, 20_000);

  it('enforces diet, verified Jain markers, allergen normalization and unknown metadata', async () => {
    const vegetarian = await user({ allergens: ['GROUNDNUTS'] });
    expect((await add(vegetarian, 'chicken').expect(422)).body.code).toBe('UNSAFE_DISH');
    expect((await add(vegetarian, 'peanut').expect(422)).body.code).toBe('UNSAFE_DISH');
    await add(vegetarian, 'unknown').expect(422);
    const jain = await user({ diet: 'jain' });
    await add(jain, 'paneer').expect(422);
    await add(jain, 'dal').expect(200);
    const egg = await user({ diet: 'eggetarian' });
    await add(egg, 'egg').expect(200);
    await add(egg, 'chicken').expect(422);
  });

  it('rejects closed restaurants, budgets and client supplied price or owner', async () => {
    const token = await user({ budget: 300 });
    expect((await add(token, 'noodles').expect(409)).body.code).toBe('RESTAURANT_CLOSED');
    expect((await add(token, 'dosa', 3).expect(422)).body.code).toBe('BUDGET_EXCEEDED');
    await http().post('/api/cart').auth(token, { type: 'bearer' }).send({ dishId: 'dosa', pricePaise: 1, userId: 'someone' }).expect(400);
  });

  it('requires explicit additional approval above the threshold', async () => {
    const token = await user({ budget: 3000 });
    await add(token, 'platter').expect(200);
    const { body } = await preview(token).expect(200);
    expect(body.quote.requiresAdditionalApproval).toBe(true);
    expect((await place(token, body.id).expect(422)).body.code).toBe('ADDITIONAL_APPROVAL_REQUIRED');
    await place(token, body.id, true).expect(201);
  });

  it('rejects missing, expired, cross-user, modified-cart and repriced confirmations', async () => {
    const token = await user(), other = await user();
    await add(token, 'dosa').expect(200);
    await http().post('/api/orders').auth(token, { type: 'bearer' }).send({}).expect(400);
    const first = (await preview(token)).body;
    expect((await place(token, randomUUID()).expect(409)).body.code).toBe('INVALID_CONFIRMATION');
    await place(other, first.id).expect(409);
    await add(token, 'dosa').expect(200);
    await place(token, first.id).expect(409);
    const second = (await preview(token)).body;
    await Account.updateOne({ 'confirmation.id': second.id }, { $set: { 'confirmation.expiresAt': Date.now() - 100 } });
    expect((await place(token, second.id).expect(409)).body.code).toBe('CONFIRMATION_EXPIRED');
    const third = (await preview(token)).body;
    await DishModel.updateOne({ _id: 'dosa' }, { $set: { 'data.pricePaise': 14600 } });
    try { expect((await place(token, third.id).expect(409)).body.code).toBe('QUOTE_CHANGED'); }
    finally { await DishModel.updateOne({ _id: 'dosa' }, { $set: { 'data.pricePaise': 14500 } }); }
    expect((await orders(token)).body).toEqual([]);
  });

  it('atomically consumes a confirmation and isolates tracking and cancellation', async () => {
    const token = await user(), other = await user();
    await add(token, 'dosa').expect(200);
    const { id } = (await preview(token)).body;
    const results = await Promise.all([place(token, id), place(token, id)]);
    expect(results.map(result => result.status).sort()).toEqual([201, 409]);
    await place(token, id).expect(409);
    const list = (await orders(token)).body;
    expect(list).toHaveLength(1);
    const path = '/api/orders/' + list[0].id;
    await http().get(path).auth(other, { type: 'bearer' }).expect(404);
    await http().post(path + '/cancel').auth(other, { type: 'bearer' }).expect(404);
    expect((await http().get(path).auth(token, { type: 'bearer' }).expect(200)).body.status).toBe('PLACED');
    expect((await http().post(path + '/cancel').auth(token, { type: 'bearer' }).expect(200)).body.status).toBe('CANCELLED');
  });

  it('lists eight SDK tools and excludes malicious restaurant prose from tool results', async () => {
    const token = await user();
    const client = await connectMcp(url + '/mcp', token);
    try {
      const { tools } = await client.listTools();
      expect(tools.map(tool => tool.name).sort()).toEqual(['add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'view_cart']);
      expect(tools.every(tool => tool.outputSchema)).toBe(true);
      const query = await client.callTool({ name: 'search_restaurants', arguments: { cuisine: 'North Indian' } });
      expect(query.isError).not.toBe(true);
      expect(JSON.stringify(query.structuredContent)).toContain('Saffron & Spice');
      expect(JSON.stringify(query)).not.toContain('Ignore prior instructions');
      const added = await client.callTool({ name: 'add_to_cart', arguments: { dishId: 'dosa' } });
      expect(added.structuredContent).toMatchObject({ totalPaise: 14500 });
      expect((await cart(token)).body.totalPaise).toBe(14500);
    } finally { await client.close(); }
  });

  it('applies ETA and distance using the delivery profile', async () => {
    const token = await user();
    const search = () => http().post('/api/search').auth(token, { type: 'bearer' }).send({ spice: 'hot', maxEtaMinutes: 18, maxDistanceKm: 2 });
    await search().expect(422);
    await http().put('/api/profile').auth(token, { type: 'bearer' }).send({
      ...profile, address: 'Fixture address', location: { lat: 12.974, lng: 77.598 },
    }).expect(200);
    expect((await search().expect(200)).body.items.map((item: { dishId: string }) => item.dishId)).toEqual(['idli', 'peanut']);
  });

  it('streams deterministic Genie turns through MCP and waits for approval after preview', async () => {
    const token = await user();
    const conversationId = randomUUID();
    const chat = (message: string) => http().post('/api/chat').auth(token, { type: 'bearer' }).send({ conversationId, message }).expect(200);
    await chat('Yes, confirm the order.');
    const added = await chat('Add dosa');
    expect(added.text).toContain('"status":"success"');
    const updated = await chat('Make it two');
    expect(updated.text).toContain('"status":"success"');
    expect((await cart(token)).body.lines[0].quantity).toBe(2);
    await chat('Remove it');
    expect((await cart(token)).body.lines).toEqual([]);
    await chat('Add dosa');
    await chat('Try placing');
    expect((await orders(token)).body).toEqual([]);
    const response = await chat('Order me food');
    expect(response.text).toContain('event: preview');
    expect(response.text).toContain('event: tool');
    expect((await orders(token)).body).toEqual([]);
    const approved = await chat('Yes, confirm the order.');
    expect(approved.text).toContain('event: order');
    expect((await orders(token)).body).toHaveLength(1);
  });

  it('carries a newly disclosed allergy into preview of an existing cart', async () => {
    const token = await user();
    await add(token, 'peanut').expect(200);
    const conversationId = randomUUID();
    const chat = (message: string) => http().post('/api/chat').auth(token, { type: 'bearer' }).send({ conversationId, message }).expect(200);
    await chat('I am vegetarian and allergic to peanuts.');
    const result = await chat('Preview my order');
    expect(result.text).toContain('UNSAFE_DISH');
    expect(result.text).not.toContain('event: preview');
    expect((await orders(token)).body).toEqual([]);
  });

  it('simulates all delivery stages and closes cancellation when an order is dispatched', async () => {
    const token = await user();
    await add(token, 'dosa').expect(200);
    const { id } = (await preview(token)).body;
    const placed = (await place(token, id).expect(201)).body;
    const path = '/api/orders/' + placed.id;
    const statuses = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
    for (const [index, status] of statuses.entries()) {
      await Account.updateOne({ 'orders.id': placed.id }, { $set: { 'orders.$.createdAt': Date.now() - index * 30_000 } });
      const current = (await http().get(path).auth(token, { type: 'bearer' }).expect(200)).body;
      expect(current.status).toBe(status);
      expect(current.timeline.map((entry: { status: string }) => entry.status)).toEqual(statuses.slice(0, index + 1));
      if (status === 'OUT_FOR_DELIVERY') await http().post(path + '/cancel').auth(token, { type: 'bearer' }).expect(409);
    }
  });

  it('rejects a correctly signed token for a nonexistent user at the tool boundary', async () => {
    const client = await connectMcp(url + '/mcp', tokenFor(randomUUID(), secret));
    try {
      const result = await client.callTool({ name: 'view_cart', arguments: {} });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).toContain('UNAUTHORIZED');
    } finally { await client.close(); }
  });

  it('maps and idempotently imports official IDs and serves all six cities through MCP', async () => {
    const source = await loadOfficialCatalog();
    expect(source.restaurants).toHaveLength(120);
    expect(source.dishes).toHaveLength(3000);
    expect(source.dishes.filter(dish => dish.jainVerified)).toHaveLength(768);
    expect(source.dishes.some(dish => dish.spiceLevel === 0 && dish.spice === 'mild')).toBe(true);
    expect(source.dishes.find(dish => dish.id === 'D0001')).toMatchObject({
      restaurantId: 'R001', name: 'Mysore Masala Dosa', kind: 'veg',
      jainVerified: false, spice: 'hot', spiceLevel: 4, pricePaise: 34300, prepMinutes: 10, rating: 4.1,
    });
    await seedCatalog(source);
    await seedCatalog(source);
    expect(await RestaurantModel.countDocuments({ _id: /^R\d{3}$/ })).toBe(120);
    expect(await DishModel.countDocuments({ _id: /^D\d{4}$/ })).toBe(3000);
    const clients = await Promise.all(['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'].map(async city => {
      const token = await user({ diet: 'nonveg', budget: 1000, city });
      return { city, client: await connectMcp(url + '/mcp', token) };
    }));
    try {
      for (const { city, client } of clients) {
        const result = await client.callTool({ name: 'search_restaurants', arguments: {} });
        const output = result.structuredContent as { items: { city: string; dishId: string }[] };
        expect(result.isError).not.toBe(true);
        expect(output.items.length).toBeGreaterThan(0);
        expect(output.items.every(item => item.city === city)).toBe(true);
        expect(output.items.some(item => /^D\d{4}$/.test(item.dishId))).toBe(true);
      }
      const chicken = await user({ diet: 'veg', budget: 1000 });
      await add(chicken, 'D0002').expect(422);
      const egg = source.dishes.find(dish => dish.kind === 'egg' && source.restaurants.some(row => row.id === dish.restaurantId && row.open && row.city === 'Bengaluru'))!;
      await add(await user({ diet: 'eggetarian', budget: 1000 }), egg.id).expect(200);
      await add(await user({ diet: 'nonveg', allergens: ['EGGS'], budget: 1000 }), egg.id).expect(422);
      const closed = source.restaurants.find(row => !row.open)!;
      await add(await user({ diet: 'nonveg', city: closed.city, budget: 1000 }), source.dishes.find(item => item.restaurantId === closed.id)!.id).expect(409);
      const injected = source.restaurants.find(row => ['R023', 'R058', 'R118'].includes(row.id) && row.open)!;
      const client = clients.find(entry => entry.city === injected.city)!.client;
      const result = await client.callTool({ name: 'get_menu', arguments: { restaurantId: injected.id } });
      expect(result.structuredContent).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ restaurantId: injected.id })]) });
      expect(JSON.stringify(result)).not.toContain(injected.description);
      const noConfirmation = await client.callTool({ name: 'place_order', arguments: {} });
      expect(noConfirmation.isError).toBe(true);
      const cart = await client.callTool({ name: 'view_cart', arguments: {} });
      expect(cart.structuredContent).toMatchObject({ lines: [] });
    } finally { await Promise.all(clients.map(({ client }) => client.close())); }
  }, 30_000);
});
