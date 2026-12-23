import mongoose from 'mongoose';
import type { Constraints } from './account.js';

export type ChatMessage = { role: string; content: string; tool_calls?: unknown[]; tool_call_id?: string };
export type ConversationData = {
  _id: string; userId: string; messages: ChatMessage[];
  pending: { id: string; additional: boolean } | null;
  preferences: Constraints; lock: string | null; lockUntil: Date; updatedAt: Date;
};
const messageSchema = new mongoose.Schema<ChatMessage>({
  role: String, content: String, tool_calls: { type: [mongoose.Schema.Types.Mixed], default: undefined },
  tool_call_id: String,
}, { _id: false });
const schema = new mongoose.Schema<ConversationData>({
  _id: String, userId: { type: String, required: true }, messages: { type: [messageSchema], default: [] },
  pending: { type: mongoose.Schema.Types.Mixed, default: null },
  preferences: { type: mongoose.Schema.Types.Mixed, default: () => ({ diets: [], allergens: [] }) },
  lock: { type: String, default: null }, lockUntil: { type: Date, default: () => new Date(0) },
  updatedAt: { type: Date, default: Date.now },
}, { versionKey: false, minimize: false });
schema.index({ updatedAt: 1 }, { expireAfterSeconds: 7 * 86400 });
export const Conversation = mongoose.model<ConversationData>('Conversation', schema);
