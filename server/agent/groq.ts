import type { ChatMessage } from '../models/conversation.js';

export type Tool = { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } };
export type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
export type Completion = {
  text: string;
  calls: ToolCall[];
  deltas?: string[];
  usage?: { prompt_tokens: number; completion_tokens: number };
};
export type Complete = (messages: ChatMessage[], tools: Tool[], signal: AbortSignal) => Promise<Completion>;

function pause(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, 750);
    signal.addEventListener('abort', abort, { once: true });
  });
}

type Chunk = {
  choices?: { delta?: { content?: string; tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[] } }[];
  usage?: Completion['usage'];
  x_groq?: { usage?: Completion['usage'] };
};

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
    if (done) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  if (!done) throw new Error('Incomplete provider response');
  return { text: deltas.join(''), deltas, calls: calls.filter(Boolean), usage };
}
export function groq(key: string, model: string): Complete {
  return async (messages, tools, signal) => {
    if (!key) throw new Error('Provider missing');
    for (let attempt = 0; attempt < 2; attempt++) {
      signal.throwIfAborted();
      const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages, tools, tool_choice: 'auto', parallel_tool_calls: false, max_completion_tokens: 1200,
          ...(model.startsWith('openai/gpt-oss-') ? { reasoning_effort: 'low' } : {}),
          stream: true, stream_options: { include_usage: true } }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      });
      if (attempt === 0 && (response.status === 429 || response.status >= 500)) {
        await response.body?.cancel();
        await pause(signal);
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error('Provider request failed');
      }
      return readCompletion(response);
    }
    throw new Error('Provider request failed');
  };
}
