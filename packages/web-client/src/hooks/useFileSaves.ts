import { useCallback, useEffect, useRef, useState } from 'react';

const AUTOSAVE_DEBOUNCE_MS = 1500;

/** Why text is not sent on its own: someone else changed the file, or it is a restored draft. */
export type HoldReason = 'changed' | 'draft';

/** Not sent: the text waits for the user to press Save. Thrown by `send` when the server has another version. */
export class HeldError extends Error {}

export type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'failed';

/**
 * Saves of one open file. One request at a time, always with the newest text, so an older save cannot land last.
 * Text that is not saved yet is sent when the page is left, and the browser asks before the tab is closed.
 * Once someone else changed the file under unsaved text, nothing is sent until the user asks to replace their version.
 * `keep` stores unsaved text when the page is left, and is called with null once that text is saved.
 */
export function useFileSaves(send: (text: string) => Promise<unknown>, keep: (text: string | null) => void = () => {}) {
  const [status, setStatus] = useState<SaveStatus>('saved');
  const sendRef = useRef(send);
  sendRef.current = send;
  const keepRef = useRef(keep);
  keepRef.current = keep;
  /** `server`: the text the server has. `pending`: text it does not have yet; `due` once it should be sent. */
  const s = useRef({
    server: null as string | null,
    pending: null as string | null,
    due: false,
    held: null as HoldReason | null,
    kept: false,
    running: null as Promise<void> | null,
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
  }).current;

  const run = useCallback((): Promise<void> => {
    clearTimeout(s.timer);
    if (s.held) return Promise.reject(new HeldError());
    s.due = true;
    s.running ??= (async () => {
      try {
        while (s.pending !== null && s.due) {
          const text: string = s.pending;
          setStatus('saving');
          try {
            await sendRef.current(text);
          } catch (e) {
            if (e instanceof HeldError) { s.held = 'changed'; s.server = null; throw e; }
            if (s.pending !== text && s.due) continue; // a newer text is waiting: it decides
            throw e;
          }
          if (s.pending === text) { s.server = text; s.pending = null; }
        }
        if (s.pending === null && s.kept) { s.kept = false; keepRef.current(null); }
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
    s.held = null;
    setStatus('saved');
  }, [s]);

  /**
   * The server's text was read again: 'show' it (nothing was unsaved), 'keep' the user's unsaved text because
   * someone else changed the file, or 'ignore' the answer (a save is running, or the text there did not change).
   */
  const reread = useCallback((text: string): 'show' | 'keep' | 'ignore' => {
    if (s.running) return 'ignore';
    if (s.pending === null || s.pending === text) { loaded(text); return 'show'; }
    if (text === s.server) return 'ignore';
    clearTimeout(s.timer);
    s.server = text;
    s.held = 'changed';
    setStatus('failed');
    return 'keep';
  }, [s, loaded]);

  /** Text the server does not have, shown again: it is sent only when the user presses Save. */
  const hold = useCallback((text: string, reason: HoldReason) => {
    clearTimeout(s.timer);
    s.pending = text;
    s.held = reason;
    setStatus('unsaved');
  }, [s]);

  /** Sends what is not saved yet; rejects when it could not be saved. */
  const flush = useCallback(() => (s.pending === null && !s.running ? Promise.resolve() : run()), [s, run]);

  /** The text was edited: save it after a pause. `beforeSave` runs just before an autosave. */
  const edited = useCallback((text: string, beforeSave?: () => void) => {
    if (s.pending === text && s.due && s.running) return; // already on its way
    clearTimeout(s.timer);
    if (text === s.server && !s.running) { loaded(text); return; }
    s.pending = text;
    s.due = false;
    if (s.held) return;
    setStatus('unsaved');
    s.timer = setTimeout(() => {
      beforeSave?.();
      run().catch((e) => console.error('Autosave failed:', e));
    }, AUTOSAVE_DEBOUNCE_MS);
  }, [s, run, loaded]);

  /** Save this text now; rejects when it could not be saved. `replace`: also over a version someone else saved. */
  const saveNow = useCallback((text: string, replace = false) => {
    if (s.held && !replace && text === s.server) { loaded(text); return Promise.resolve(); } // undone back to it
    s.pending = text;
    if (replace) s.held = null;
    return run();
  }, [s, run, loaded]);

  useEffect(() => {
    const ask = (e: BeforeUnloadEvent) => { if (s.pending !== null) { e.preventDefault(); e.returnValue = ''; } };
    const store = () => { if (s.pending !== null) { s.kept = true; keepRef.current(s.pending); } };
    window.addEventListener('beforeunload', ask);
    window.addEventListener('pagehide', store);
    return () => {
      window.removeEventListener('beforeunload', ask);
      window.removeEventListener('pagehide', store);
      store();
      if (s.pending !== null && !s.held) run().catch((e) => console.error('Save on leaving failed:', e));
    };
  }, [s, run]);

  const held = useCallback(() => s.held, [s]);

  return { status, held, loaded, reread, hold, edited, saveNow, flush };
}
