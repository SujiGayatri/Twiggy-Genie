import type { ChatMessage } from '../models/conversation.js';
import { setTimeout as sleep } from 'node:timers/promises';
import { AppError } from '../errors.js';

export type Tool = { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } };
export type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
export type Completion = {
  text: string;
  calls: ToolCall[];
  deltas?: string[];
  usage?: { prompt_tokens: number; completion_tokens: number };
};
export type Complete = (messages: ChatMessage[], tools: Tool[], signal: AbortSignal,
  options?: { requiredTool?: string }) => Promise<Completion>;

function retryDelay(headers: Headers) {
  const value = headers.get('retry-after');
  if (!value) return 1500;
  const seconds = Number(value);
  return Number.isFinite(seconds) ? Math.max(0, seconds * 1000) : Math.max(0, Date.parse(value) - Date.now()) || 1500;
}

type Chunk = {
  choices?: { delta?: { content?: string; tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[] } }[];
  usage?: Completion['usage'];
  x_groq?: { usage?: Completion['usage'] };
  error?: { code?: string };
};

class InvalidProviderTool extends Error {}
const repairPrompt = 'The provider rejected the previous draft tool call. Use exact tool names, field names, types, and enum values from the provided schemas. Omit optional fields you cannot express in that schema.';

async function readCompletion(response: Response): Promise<Completion> {
  if (!response.body) throw new Error('Empty provider response');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const calls: ToolCall[] = [];
  const deltas: string[] = [];
  let usage: Completion['usage'];
  let buffer = '';
  let done = false;
  try {
    while (!done) {
      const result = await reader.read();
      if (result.done) break;
      buffer += result.value;
      let boundary = buffer.indexOf('\n');
      while (boundary !== -1) {
        const line = buffer.slice(0, boundary).trim();
        buffer = buffer.slice(boundary + 1);
        boundary = buffer.indexOf('\n');
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') {
          done = true;
          break;
        }
        const chunk = JSON.parse(data) as Chunk;
        if (chunk.error?.code === 'tool_use_failed') throw new InvalidProviderTool();
        if (chunk.error) throw new Error('Provider stream failed');
        usage = chunk.usage ?? chunk.x_groq?.usage ?? usage;
        const delta = chunk.choices?.[0]?.delta;
        if (delta?.content) deltas.push(delta.content);
        for (const part of delta?.tool_calls ?? []) {
          const call = calls[part.index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } };
          call.id += part.id ?? '';
          call.function.name += part.function?.name ?? '';
          call.function.arguments += part.function?.arguments ?? '';
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  if (!done) throw new Error('Incomplete provider response');
  return { text: deltas.join(''), deltas, calls: calls.filter(Boolean), usage };
}
export function groq(key: string, model: string): Complete {
  let availableAt = 0;
  const configuredInterval = Number(process.env.GROQ_MIN_INTERVAL_MS ?? 0);
  const minimumInterval = Number.isFinite(configuredInterval) ? Math.max(0, configuredInterval) : 0;
  return async (messages, tools, signal, options) => {
    if (!key) throw new AppError(503, 'GROQ_UNCONFIGURED', 'Live chat needs a Groq API key.');
    let retryTool = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      signal.throwIfAborted();
      const now = Date.now();
      const reserved = Math.max(availableAt, now);
      if (reserved - now > 45_000) {
        throw new AppError(429, 'GROQ_RATE_LIMIT', 'Genie has reached the AI provider limit. Wait a minute and try again.');
      }
      availableAt = reserved + minimumInterval;
      if (reserved > now) await sleep(reserved - now, undefined, { signal });
      const requestMessages = retryTool ? messages[0]?.role === 'system'
        ? [{ ...messages[0], content: messages[0].content + '\n' + repairPrompt }, ...messages.slice(1)]
        : [{ role: 'system', content: repairPrompt }, ...messages] : messages;
      const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages: requestMessages, tools,
          tool_choice: options?.requiredTool ? { type: 'function', function: { name: options.requiredTool } } : 'auto',
          parallel_tool_calls: false, max_completion_tokens: 1200,
          ...(model.startsWith('openai/gpt-oss-') ? { reasoning_effort: 'low' } : {}),
          temperature: .2,
          stream: true, stream_options: { include_usage: true } }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      }).catch(error => {
        signal.throwIfAborted();
        if (attempt === 0) return null;
        throw error;
      });
      if (!response) {
        await sleep(1500, undefined, { signal });
        continue;
      }
      const remaining = Number(response.headers.get('x-ratelimit-remaining-tokens') ?? Infinity);
      if (minimumInterval > 0 && remaining < 2600) {
        const reset = response.headers.get('x-ratelimit-reset-tokens') ?? '';
        const parts = /^(?:(\d+)m)?([\d.]+)s$/.exec(reset);
        const wait = parts ? (Number(parts[1] ?? 0) * 60 + Number(parts[2])) * 1000 : 12_000;
        availableAt = Math.max(availableAt, Date.now() + Math.min(45_000, wait) + 250);
      }
      if (attempt === 0 && (response.status === 429 || response.status >= 500)) {
        await response.body?.cancel();
        const delay = retryDelay(response.headers);
        if (response.status === 429) availableAt = Math.max(availableAt, Date.now() + delay + 250);
        if (delay <= 30_000) {
          await sleep(delay + 250, undefined, { signal });
          continue;
        }
      }
      if (!response.ok) {
        if (response.status === 400) {
          const rejection = await response.json().catch(() => null);
          if (rejection?.error?.code === 'tool_use_failed' && attempt === 0) {
            retryTool = true;
            continue;
          }
        }
        await response.body?.cancel().catch(() => undefined);
        if (response.status === 429) {
          throw new AppError(429, 'GROQ_RATE_LIMIT', 'Genie has reached the AI provider limit. Wait a minute and try again.');
        }
        throw new Error('Provider request failed');
      }
      try {
        return await readCompletion(response);
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof InvalidProviderTool) {
          if (attempt === 0) {
            retryTool = true;
            continue;
          }
          throw new AppError(502, 'GROQ_TOOL_OUTPUT', 'The AI provider could not complete a valid tool request. Please rephrase and try again.');
        }
        throw error;
      }
    }
    throw new Error('Provider request failed');
  };
}
