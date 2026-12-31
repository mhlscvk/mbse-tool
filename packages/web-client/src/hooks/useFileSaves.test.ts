import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useFileSaves } from './useFileSaves';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('useFileSaves', () => {
  it('does not send back text that came from the server, but does send an edit made on it', async () => {
    const send = vi.fn(async () => {});
    const { result } = renderHook(() => useFileSaves(send));
    act(() => { result.current.edited('yerel'); });
    act(() => { result.current.loaded('sunucudan'); }); // e.g. an AI edit, already saved there
    act(() => { result.current.edited('sunucudan'); }); // the editor reports the text it was given
    await wait(2000);
    expect(send).not.toHaveBeenCalled();
    act(() => { result.current.edited('sunucudan ve benden'); });
    await wait(2000);
    expect(send.mock.calls).toEqual([['sunucudan ve benden']]);
  });

  it('an undo that is being saved is not saved a second time when the editor reports it', async () => {
    const send = vi.fn(async () => {});
    const beforeSave = vi.fn();
    const { result } = renderHook(() => useFileSaves(send));
    await act(async () => { const saved = result.current.saveNow('geri'); result.current.edited('geri', beforeSave); await saved; });
    await wait(2000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(beforeSave).not.toHaveBeenCalled(); // it would clear the redo history
  });

  it('a newer text waiting behind a failed save is still sent', async () => {
    let fail!: (e: Error) => void;
    const send = vi.fn().mockImplementationOnce(() => new Promise((_r, no) => { fail = no; })).mockResolvedValue(undefined);
    const { result } = renderHook(() => useFileSaves(send));
    await act(async () => {
      const first = result.current.saveNow('bir');
      const second = result.current.saveNow('iki');
      fail(new Error('koptu'));
      await Promise.all([first, second]);
    });
    expect(send.mock.calls).toEqual([['bir'], ['iki']]);
    expect(result.current.status).toBe('saved');
  });
});
