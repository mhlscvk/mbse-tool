/**
 * Follows the changes AI agents make to an open file (EventSource at /files/:fileId/events). The connection's address
 * carries a 60-second token instead of the session. When the token or the connection is refused (too many requests,
 * server restart, no network) it waits and connects again, for as long as the file is open.
 */
import { useAuthStore } from '../store/auth.js';

const RECONNECT_S = 1;
const RETRY_MAX_S = 60;

interface Follow {
  projectId: string;
  fileId: string;
  /** An agent changed the file. */
  onUpdate: () => void;
  /** Connected again after a gap: a change may have been missed. */
  onBack: () => void;
}

export function followFile({ projectId, fileId, onUpdate, onBack }: Follow): () => void {
  const url = `/api/projects/${projectId}/files/${fileId}`;
  let es: EventSource | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let failures = 0; // in a row
  let gap = false;

  const again = (waitS: number) => {
    gap = true;
    if (!stopped) timer = setTimeout(connect, waitS * 1000);
  };
  const failed = (askedS = 0) => again(Math.min(RETRY_MAX_S, Math.max(askedS, 2 ** ++failures)));

  async function connect(): Promise<void> {
    const session = useAuthStore.getState().token;
    if (!session || stopped) return;
    let token: string;
    try {
      const res = await fetch(`${url}/sse-token`, {
        method: 'POST', headers: { Authorization: `Bearer ${session}`, 'Content-Type': 'application/json' },
      });
      if (stopped) return;
      if ([401, 403, 404].includes(res.status)) return; // signed out, or the file is gone: waiting changes nothing
      if (!res.ok) { failed(Number(res.headers.get('Retry-After')) || 0); return; }
      ({ token } = await res.json() as { token: string });
    } catch {
      if (!stopped) failed();
      return;
    }
    if (stopped) return;
    const source = es = new EventSource(`${url}/events?token=${encodeURIComponent(token)}`);
    let opened = false;
    source.onopen = () => {
      opened = true;
      failures = 0;
      if (gap) { gap = false; onBack(); }
    };
    source.onmessage = (e) => {
      try {
        if (JSON.parse(e.data).action === 'updated') onUpdate();
      } catch { /* malformed event */ }
    };
    source.onerror = () => {
      source.close(); // its own retry would use the expired token
      if (stopped || es !== source) return;
      es = null;
      if (opened) again(RECONNECT_S); else failed(); // the browser does not say why it was refused
    };
  }

  void connect();
  return () => { stopped = true; clearTimeout(timer); es?.close(); };
}
