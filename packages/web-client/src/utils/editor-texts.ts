/**
 * Model text the editor keeps in this tab only (sessionStorage): the undo history, the text before an AI edit,
 * the file's
 * version that history belongs to, and a draft: text that was not saved when the page was left, e.g. because the session had expired.
 * Every key has the user's id, so someone else signing in in the same tab does not get it.
 */
const PREFIX = 'systemodel:editor:';
const LEGACY_PREFIXES = ['systemodel:history:', 'systemodel:redo:', 'systemodel:ai-pre:'];
type Kind = 'history' | 'redo' | 'ai-pre' | 'draft' | 'version';

/** `version`: the version of the file that the text was written on; null when the file is known to have another. */
export interface Draft { text: string; version: string | null }

export const editorTextKey = (kind: Kind, userId: string | undefined, fileId: string | undefined) =>
  `${PREFIX}${userId ?? ''}:${fileId ?? ''}:${kind}`;

const keys = () => Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.key(i)!);

export function draftStore(userId: string | undefined, fileId: string | undefined) {
  const key = editorTextKey('draft', userId, fileId);
  return {
    read(): Draft | null {
      try {
        const draft = JSON.parse(sessionStorage.getItem(key) ?? 'null');
        return typeof draft?.text === 'string' ? draft : null;
      } catch { return null; }
    },
    write(draft: Draft) {
      const text = JSON.stringify(draft);
      try { sessionStorage.setItem(key, text); } catch {
        // Full: the undo history is worth less than text that exists nowhere else.
        for (const k of keys()) if (k.startsWith(PREFIX) && !k.endsWith(':draft')) sessionStorage.removeItem(k);
        try { sessionStorage.setItem(key, text); } catch (e) { console.error('Draft not kept:', e); }
      }
    },
    clear() { sessionStorage.removeItem(key); },
  };
}

export const hasDrafts = () => keys().some((k) => k.startsWith(PREFIX) && k.endsWith(':draft'));

/** On signing out: no model text stays in the tab. */
export function clearEditorTexts() {
  for (const k of keys()) if ([PREFIX, ...LEGACY_PREFIXES].some((p) => k.startsWith(p))) sessionStorage.removeItem(k);
}
