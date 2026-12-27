import { DishModel, RestaurantModel, type Dish, type Restaurant } from '../models/catalog.js';
import type { AccountData, Profile } from '../models/account.js';
import { normalizeAllergens, search } from '../validators/input.js';
import { fail } from '../errors.js';
import type { z } from 'zod';

export function paise(rupees: number) {
  return Math.floor(rupees * 100 + 1e-7);
}

export function compatible(dish: Dish, diets: Profile['diet'][], allergens: string[]) {
  if (!dish.available || dish.allergens === null) return false;
  if (!diets.every(diet => diet === 'nonveg' ||
    diet === 'eggetarian' && dish.kind !== 'nonveg' ||
    diet === 'veg' && dish.kind === 'veg' ||
    diet === 'jain' && dish.kind === 'veg' && dish.jainVerified)) return false;
  const present = normalizeAllergens(dish.allergens);
  return !normalizeAllergens(allergens).some(allergen => present.includes(allergen));
}

function distance(origin: Profile['location'], target: Restaurant['location']) {
  if (!origin) return null;
  const rad = Math.PI / 180;
  const factor = Math.sin((target.lat - origin.lat) * rad / 2) ** 2 +
    Math.cos(origin.lat * rad) * Math.cos(target.lat * rad) *
    Math.sin((target.lng - origin.lng) * rad / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, factor)));
}
const includes = (value: string, term?: string) => !term || value.toLowerCase().includes(term.toLowerCase());
const etaFromDistance = (prepMinutes: number, km: number) => prepMinutes + Math.ceil(5 + km * 3);

export function estimateDeliveryMinutes(origin: Profile['location'], target: Restaurant['location'], prepMinutes: number) {
  const km = distance(origin, target);
  return km === null ? null : etaFromDistance(prepMinutes, km);
}

function summarize(dish: Dish, restaurant: Restaurant, km: number | null) {
  return {
    dishId: dish.id, name: dish.name, cuisine: dish.cuisine, kind: dish.kind,
    jainVerified: dish.jainVerified, allergens: dish.allergens ?? [], spice: dish.spice,
    pricePaise: dish.pricePaise,
    dishRating: dish.rating ?? null, spiceLevel: dish.spiceLevel ?? null,
    etaMinutes: km === null ? null : etaFromDistance(dish.prepMinutes, km),
    restaurantId: restaurant.id, restaurantName: restaurant.name, rating: restaurant.rating,
    city: restaurant.city, distanceKm: km === null ? null : Math.round(km * 100) / 100,
  };
}

export async function findMenu(account: AccountData, filters: z.infer<typeof search>, restaurantId?: string) {
  if ((filters.maxEtaMinutes || filters.maxDistanceKm) && !account.profile.location) {
    fail(422, 'LOCATION_REQUIRED', 'Add delivery coordinates in your profile to filter by distance or ETA.');
  }
  const city = filters.city ?? account.profile.city;
  const restaurants = await RestaurantModel.find(restaurantId ? { _id: restaurantId } :
    city ? { 'data.city': { $regex: '^' + city.replace(/[.*+?^\x24{}()|[\]\\]/g, '\\$&') + '$', $options: 'i' } } : {}).lean();
  if (restaurantId && !restaurants.length) fail(404, 'RESTAURANT_NOT_FOUND', 'Restaurant not found.');
  const eligible = new Map(restaurants.map(row => row.data)
    .filter(row => row.open && (!city || row.city.toLowerCase() === city.toLowerCase()) && row.rating >= (filters.minRating ?? 0))
    .map(row => [row.id, row]));
  const dishes = await DishModel.find({ 'data.restaurantId': { $in: [...eligible.keys()] } }).lean();
  const orderLimit = account.orderBudgetOverride?.limitPaise ?? account.cartBudget?.limitPaise ?? paise(account.profile.budget);
  const max = Math.min(orderLimit, account.constraints.budgetPaise ?? Infinity, filters.maxPrice ? paise(filters.maxPrice) : Infinity);
  const diets = [account.profile.diet, ...account.constraints.diets];
  if (filters.diet) diets.push(filters.diet);
  const allergens = [...account.profile.allergens, ...account.constraints.allergens, ...filters.allergens ?? []];
  const query = filters.query?.replace(/\bbiryanis\b/gi, 'biryani');
  return dishes.flatMap(({ data: dish }) => {
    const restaurant = eligible.get(dish.restaurantId)!;
    if (!compatible(dish, diets, allergens) || dish.pricePaise > max || dish.pricePaise < (filters.minPrice ?? 0) * 100 ||
      (filters.spice && dish.spice !== filters.spice) ||
      !(includes(dish.cuisine, filters.cuisine) || restaurant.cuisines.some(value => includes(value, filters.cuisine))) ||
      !includes([dish.name, dish.cuisine, restaurant.name, ...restaurant.cuisines, dish.id, restaurant.id].join(' '), query)) return [];
    const km = distance(account.profile.location, restaurant.location);
    const item = summarize(dish, restaurant, km);
    if ((filters.maxDistanceKm && km! > filters.maxDistanceKm) ||
      (filters.maxEtaMinutes && item.etaMinutes! > filters.maxEtaMinutes)) return [];
    return [item];
  }).sort((a, b) => b.rating - a.rating || (b.dishRating ?? 0) - (a.dishRating ?? 0) || a.pricePaise - b.pricePaise || a.dishId.localeCompare(b.dishId))
    .slice(0, restaurantId ? 100 : 18);
}
