import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pollWhileVisible } from './poll';

let hidden = false;
const show = (on: boolean) => { hidden = !on; document.dispatchEvent(new Event('visibilitychange')); };
beforeEach(() => { vi.useFakeTimers(); hidden = false; vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('asks nothing in the background and catches up once when the page comes back', () => {
  const fn = vi.fn();
  const stop = pollWhileVisible(fn, 1000);
  vi.advanceTimersByTime(2000);
  expect(fn).toHaveBeenCalledTimes(2);
  show(false);
  vi.advanceTimersByTime(60_500);
  expect(fn).toHaveBeenCalledTimes(2);
  show(true);
  expect(fn).toHaveBeenCalledTimes(3);
  show(false); show(true); // quick switching adds none
  expect(fn).toHaveBeenCalledTimes(3);
  stop();
  vi.advanceTimersByTime(5000); show(true);
  expect(fn).toHaveBeenCalledTimes(3);
});
