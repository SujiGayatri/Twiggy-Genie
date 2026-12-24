import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { dish, restaurant } from '../models/catalog.js';
import { location, short } from '../validators/input.js';
import { paise } from './catalog.js';

const sourceRestaurant = z.object({
  id: z.string().regex(/^R\d{3}$/), name: short, city: short, cuisine: short,
  description: z.string().max(5000), lat: location.shape.lat, lng: location.shape.lng,
  rating: restaurant.shape.rating, open_hours: short, is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
}).strict();

const sourceDish = z.object({
  id: z.string().regex(/^D\d{4}$/), restaurant_id: sourceRestaurant.shape.id,
  name: short, veg_type: dish.shape.kind, jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5), allergens: z.array(short).nullish(),
  price: z.number().finite().positive(), prep_minutes: dish.shape.prepMinutes, rating: restaurant.shape.rating,
}).strict();

export async function loadOfficialCatalog(directory = 'dataset') {
  const [restaurantText, dishText] = await Promise.all([
    readFile(join(directory, 'restaurants.json'), 'utf8'), readFile(join(directory, 'dishes.json'), 'utf8'),
  ]);
  const restaurants = z.array(sourceRestaurant).nonempty().parse(JSON.parse(restaurantText));
  const dishes = z.array(sourceDish).nonempty().parse(JSON.parse(dishText));
  const cuisine = new Map(restaurants.map(row => [row.id, row.cuisine]));
  return {
    restaurants: restaurants.map(row => restaurant.parse({
      id: row.id, name: row.name, city: row.city, cuisines: [row.cuisine], description: row.description,
      location: { lat: row.lat, lng: row.lng }, rating: row.rating, open: row.is_open,
      openHours: row.open_hours, priceBand: row.price_band,
    })),
    dishes: dishes.map(row => dish.parse({
      id: row.id, restaurantId: row.restaurant_id, name: row.name, cuisine: cuisine.get(row.restaurant_id),
      kind: row.veg_type, jainVerified: row.veg_type === 'veg' && row.jain_friendly,
      spice: row.spice_level <= 1 ? 'mild' : row.spice_level <= 3 ? 'medium' : 'hot',
      spiceLevel: row.spice_level, rating: row.rating, allergens: row.allergens ?? null,
      pricePaise: paise(row.price), prepMinutes: row.prep_minutes, available: true,
    })),
  };
}
