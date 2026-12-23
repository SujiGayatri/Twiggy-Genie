import mongoose from 'mongoose';
import type { z } from 'zod';
import type { profile } from '../validators/input.js';

export type Profile = z.infer<typeof profile>;
export type CartLine = { dishId: string; quantity: number };
export type Constraints = { diets: Profile['diet'][]; allergens: string[]; budgetPaise?: number };
export type Line = CartLine & { name: string; restaurantId: string; unitPaise: number };
export type Quote = {
  lines: Line[]; totalPaise: number; budgetPaise: number; requiresAdditionalApproval: boolean;
};
export type Confirmation = {
  id: string; expiresAt: number; quote: Quote;
};
export type Order = {
  id: string; quote: Quote; createdAt: number; cancelledAt?: number; address: string;
};
export type AccountData = {
  _id: string; email?: string; passwordHash?: string; profile: Profile;
  version: number; cart: CartLine[]; constraints: Constraints;
  confirmation: Confirmation | null; orders: Order[];
};
const mixed = mongoose.Schema.Types.Mixed;
const cartLineSchema = new mongoose.Schema<CartLine>({
  dishId: { type: String, required: true }, quantity: { type: Number, required: true },
}, { _id: false });
const orderSchema = new mongoose.Schema<Order>({
  id: { type: String, required: true }, quote: { type: mixed, required: true },
  createdAt: { type: Number, required: true }, cancelledAt: Number, address: String,
}, { _id: false });
const schema = new mongoose.Schema<AccountData>({
  _id: { type: String, required: true },
  email: { type: String, unique: true, sparse: true },
  passwordHash: String,
  profile: { type: mixed, required: true },
  version: { type: Number, required: true, default: 0 },
  cart: { type: [cartLineSchema], default: [] },
  constraints: { type: mixed, required: true, default: () => ({ diets: [], allergens: [] }) },
  confirmation: { type: mixed, default: null },
  orders: { type: [orderSchema], default: [] },
}, { versionKey: false, minimize: false });
export const Account = mongoose.model<AccountData>('Account', schema);
