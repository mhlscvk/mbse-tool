/** Stopping an AI answer over HTTP: the provider's stream ends, a running write finishes, no further one starts. */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => { process.env.ANTHROPIC_API_KEY = 'test-icin-uydurma'; });
vi.mock('../db.js', () => ({
  prisma: {
    aiProviderKey: { findUnique: vi.fn() }, aiUsage: { findUnique: vi.fn(), upsert: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    aiChatMessage: { create: vi.fn((x) => x) }, $transaction: vi.fn(), $queryRaw: vi.fn(), $executeRaw: vi.fn(),
  },
}));
vi.mock('../middleware/auth.js', () => ({ requireAuth: (req: { userId?: string }, _res: unknown, next: () => void) => { req.userId = 'u1'; next(); } }));
vi.mock('../ai/encryption.js', () => ({ decryptApiKey: () => 'k' }));
vi.mock('../ai/providers.js', () => ({ createProvider: vi.fn() }));
vi.mock('../ai/tools.js', () => ({ executeToolCall: vi.fn() }));

import { prisma } from '../db.js';
import { createProvider, type StreamEvent } from '../ai/providers.js';
import { executeToolCall } from '../ai/tools.js';
import router from './ai-chat.js';

let server: Server;
let url = '';
beforeAll(async () => {
  const app = express().use(express.json()).use('/ai', router);
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/ai/chat`;
});
afterAll(() => { server.close(); });
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.aiProviderKey.findUnique).mockResolvedValue({ model: 'm' } as never);
});

let signal: AbortSignal | undefined;
const provider = (stream: (signal: AbortSignal) => AsyncGenerator<StreamEvent>) => vi.mocked(createProvider).mockReturnValue({
  streamChat: vi.fn((_s, _m, s) => { signal = s; return stream(s!); }),
} as never);
const aborted = (s: AbortSignal) => new Promise<void>((r) => (s.aborted ? r() : s.addEventListener('abort', () => r())));
/** Asks, waits until the answer so far has `until` in it, then stops. */
const askAndStop = async (until: string) => {
  const stop = new AbortController();
  const res = await fetch(url, {
    method: 'POST', signal: stop.signal, headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ provider: 'anthropic', messages: [{ role: 'user', content: 'soru' }], context: { fileId: 'f1' } }),
  });
  const reader = res.body!.getReader();
  let got = '';
  while (!got.includes(until)) got += new TextDecoder().decode((await reader.read()).value);
  stop.abort();
  await reader.read().catch(() => {});
};
const saved = () => vi.mocked(prisma.aiChatMessage.create).mock.calls.map(([c]) => c.data);

describe('stopping an AI answer', () => {
  it.each([['throws', true], ['just ends', false]])('ends the provider stream (an SDK that %s) and keeps the text so far', async (_n, throws) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    provider(async function* (s) {
      yield { type: 'text_delta', text: 'yarım ' };
      await aborted(s);
      if (throws) throw new Error('Request was aborted.');
    });
    await askAndStop('yarım');
    await vi.waitFor(() => expect(saved()).toHaveLength(2));
    expect(signal!.aborted).toBe(true);
    expect(saved()[1]).toMatchObject({ role: 'assistant', text: 'yarım ' });
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('a write that is running finishes and is in the history; the next one does not start, nor a next round', async () => {
    let finish!: () => void;
    vi.mocked(executeToolCall).mockImplementation(() => new Promise((r) => { finish = () => r({ result: 'Edit applied', isError: false }); }));
    provider(async function* () {
      yield { type: 'tool_calls', calls: [{ id: '1', name: 'apply_edit', args: { n: 1 } }, { id: '2', name: 'apply_edit', args: { n: 2 } }] };
      yield { type: 'done', stopReason: 'tool_use' };
    });
    await askAndStop('tool_call');
    await vi.waitFor(() => expect(signal!.aborted).toBe(true));
    expect(saved()).toHaveLength(0); // still writing
    finish();
    await vi.waitFor(() => expect(saved()).toHaveLength(2));
    expect(executeToolCall).toHaveBeenCalledTimes(1);
    expect(saved()[1].edits).toEqual([{ name: 'apply_edit', args: { n: 1 }, result: 'Edit applied', isError: false }]);
    expect(vi.mocked(createProvider).mock.results[0].value.streamChat).toHaveBeenCalledTimes(1);
  });

  it('an answer that is not stopped is as before', async () => {
    provider(async function* () {
      yield { type: 'text_delta', text: 'tamam' };
      yield { type: 'done', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 2 } };
    });
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider: 'anthropic', messages: [{ role: 'user', content: 'soru' }] }) });
    const text = await res.text();
    expect(text).toContain('event: done');
    expect(text).not.toContain('event: error');
    await new Promise((r) => setTimeout(r, 20));
    expect(signal!.aborted).toBe(false);
  });
});
