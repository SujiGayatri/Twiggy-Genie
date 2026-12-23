import { catalog, DishModel, RestaurantModel } from '../models/catalog.js';
import { normalizeAllergens } from '../validators/input.js';

export async function seedCatalog(source: unknown) {
  const { restaurants, dishes } = catalog.parse(source);
  const ids = new Set(restaurants.map(restaurant => restaurant.id));
  if (ids.size !== restaurants.length || new Set(dishes.map(dish => dish.id)).size !== dishes.length ||
      dishes.some(dish => !ids.has(dish.restaurantId))) throw new Error('Catalog IDs must be unique and dish restaurants must exist.');
  await Promise.all([
    RestaurantModel.bulkWrite(restaurants.map(data => ({ updateOne: {
      filter: { _id: data.id }, update: { $set: { data } }, upsert: true,
    } }))),
    DishModel.bulkWrite(dishes.map(data => ({ updateOne: {
      filter: { _id: data.id },
      update: { $set: { data: { ...data, allergens: data.allergens === null ? null : normalizeAllergens(data.allergens) } } },
      upsert: true,
    } }))),
  ]);
  return { restaurants: restaurants.length, dishes: dishes.length };
}
