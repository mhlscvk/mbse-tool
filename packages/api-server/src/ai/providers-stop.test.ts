import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProvider } from './providers.js';

afterEach(() => vi.unstubAllGlobals());

/** A provider that sends one piece of text and then keeps the connection open. */
const pieces: Record<string, string> = {
  anthropic: `event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } })}\n\nevent: content_block_start\ndata: ${JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })}\n\nevent: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ilk' } })}\n\n`,
  openai: `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'ilk' } }] })}\n\n`,
  gemini: `data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'ilk' }] } }] })}\r\n\r\n`,
};

describe('stop reaches the provider', () => {
  it.each(Object.keys(pieces))('%s: the request is aborted and no further event comes', async (name) => {
    let request: AbortSignal | null | undefined;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      request = init.signal;
      return new Response(new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode(pieces[name]));
          request?.addEventListener('abort', () => c.error(new DOMException('This operation was aborted', 'AbortError')));
        },
      }), { headers: { 'content-type': 'text/event-stream' } });
    }));
    const stop = new AbortController();
    const stream = createProvider(name, 'uydurma').streamChat('', [{ role: 'user', content: 'x' }], stop.signal);
    expect((await stream.next()).value).toEqual({ type: 'text_delta', text: 'ilk' });
    const rest = stream.next().then((e) => e.value, () => undefined);
    stop.abort();
    expect(await rest).toBeUndefined();
    expect(request!.aborted).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
