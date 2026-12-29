/** The web save and the editor's part number check over HTTP, with Payanda answering, refusing, down and slow. */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import type { PartNumberReport } from '@systemodel/shared-types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../db.js', () => ({ prisma: { project: { findUnique: vi.fn() }, sysMLFile: { findFirst: vi.fn() } } }));
vi.mock('../middleware/auth.js', () => ({
  requireAuth: (req: { userId?: string }, _res: unknown, next: () => void) => { req.userId = 'u1'; next(); },
}));
vi.mock('../lib/auth-helpers.js', () => ({ assertProjectAccess: vi.fn(), assertWriteAccess: vi.fn() }));
vi.mock('../services/examples-sync.js', () => ({ syncFileToDisk: vi.fn(), removeFileFromDisk: vi.fn(), renameFileOnDisk: vi.fn() }));
vi.mock('../services/file-ops.js', () => ({ getFile: vi.fn(), updateFileContent: vi.fn() }));

import { prisma } from '../db.js';
import { assertProjectAccess } from '../lib/auth-helpers.js';
import { errorHandler } from '../middleware/error.js';
import * as fileOps from '../services/file-ops.js';
import router from './files.js';

const SECRET = 'test-icin-uydurma-sir';
const realFetch = globalThis.fetch;
const payanda = vi.fn();
let server: Server;
let base = '';
let stored = '';

const part = (n: string, name = 'Govde') => `package M {
  private import PayandaCore::*;
  part def ${name} { @PayandaItem { partNumber = "${n}"; revision = "A"; lifecycle = LifecycleState::draft; } }
}
`;
const answer = (results: Record<string, string>) => async () => new Response(JSON.stringify({ results }), { status: 200 });
const save = (content: string) => realFetch(base, {
  method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content }),
});
const report = async () => ((await (await realFetch(`${base}/part-numbers`)).json()) as { data: PartNumberReport }).data;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/projects/:projectId/files', router);
  app.use(errorHandler);
  await new Promise<void>(r => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/projects/p1/files/f1`;
});
afterAll(() => { server.close(); });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('PAYANDA_INTERNAL_SECRET', SECRET);
  vi.stubGlobal('fetch', payanda);
  stored = '';
  vi.mocked(assertProjectAccess).mockResolvedValue({ allowed: true, isSystem: false } as never);
  vi.mocked(prisma.project.findUnique).mockResolvedValue({ payandaLinked: true } as never);
  vi.mocked(fileOps.getFile).mockImplementation(async () => ({ id: 'f1', name: 'M.sysml', content: stored }) as never);
  vi.mocked(fileOps.updateFileContent).mockImplementation(async (_id, content) => { stored = content; return { id: 'f1', content } as never; });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('web save and the part number check', () => {
  it.each([['PYD-111111', 'not_issued'], ['PYD-222222', 'used_elsewhere']])('saves %s and reports it as %s', async (n, status) => {
    payanda.mockImplementation(answer({ [n]: status }));
    expect((await save(part(n))).status).toBe(200);
    expect(stored).toContain(n);
    const r = await report();
    expect(r).toMatchObject({ applies: true, unchecked: null, issues: [{ partNumber: n, status, line: 3 }] });
  });

  it('keeps reporting the number after another save that does not touch it', async () => {
    payanda.mockImplementation(answer({ 'PYD-111111': 'not_issued' }));
    await save(part('PYD-111111'));
    await save(`${part('PYD-111111')}// note\n`);
    expect((await report()).issues).toHaveLength(1);
  });

  it('gives no warning for numbers Payanda knows', async () => {
    payanda.mockImplementation(answer({ 'PYD-333333': 'ok' }));
    await save(part('PYD-333333'));
    expect(await report()).toEqual({ applies: true, unchecked: null, issues: [] });
  });

  it('saves and says the numbers were not checked when Payanda is down', async () => {
    payanda.mockRejectedValue(new Error('ECONNREFUSED'));
    expect((await save(part('PYD-111111'))).status).toBe(200);
    expect(await report()).toEqual({ applies: true, unchecked: 'unavailable', issues: [] });
  });

  it('saves and says the same when Payanda refuses the token, without leaking the secret', async () => {
    payanda.mockResolvedValue(new Response('{}', { status: 401 }));
    expect((await save(part('PYD-111111'))).status).toBe(200);
    const text = await (await realFetch(`${base}/part-numbers`)).text();
    expect(JSON.parse(text).data).toEqual({ applies: true, unchecked: 'refused', issues: [] });
    const sent = (payanda.mock.calls[0][1].headers as Record<string, string>).authorization;
    expect(sent).toMatch(/^Bearer /);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(sent.slice('Bearer '.length));
  });

  it('does not ask Payanda during the save, so a slow Payanda cannot hold it', async () => {
    payanda.mockImplementation(() => new Promise(() => {}));
    expect((await save(part('PYD-111111'))).status).toBe(200);
    expect(payanda).not.toHaveBeenCalled();
  });

  it('checks nothing in a project that is not linked', async () => {
    vi.mocked(prisma.project.findUnique).mockResolvedValue({ payandaLinked: false } as never);
    await save(part('PYD-111111'));
    expect(await report()).toEqual({ applies: false, unchecked: null, issues: [] });
    expect(payanda).not.toHaveBeenCalled();
  });

  it('is closed to someone who cannot read the project', async () => {
    vi.mocked(assertProjectAccess).mockResolvedValue({ allowed: false } as never);
    expect((await realFetch(`${base}/part-numbers`)).status).toBe(404);
    expect(payanda).not.toHaveBeenCalled();
  });
});
