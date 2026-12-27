import { afterEach, describe, expect, it, vi } from 'vitest';
import { groq } from '../server/agent/groq.js';

const messages = [{ role: 'user', content: 'Check the menu.' }];
const model = 'openai/gpt-oss-20b';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Groq adapter', () => {
  it('discards a rejected streamed tool draft and retries with schema guidance', async () => {
    vi.stubEnv('GROQ_MIN_INTERVAL_MS', '0');
    const responses = vi.fn()
      .mockResolvedValueOnce(new Response(
        'data: {"choices":[{"delta":{"content":"Partial draft"}}]}\n\n' +
        'data: {"error":{"code":"tool_use_failed"}}\n\n',
      ))
      .mockResolvedValueOnce(new Response(
        'data: {"choices":[{"delta":{"content":"Menu checked."}}],"usage":{"prompt_tokens":10,"completion_tokens":4}}\n\n' +
        'data: [DONE]\n\n',
      ));
    vi.stubGlobal('fetch', responses);
    const result = await groq('test-key', model)(messages, [], new AbortController().signal);
    expect(result).toMatchObject({ text: 'Menu checked.', deltas: ['Menu checked.'], calls: [] });
    expect(JSON.parse(responses.mock.calls[1][1].body).messages[0].content).toContain('exact tool names');
    expect(responses).toHaveBeenCalledTimes(2);
  });

  it('waits for Retry-After and retries a throttled provider request', async () => {
    vi.useFakeTimers();
    vi.stubEnv('GROQ_MIN_INTERVAL_MS', '0');
    const responses = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '1' } }))
      .mockResolvedValueOnce(new Response(
        'data: {"choices":[{"delta":{"content":"Menu"}}]}\n\n' +
        'data: {"choices":[{"delta":{"content":" checked."}}],"usage":{"prompt_tokens":10,"completion_tokens":4}}\n\n' +
        'data: [DONE]\n\n',
      ));
    vi.stubGlobal('fetch', responses);
    const completion = groq('test-key', model)(messages, [], new AbortController().signal);
    await vi.advanceTimersByTimeAsync(999);
    expect(responses).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(300);
    expect(await completion).toMatchObject({
      text: 'Menu checked.', deltas: ['Menu', ' checked.'], usage: { prompt_tokens: 10, completion_tokens: 4 },
    });
    expect(responses).toHaveBeenCalledTimes(2);
  });

  it('surfaces a throttle without retrying beyond the turn wait budget', async () => {
    vi.stubEnv('GROQ_MIN_INTERVAL_MS', '0');
    const responses = vi.fn().mockResolvedValue(new Response(null, { status: 429, headers: { 'Retry-After': '90' } }));
    vi.stubGlobal('fetch', responses);
    await expect(groq('test-key', model)(messages, [], new AbortController().signal))
      .rejects.toMatchObject({ status: 429, code: 'GROQ_RATE_LIMIT' });
    expect(responses).toHaveBeenCalledTimes(1);
  });
});
