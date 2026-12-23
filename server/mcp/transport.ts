import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { RequestHandler } from 'express';
import { makeServer } from './tools.js';

export const serveMcp: RequestHandler = async (req, res) => {
  if (req.method !== 'POST') {
    res.set('Allow', 'POST').status(405).json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Method not allowed in stateless mode' } });
    return;
  }
  const server = makeServer(res.locals.userId);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.once('close', () => { void server.close().catch(() => undefined); });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
};

export async function connectMcp(url: string, token: string) {
  const client = new Client({ name: 'twiggy-genie-agent', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: 'Bearer ' + token } },
  });
  try {
    await client.connect(transport, { timeout: 10_000 });
    return client;
  } catch (error) {
    await client.close().catch(() => undefined);
    throw error;
  }
}
