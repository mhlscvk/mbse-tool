import { useSyncExternalStore } from 'react';

/** Phone-width screens (below 768px). */
const QUERY = '(max-width: 767px)';

const media = () => (typeof window.matchMedia === 'function' ? window.matchMedia(QUERY) : null);

function subscribe(onChange: () => void) {
  const m = media();
  m?.addEventListener('change', onChange);
  return () => m?.removeEventListener('change', onChange);
}

export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribe, () => media()?.matches ?? false);
}
