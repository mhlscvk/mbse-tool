import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from './api-client';

const refused = (wait?: string) => new Response('Too many requests', { status: 429, headers: wait ? { 'Retry-After': wait } : {} });
const fine = () => new Response(JSON.stringify({ data: [] }), { status: 200 });
const fetchFn = vi.fn();
beforeEach(() => { vi.useFakeTimers(); fetchFn.mockReset(); vi.stubGlobal('fetch', fetchFn); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('a read is sent once more after the short wait the server asks for', async () => {
  fetchFn.mockResolvedValueOnce(refused('3')).mockResolvedValueOnce(fine());
  const answer = api.projects.list();
  await vi.advanceTimersByTimeAsync(2900);
  expect(fetchFn).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(200);
  expect(await answer).toEqual([]);
});

it('only once', async () => {
  fetchFn.mockImplementation(async () => refused('1'));
  const answer = api.projects.list().catch((e) => e.status);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await answer).toBe(429);
  expect(fetchFn).toHaveBeenCalledTimes(2);
});

it.each([['a long wait', () => api.projects.list(), '45'], ['no wait given', () => api.projects.list(), undefined], ['a write', () => api.projects.create('x'), '1']])(
  '%s: the error comes at once', async (_name, call, wait) => {
    fetchFn.mockImplementation(async () => refused(wait));
    expect(await call().catch((e) => e.status)).toBe(429);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
