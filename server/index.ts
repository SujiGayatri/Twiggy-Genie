import 'dotenv/config';
import mongoose from 'mongoose';
import { createApp } from './app.js';
import { groq } from './agent/groq.js';
import { Account } from './models/account.js';
import { Conversation } from './models/conversation.js';
import { connectDatabase, databaseReady } from './startup.js';

const port = Number(process.env.PORT ?? 3001);
const secret = process.env.JWT_SECRET ?? '';
const enableEval = process.env.ENABLE_EVAL_TOKEN === 'true';
const production = process.env.NODE_ENV === 'production';
const webOrigin = process.env.WEB_ORIGIN ?? (production ? '' : 'http://localhost:5173');
const groqKey = process.env.GROQ_API_KEY ?? '';
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port.');
if (secret.length < 32) throw new Error('Set JWT_SECRET to a random value of at least 32 characters.');
if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI.');
if (production) {
  const origin = URL.canParse(webOrigin) ? new URL(webOrigin) : null;
  if (!origin || origin.origin !== webOrigin || origin.protocol !== 'https:' ||
      /^(?:localhost\.?|127\.|0\.|\[)/i.test(origin.hostname)) {
    throw new Error('WEB_ORIGIN must be the exact public HTTPS frontend origin.');
  }
  if (!groqKey) throw new Error('Set GROQ_API_KEY on the server.');
  if (enableEval) throw new Error('ENABLE_EVAL_TOKEN requires a nonproduction loopback instance.');
}
await connectDatabase(process.env.MONGODB_URI);
try {
  await Promise.all([Account.init(), Conversation.init()]);
} catch {
  await mongoose.disconnect().catch(() => undefined);
  throw new Error('MongoDB index initialization failed. Check the database user permissions.');
}
const app = createApp({
  secret, mcpUrl: 'http://127.0.0.1:' + port + '/mcp', webOrigin, isReady: databaseReady,
  enableEval, trustProxy: process.env.TRUST_PROXY === 'true',
  complete: groq(groqKey, process.env.GROQ_MODEL ?? 'openai/gpt-oss-20b'),
});
const server = enableEval ? app.listen(port, '127.0.0.1') : production ? app.listen(port, '0.0.0.0') : app.listen(port);
server.once('listening', () => console.info('Twiggy Genie API listening on port ' + port));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => { void mongoose.disconnect(); }));
}
