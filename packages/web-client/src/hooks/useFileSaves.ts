import { useCallback, useEffect, useRef, useState } from 'react';

const AUTOSAVE_DEBOUNCE_MS = 1500;

export type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'failed';

/**
 * Saves of one open file. One request at a time, always with the newest text, so an older save cannot land last.
 * Text that is not saved yet is sent when the page is left, and the browser asks before the tab is closed.
 */
export function useFileSaves(send: (text: string) => Promise<unknown>) {
  const [status, setStatus] = useState<SaveStatus>('saved');
  const sendRef = useRef(send);
  sendRef.current = send;
  /** `server`: the text the server has. `pending`: text it does not have yet; `due` once it should be sent. */
  const s = useRef({
    server: null as string | null,
    pending: null as string | null,
    due: false,
    running: null as Promise<void> | null,
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
  }).current;

  const run = useCallback((): Promise<void> => {
    clearTimeout(s.timer);
    s.due = true;
    s.running ??= (async () => {
      try {
        while (s.pending !== null && s.due) {
          const text: string = s.pending;
          setStatus('saving');
          try {
            await sendRef.current(text);
          } catch (e) {
            if (s.pending !== text && s.due) continue; // a newer text is waiting: it decides
            throw e;
          }
          if (s.pending === text) { s.server = text; s.pending = null; }
        }
        setStatus(s.pending === null ? 'saved' : 'unsaved');
      } catch (e) {
        setStatus('failed');
        throw e;
      } finally {
        s.running = null;
      }
    })();
    return s.running;
  }, [s]);

  /** The server has this text (just read from there): nothing is left to save. */
  const loaded = useCallback((text: string) => {
    clearTimeout(s.timer);
    s.server = text;
    s.pending = null;
    setStatus('saved');
  }, [s]);

  /** The text was edited: save it after a pause. `beforeSave` runs just before an autosave. */
  const edited = useCallback((text: string, beforeSave?: () => void) => {
    if (s.pending === text && s.due && s.running) return; // already on its way
    clearTimeout(s.timer);
    if (text === s.server && !s.running) { loaded(text); return; }
    s.pending = text;
    s.due = false;
    setStatus('unsaved');
    s.timer = setTimeout(() => {
      beforeSave?.();
      run().catch((e) => console.error('Autosave failed:', e));
    }, AUTOSAVE_DEBOUNCE_MS);
  }, [s, run, loaded]);

  /** Save this text now; rejects when it could not be saved. */
  const saveNow = useCallback((text: string) => {
    s.pending = text;
    return run();
  }, [s, run]);

  useEffect(() => {
    const ask = (e: BeforeUnloadEvent) => { if (s.pending !== null) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', ask);
    return () => {
      window.removeEventListener('beforeunload', ask);
      if (s.pending !== null) run().catch((e) => console.error('Save on leaving failed:', e));
    };
  }, [s, run]);

  return { status, loaded, edited, saveNow };
}
