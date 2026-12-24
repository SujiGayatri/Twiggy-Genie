import mongoose from 'mongoose';
import { afterEach, expect, it, vi } from 'vitest';
import { connectDatabase } from '../server/startup.js';

vi.mock('node:timers/promises', () => ({
  setTimeout: vi.fn().mockResolvedValue(undefined),
}));

const uri = 'mongodb://127.0.0.1:27017/startup_test';
afterEach(() => vi.restoreAllMocks());

it('retries a transient selection timeout once with bounded connection options', async () => {
  const failure = new Error('private driver diagnostic');
  failure.name = 'MongooseServerSelectionError';
  const connect = vi.spyOn(mongoose, 'connect').mockRejectedValueOnce(failure).mockResolvedValueOnce(mongoose);
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  await connectDatabase(uri);
  expect(connect).toHaveBeenCalledTimes(2);
  expect(connect).toHaveBeenLastCalledWith(uri, { serverSelectionTimeoutMS: 8000, connectTimeoutMS: 5000 });
  expect(warning).toHaveBeenCalledTimes(1);
  expect(warning).toHaveBeenCalledWith('MongoDB connection did not complete. Retrying once.');
});

it('fails fast on MongoDB authentication errors and strips driver details', async () => {
  const failure = Object.assign(new Error('private driver diagnostic'), { code: 18 });
  failure.name = 'MongoServerError';
  const connect = vi.spyOn(mongoose, 'connect').mockRejectedValue(failure);
  await expect(connectDatabase(uri)).rejects.toThrow(/^MongoDB connection failed\. Check the server-side URI and database credentials\.$/);
  expect(connect).toHaveBeenCalledTimes(1);
});
