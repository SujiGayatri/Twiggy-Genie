import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { Account, type AccountData, type CartLine, type Order, type Profile, type Quote } from '../models/account.js';
import { DishModel, RestaurantModel } from '../models/catalog.js';
import { checkout, edit, normalizeAllergens, preview } from '../validators/input.js';
import { compatible, paise } from './catalog.js';
import { fail } from '../errors.js';

export const confirmationTtl = 5 * 60_000;
export const simulatorStep = 30_000;
const stages = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;

export async function loadAccount(userId: string): Promise<AccountData> {
  const account = await Account.findById(userId).lean();
  return account ?? fail(401, 'UNAUTHORIZED', 'Sign in to continue.');
}

async function change(account: AccountData, fields: Partial<AccountData>, order?: Order) {
  const result = await Account.updateOne({ _id: account._id, version: account.version }, {
    $set: fields, $inc: { version: 1 }, ...(order ? { $push: { orders: order } } : {}),
  });
  if (!result.modifiedCount) fail(409, 'STATE_CHANGED', 'Your cart or account changed. Refresh and try again.');
}

export async function updateProfile(account: AccountData, profile: Profile) {
  profile.allergens = normalizeAllergens(profile.allergens);
  await change(account, { profile, confirmation: null });
  return profile;
}

export async function quote(account: AccountData, cart = account.cart, budget?: number, enforce = true): Promise<Quote> {
  const dishes = await DishModel.find({ _id: { $in: cart.map(item => item.dishId) } }).lean();
  const dishMap = new Map(dishes.map(row => [row._id, row.data]));
  const restaurants = await RestaurantModel.find({ _id: { $in: dishes.map(row => row.data.restaurantId) } }).lean();
  const restaurantMap = new Map(restaurants.map(row => [row._id, row.data]));
  const lines = cart.map(item => {
    const dish = dishMap.get(item.dishId) ?? fail(409, 'DISH_UNAVAILABLE', 'A cart item is no longer available.');
    const restaurant = restaurantMap.get(dish.restaurantId);
    if (enforce) {
      if (!compatible(dish, [account.profile.diet, ...account.constraints.diets], [...account.profile.allergens, ...account.constraints.allergens])) {
        fail(422, 'UNSAFE_DISH', 'This dish is unavailable or cannot be verified against your diet and allergens.');
      }
      if (!restaurant?.open) fail(409, 'RESTAURANT_CLOSED', 'A restaurant in the cart is closed.');
      if (account.profile.city && account.profile.city.toLowerCase() !== restaurant.city.toLowerCase()) {
        fail(422, 'OUTSIDE_CITY', 'This restaurant does not serve your profile city.');
      }
    }
    return { ...item, name: dish.name, restaurantId: dish.restaurantId, unitPaise: dish.pricePaise };
  });
  const totalPaise = lines.reduce((total, line) => total + line.unitPaise * line.quantity, 0);
  const budgetPaise = Math.min(paise(account.profile.budget), account.constraints.budgetPaise ?? Infinity, budget === undefined ? Infinity : paise(budget));
  if (enforce && totalPaise > budgetPaise) {
    const total = (totalPaise / 100).toFixed(2);
    const limit = (budgetPaise / 100).toFixed(2);
    const extra = totalPaise > 200_000 ? ' A total above ₹2,000 also requires additional approval.' : '';
    fail(422, 'BUDGET_EXCEEDED', 'This cart would cost ₹' + total + ', above the applicable ₹' + limit + ' budget.' + extra);
  }
  return { lines, totalPaise, budgetPaise, requiresAdditionalApproval: totalPaise > 200_000 };
}

export async function editCart(account: AccountData, input: z.infer<typeof edit>) {
  const current = account.cart.find(item => item.dishId === input.dishId);
  const quantity = input.operation === 'remove' ? 0 : (input.quantity ?? 1) +
    (input.operation === 'add' ? current?.quantity ?? 0 : 0);
  if (quantity > 30) fail(422, 'QUANTITY_LIMIT', 'Each dish is limited to 30 servings.');
  const cart: CartLine[] = account.cart.filter(item => item.dishId !== input.dishId);
  if (quantity) cart.push({ dishId: input.dishId, quantity });
  if (cart.length > 30) fail(422, 'CART_LIMIT', 'A cart can hold up to 30 distinct dishes.');
  const constraints = narrowConstraints(account, input);
  const removing = quantity === 0 || Boolean(current && quantity < current.quantity);
  const summary = await quote({ ...account, constraints }, cart, undefined, !removing);
  await change(account, { cart, constraints, confirmation: null });
  return summary;
}

export async function clearCart(account: AccountData) {
  await change(account, { cart: [], constraints: { diets: [], allergens: [] }, confirmation: null });
  return quote({ ...account, constraints: { diets: [], allergens: [] } }, []);
}

function narrowConstraints(account: AccountData, input: z.infer<typeof preview>) {
  const budgetPaise = input.maxBudget === undefined ? account.constraints.budgetPaise :
    Math.min(account.constraints.budgetPaise ?? Infinity, paise(input.maxBudget));
  return {
    diets: [...new Set([...account.constraints.diets, ...(input.diet ? [input.diet] : [])])],
    allergens: normalizeAllergens([...account.constraints.allergens, ...input.allergens ?? []]),
    ...(typeof budgetPaise === 'number' ? { budgetPaise } : {}),
  };
}

export async function previewOrder(account: AccountData, input: z.infer<typeof preview>) {
  if (!account.cart.length) fail(422, 'EMPTY_CART', 'Add a dish before previewing your order.');
  const constraints = narrowConstraints(account, input);
  const summary = await quote({ ...account, constraints });
  const confirmation = { id: randomUUID(), expiresAt: Date.now() + confirmationTtl, quote: summary };
  await change(account, { confirmation, constraints });
  return confirmation;
}

export async function placeOrder(account: AccountData, input: z.infer<typeof checkout>) {
  const confirmation = account.confirmation;
  if (!confirmation || confirmation.id !== input.confirmationId) {
    fail(409, 'INVALID_CONFIRMATION', 'Preview your current cart and use its confirmation ID.');
  }
  if (confirmation.expiresAt <= Date.now()) fail(409, 'CONFIRMATION_EXPIRED', 'Preview your cart again before ordering.');
  const summary = await quote(account, account.cart, confirmation.quote.budgetPaise / 100);
  if (JSON.stringify(summary) !== JSON.stringify(confirmation.quote)) {
    fail(409, 'QUOTE_CHANGED', 'Your quote changed. Review a new preview.');
  }
  if (summary.requiresAdditionalApproval && !input.approvedAbove2000) {
    fail(422, 'ADDITIONAL_APPROVAL_REQUIRED', 'Explicitly approve the order total above ₹2,000.');
  }
  if (confirmation.expiresAt <= Date.now()) fail(409, 'CONFIRMATION_EXPIRED', 'Preview your cart again before ordering.');
  if (account.orders.length >= 250) fail(409, 'ORDER_LIMIT', 'This account has reached its order history limit.');
  const order = { id: randomUUID(), quote: summary, createdAt: Date.now(), address: account.profile.address };
  await change(account, { confirmation: null, cart: [], constraints: { diets: [], allergens: [] } }, order);
  return describeOrder(order);
}

export function describeOrder(order: Order, now = Date.now()) {
  const index = Math.min(stages.length - 1, Math.floor(Math.max(0, (order.cancelledAt ?? now) - order.createdAt) / simulatorStep));
  return {
    id: order.id, quote: order.quote, createdAt: order.createdAt,
    status: order.cancelledAt ? 'CANCELLED' as const : stages[index],
    timeline: [
      ...stages.slice(0, index + 1).map((status, step) => ({ status, at: order.createdAt + step * simulatorStep })),
      ...(order.cancelledAt ? [{ status: 'CANCELLED' as const, at: order.cancelledAt }] : []),
    ],
  };
}

export function trackOrder(account: AccountData, id?: string) {
  const order = (id ? account.orders.find(item => item.id === id) : account.orders.at(-1))
    ?? fail(404, 'ORDER_NOT_FOUND', 'Order not found.');
  return describeOrder(order);
}

export async function cancelOrder(account: AccountData, id?: string) {
  const order = trackOrder(account, id);
  if (order.status === 'CANCELLED') return order;
  if (order.status === 'DELIVERED' || order.status === 'OUT_FOR_DELIVERY') {
    fail(409, 'CANCELLATION_CLOSED', 'This order is already out for delivery or delivered.');
  }
  const orders = account.orders.map(item => item.id === order.id ? { ...item, cancelledAt: Date.now() } : item);
  await change(account, { orders });
  return describeOrder(orders.find(item => item.id === order.id)!);
}
