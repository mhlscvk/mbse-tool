import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../store/auth';
import { followFile } from './live-updates';

class Source {
  static all: Source[] = [];
  onopen?: () => void; onerror?: () => void; onmessage?: (e: { data: string }) => void;
  closed = false;
  constructor(public url: string) { Source.all.push(this); }
  close() { this.closed = true; }
}
const mint = vi.fn();
const onUpdate = vi.fn(); const onBack = vi.fn();
const ok = () => new Response(JSON.stringify({ token: 'kisa' }), { status: 200 });
const tick = (s: number) => vi.advanceTimersByTimeAsync(s * 1000);
const last = () => Source.all[Source.all.length - 1];
let stop: () => void;
const start = async () => { stop = followFile({ projectId: 'p', fileId: 'f', onUpdate, onBack }); await tick(0); };
beforeEach(() => {
  vi.useFakeTimers(); vi.resetAllMocks(); Source.all = [];
  vi.stubGlobal('fetch', mint); vi.stubGlobal('EventSource', Source);
  useAuthStore.setState({ token: 't' });
  mint.mockImplementation(async () => ok());
});
afterEach(() => { stop(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('live updates of an open file', () => {
  it('tells about changes, and not about a gap on the first connection', async () => {
    await start();
    expect(last().url).toBe('/api/projects/p/files/f/events?token=kisa');
    last().onopen!();
    last().onmessage!({ data: '{"action":"updated"}' });
    last().onmessage!({ data: 'bozuk' });
    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(onBack).not.toHaveBeenCalled();
  });

  it('a refused token is asked for again after the wait the server gives; then missed changes are looked up', async () => {
    mint.mockResolvedValueOnce(new Response('', { status: 429, headers: { 'Retry-After': '20' } }));
    await start();
    expect(Source.all).toHaveLength(0);
    await tick(19);
    expect(mint).toHaveBeenCalledTimes(1);
    await tick(1);
    expect(Source.all).toHaveLength(1);
    last().onopen!();
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('a refused connection is tried again ever more slowly, at least once a minute', async () => {
    await start();
    const waits: number[] = [];
    for (let i = 0; i < 8; i++) {
      const n = Source.all.length;
      last().onerror!();
      expect(last().closed).toBe(true);
      let s = 0;
      while (Source.all.length === n) { await tick(1); s++; }
      waits.push(s);
    }
    expect(waits).toEqual([2, 4, 8, 16, 32, 60, 60, 60]);
    last().onopen!();
    last().onerror!(); // it had worked: an ordinary drop
    await tick(1);
    expect(Source.all).toHaveLength(10);
  });

  it.each([new Error('ag yok'), new Response('', { status: 503 })])('goes on after %s', async (answer) => {
    if (answer instanceof Error) mint.mockRejectedValueOnce(answer); else mint.mockResolvedValueOnce(answer);
    await start();
    await tick(2);
    expect(Source.all).toHaveLength(1);
  });

  it.each([401, 403, 404])('%s ends it', async (status) => {
    mint.mockResolvedValue(new Response('', { status }));
    await start();
    await tick(300);
    expect(mint).toHaveBeenCalledTimes(1);
  });

  it('closing the file ends it, also while it waits', async () => {
    await start();
    last().onerror!();
    stop();
    await tick(300);
    expect(mint).toHaveBeenCalledTimes(1);
  });
});
