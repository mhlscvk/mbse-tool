/**
 * The event stream of /events/v1 (contract sozlesme/olaylar/v1; envelope: mhlscvk/platform-protokolu).
 * The log `platform_events` is written by database triggers, in the transaction of the change. An event names a
 * project (and a commit) only; the reader fetches the current state from the API.
 */
import { prisma } from '../db.js';
import { readableProjects } from './sysml-api.js';
import { EVENTS_RETENTION_MS, EVENTS_WAIT_POLL_MS } from '../config/constants.js';

export interface PlatformEventOut { imlec: string; tur: string; proje: string; commit: string | null; zaman: string }
export interface EventPage { olaylar: PlatformEventOut[]; sonraki: string; devami: boolean }

export class EventCursorError extends Error {
  constructor(readonly status: 400 | 410, readonly code: 'imlec-gecersiz' | 'imlec-eski', message: string) { super(message); }
}

interface Position { xid: string; id: string }
interface Row { id: bigint; xid: string; type: string; projectId: string; commitId: string | null; createdAt: Date }

/** `xid.id.issued`: the position in the log, and when the cursor was given out (seconds). Opaque to readers. */
const cursorOf = (p: Position, now: number) => `${p.xid}.${p.id}.${Math.floor(now / 1000)}`;

export function parseCursor(cursor: string, now = Date.now()): Position {
  const m = /^(\d{1,19})\.(\d{1,18})\.(\d{1,12})$/.exec(cursor);
  if (!m) throw new EventCursorError(400, 'imlec-gecersiz', 'İmleç tanınmadı.');
  if (now - Number(m[3]) * 1000 > EVENTS_RETENTION_MS) {
    throw new EventCursorError(410, 'imlec-eski', 'İmleç saklama süresinden eski; aradaki olaylar silinmiş olabilir.');
  }
  return { xid: m[1], id: m[2] };
}

/** One look at the log. */
async function page(projects: Map<string, string>, from: Position, limit: number): Promise<EventPage> {
  // Every transaction older than this one has ended: nothing can still appear before it.
  const [{ xmin }] = await prisma.$queryRaw<{ xmin: string }[]>`SELECT pg_snapshot_xmin(pg_current_snapshot())::text AS xmin`;
  const rows = projects.size === 0 ? [] : await prisma.$queryRaw<Row[]>`
    SELECT id, xid::text AS xid, type, "projectId", "commitId", "createdAt" FROM platform_events
    WHERE "projectId" = ANY(${[...projects.keys()]}) AND xid < ${xmin}::xid8
      AND (xid, id) > (${from.xid}::xid8, ${from.id}::bigint)
    ORDER BY platform_events.xid, id LIMIT ${limit + 1}`;
  const now = Date.now();
  const shown = rows.slice(0, limit);
  const devami = rows.length > limit;
  const olaylar = shown.map(r => ({
    imlec: cursorOf({ xid: r.xid, id: String(r.id) }, now),
    tur: r.type,
    proje: projects.get(r.projectId)!,
    commit: r.commitId,
    zaman: r.createdAt.toISOString(),
  }));
  const last = shown[shown.length - 1];
  // Read to the end: the next request starts at the horizon, so an idle reader's cursor does not age.
  const next: Position = devami ? { xid: last.xid, id: String(last.id) }
    : BigInt(xmin) > BigInt(from.xid) ? { xid: xmin, id: '0' } : from;
  return { olaylar, sonraki: cursorOf(next, now), devami };
}

/** Events after `cursor` in the projects the user can read; waits up to `waitMs` when there is none. */
export async function readEvents(
  userId: string,
  opts: { cursor?: string; limit: number; waitMs: number; aborted?: () => boolean },
): Promise<EventPage> {
  const from = opts.cursor ? parseCursor(opts.cursor) : { xid: '0', id: '0' };
  const until = Date.now() + opts.waitMs;
  for (;;) {
    const out = await page(await readableProjects(userId), from, opts.limit);
    if (out.olaylar.length || Date.now() >= until || opts.aborted?.()) return out;
    await new Promise(resolve => setTimeout(resolve, EVENTS_WAIT_POLL_MS));
  }
}

export async function deleteExpiredEvents(now = Date.now()): Promise<number> {
  const { count } = await prisma.platformEvent.deleteMany({ where: { createdAt: { lt: new Date(now - EVENTS_RETENTION_MS) } } });
  return count;
}
