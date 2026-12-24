import { describe, it, expect, vi } from 'vitest';
import { reloadOnPreloadError } from './preload-error.js';

describe('reloadOnPreloadError', () => {
  it('reloads once, then lets the error through until a minute has passed', () => {
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
    const reload = vi.fn();
    let now = 1_000_000;
    const handle = reloadOnPreloadError(storage, reload, () => now);
    const event = () => new Event('vite:preloadError', { cancelable: true });

    const first = event();
    handle(first);
    expect(first.defaultPrevented).toBe(true);
    const second = event();
    handle(second);
    expect(second.defaultPrevented).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    now += 60_000;
    handle(event());
    expect(reload).toHaveBeenCalledTimes(2);
  });
});
