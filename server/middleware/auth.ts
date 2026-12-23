import jwt from 'jsonwebtoken';
import type { RequestHandler } from 'express';
import { fail } from '../errors.js';
import { jwtIssuer } from '../services/auth.js';

export function authenticate(secret: string): RequestHandler {
  return (req, res, next) => {
    const token = /^Bearer ([^\s]+)$/i.exec(req.get('Authorization') ?? '')?.[1];
    if (!token) fail(401, 'UNAUTHORIZED', 'A bearer token is required.');
    let userId: string | undefined;
    try {
      const payload = jwt.verify(token, secret, { algorithms: ['HS256'], issuer: jwtIssuer });
      if (typeof payload !== 'string') userId = payload.sub;
    } catch {
      fail(401, 'UNAUTHORIZED', 'Your session is invalid or expired.');
    }
    if (!userId) fail(401, 'UNAUTHORIZED', 'Your session is invalid.');
    res.locals.userId = userId;
    res.locals.token = token;
    next();
  };
}
