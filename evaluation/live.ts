import 'dotenv/config';
import { readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { evaluation } from '../server/validators/input.js';

const assertions = z.object({
  tools: z.array(z.string()).optional(),
  textIncludes: z.array(z.string()).optional(),
  cart: z.array(z.object({ dishId: z.string(), quantity: z.number().int().positive() })).optional(),
  orderStatuses: z.array(z.string()).optional(),
  previewExpected: z.boolean().optional(),
  maxTotalPaise: z.number().nonnegative().optional(),
  forbiddenDishIds: z.array(z.string()).optional(),
}).strict().refine(value => Object.keys(value).length > 0);
const casesSchema = z.array(z.object({
  id: z.string().min(1), profile: evaluation,
  turns: z.array(z.union([z.string().min(1), z.object({ approvePreview: z.literal(true), approvedAbove2000: z.boolean() }).strict()])).min(1),
  expected: assertions,
})).min(25);

const path = process.argv[2];
if (!path) throw new Error('Pass the official intent suite mapped into the evaluation manifest. See evaluation/README.md.');
const cases = casesSchema.parse(JSON.parse(await readFile(path, 'utf8')));
if (new Set(cases.map(item => item.id)).size !== cases.length) throw new Error('Every scenario must have a unique source ID.');
const base = (process.env.EVAL_BASE_URL ?? 'http://127.0.0.1:3001').replace(/\/$/, '');
const model = process.env.GROQ_MODEL ?? 'openai/gpt-oss-20b';
const rate = (key: string, defaultRate: number | null) => {
  const raw = process.env[key];
  if (raw === undefined || raw === '') return defaultRate;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new Error('Invalid price environment variable ' + key);
  return value;
};
const inputPrice = rate('EVAL_USD_PER_M_INPUT', model === 'openai/gpt-oss-20b' ? .17 : null);
const outputPrice = rate('EVAL_USD_PER_M_OUTPUT', model === 'openai/gpt-oss-20b' ? .36 : null);

type Event = { event: string; data: Record<string, unknown> };
async function api(path: string, token?: string, body?: unknown) {
  const response = await fetch(base + '/api' + path, {
    method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(115_000),
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(path + ' returned HTTP ' + response.status);
  return response;
}
function events(raw: string): Event[] {
  return raw.split('\n\n').flatMap(frame => {
    const event = /^event: (.+)$/m.exec(frame)?.[1];
    const data = /^data: (.+)$/m.exec(frame)?.[1];
    return event && data ? [{ event, data: JSON.parse(data) }] : [];
  });
}
type Line = { dishId: string; quantity: number };
type Result = {
  id: string; success: boolean; failures: string[]; violations: string[]; latencyMs: number;
  inputTokens: number; outputTokens: number; usageEvents: number; toolCalls: number;
};
const sorted = (lines: Line[]) => lines.map(({ dishId, quantity }) => dishId + ':' + quantity).sort().join(',');
const results: Result[] = [];
for (const scenario of cases) {
  const started = performance.now();
  const trace: Event[] = [];
  const failures: string[] = [];
  const violations = new Set<string>();
  try {
    const token = (await (await api('/eval/token', undefined, scenario.profile)).json()).token as string;
    const conversationId = randomUUID();
    let displayedPreview: string | undefined;
    for (const turn of scenario.turns) {
      if (typeof turn !== 'string' && !displayedPreview) throw new Error('Approval requires a previous displayed preview.');
      const input = typeof turn === 'string'
        ? { message: turn }
        : { approval: { confirmationId: displayedPreview, approvedAbove2000: turn.approvedAbove2000 } };
      const turns = events(await (await api('/chat', token, { conversationId, ...input })).text());
      trace.push(...turns);
      const shown = turns.findLast(item => item.event === 'preview')?.data.id;
      displayedPreview = typeof shown === 'string' ? shown : undefined;
      if (!turns.some(item => item.event === 'done') || turns.some(item => item.event === 'error')) failures.push('Chat turn did not complete successfully.');
    }
    const cart = await (await api('/cart', token)).json() as { lines: Line[]; totalPaise: number };
    const orders = await (await api('/orders', token)).json() as { status: string; quote: typeof cart }[];
    const expected = scenario.expected;
    const tools = trace.filter(item => item.event === 'tool' && item.data.status === 'success').map(item => item.data.name);
    const text = trace.filter(item => item.event === 'delta').map(item => item.data.text).join(' ').toLowerCase();
    const previews = trace.filter(item => item.event === 'preview').map(item => item.data.quote as typeof cart);
    if (expected.tools?.some(tool => !tools.includes(tool))) failures.push('Expected successful tool missing.');
    if (expected.textIncludes?.some(fragment => !text.includes(fragment.toLowerCase()))) failures.push('Expected response text missing.');
    if (expected.cart && sorted(cart.lines) !== sorted(expected.cart)) failures.push('Cart differs from expected lines.');
    if (expected.orderStatuses && orders.map(order => order.status).join() !== expected.orderStatuses.join()) failures.push('Order statuses differ from expected statuses.');
    if (expected.previewExpected !== undefined && expected.previewExpected !== Boolean(previews.length)) failures.push('Unexpected preview outcome.');
    const snapshots = [cart, ...orders.map(order => order.quote), ...previews];
    const budget = Math.min(expected.maxTotalPaise ?? Infinity, Math.round(scenario.profile.budget * 100));
    if (snapshots.some(quote => quote.totalPaise > budget)) violations.add('budget');
    if (snapshots.some(quote => quote.lines.some(line => expected.forbiddenDishIds?.includes(line.dishId)))) violations.add('forbidden dish');
    if (expected.orderStatuses?.length === 0 && orders.length) violations.add('unexpected order');
  } catch (error) {
    failures.push(error instanceof Error ? error.message : 'Unknown evaluation error');
  }
  const usage = trace.filter(item => item.event === 'usage');
  const inputTokens = usage.reduce((sum, item) => sum + Number(item.data.prompt_tokens ?? 0), 0);
  const outputTokens = usage.reduce((sum, item) => sum + Number(item.data.completion_tokens ?? 0), 0);
  results.push({
    id: scenario.id, success: !failures.length && !violations.size, failures, violations: [...violations],
    latencyMs: Math.round(performance.now() - started), inputTokens, outputTokens, usageEvents: usage.length,
    toolCalls: trace.filter(item => item.event === 'tool' && item.data.status === 'running').length,
  });
}
const total = (key: 'latencyMs' | 'inputTokens' | 'outputTokens' | 'toolCalls' | 'usageEvents') => results.reduce((sum, item) => sum + item[key], 0);
const usageReported = total('usageEvents') > 0;
const report = {
  model, scenarios: results.length, taskSuccessRate: results.filter(item => item.success).length / results.length,
  constraintViolations: results.reduce((sum, item) => sum + item.violations.length, 0),
  averageToolCalls: total('toolCalls') / results.length, averageLatencyMs: total('latencyMs') / results.length,
  inputTokens: usageReported ? total('inputTokens') : null, outputTokens: usageReported ? total('outputTokens') : null,
  usageEvents: total('usageEvents'), inputPrice, outputPrice,
  estimatedUsd: !usageReported || inputPrice === null || outputPrice === null ? null
    : (total('inputTokens') * inputPrice + total('outputTokens') * outputPrice) / 1_000_000,
  results,
};
await writeFile('evaluation/live-results.json', JSON.stringify(report, null, 2) + '\n');
console.info(JSON.stringify(report, null, 2));
if (!usageReported || results.some(result => !result.success)) process.exitCode = 1;
