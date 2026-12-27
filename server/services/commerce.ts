import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { Account, type AccountData, type CartBudgetApproval, type CartLine, type Order, type OrderBudgetOverride, type PendingCartBudget, type Profile, type Quote } from '../models/account.js';
import { DishModel, RestaurantModel } from '../models/catalog.js';
import { checkout, edit, normalizeAllergens, preview } from '../validators/input.js';
import { compatible, estimateDeliveryMinutes, paise } from './catalog.js';
import { AppError, fail } from '../errors.js';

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
  await change(account, { profile, confirmation: null, cartBudget: null, constraints: ordinaryConstraints(account) });
  return profile;
}

function approvalFor(account: AccountData, cart: CartLine[]) {
  const approval = account.cartBudget;
  if (!approval || !cart.some(line => line.dishId === approval.dishId)) return null;
  return cart.every(line => approval.scope.some(allowed => allowed.dishId === line.dishId && allowed.quantity >= line.quantity))
    ? approval : null;
}

function ordinaryConstraints(account: AccountData) {
  if (!account.cartBudget) return account.constraints;
  const { diets, allergens } = account.constraints;
  const previous = account.cartBudget.previousCapPaise;
  const current = account.constraints.budgetPaise;
  const tighter = typeof current === 'number' && current < account.cartBudget.limitPaise ? current : undefined;
  const budgetPaise = Math.min(previous ?? Infinity, tighter ?? Infinity);
  return { diets, allergens, ...(Number.isFinite(budgetPaise) ? { budgetPaise } : {}) };
}

export function currentCartBudget(account: AccountData, cart = account.cart) {
  const approval = approvalFor(account, cart);
  const constraints = approval ? account.constraints : ordinaryConstraints(account);
  return Math.min(account.orderBudgetOverride?.limitPaise ?? approval?.limitPaise ?? paise(account.profile.budget), constraints.budgetPaise ?? Infinity);
}

async function priceCart(account: AccountData, cart: CartLine[], budget?: number, enforce = true, enforceBudget = enforce) {
  const dishes = await DishModel.find({ _id: { $in: cart.map(item => item.dishId) } }).lean();
  const dishMap = new Map(dishes.map(row => [row._id, row.data]));
  const restaurants = await RestaurantModel.find({ _id: { $in: dishes.map(row => row.data.restaurantId) } }).lean();
  const restaurantMap = new Map(restaurants.map(row => [row._id, row.data]));
  const diets = [...new Set([account.profile.diet, ...account.constraints.diets])];
  const allergens = normalizeAllergens([...account.profile.allergens, ...account.constraints.allergens]);
  let etaMinutes: number | null = null;
  const lines = cart.map(item => {
    const dish = dishMap.get(item.dishId) ?? fail(409, 'DISH_UNAVAILABLE', 'A cart item is no longer available.');
    const restaurant = restaurantMap.get(dish.restaurantId);
    if (enforce) {
      if (!compatible(dish, diets, allergens)) {
        fail(422, 'UNSAFE_DISH', 'This dish is unavailable or cannot be verified against your diet and allergens.');
      }
      if (!restaurant?.open) fail(409, 'RESTAURANT_CLOSED', 'A restaurant in the cart is closed.');
      if (account.profile.city && account.profile.city.toLowerCase() !== restaurant.city.toLowerCase()) {
        fail(422, 'OUTSIDE_CITY', 'This restaurant does not serve your profile city.');
      }
    }
    const eta = restaurant ? estimateDeliveryMinutes(account.profile.location, restaurant.location, dish.prepMinutes) : null;
    if (eta !== null) etaMinutes = Math.max(etaMinutes ?? 0, eta);
    return { ...item, name: dish.name, restaurantId: dish.restaurantId, unitPaise: dish.pricePaise };
  });
  const totalPaise = lines.reduce((total, line) => total + line.unitPaise * line.quantity, 0);
  const approval = approvalFor(account, cart);
  const override = account.orderBudgetOverride;
  const budgetPaise = Math.min(currentCartBudget(account, cart), budget === undefined ? Infinity : paise(budget));
  if (enforceBudget && totalPaise > budgetPaise) {
    const total = (totalPaise / 100).toFixed(2);
    const limit = (budgetPaise / 100).toFixed(2);
    const extra = totalPaise > 200_000 ? ' A total above ₹2,000 also requires additional approval.' : '';
    fail(422, 'BUDGET_EXCEEDED', 'This cart would cost ₹' + total + ', above the applicable ₹' + limit + ' budget.' + extra);
  }
  const quote: Quote = {
    lines, totalPaise, budgetPaise, requiresAdditionalApproval: totalPaise > 200_000,
    ...(override ? { orderBudget: { limitPaise: override.limitPaise, approvedAt: override.approvedAt } }
      : approval ? { orderBudget: { limitPaise: approval.limitPaise, approvedAt: approval.approvedAt, dishId: approval.dishId } } : {}),
  };
  return { quote, etaMinutes, diets, allergens, restaurantNames: Object.fromEntries(restaurants.map(row => [row._id, row.data.name])) };
}

export async function quote(account: AccountData, cart = account.cart, budget?: number, enforce = true): Promise<Quote> {
  return (await priceCart(account, cart, budget, enforce)).quote;
}

export async function viewCart(account: AccountData) {
  const result = await priceCart(account, account.cart, undefined, false);
  return { ...result.quote, restaurantNames: result.restaurantNames, cartVersion: account.version };
}

function replaceLine(cart: CartLine[], dishId: string, quantity: number) {
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 30) fail(422, 'QUANTITY_LIMIT', 'Each dish is limited to 30 servings.');
  const next = cart.filter(item => item.dishId !== dishId);
  if (quantity) next.push({ dishId, quantity });
  return next;
}

export async function editCart(account: AccountData, input: z.infer<typeof edit>) {
  if (input.expectedVersion !== undefined && input.expectedVersion !== account.version) {
    fail(409, 'STATE_CHANGED', 'Your cart or profile changed. Review it before trying again.');
  }
  const current = account.cart.find(item => item.dishId === input.dishId);
  if (input.expectedQuantity !== undefined && input.expectedQuantity !== (current?.quantity ?? 0)) {
    fail(409, 'STATE_CHANGED', 'That quantity changed. Check your cart and try again.');
  }
  const replacement = input.replacementDishId;
  const replacing = input.operation === 'replace';
  if (replacing && (!current || !replacement || replacement === current.dishId)) {
    fail(422, 'INVALID_REPLACEMENT', 'Choose a different available dish to replace this item.');
  }
  const quantity = input.operation === 'remove' ? 0 : (input.quantity ?? (replacing ? current?.quantity : undefined) ?? 1) +
    (replacing ? account.cart.find(item => item.dishId === replacement)?.quantity ?? 0 : 0) +
    (input.operation === 'add' ? current?.quantity ?? 0 : 0);
  const cart = replacing
    ? replaceLine(replaceLine(account.cart, input.dishId, 0), replacement!, quantity)
    : replaceLine(account.cart, input.dishId, quantity);
  if (cart.length > 30) fail(422, 'CART_LIMIT', 'A cart can hold up to 30 distinct dishes.');
  const cartBudget = approvalFor(account, cart);
  const orderBudgetOverride = cart.length ? account.orderBudgetOverride : null;
  const baseline = { ...account, cartBudget, orderBudgetOverride, constraints: cartBudget ? account.constraints : ordinaryConstraints(account) };
  const constraints = cart.length ? narrowConstraints(baseline, input) : { diets: [], allergens: [] };
  if (input.operation === 'set' && quantity === current?.quantity &&
      JSON.stringify(constraints) === JSON.stringify(account.constraints)) return quote(account, account.cart, undefined, false);
  const removing = !replacing && (quantity === 0 || Boolean(current && quantity < current.quantity));
  const summary = await quote({ ...baseline, constraints }, cart, undefined, !removing).catch(error => {
    if (account.cartBudget && !cartBudget && error instanceof AppError && error.code === 'BUDGET_EXCEEDED') {
      fail(error.status, error.code, 'The ₹' + account.cartBudget.limitPaise / 100 +
        ' cart budget only covers the approved items and quantities. ' + error.message);
    }
    throw error;
  });
  await change(account, { cart, constraints, cartBudget, orderBudgetOverride, confirmation: null });
  return summary;
}

export async function clearCart(account: AccountData) {
  const cleared = { cart: [], cartBudget: null, orderBudgetOverride: null, constraints: { diets: [], allergens: [] }, confirmation: null };
  await change(account, cleared);
  return quote({ ...account, ...cleared }, []);
}

function orderBudget(limitPaise: number, conversationId: string): OrderBudgetOverride {
  if (!Number.isSafeInteger(limitPaise) || limitPaise < 1 || limitPaise > 100_000_000) {
    fail(422, 'INVALID_BUDGET', 'Enter an order budget from ₹0.01 to ₹1,000,000.');
  }
  return { limitPaise, conversationId, approvedAt: Date.now() };
}

export async function setOrderBudget(account: AccountData, limitPaise: number, conversationId: string) {
  const orderBudgetOverride = orderBudget(limitPaise, conversationId);
  const { diets, allergens } = account.constraints;
  const fields = { orderBudgetOverride, cartBudget: null, confirmation: null, constraints: { diets, allergens } };
  const summary = await quote({ ...account, ...fields }, account.cart, undefined, false);
  await change(account, fields);
  return summary;
}

export async function resetEmptyOrderBudget(account: AccountData, conversationId?: string) {
  if (!account.cart.length && account.orderBudgetOverride && account.orderBudgetOverride.conversationId !== conversationId) {
    await change(account, { orderBudgetOverride: null, confirmation: null, constraints: { diets: [], allergens: [] } });
    return { ...account, orderBudgetOverride: null, constraints: { diets: [], allergens: [] } };
  }
  return account;
}

function proposedCart(cart: CartLine[], dishId: string, quantity: number, replacementDishId?: string) {
  if (!replacementDishId) return replaceLine(cart, dishId, quantity);
  const existing = cart.find(item => item.dishId === replacementDishId)?.quantity ?? 0;
  return replaceLine(replaceLine(cart, dishId, 0), replacementDishId, existing + quantity);
}

export async function proposeCartBudget(account: AccountData, dishId: string, quantity: number,
  restrictions: PendingCartBudget['restrictions'], requestedPaise?: number, expectedQuantity?: number, expectedVersion?: number,
  replacementDishId?: string) {
  const current = account.cart.find(item => item.dishId === dishId);
  if (!current || (expectedQuantity !== undefined && current.quantity !== expectedQuantity) ||
      (expectedVersion !== undefined && account.version !== expectedVersion)) {
    fail(409, 'STATE_CHANGED', 'That cart item changed. Check your cart and request the budget again.');
  }
  const cart = proposedCart(account.cart, dishId, quantity, replacementDishId);
  const constraints = {
    ...account.constraints,
    diets: [...new Set([...account.constraints.diets, ...restrictions.diets])],
    allergens: normalizeAllergens([...account.constraints.allergens, ...restrictions.allergens]),
  };
  const { quote } = await priceCart({ ...account, constraints }, cart, undefined, true, false);
  const limitPaise = requestedPaise ?? quote.totalPaise;
  if (limitPaise < quote.totalPaise) fail(422, 'BUDGET_EXCEEDED', 'The requested budget is below the actual cart total of ₹' + (quote.totalPaise / 100) + '.');
  const pending: PendingCartBudget = {
    version: account.version, expiresAt: Date.now() + confirmationTtl, dishId, quantity,
    totalPaise: quote.totalPaise, limitPaise, restrictions, ...(replacementDishId ? { replacementDishId } : {}),
  };
  return { pending, quote };
}

export async function approveCartBudget(account: AccountData, pending: PendingCartBudget, conversationId?: string) {
  if (pending.expiresAt <= Date.now()) fail(409, 'BUDGET_APPROVAL_EXPIRED', 'That budget proposal expired. Ask for a new one.');
  if (account.version !== pending.version) fail(409, 'STATE_CHANGED', 'Your cart or profile changed. Ask for a new budget proposal.');
  const cart = proposedCart(account.cart, pending.dishId, pending.quantity, pending.replacementDishId);
  const base = ordinaryConstraints(account);
  const cartBudget: CartBudgetApproval | null = conversationId || account.orderBudgetOverride ? null : {
    limitPaise: pending.limitPaise, approvedAt: Date.now(), dishId: pending.replacementDishId ?? pending.dishId, scope: cart,
    ...(base.budgetPaise === undefined ? {} : { previousCapPaise: base.budgetPaise }),
  };
  const orderBudgetOverride = conversationId || account.orderBudgetOverride
    ? orderBudget(pending.limitPaise, conversationId ?? account.orderBudgetOverride!.conversationId) : null;
  const constraints = {
    diets: [...new Set([...base.diets, ...pending.restrictions.diets])],
    allergens: normalizeAllergens([...base.allergens, ...pending.restrictions.allergens]),
    ...(cartBudget ? { budgetPaise: pending.limitPaise } : {}),
  };
  const summary = await quote({ ...account, cartBudget, orderBudgetOverride, constraints }, cart);
  if (summary.totalPaise !== pending.totalPaise) fail(409, 'QUOTE_CHANGED', 'The cart price changed. Ask for a new budget proposal.');
  await change(account, { cart, cartBudget, orderBudgetOverride, constraints, confirmation: null });
  return summary;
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
  const pricing = await priceCart({ ...account, constraints }, account.cart);
  const confirmation = { id: randomUUID(), expiresAt: Date.now() + confirmationTtl, quote: pricing.quote };
  await change(account, { confirmation, constraints });
  return {
    ...confirmation,
    cartVersion: account.version + 1,
    delivery: { address: account.profile.address, city: account.profile.city, etaMinutes: pricing.etaMinutes },
    validation: { diets: pricing.diets, allergens: pricing.allergens },
  };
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
  await change(account, { confirmation: null, cart: [], cartBudget: null, orderBudgetOverride: null, constraints: { diets: [], allergens: [] } }, order);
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
