import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  DiagramClient,
  WS_OPEN_TIMEOUT_MS,
  HTTP_DEBOUNCE_MS,
  HTTP_RETRY_MIN_MS,
} from './diagram-client.js';

/** Minimal WebSocket stand-in: tests decide whether it opens or fails. */
class FakeWebSocket {
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  constructor(public url: string) { FakeWebSocket.instances.push(this); }
  send(data: string) { this.sent.push(data); }
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
  fail() { this.readyState = 3; this.onerror?.(); this.onclose?.(); }
}

const MODEL = { kind: 'model', model: { type: 'graph', id: 'root', children: [] }, diagnostics: [] };
// A plain object, not a Response: reading a real body stream is not driven by fake timers.
const json = (body: unknown, status = 200) => ({ status, json: async () => body }) as unknown as Response;

let fetchMock: ReturnType<typeof vi.fn>;
let client: DiagramClient;
const latestWs = () => FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
const sentBodies = () => fetchMock.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string));

/** Run timers due now and the promise chains they start. */
async function settle() {
  for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(1);
}

/** Let the WebSocket fail twice so the client switches to HTTPS. */
async function failWebSocketTwice() {
  latestWs().fail();
  await vi.advanceTimersByTimeAsync(2000); // reconnect delay
  latestWs().fail();
}

beforeEach(() => {
  sessionStorage.clear();
  vi.useFakeTimers();
  FakeWebSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  fetchMock = vi.fn(async () => json(MODEL));
  client = new DiagramClient('wss://test/diagram', '/api/diagram/render', fetchMock as never);
});

afterEach(() => {
  client.disconnect();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('DiagramClient: WebSocket', () => {
  it('sends over the WebSocket when it opens, and never uses HTTPS', async () => {
    const onModel = vi.fn();
    client.onModel(onModel);
    client.connect();
    client.sendText('file://a', 'part def A;');
    latestWs().open();
    expect(JSON.parse(latestWs().sent[0])).toMatchObject({ kind: 'parse', uri: 'file://a' });
    latestWs().onmessage?.({ data: JSON.stringify(MODEL) });
    expect(onModel).toHaveBeenCalledTimes(1);
    expect(client.getTransport()).toBe('websocket');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps reconnecting over WebSocket after a connection that had opened drops', async () => {
    client.connect();
    latestWs().open();
    latestWs().fail();
    await vi.advanceTimersByTimeAsync(2000);
    latestWs().fail();
    await vi.advanceTimersByTimeAsync(4000);
    expect(client.getTransport()).toBe('websocket');
    expect(FakeWebSocket.instances.length).toBe(3);
  });
});

describe('DiagramClient: HTTPS fallback', () => {
  it('switches to HTTPS after two WebSocket attempts that never open, and sends the pending text', async () => {
    const onModel = vi.fn();
    client.onModel(onModel);
    client.connect();
    client.sendText('file://a', 'part def A;', 'general', false);
    await failWebSocketTwice();
    expect(client.getTransport()).toBe('http');
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/diagram/render');
    expect(sentBodies()[0]).toMatchObject({ kind: 'parse', uri: 'file://a', content: 'part def A;', viewType: 'general' });
    expect(onModel).toHaveBeenCalledTimes(1);
  });

  it('switches to HTTPS as soon as a WebSocket hangs without opening, and remembers it for the tab', async () => {
    client.connect();
    await vi.advanceTimersByTimeAsync(WS_OPEN_TIMEOUT_MS);
    expect(client.getTransport()).toBe('http');
    expect(FakeWebSocket.instances.length).toBe(1);
    expect(new DiagramClient('ws://test/diagram').getTransport()).toBe('http');
  });

  it('debounces edits and sends only the latest text', async () => {
    client.connect();
    await failWebSocketTwice();
    client.sendText('file://a', 'v1');
    client.sendText('file://a', 'v2');
    client.sendText('file://a', 'v3');
    await vi.advanceTimersByTimeAsync(HTTP_DEBOUNCE_MS);
    expect(sentBodies().map((b) => b.content)).toEqual(['v3']);
  });

  it('keeps one request in flight and sends the newest edit after it returns', async () => {
    let release!: () => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((r) => { release = () => r(json(MODEL)); }));
    client.connect();
    await failWebSocketTwice();
    client.sendText('file://a', 'v1');
    await vi.advanceTimersByTimeAsync(HTTP_DEBOUNCE_MS);
    client.sendText('file://a', 'v2');
    client.sendText('file://a', 'v3');
    await vi.advanceTimersByTimeAsync(HTTP_DEBOUNCE_MS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(sentBodies().map((b) => b.content)).toEqual(['v1', 'v3']);
  });

  it('sends the sibling files once per context, and again when the server lost them', async () => {
    fetchMock
      .mockResolvedValueOnce(json(MODEL))
      .mockResolvedValueOnce(json({ kind: 'context-missing' }))
      .mockImplementation(async () => json(MODEL));
    client.connect();
    await failWebSocketTwice();
    client.setContext([{ name: 'Core.sysml', content: 'package Core;' }]);
    client.sendText('file://a', 'v1');
    await vi.advanceTimersByTimeAsync(HTTP_DEBOUNCE_MS);
    client.sendText('file://a', 'v2');
    await vi.advanceTimersByTimeAsync(HTTP_DEBOUNCE_MS);
    await settle(); // the resend goes out at once
    const [first, second, third] = sentBodies();
    expect(first.files).toHaveLength(1);
    expect(second.files).toBeUndefined();
    expect(second.contextId).toBe(first.contextId);
    // context-missing → the same text again, with the files
    expect(third).toMatchObject({ content: 'v2', contextId: first.contextId });
    expect(third.files).toHaveLength(1);
  });

  it('a new context gets a new id and its files are sent', async () => {
    client.connect();
    await failWebSocketTwice();
    client.setContext([{ name: 'A.sysml', content: 'package A;' }]);
    client.sendText('file://a', 'v1');
    await vi.advanceTimersByTimeAsync(HTTP_DEBOUNCE_MS);
    client.setContext([{ name: 'B.sysml', content: 'package B;' }]);
    client.sendText('file://a', 'v1');
    await vi.advanceTimersByTimeAsync(HTTP_DEBOUNCE_MS);
    const [a, b] = sentBodies();
    expect(b.contextId).not.toBe(a.contextId);
    expect(b.files[0].name).toBe('B.sysml');
  });

  it('retries after a network error or a 5xx/429 answer, without showing an error', async () => {
    const onError = vi.fn();
    const onModel = vi.fn();
    client.onError(onError);
    client.onModel(onModel);
    fetchMock
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(json({ error: 'TooManyRequests' }, 429))
      .mockImplementation(async () => json(MODEL));
    client.connect();
    await failWebSocketTwice();
    client.sendText('file://a', 'v1');
    await vi.advanceTimersByTimeAsync(HTTP_DEBOUNCE_MS);
    await vi.advanceTimersByTimeAsync(HTTP_RETRY_MIN_MS);
    await vi.advanceTimersByTimeAsync(HTTP_RETRY_MIN_MS * 2);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(onError).not.toHaveBeenCalled();
    expect(onModel).toHaveBeenCalledTimes(1);
  });

  it('passes server error messages to error listeners', async () => {
    const onError = vi.fn();
    client.onError(onError);
    fetchMock.mockResolvedValue(json({ kind: 'error', message: 'Failed to process request' }));
    client.connect();
    await failWebSocketTwice();
    client.sendText('file://a', 'v1');
    await vi.advanceTimersByTimeAsync(HTTP_DEBOUNCE_MS);
    expect(onError).toHaveBeenCalledWith('Failed to process request');
  });

  it('stays on HTTPS after disconnect and connect (page navigation) and sends nothing after disconnect', async () => {
    client.connect();
    await failWebSocketTwice();
    client.disconnect();
    client.sendText('file://a', 'v1');
    await vi.advanceTimersByTimeAsync(HTTP_DEBOUNCE_MS);
    expect(fetchMock).not.toHaveBeenCalled();
    const sockets = FakeWebSocket.instances.length;
    client.connect();
    client.sendText('file://a', 'v2');
    await vi.advanceTimersByTimeAsync(HTTP_DEBOUNCE_MS);
    expect(FakeWebSocket.instances.length).toBe(sockets);
    expect(sentBodies().map((b) => b.content)).toEqual(['v2']);
  });
});
