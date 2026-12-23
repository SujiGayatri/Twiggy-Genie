import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import mongoose from 'mongoose';
import { seedCatalog } from './services/import.js';

if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI.');
const path = process.argv[2] ?? 'fixtures/demo-catalog.json';
const source: unknown = JSON.parse(await readFile(path, 'utf8'));
await mongoose.connect(process.env.MONGODB_URI);
try {
  console.info('Upserted catalog rows', await seedCatalog(source));
} finally {
  await mongoose.disconnect();
}
