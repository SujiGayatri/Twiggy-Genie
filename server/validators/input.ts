import { z } from 'zod';

export const diet = z.enum(['veg', 'jain', 'eggetarian', 'nonveg']);
export const short = z.string().trim().min(1).max(120);
export const allergenList = z.array(short).max(25);
export const location = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
}).strict();
export const budget = z.number().finite().min(.01).max(1_000_000);
export const profile = z.object({
  address: z.string().trim().max(300),
  city: z.string().trim().max(120),
  location: location.nullable(),
  diet,
  allergens: allergenList,
  budget,
}).strict();
export const credentials = z.object({
  email: z.string().trim().email().max(254).transform(value => value.toLowerCase()),
  password: z.string().min(10).refine(value => Buffer.byteLength(value) <= 72),
}).strict();
export const evaluation = profile.pick({ diet: true, allergens: true, city: true, budget: true })
  .extend({ city: short }).strict();
export const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
export const search = z.object({
  query: short.optional(), cuisine: short.optional(), city: short.optional(),
  diet: diet.optional(), allergens: allergenList.optional(),
  spice: z.enum(['mild', 'medium', 'hot']).optional(),
  minPrice: z.number().nonnegative().optional(), maxPrice: budget.optional(),
  minRating: z.number().min(0).max(5).optional(),
  maxDistanceKm: z.number().positive().max(250).optional(),
  maxEtaMinutes: z.number().int().positive().max(480).optional(),
}).strict();
export const edit = z.object({
  dishId: id, operation: z.enum(['add', 'set', 'remove', 'replace']).default('add'),
  quantity: z.number().int().min(1).max(30).optional(), maxBudget: budget.optional(),
  expectedQuantity: z.number().int().min(0).max(30).optional(),
  expectedVersion: z.number().int().nonnegative().optional(), replacementDishId: id.optional(),
  diet: diet.optional(), allergens: allergenList.optional(),
}).strict();
export const preview = z.object({
  maxBudget: budget.optional(), diet: diet.optional(), allergens: allergenList.optional(),
}).strict();
export const checkout = z.object({
  confirmationId: id, approvedAbove2000: z.boolean().optional(),
}).strict();

const aliases: Record<string, string> = {
  peanuts: 'peanut', groundnuts: 'peanut', groundnut: 'peanut',
  eggs: 'egg', dairy: 'milk', soybeans: 'soy', soya: 'soy',
  'tree nuts': 'tree nut', 'sesame seeds': 'sesame', shellfish: 'shellfish',
};
export function normalizeAllergens(values: string[]) {
  return [...new Set(values.map(value => {
    const normalized = value.normalize('NFKC').trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
    return aliases[normalized] ?? normalized;
  }))].sort();
}
