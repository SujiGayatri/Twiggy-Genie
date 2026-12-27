import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { AppOptions } from '../app.js';
import { chat } from '../controllers/chat.js';
import { authenticate } from '../middleware/auth.js';
import { evaluationToken, login, signup } from '../services/auth.js';
import { findMenu } from '../services/catalog.js';
import { cancelOrder, clearCart, describeOrder, editCart, loadAccount, placeOrder, previewOrder, quote, resetEmptyOrderBudget, setOrderBudget, trackOrder, updateProfile } from '../services/commerce.js';
import { checkout, credentials, edit, evaluation, id, preview, profile, search } from '../validators/input.js';

export function api(options: AppOptions) {
  const router = Router();
  const authLimit = rateLimit({ windowMs: 60_000, limit: 15, standardHeaders: 'draft-8', legacyHeaders: false });
  router.post('/signup', authLimit, async (req, res) => res.status(201).json(await signup(credentials.parse(req.body), options.secret)));
  router.post('/login', authLimit, async (req, res) => res.json(await login(credentials.parse(req.body), options.secret)));
  if (options.enableEval) {
    router.post('/eval/token', rateLimit({ windowMs: 60_000, limit: 60 }), async (req, res) => {
      res.set('Cache-Control', 'no-store').json(await evaluationToken(evaluation.parse(req.body), options.secret));
    });
  }
  router.use(authenticate(options.secret));
  router.get('/profile', async (_req, res) => res.json((await loadAccount(res.locals.userId)).profile));
  router.put('/profile', async (req, res) => res.json(await updateProfile(await loadAccount(res.locals.userId), profile.parse(req.body))));
  router.post('/search', async (req, res) => res.json({ items: await findMenu(await loadAccount(res.locals.userId), search.parse(req.body)) }));
  router.get('/restaurants/:id/menu', async (req, res) => res.json({ items: await findMenu(await loadAccount(res.locals.userId), {}, id.parse(req.params.id)) }));
  router.get('/cart', async (_req, res) => {
    const account = await loadAccount(res.locals.userId);
    res.json(await quote(account, account.cart, undefined, false));
  });
  router.post('/cart', async (req, res) => res.json(await editCart(await loadAccount(res.locals.userId), edit.parse(req.body))));
  router.put('/cart/budget', async (req, res) => {
    const { limitPaise, conversationId } = z.object({ limitPaise: z.number().int().min(1).max(100_000_000), conversationId: z.string().uuid() }).strict().parse(req.body);
    res.json(await setOrderBudget(await loadAccount(res.locals.userId), limitPaise, conversationId));
  });
  router.delete('/cart/budget', async (_req, res) => {
    const account = await resetEmptyOrderBudget(await loadAccount(res.locals.userId));
    res.json(await quote(account, account.cart, undefined, false));
  });
  router.delete('/cart', async (_req, res) => res.json(await clearCart(await loadAccount(res.locals.userId))));
  router.post('/orders/preview', async (req, res) => res.json(await previewOrder(await loadAccount(res.locals.userId), preview.parse(req.body ?? {}))));
  router.post('/orders', async (req, res) => res.status(201).json(await placeOrder(await loadAccount(res.locals.userId), checkout.parse(req.body))));
  router.get('/orders', async (_req, res) => res.json((await loadAccount(res.locals.userId)).orders.map(order => describeOrder(order)).reverse()));
  router.get('/orders/:id', async (req, res) => res.json(trackOrder(await loadAccount(res.locals.userId), id.parse(req.params.id))));
  router.post('/orders/:id/cancel', async (req, res) => res.json(await cancelOrder(await loadAccount(res.locals.userId), id.parse(req.params.id))));
  router.post('/chat', rateLimit({ windowMs: 60_000, limit: 90, keyGenerator: (_req, res) => res.locals.userId as string }), chat(options.complete, options.mcpUrl));
  router.use((_req, res) => res.status(404).json({ code: 'NOT_FOUND', message: 'Endpoint not found.' }));
  return router;
}
