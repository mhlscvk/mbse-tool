import { describe, it, expect, vi, beforeEach } from 'vitest';

const { prismaMock, readable } = vi.hoisted(() => ({
  prismaMock: { $queryRaw: vi.fn(), platformEvent: { deleteMany: vi.fn(async () => ({ count: 0 })) } },
  readable: vi.fn(),
}));
vi.mock('../db.js', () => ({ prisma: prismaMock }));
vi.mock('./sysml-api.js', () => ({ readableProjects: readable }));

import { readEvents, parseCursor, EventCursorError } from './events.js';
import { EVENTS_RETENTION_MS } from '../config/constants.js';

const row = (id: number, xid: string) => ({ id: BigInt(id), xid, type: 'model.commit', projectId: 'p1', commitId: `c${id}`, createdAt: new Date(0) });
const log = (xmin: string, rows: unknown[]) => prismaMock.$queryRaw.mockResolvedValueOnce([{ xmin }]).mockResolvedValueOnce(rows);

beforeEach(() => {
  prismaMock.$queryRaw.mockReset();
  readable.mockReset().mockResolvedValue(new Map([['p1', 'uuid-1']]));
});

describe('parseCursor', () => {
  const now = 2_000_000_000_000;
  const at = (ms: number) => `7.3.${Math.floor(ms / 1000)}`;

  it('reads the position', () => expect(parseCursor(at(now), now)).toEqual({ xid: '7', id: '3' }));

  it('refuses what it did not give out (400) and what is older than the log is kept (410)', () => {
    expect(() => parseCursor('7;drop', now)).toThrow(EventCursorError);
    try { parseCursor(at(now - EVENTS_RETENTION_MS - 60_000), now); expect.unreachable(); }
    catch (e) { expect(e).toMatchObject({ status: 410, code: 'imlec-eski' }); }
  });
});

describe('readEvents', () => {
  it('names the project by its API id and moves the cursor to the horizon when the log is read to the end', async () => {
    log('90', [row(1, '50')]);
    const out = await readEvents('u1', { limit: 10, waitMs: 0 });
    expect(out.olaylar).toEqual([{ imlec: expect.stringMatching(/^50\.1\./), tur: 'model.commit', proje: 'uuid-1', commit: 'c1', zaman: '1970-01-01T00:00:00.000Z' }]);
    expect(out).toMatchObject({ devami: false, sonraki: expect.stringMatching(/^90\.0\./) });
  });

  it('continues after the last event shown when there is more', async () => {
    log('90', [row(1, '50'), row(2, '51')]);
    const out = await readEvents('u1', { limit: 1, waitMs: 0 });
    expect(out.olaylar).toHaveLength(1);
    expect(out).toMatchObject({ devami: true, sonraki: expect.stringMatching(/^50\.1\./) });
  });

  it('asks nothing of the log for a user without projects', async () => {
    readable.mockResolvedValue(new Map());
    prismaMock.$queryRaw.mockResolvedValueOnce([{ xmin: '90' }]);
    expect((await readEvents('u1', { limit: 10, waitMs: 0 })).olaylar).toEqual([]);
    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
