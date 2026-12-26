/**
 * The modeling guide is Payanda's text: it is read from Payanda plm (loopback, the same internal token
 * as the part numbers) and kept; `PAYANDA_GUIDE` (./guide.ts) is the fallback until the first answer.
 * A failed or unusable answer keeps the last good text. `PAYANDA_GUIDE_REMOTE=off` uses the fallback only.
 */
import {
  PAYANDA_GUIDE_MAX_CHARS, PAYANDA_GUIDE_MIN_CHARS, PAYANDA_GUIDE_REFRESH_MS, PAYANDA_GUIDE_TIMEOUT_MS,
} from '../../config/constants.js';
import { PAYANDA_GUIDE } from './guide.js';
import { internalHeaders, payandaInternalUrl } from './numbers.js';

let fetched: string | null = null;

const remoteOff = () => process.env.PAYANDA_GUIDE_REMOTE === 'off';

/** The guide to give a client now. */
export function payandaGuide(): string {
  return (remoteOff() ? null : fetched) ?? PAYANDA_GUIDE;
}

/** Reads Payanda's guide once; true when a new good text is kept. Never throws. */
export async function refreshPayandaGuide(): Promise<boolean> {
  if (remoteOff()) return false;
  try {
    const res = await fetch(`${payandaInternalUrl()}/internal/modelleme-kilavuzu`, {
      headers: internalHeaders(),
      signal: AbortSignal.timeout(PAYANDA_GUIDE_TIMEOUT_MS),
    });
    if (!res.ok) return false;
    const { kilavuz } = await res.json() as { kilavuz?: unknown };
    if (typeof kilavuz !== 'string') return false;
    const text = kilavuz.replace(/\r\n/g, '\n');
    if (!text.startsWith('# ') || text.length < PAYANDA_GUIDE_MIN_CHARS || text.length > PAYANDA_GUIDE_MAX_CHARS) return false;
    fetched = text;
    return true;
  } catch {
    return false;
  }
}

/** Reads the guide at start and then every few minutes; the timer does not keep the process alive. */
export function startPayandaGuideRefresh(): void {
  void refreshPayandaGuide();
  setInterval(() => void refreshPayandaGuide(), PAYANDA_GUIDE_REFRESH_MS).unref();
}

/** Test seam: forget what was read. */
export function resetPayandaGuide(): void {
  fetched = null;
}
