import express from 'express';
import cors from 'cors';
import type { Complete } from './agent/groq.js';
import { authenticate } from './middleware/auth.js';
import { errors } from './middleware/errors.js';
import { serveMcp } from './mcp/transport.js';
import { api } from './routes/api.js';

export type AppOptions = {
  secret: string; mcpUrl: string; complete: Complete; webOrigin: string;
  enableEval: boolean; trustProxy?: boolean;
};
export function createApp(options: AppOptions) {
  const app = express();
  app.disable('x-powered-by');
  if (options.trustProxy) app.set('trust proxy', 1);
  app.use(cors({ origin: options.webOrigin, allowedHeaders: ['Authorization', 'Content-Type'] }));
  app.use(express.json({ limit: '32kb' }));
  app.get('/health', (_req, res) => res.json({ status: 'ok' }));
  app.all('/mcp', authenticate(options.secret), (req, res, next) => {
    const origin = req.get('Origin');
    if (origin && origin !== options.webOrigin) {
      res.status(403).json({ code: 'ORIGIN_DENIED', message: 'This origin is not allowed.' });
      return;
    }
    next();
  }, serveMcp);
  app.use('/api', api(options));
  app.use(errors);
  return app;
}
