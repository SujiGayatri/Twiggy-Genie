import mongoose from 'mongoose';
import type { Constraints, PendingCartBudget } from './account.js';
import type { Target } from '../agent/cart-intent.js';

export type ChatMessage = { role: string; content: string; tool_calls?: unknown[]; tool_call_id?: string };
export type PendingAction =
  | { kind: 'checkout' | 'additional_approval'; id: string; version: number; expiresAt: number }
  | { kind: 'budget'; proposal: PendingCartBudget; target: Target; version: number; expiresAt: number }
  | { kind: 'dish' | 'quantity'; target: Target; dishIds: string[]; version: number; expiresAt: number;
    replacement?: string; budgetRequest?: { limitPaise?: number } }
  | { kind: 'replacement'; target: Target; dishIds: string[]; version: number; expiresAt: number;
    options: { dishId: string; name: string; restaurantId: string; restaurantName: string; unitPaise: number }[];
    budgetRequest?: { limitPaise?: number } };
export type ConversationData = {
  _id: string; userId: string; messages: ChatMessage[];
  pendingAction: PendingAction | null;
  preferences: Constraints; lock: string | null; lockUntil: Date; updatedAt: Date;
  budgetPreferenceAt?: number;
};
const messageSchema = new mongoose.Schema<ChatMessage>({
  role: String, content: String, tool_calls: { type: [mongoose.Schema.Types.Mixed], default: undefined },
  tool_call_id: String,
}, { _id: false });
const schema = new mongoose.Schema<ConversationData>({
  _id: String, userId: { type: String, required: true }, messages: { type: [messageSchema], default: [] },
  pendingAction: { type: mongoose.Schema.Types.Mixed, default: null },
  preferences: { type: mongoose.Schema.Types.Mixed, default: () => ({ diets: [], allergens: [] }) },
  budgetPreferenceAt: Number,
  lock: { type: String, default: null }, lockUntil: { type: Date, default: () => new Date(0) },
  updatedAt: { type: Date, default: Date.now },
}, { versionKey: false, minimize: false });
schema.index({ updatedAt: 1 }, { expireAfterSeconds: 7 * 86400 });
export const Conversation = mongoose.model<ConversationData>('Conversation', schema);
