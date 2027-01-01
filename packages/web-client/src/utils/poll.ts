/**
 * Calls `fn` every `ms` while the page is visible; a page coming back to the front after a longer pause is brought up
 * to date at once. A tab left open in the background asks for nothing.
 */
export function pollWhileVisible(fn: () => void, ms: number): () => void {
  let last = Date.now();
  const run = () => {
    if (document.hidden) return;
    last = Date.now();
    fn();
  };
  const id = setInterval(run, ms);
  const back = () => { if (Date.now() - last >= ms) run(); };
  document.addEventListener('visibilitychange', back);
  return () => { clearInterval(id); document.removeEventListener('visibilitychange', back); };
}
