import mongoose from 'mongoose';
import { setTimeout as pause } from 'node:timers/promises';

export async function connectDatabase(uri: string) {
  const options = { serverSelectionTimeoutMS: 8_000, connectTimeoutMS: 5_000 };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await mongoose.connect(uri, options);
      return;
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      const code = (error as { code?: number; cause?: { code?: number } } | null);
      const transient = ['MongoServerSelectionError', 'MongooseServerSelectionError', 'MongoNetworkError', 'MongoNetworkTimeoutError'].includes(name) &&
        code?.code !== 18 && code?.cause?.code !== 18;
      if (!transient || attempt === 1) {
        throw new Error(transient
          ? 'MongoDB is unreachable. Check Atlas network access, cluster status, DNS and outbound connectivity.'
          : 'MongoDB connection failed. Check the server-side URI and database credentials.');
      }
      console.warn('MongoDB connection did not complete. Retrying once.');
      await pause(1_000);
    }
  }
}

export async function databaseReady() {
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) return false;
  await mongoose.connection.db.admin().command({ ping: 1 }, { timeoutMS: 1_500 });
  return true;
}
