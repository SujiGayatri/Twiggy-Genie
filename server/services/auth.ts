import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { z } from 'zod';
import { Account, type Profile } from '../models/account.js';
import { credentials, evaluation, normalizeAllergens } from '../validators/input.js';
import { fail } from '../errors.js';

const defaultProfile: Profile = { address: '', city: '', location: null, diet: 'nonveg', allergens: [], budget: 500 };
export const jwtIssuer = 'twiggy-genie';
export function tokenFor(userId: string, secret: string, evaluation = false) {
  return jwt.sign({ sub: userId }, secret, { algorithm: 'HS256', issuer: jwtIssuer, expiresIn: evaluation ? '2h' : '1d' });
}
export async function signup(input: z.infer<typeof credentials>, secret: string) {
  try {
    const user = await Account.create({
      _id: randomUUID(), email: input.email, passwordHash: await bcrypt.hash(input.password, 12), profile: defaultProfile,
    });
    return { token: tokenFor(user._id, secret), profile: user.profile };
  } catch (error) {
    if ((error as { code?: number }).code === 11000) fail(409, 'EMAIL_EXISTS', 'An account already uses this email.');
    throw error;
  }
}
const dummyHash = bcrypt.hashSync('unused-login-placeholder', 12);
export async function login(input: z.infer<typeof credentials>, secret: string) {
  const user = await Account.findOne({ email: input.email }).lean();
  const valid = await bcrypt.compare(input.password, user?.passwordHash ?? dummyHash);
  if (!valid || !user) fail(401, 'BAD_CREDENTIALS', 'Invalid email or password.');
  return { token: tokenFor(user._id, secret), profile: user.profile };
}
export async function evaluationToken(input: z.infer<typeof evaluation>, secret: string) {
  const user = await Account.create({
    _id: randomUUID(), profile: { ...defaultProfile, ...input, allergens: normalizeAllergens(input.allergens) },
  });
  return { token: tokenFor(user._id, secret, true) };
}
