import type { DishRecommendation } from '../server/agent/recommendations.js';
import type { z } from 'zod';
import type { previewResult } from '../server/mcp/tools.js';
export type { DishRecommendation };

export type Profile = {
  address: string; city: string; location: { lat: number; lng: number } | null;
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg'; allergens: string[]; budget: number;
};
export type Quote = {
  lines: { dishId: string; name: string; quantity: number; unitPaise: number }[];
  totalPaise: number; budgetPaise: number; requiresAdditionalApproval: boolean;
  orderBudget?: { limitPaise: number; approvedAt: number; dishId?: string };
};
export type Preview = z.infer<typeof previewResult>;
export type Order = {
  id: string; quote: Quote; createdAt: number; status: string;
  timeline: { status: string; at: number }[];
};
export type Trace = { name: string; label: string; status: string; data?: { message?: string } };
export type Message = { id: string; role: 'user' | 'assistant'; text: string; tools: Trace[]; recommendations?: DishRecommendation[]; error?: string };
export const money = (paise: number) => new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', minimumFractionDigits: paise % 100 ? 2 : 0,
}).format(paise / 100);
