import 'dotenv/config';
import mongoose from 'mongoose';
import { createApp } from './app.js';
import { groq } from './agent/groq.js';
import { Account } from './models/account.js';
import { Conversation } from './models/conversation.js';

const port = Number(process.env.PORT ?? 3001);
const secret = process.env.JWT_SECRET ?? '';
if (secret.length < 32) throw new Error('Set JWT_SECRET to a random value of at least 32 characters.');
if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI.');
await mongoose.connect(process.env.MONGODB_URI);
await Promise.all([Account.init(), Conversation.init()]);
const enableEval = process.env.ENABLE_EVAL_TOKEN === 'true';
const app = createApp({
  secret, mcpUrl: 'http://127.0.0.1:' + port + '/mcp', webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:5173',
  enableEval, trustProxy: process.env.TRUST_PROXY === 'true',
  complete: groq(process.env.GROQ_API_KEY ?? '', process.env.GROQ_MODEL ?? 'openai/gpt-oss-20b'),
});
const server = enableEval ? app.listen(port, '127.0.0.1') : app.listen(port);
server.once('listening', () => console.info('Twiggy Genie API listening on port ' + port));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => { void mongoose.disconnect(); }));
}
