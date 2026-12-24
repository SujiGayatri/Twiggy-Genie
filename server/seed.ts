import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import mongoose from 'mongoose';
import { catalog, DishModel, RestaurantModel } from './models/catalog.js';
import { seedCatalog } from './services/import.js';
import { loadOfficialCatalog } from './services/official-catalog.js';

if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI.');
const path = process.argv[2];
const demo = path === '--demo';
const fixturePath = 'fixtures/demo-catalog.json';
const official = !path || path === '--official';
const source = official ? await loadOfficialCatalog(process.argv[3]) :
  catalog.parse(JSON.parse(await readFile(demo ? fixturePath : path, 'utf8')));
await mongoose.connect(process.env.MONGODB_URI);
try {
  await seedCatalog(source);
  const [restaurants, dishes] = await Promise.all([
    RestaurantModel.find({ _id: { $in: source.restaurants.map(row => row.id) } }).lean(),
    DishModel.find({ _id: { $in: source.dishes.map(row => row.id) } }).lean(),
  ]);
  if (restaurants.length !== source.restaurants.length || dishes.length !== source.dishes.length) {
    throw new Error('Stored ID counts differ from the source catalog.');
  }
  if (official) {
    const legacy = catalog.parse(JSON.parse(await readFile(fixturePath, 'utf8')));
    const [oldRestaurants, oldDishes] = await Promise.all([
      RestaurantModel.deleteMany({ $or: legacy.restaurants.map(row => ({ _id: row.id, 'data.name': row.name, 'data.description': row.description })) }),
      DishModel.deleteMany({ $or: legacy.dishes.map(row => ({ _id: row.id, 'data.name': row.name, 'data.restaurantId': row.restaurantId })) }),
    ]);
    console.info('Retired demo catalog rows', { restaurants: oldRestaurants.deletedCount, dishes: oldDishes.deletedCount });
  }
  const byRestaurant = new Map(restaurants.map(row => [row._id, row.data.city]));
  const cities = new Map<string, { restaurants: number; dishes: number }>();
  for (const row of restaurants) {
    const city = cities.get(row.data.city) ?? { restaurants: 0, dishes: 0 };
    city.restaurants++;
    cities.set(row.data.city, city);
  }
  for (const row of dishes) cities.get(byRestaurant.get(row.data.restaurantId)!)!.dishes++;
  console.info('Verified stored catalog', { restaurants: restaurants.length, dishes: dishes.length, cities: Object.fromEntries(cities) });
} finally {
  await mongoose.disconnect();
}
