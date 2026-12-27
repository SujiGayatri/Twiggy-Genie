import type { RequestHandler } from 'express';
import type { Complete } from '../agent/groq.js';
import { runTurn, turn } from '../agent/genie.js';
import { AppError } from '../errors.js';
import { currentCartBudget, loadAccount, resetEmptyOrderBudget } from '../services/commerce.js';

export function chat(complete: Complete, mcpUrl: string): RequestHandler {
  return async (req, res) => {
    const input = turn.parse(req.body);
    const account = await resetEmptyOrderBudget(await loadAccount(res.locals.userId), input.conversationId);
    const { city, diet, allergens, location } = account.profile;
    const disconnected = new AbortController();
    const signal = AbortSignal.any([disconnected.signal, AbortSignal.timeout(100_000)]);
    res.once('close', () => disconnected.abort());
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    const send = (event: string, data: unknown) => {
      if (!res.destroyed && !res.writableEnded) res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n');
    };
    const heartbeat = setInterval(() => { if (!res.destroyed) res.write(': heartbeat\n\n'); }, 12_000);
    try {
      await runTurn(res.locals.userId, res.locals.token, mcpUrl, input, complete, send, signal, {
        city, budget: currentCartBudget(account) / 100, diet, allergens, hasCoordinates: location !== null,
      });
      if (signal.aborted) send('error', { message: 'The turn timed out. Check your cart or Orders before retrying.' });
    } catch (error) {
      send('error', { message: error instanceof AppError ? error.message : 'The conversation could not be saved. Check your cart or Orders before retrying.' });
    } finally {
      clearInterval(heartbeat);
      send('done', {});
      res.end();
    }
  };
}
