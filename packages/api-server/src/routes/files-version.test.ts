/** A save may name the version its text was written on; it is refused when the file has another one by now. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import jwt from 'jsonwebtoken';

/** One row; a write compares and sets in one step, as the database does. Reads take a moment, so saves overlap. */
const db = vi.hoisted(() => ({ row: { id: 'f1', projectId: 'p1', name: 'M.sysml', content: 'ilk', size: 3 } as { content: string; size: number } | null, writes: 0 }));
vi.mock('../db.js', () => {
  const read = async () => { const row = db.row && { ...db.row }; await new Promise((r) => setTimeout(r, 5)); return row; };
  const sysMLFile = {
    findFirst: read,
    findUnique: read,
    update: async ({ data }: { data: object }) => { db.writes++; Object.assign(db.row!, data); return { ...db.row }; },
    updateMany: async ({ where, data }: { where: { content: string }; data: object }) => {
      if (db.row?.content !== where.content) return { count: 0 };
      db.writes++; Object.assign(db.row, data); return { count: 1 };
    },
  };
  return { prisma: { sysMLFile, $transaction: (run: (tx: unknown) => unknown) => run({ sysMLFile }) } };
});
const access = vi.hoisted(() => ({ now: {} as object }));
vi.mock('../lib/auth-helpers.js', async (original) => ({ ...await original<object>(), assertProjectAccess: vi.fn(async () => access.now) }));
vi.mock('../services/project-change.js', () => ({ projectChanged: vi.fn(async () => null) }));

import filesRouter from './files.js';
import { errorHandler } from '../middleware/error.js';
import { projectChanged } from '../services/project-change.js';
import { contentVersion } from '../lib/content-version.js';

let server: Server; let url: string; let token: string;
beforeAll(async () => {
  vi.stubEnv('JWT_SECRET', 'test-secret');
  token = jwt.sign({ userId: 'u1', role: 'editor' }, 'test-secret');
  server = express().use(express.json()).use('/projects/:projectId/files', filesRouter).use(errorHandler).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/projects/p1/files/f1`;
});
afterAll(async () => { vi.unstubAllEnvs(); server.closeAllConnections(); await new Promise((r) => server.close(r)); });
beforeEach(() => { access.now = { allowed: true, isSystem: false, isAdmin: false }; db.row = { ...db.row!, content: 'ilk', size: 3 }; db.writes = 0; vi.mocked(projectChanged).mockClear(); });

const call = async (body?: object) => {
  const res = await fetch(url, { method: body ? 'PUT' : 'GET', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: res.status, json: await res.json() as { data: { content: string; version: string }; error?: string; currentVersion?: string } };
};

describe('saving a file with a base version', () => {
  it('reads and saves answer with the version, which the next save can name', async () => {
    const { data } = (await call()).json;
    const saved = await call({ content: 'bir', baseVersion: data.version });
    expect(saved.status).toBe(200);
    expect((await call({ content: 'iki', baseVersion: saved.json.data.version })).status).toBe(200);
    expect((await call()).json.data).toMatchObject({ content: 'iki', version: contentVersion('iki') });
  });

  it('an older version is refused with the version the file has now, and nothing is written', async () => {
    const { version } = (await call()).json.data;
    await call({ content: 'onların' });
    const refused = await call({ content: 'benim', baseVersion: version });
    expect(refused).toMatchObject({ status: 409, json: { error: 'Conflict', currentVersion: contentVersion('onların') } });
    expect(db.row!.content).toBe('onların');
    expect(projectChanged).toHaveBeenCalledTimes(1);
  });

  it('of two saves at the same time one is written and the other is refused', async () => {
    const { version } = (await call()).json.data;
    const both = await Promise.all(['A', 'B'].map((content) => call({ content, baseVersion: version })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const won = both.find((r) => r.status === 200)!.json.data.content;
    expect(db.row!.content).toBe(won);
    expect(both.find((r) => r.status === 409)!.json.currentVersion).toBe(contentVersion(won));
  });

  it('a save repeated because its answer was lost is accepted, and not written again', async () => {
    const { version } = (await call()).json.data;
    await call({ content: 'bir', baseVersion: version });
    expect((await call({ content: 'bir', baseVersion: version })).status).toBe(200);
    expect(db.writes).toBe(1);
    expect(projectChanged).toHaveBeenCalledTimes(1);
  });

  it('without a base version the file is replaced as before; a malformed one is a bad request', async () => {
    await call({ content: 'onların' });
    expect((await call({ content: 'eski istemci' })).status).toBe(200);
    expect(db.row!.content).toBe('eski istemci');
    expect((await call({ content: 'x', baseVersion: 't0' })).status).toBe(400);
  });

  it.each([
    ['a project shared to view only', { allowed: true, isSystem: false, isAdmin: false, shareRole: 'VIEWER' }, 403],
    ['a system project', { allowed: true, isSystem: true, isAdmin: false }, 403],
    ["someone else's project", { allowed: false }, 404],
  ])('%s cannot be written, with or without a version', async (_name, rights, status) => {
    const { version } = (await call()).json.data;
    access.now = rights;
    expect((await call({ content: 'x', baseVersion: version })).status).toBe(status);
    expect((await call({ content: 'x' })).status).toBe(status);
    expect(db.writes).toBe(0);
  });

  it('a deleted file is not found', async () => {
    const { version } = (await call()).json.data;
    db.row = null;
    expect((await call({ content: 'x', baseVersion: version })).status).toBe(404);
    db.row = { id: 'f1', projectId: 'p1', name: 'M.sysml', content: 'ilk', size: 3 } as never;
  });
});
