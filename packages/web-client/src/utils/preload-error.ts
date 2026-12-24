// After a release an open tab can ask for a page chunk that the new build no longer names. Reload once to get
// the new index; the timestamp stops a loop when the chunk is missing for another reason (e.g. offline).
const KEY = 'systemodel.preload-reload';
const MIN_GAP_MS = 60_000;

export function reloadOnPreloadError(
  storage: Pick<Storage, 'getItem' | 'setItem'> = sessionStorage,
  reload: () => void = () => window.location.reload(),
  now: () => number = Date.now,
) {
  return (event: Event) => {
    const last = Number(storage.getItem(KEY) || 0);
    if (now() - last < MIN_GAP_MS) return; // let the error reach the ErrorBoundary
    storage.setItem(KEY, String(now()));
    event.preventDefault();
    reload();
  };
}
