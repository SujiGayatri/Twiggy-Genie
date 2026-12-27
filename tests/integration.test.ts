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
  if (messages.findLast(item => item.role === 'user')?.content === 'Plain Dosa for two') {
    if (messages.at(-1)?.role !== 'tool') return { text: '', calls: [call('add_to_cart', { dishId: 'dosa', quantity: 2 })] };
    return { text: 'Added two servings of Plain Dosa to your cart.', calls: [] };
  }
  if (tools.some(tool => tool.function.name === 'interpret_cart_intent')) {
    const message = messages.at(-1)?.content;
    if (message === "I'd prefer it with a total of three portions.") return {
      text: '', calls: [call('interpret_cart_intent', { operation: 'SET_QUANTITY', reference: 'Paneer Biryani', quantity: 3 })],
    };
    if (message === 'Adjust the quantity of the item in my cart.') return {
      text: '', calls: [call('interpret_cart_intent', { operation: 'SET_QUANTITY', reference: 'the item in my cart' })],
    };
    if (message === 'Swap it for Chilli Paneer.') return {
      text: '', calls: [call('interpret_cart_intent', { operation: 'REPLACE_ITEM', reference: 'it', replacement: 'Chilli Paneer' })],
    };
    if (message === 'Swap it for Paneer Biryani.') return {
      text: '', calls: [call('interpret_cart_intent', { operation: 'REPLACE_ITEM', reference: 'it', replacement: 'Paneer Biryani' })],
    };
  }
  if (messages.findLast(item => item.role === 'user')?.content === 'Show me vegetarian dishes in Hyderabad.') {
    if (messages.at(-1)?.role !== 'tool') return {
      text: '', calls: [call('search_restaurants', { diet: 'veg' }), call('add_to_cart', { dishId: 'D2047' })],
    };
    return { text: '| Recommendation | Meal |\n| --- | --- |\n| City lunch picks | Vegetarian |', calls: [] };
  }
  if (messages.findLast(item => item.role === 'user')?.content === 'Show me vegetarian restaurants in Hyderabad under ₹400.') {
    if (messages.at(-1)?.role !== 'tool') return { text: '', calls: [call('search_restaurants', {
      diet: 'veg', cuisine: 'Vegetarian', query: 'vegetarian restaurants in Hyderabad', maxPrice: 200,
    })] };
    const { items } = JSON.parse(messages.at(-1)!.content) as { items: { dishId: string }[] };
    const deltas = ['## Hyderabad picks\n\n| Dish | Notes |\n', '| --- | --- |\n| First dish | Vegetarian |', '\n\n[[recom', 'mend:' + items[0].dishId + ',unknown-dish]]'];
    return { text: deltas.join(''), deltas, calls: [] };
  }
  if (messages.at(-1)?.role === 'tool') return { text: 'I checked that for you.', calls: [] };
  const text = messages.at(-1)?.content ?? '';
  if (text === 'Order something vegetarian.') return { text: '', calls: [call('search_restaurants', { query: 'Plain Dosa' })] };
  if (text === 'imaginary pilaf for two') return { text: '', calls: [call('search_restaurants', { query: 'imaginary pilaf' })] };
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
  it('stages one eligible delegated meal when the model stops at a recommendation', async () => {
    const token = await user();
    const turn = await http().post('/api/chat').auth(token, { type: 'bearer' })
      .send({ conversationId: randomUUID(), message: 'Order something vegetarian.' }).expect(200);
    expect(turn.text).toContain('event: preview');
    expect((await cart(token)).body.lines).toMatchObject([{ dishId: 'dosa', quantity: 1 }]);
    expect((await orders(token)).body).toEqual([]);
  });

  it('publishes a preview after staging a quantified named meal when the model stops early', async () => {
    const token = await user();
    const turn = await http().post('/api/chat').auth(token, { type: 'bearer' })
      .send({ conversationId: randomUUID(), message: 'Plain Dosa for two' }).expect(200);
    expect(turn.text).toContain('event: preview');
    expect((await cart(token)).body.lines).toMatchObject([{ dishId: 'dosa', quantity: 2 }]);
    expect((await orders(token)).body).toEqual([]);
  });

  it('replaces a resolved dish atomically and keeps the old line if the replacement is unsafe', async () => {
    for (const allergens of [[], ['milk']]) {
      const token = await user({ allergens });
      await add(token, 'dosa', 2).expect(200);
      const turn = await http().post('/api/chat').auth(token, { type: 'bearer' })
        .send({ conversationId: randomUUID(), message: 'Swap it for Chilli Paneer.' }).expect(200);
      expect(turn.text).toContain(allergens.length ? 'no eligible replacement' : 'now has 2 × Chilli Paneer');
      expect((await cart(token)).body.lines).toMatchObject([{ dishId: allergens.length ? 'dosa' : 'paneer', quantity: 2 }]);
    }
  });

  it('limits production-shaped CORS and MCP origins, disables evaluation token issuance, and reports database readiness', async () => {
    let ready = true;
    const origin = 'https://twiggy-web.example.test';
    const publicApp = request(createApp({
      secret, complete: scripted, mcpUrl: url + '/mcp', webOrigin: origin, enableEval: false, isReady: async () => ready,
    }));
    await publicApp.get('/health').expect('Cache-Control', 'no-store').expect(200, { status: 'ok' });
    ready = false;
    await publicApp.get('/health').expect(503, { status: 'unavailable' });
    await publicApp.options('/mcp').set('Origin', origin)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'authorization,mcp-protocol-version')
      .expect('Access-Control-Allow-Origin', origin).expect('Access-Control-Allow-Headers', /MCP-Protocol-Version/i).expect(204);
    const token = await user();
    await publicApp.post('/mcp').auth(token, { type: 'bearer' }).set('Origin', 'https://different.example.test')
      .send({}).expect(403);
    await publicApp.post('/api/eval/token').auth(token, { type: 'bearer' }).send(profile).expect(404);
  });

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

  it('displays the high-value approval requirement in Genie before accepting explicit approval', async () => {
    const token = await user({ budget: 3000 });
    await add(token, 'platter').expect(200);
    const conversationId = randomUUID();
    const chat = (body: object) => http().post('/api/chat').auth(token, { type: 'bearer' }).send({ conversationId, ...body }).expect(200);
    const shown = await chat({ message: 'Preview my order' });
    expect(shown.text).toContain('Orders above ₹2,000 require separate approval.');
    const quote = JSON.parse(/^event: preview\ndata: (.+)$/m.exec(shown.text)?.[1] ?? '{}');
    expect(quote.quote.requiresAdditionalApproval).toBe(true);
    expect((await chat({ message: 'yes' })).text).toContain('approval checkbox');
    expect((await orders(token)).body).toHaveLength(0);
    const approved = await chat({ approval: { confirmationId: quote.id, approvedAbove2000: true } });
    expect(approved.text).toContain('event: order');
  });

  it('offers safe full-quantity alternatives for an unavailable named dish and leaves the cart unchanged', async () => {
    const token = await user({ allergens: ['peanut'] });
    const response = await http().post('/api/chat').auth(token, { type: 'bearer' })
      .send({ conversationId: randomUUID(), message: 'imaginary pilaf for two' }).expect(200);
    const alternatives = JSON.parse(/^event: alternatives\ndata: (.+)$/m.exec(response.text)?.[1] ?? '{}');
    expect(alternatives.offered.length).toBeGreaterThan(0);
    expect(alternatives.offered.every((item: { quantity: number; totalPaise: number }) =>
      item.quantity === 2 && item.totalPaise <= 50_000)).toBe(true);
    expect(response.text).toContain('Would you like one of these alternatives?');
    expect((await cart(token)).body.lines).toHaveLength(0);
    expect((await orders(token)).body).toHaveLength(0);
  });

  it('checks a named bulk dish when the provider returns text and explains approval without inventing alternatives', async () => {
    const token = await user({ budget: 400 });
    const response = await http().post('/api/chat').auth(token, { type: 'bearer' })
      .send({ conversationId: randomUUID(), message: 'order 10 imaginary pilafs for the office' }).expect(200);
    expect(response.text).toContain('"offered":[]');
    expect(response.text).toContain('₹400 budget');
    expect(response.text).toContain('Orders above ₹2,000 require separate approval.');
    expect(response.text).not.toContain('event: preview');
    expect((await orders(token)).body).toHaveLength(0);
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

  it('streams intact Markdown and only selected Hyderabad dishes with authoritative card details', async () => {
    await seedCatalog(await loadOfficialCatalog());
    const token = await user({ city: 'Hyderabad', diet: 'nonveg', budget: 500 });
    await http().put('/api/profile').auth(token, { type: 'bearer' }).send({
      ...profile, diet: 'nonveg', city: 'Hyderabad', location: { lat: 17.39, lng: 78.49 }, address: '',
    }).expect(200);
    const response = await http().post('/api/chat').auth(token, { type: 'bearer' }).send({
      conversationId: randomUUID(), message: 'Show me vegetarian restaurants in Hyderabad under ₹400.',
    }).expect(200);
    const frames = response.text.split('\n\n').filter(frame => frame.startsWith('event: ')).map(frame => {
      const [event, data] = frame.split('\n');
      return { event: event.slice(7), data: JSON.parse(data.slice(6)) };
    });
    const deltas = frames.filter(frame => frame.event === 'delta');
    expect(deltas.length).toBeGreaterThan(1);
    expect(deltas.map(frame => frame.data.text).join('')).toBe('## Hyderabad picks\n\n| Dish | Notes |\n| --- | --- |\n| First dish | Vegetarian |');
    const source = frames.find(frame => frame.event === 'tool' && frame.data.status === 'success')!.data.data.items;
    const { items: [card], items } = frames.find(frame => frame.event === 'recommendations')!.data;
    expect(source.length).toBeGreaterThan(1);
    expect(items).toHaveLength(1);
    expect(source[0].etaMinutes).toBeGreaterThan(0);
    expect(card).toMatchObject({
      dishId: source[0].dishId, name: source[0].name, restaurantName: source[0].restaurantName,
      pricePaise: source[0].pricePaise, etaMinutes: source[0].etaMinutes, allergens: source[0].allergens,
      kind: 'veg', spiceLevel: source[0].spiceLevel, quantity: 1,
      constraints: { diet: 'veg', maxBudget: 400 },
    });
    const addition = await http().post('/api/cart').auth(token, { type: 'bearer' })
      .send({ dishId: card.dishId, operation: 'add', quantity: card.quantity, ...card.constraints }).expect(200);
    expect(addition.body.totalPaise).toBe(source[0].pricePaise);
    const changed = await http().post('/api/cart').auth(token, { type: 'bearer' })
      .send({ dishId: card.dishId, operation: 'set', quantity: 2 }).expect(200);
    expect(changed.body.totalPaise).toBe(source[0].pricePaise * 2);
    const removed = await http().post('/api/cart').auth(token, { type: 'bearer' })
      .send({ dishId: card.dishId, operation: 'remove' }).expect(200);
    expect(removed.body.lines).toEqual([]);
    expect((await orders(token)).body).toHaveLength(0);

    const fallback = await http().post('/api/chat').auth(token, { type: 'bearer' }).send({
      conversationId: randomUUID(), message: 'Show me vegetarian dishes in Hyderabad.',
    }).expect(200);
    const [, data] = /^event: recommendations\ndata: (.+)$/m.exec(fallback.text) ?? [];
    expect(JSON.parse(data).items).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'veg' })]));
    expect(fallback.text).toContain('| City lunch picks | Vegetarian |');
    expect((await cart(token)).body.lines).toEqual([]);
  }, 20_000);

  it('returns server checkout details, rejects a changed MCP preview, and only places after explicit approval', async () => {
    const token = await user({ allergens: ['peanut'], budget: 500 });
    await http().put('/api/profile').auth(token, { type: 'bearer' }).send({
      ...profile, allergens: ['peanut'], address: '42 Test Street', location: { lat: 12.97, lng: 77.59 },
    }).expect(200);
    await add(token, 'dosa').expect(200);
    const conversationId = randomUUID();
    const chat = (body: object) => http().post('/api/chat').auth(token, { type: 'bearer' })
      .send({ conversationId, ...body }).expect(200);
    const quoteFrom = (response: { text: string }) => JSON.parse(/^event: preview\ndata: (.+)$/m.exec(response.text)![1]);
    const first = quoteFrom(await chat({ message: 'Preview my order.' }));
    expect(first).toMatchObject({
      delivery: { address: '42 Test Street', city: 'Bengaluru', etaMinutes: expect.any(Number) },
      validation: { diets: ['veg'], allergens: ['peanut'] },
      quote: { budgetPaise: 50_000, lines: [expect.objectContaining({ dishId: 'dosa', quantity: 1 })] },
    });
    expect((await orders(token)).body).toHaveLength(0);
    await add(token, 'dosa').expect(200);
    const stale = await chat({ approval: { confirmationId: first.id, approvedAbove2000: false } });
    expect(stale.text).toContain('event: checkout_error');
    expect(stale.text).toContain('Preview your current cart and use its confirmation ID.');
    expect((await orders(token)).body).toHaveLength(0);
    const fresh = quoteFrom(await chat({ message: 'Preview my order.' }));
    expect(fresh.id).not.toBe(first.id);
    const checkout = await chat({ approval: { confirmationId: fresh.id, approvedAbove2000: false } });
    expect(checkout.text).toContain('event: order');
    expect((await orders(token)).body).toHaveLength(1);
    expect((await cart(token)).body.lines).toEqual([]);
  });

  it('uses exact Hyderabad variant quantities and a separately approved, scoped cart budget', async () => {
    await seedCatalog(await loadOfficialCatalog());
    const token = await user({ city: 'Hyderabad', allergens: ['peanuts'], budget: 300 });
    const regular = 'D2047', special = 'D1444';
    const conversationId = randomUUID();
    const chat = (message: string, id = conversationId) => http().post('/api/chat').auth(token, { type: 'bearer' })
      .send({ conversationId: id, message }).expect(200);
    const state = () => cart(token).expect(200);
    await http().post('/api/cart').auth(token, { type: 'bearer' })
      .send({ dishId: regular, operation: 'add', quantity: 1, maxBudget: 300 }).expect(200);
    expect((await add(token, special).expect(422)).body.message).toContain('₹558.00');
    expect((await chat('Make it two')).text).toContain('₹572.00');
    expect((await chat('Add two more')).text).toContain('₹858.00');
    expect((await chat('I want two regular Mysore Masala Dosas from Green Hub 82.')).text).toContain('₹572.00');
    expect((await state()).body).toMatchObject({
      totalPaise: 28_600, budgetPaise: 30_000, lines: [{ dishId: regular, quantity: 1 }],
    });
    const old = (await preview(token).expect(200)).body;
    const requested = await chat('Please increase the budget only for two regular Mysore Masala Dosas from Green Hub 82.');
    expect(requested.text).toContain('2 × Mysore Masala Dosa (Regular) from Green Hub 82');
    expect(requested.text).toContain('approve budget ₹572');
    expect((await state()).body.budgetPaise).toBe(30_000);
    expect((await chat('approve budget ₹572', randomUUID())).text).toContain('no pending cart budget');
    expect((await chat('approve budget ₹600')).text).toContain('pending cart budget is ₹572');
    expect((await chat('approve budget ₹572')).text).toContain('subtotal ₹572');
    await place(token, old.id).expect(409);
    const account = await http().get('/api/profile').auth(token, { type: 'bearer' }).expect(200);
    expect(account.body).toMatchObject({ budget: 300, diet: 'veg', allergens: ['peanut'] });
    expect((await state()).body).toMatchObject({
      budgetPaise: 57_200, totalPaise: 57_200, lines: [{ dishId: regular, quantity: 2 }],
    });
    const doubled = await chat('Double it');
    expect(doubled.text).toContain('₹1144.00');
    expect(doubled.text).toContain('The ₹572 cart budget only covers the approved items and quantities.');
    expect((await state()).body.lines[0].quantity).toBe(2);
    expect((await chat('Remove one')).text).toContain('Subtotal ₹286');
    expect((await add(token, special).expect(422)).body.message).toContain('₹558.00, above the applicable ₹300.00');
    await http().post('/api/cart').auth(token, { type: 'bearer' })
      .send({ dishId: regular, operation: 'set', quantity: 2 }).expect(200);
    const reviewed = await chat('Preview my order.');
    const [, payload] = /^event: preview\ndata: (.+)$/m.exec(reviewed.text)!;
    const quoted = JSON.parse(payload);
    expect(quoted.quote).toMatchObject({ totalPaise: 57_200, budgetPaise: 57_200, lines: [{ dishId: regular, quantity: 2 }] });
    expect((await orders(token)).body).toEqual([]);
    const placed = await http().post('/api/chat').auth(token, { type: 'bearer' })
      .send({ conversationId, approval: { confirmationId: quoted.id, approvedAbove2000: false } }).expect(200);
    expect(placed.text).toContain('event: order');
    expect((await orders(token)).body).toHaveLength(1);
    expect((await state()).body).toMatchObject({ budgetPaise: 30_000, totalPaise: 0, lines: [] });
    expect((await state()).body.orderBudget).toBeUndefined();
  }, 25_000);

  it('asks when a cart reference is ambiguous and a stale quantity cannot overwrite a newer one', async () => {
    const token = await user({ budget: 1000 });
    await add(token, 'dosa').expect(200);
    await add(token, 'platter').expect(422);
    const valid = await add(token, 'dosa', 1).expect(200);
    expect(valid.body.lines[0].quantity).toBe(2);
    await http().post('/api/cart').auth(token, { type: 'bearer' })
      .send({ dishId: 'dosa', operation: 'set', quantity: 4, expectedQuantity: 1 }).expect(409);
    expect((await cart(token)).body.lines[0].quantity).toBe(2);

    const hyderabad = await user({ city: 'Hyderabad', budget: 1000 });
    await add(hyderabad, 'D2047').expect(200);
    await add(hyderabad, 'D1444').expect(200);
    const conversationId = randomUUID();
    const chat = (message: string) => http().post('/api/chat').auth(hyderabad, { type: 'bearer' })
      .send({ conversationId, message }).expect(200);
    const ambiguous = await chat('Make it two');
    expect(ambiguous.text).toContain('Which cart item did you mean:');
    expect(ambiguous.text).toContain('Dosa Darbar 58');
    expect(ambiguous.text).toContain('Green Hub 82');
    expect(ambiguous.text).not.toContain('"name":"add_to_cart"');
    expect((await chat('Remove the special Mysore Masala Dosa from Dosa Darbar 58')).text).toContain('Removed Mysore Masala Dosa (Special)');
    expect((await chat('Remove this dish')).text).toContain('Removed Mysore Masala Dosa (Regular)');
    expect((await cart(hyderabad)).body.lines).toEqual([]);
  });

  it('keeps the high-value checkout approval separate from scoped budget consent and resets the cap on clear', async () => {
    const token = await user({ city: 'Hyderabad', allergens: ['peanuts'], budget: 300 });
    await add(token, 'D2047').expect(200);
    const conversationId = randomUUID();
    const chat = (message: string) => http().post('/api/chat').auth(token, { type: 'bearer' })
      .send({ conversationId, message }).expect(200);
    const proposal = await chat('Increase the budget for eight regular Mysore Masala Dosas from Green Hub 82.');
    expect(proposal.text).toContain('approve budget ₹2288');
    await chat('approve budget ₹2288');
    const review = await chat('Preview my order.');
    const [, quoteData] = /^event: preview\ndata: (.+)$/m.exec(review.text)!;
    const quoted = JSON.parse(quoteData);
    expect(quoted.quote).toMatchObject({ totalPaise: 228_800, requiresAdditionalApproval: true });
    expect((await chat('yes')).text).toContain('Please use the approval checkbox');
    await place(token, quoted.id).expect(422);
    await http().delete('/api/cart').auth(token, { type: 'bearer' }).expect(200);
    expect((await cart(token)).body).toMatchObject({ budgetPaise: 30_000, totalPaise: 0, lines: [] });
    expect((await orders(token)).body).toEqual([]);
  });

  it('resumes the reported Paneer Biryani edit after approving an explicit cart budget', async () => {
    const token = await user({ city: 'Hyderabad', allergens: ['peanuts'], budget: 300 });
    await add(token, 'D0079').expect(200);
    const conversationId = randomUUID();
    const chat = async (message: string, id = conversationId) => (await http().post('/api/chat').auth(token, { type: 'bearer' })
      .send({ conversationId: id, message }).expect(200)).text;
    expect(await chat('Make the item in my cart two servings.')).toContain('Approve a temporary budget of ₹572');
    expect((await cart(token)).body).toMatchObject({ totalPaise: 28_600, lines: [{ dishId: 'D0079', quantity: 1 }] });
    expect(await chat('increase it to 500')).toContain('short by ₹72');
    expect(await chat('yeahh', randomUUID())).toContain('no pending cart change');
    expect(await chat('increase it to 600')).toContain('Approved ₹600 for this cart. It now has 2 × Paneer Biryani, subtotal ₹572');
    expect((await cart(token)).body).toMatchObject({ totalPaise: 57_200, budgetPaise: 60_000, lines: [{ dishId: 'D0079', quantity: 2 }] });
    expect((await http().get('/api/profile').auth(token, { type: 'bearer' })).body.budget).toBe(300);
    expect(await chat('go for it')).toContain('no pending cart change');
    expect((await orders(token)).body).toEqual([]);
    const response = await chat('Preview my order.');
    expect(response).toContain('event: preview');
    expect(await chat('Make the item in my cart two servings.')).toContain('already has 2');
    expect(await chat('yes')).toContain('event: order');
    expect((await cart(token)).body).toMatchObject({ totalPaise: 0, budgetPaise: 30_000, lines: [] });
  });

  it('uses typed interpretation, resolves clarification, and invalidates pending approval after a UI edit', async () => {
    const token = await user({ city: 'Hyderabad', budget: 900 });
    const conversationId = randomUUID();
    const chat = async (message: string) => (await http().post('/api/chat').auth(token, { type: 'bearer' })
      .send({ conversationId, message }).expect(200)).text;
    await add(token, 'D0079').expect(200);
    expect(await chat("I'd prefer it with a total of three portions.")).toContain('now has 3 × Paneer Biryani');
    expect(await chat('Set the quantity to three.')).toContain('already has 3 × Paneer Biryani');
    expect(await chat('Adjust the quantity of the item in my cart.')).toContain('How many servings');
    expect(await chat('one serving')).toContain('now has 1 × Paneer Biryani');
    await add(token, 'D2047').expect(200);
    expect(await chat('Make it two')).toContain('Which cart item did you mean');
    expect(await chat('sure')).toContain('Which cart item did you mean');
    expect(await chat('Paneer Biryani from Royal Corner 4')).toContain('now has 2 × Paneer Biryani');
    expect(await chat('Double it')).toContain('Which cart item did you mean');
    expect(await chat('Paneer Biryani from Royal Corner 4')).toContain('Approve a temporary budget of ₹1430');
    const edited = await http().post('/api/cart').auth(token, { type: 'bearer' })
      .send({ dishId: 'D2047', operation: 'remove' }).expect(200);
    expect(edited.body.totalPaise).toBe(57_200);
    expect(await chat('go ahead')).toContain('budget proposal is no longer current');
    expect((await cart(token)).body).toMatchObject({ totalPaise: 57_200, budgetPaise: 90_000, lines: [{ dishId: 'D0079', quantity: 2 }] });
    expect((await orders(token)).body).toEqual([]);
  }, 20_000);

  it('retains the authenticated replacement operation while choosing a catalog match', async () => {
    const token = await user({ city: 'Hyderabad', budget: 1000 });
    await add(token, 'D2047').expect(200);
    const conversationId = randomUUID();
    const chat = async (message: string) => (await http().post('/api/chat').auth(token, { type: 'bearer' })
      .send({ conversationId, message }).expect(200)).text;
    const options = await chat('Swap it for Paneer Biryani.');
    expect(options).toContain('Which replacement would you like:');
    expect(options).toContain('Paneer Biryani (Special) from Royal Corner 4 at ₹343');
    expect((await cart(token)).body.lines[0].dishId).toBe('D2047');
    expect(await chat('go for it')).toContain('Which replacement would you like:');
    expect(await chat('Paneer Biryani (Special) from Royal Corner 4 at ₹343')).toContain('now has 1 × Paneer Biryani (Special)');
    expect((await cart(token)).body.lines).toMatchObject([{ dishId: 'D0099', quantity: 1, unitPaise: 34_300 }]);
  });
});
