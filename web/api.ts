const base = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');

async function request(path: string, token?: string, method = 'GET', body?: unknown, signal?: AbortSignal) {
  const response = await fetch(base + '/api' + path, {
    method, signal,
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message ?? 'The server could not complete your request.');
  }
  return response;
}

export async function api<T>(path: string, token?: string, method?: string, body?: unknown): Promise<T> {
  return (await request(path, token, method, body)).json();
}

export async function chatStream(token: string, body: unknown, update: (event: string, value: unknown) => void, signal: AbortSignal) {
  const response = await request('/chat', token, 'POST', body, signal);
  const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
  if (!reader) throw new Error('Streaming is unavailable in this browser.');
  let buffer = '';
  let completed = false;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += chunk.value;
      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const event = /^event: (.+)$/m.exec(frame)?.[1];
        const data = /^data: (.+)$/m.exec(frame)?.[1];
        if (event && data) {
          update(event, JSON.parse(data));
          if (event === 'done') completed = true;
        }
        boundary = buffer.indexOf('\n\n');
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (!completed) throw new Error('The connection ended early. Check your cart or Orders before retrying.');
}
