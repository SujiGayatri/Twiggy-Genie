import mongoose from 'mongoose';
import { z } from 'zod';
import { id, location, short } from '../validators/input.js';

// Normalized commerce contract. Source-specific field mapping belongs at import.
export const restaurant = z.object({
  id, name: short, city: short, cuisines: z.array(short),
  rating: z.number().min(0).max(5), open: z.boolean(),
  location, description: z.string().max(5000),
  openHours: short.optional(), priceBand: z.number().int().min(1).max(4).optional(),
});
export const dish = z.object({
  id, restaurantId: id, name: short, cuisine: short,
  kind: z.enum(['veg', 'egg', 'nonveg']),
  jainVerified: z.boolean(), allergens: z.array(short).nullable(),
  pricePaise: z.number().int().positive().max(100_000_000),
  spice: z.enum(['mild', 'medium', 'hot']),
  spiceLevel: z.number().int().min(0).max(5).optional(),
  rating: z.number().min(0).max(5).optional(),
  prepMinutes: z.number().int().min(1).max(240),
  available: z.boolean(),
});
export const catalog = z.object({ restaurants: z.array(restaurant), dishes: z.array(dish) });
export type Restaurant = z.infer<typeof restaurant>;
export type Dish = z.infer<typeof dish>;
const mixed = mongoose.Schema.Types.Mixed;
const restaurants = new mongoose.Schema<{ _id: string; data: Restaurant }>({ _id: String, data: { type: mixed, required: true } });
restaurants.index({ 'data.city': 1 });
const dishes = new mongoose.Schema<{ _id: string; data: Dish }>({ _id: String, data: { type: mixed, required: true } });
dishes.index({ 'data.restaurantId': 1 });
export const RestaurantModel = mongoose.model('Restaurant', restaurants);
export const DishModel = mongoose.model('Dish', dishes);
