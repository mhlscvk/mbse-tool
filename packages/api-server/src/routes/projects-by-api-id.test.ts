import { createServer, type Server } from 'http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const user = vi.hoisted(() => ({ id: 'owner' as string | null, role: 'EDITOR' }));
const db = vi.hoisted(() => ({
  project: { findUnique: vi.fn(), findMany: vi.fn() }, startupMember: { findUnique: vi.fn() },
  projectShare: { findMany: vi.fn(), findFirst: vi.fn() }, user: { findUnique: vi.fn() },
}));
vi.mock('../db.js', () => ({ prisma: db }));
vi.mock('../extensions/routes.js', () => ({ createProjectFromPlan: vi.fn(), setPayandaLink: vi.fn() }));
vi.mock('../middleware/auth.js', () => ({
  requireAuth: (req: any, res: any, next: any) => { if (!user.id) return res.status(401).json({}); req.userId = user.id; req.userRole = user.role; next(); },
}));

import { errorHandler } from '../middleware/error.js';
import { projectUuid } from '../lib/sysml-uuid.js';
import { mainFile } from '../services/project-address.js';
import router from './projects.js';

const project = (id: string, over: object = {}) => ({
  id, name: 'Kapı Zili', ownerId: 'owner', projectType: 'USER', isSystem: false, parentId: null, startupId: null, payandaLinked: false,
  sysmlUuid: projectUuid(id) as string | null, files: [{ id: 'f1', name: 'M.sysml' }], ...over,
});
let rows: ReturnType<typeof project>[] = [];
let server: Server; let base: string;
beforeAll(async () => {
  server = createServer(express().use('/projects', router).use(errorHandler));
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/projects/by-api-id/`;
});
afterAll(() => new Promise(r => server.close(r)));
beforeEach(() => {
  vi.resetAllMocks();
  user.id = 'owner'; user.role = 'EDITOR';
  rows = [project('p1'), project('fresh', { sysmlUuid: null }), project('sys', { ownerId: 'x', isSystem: true, projectType: 'SYSTEM' }), project('team', { ownerId: 'x', projectType: 'STARTUP', startupId: 's1' })];
  db.project.findUnique.mockImplementation(async ({ where }: any) => rows.find(r => (where.id ? r.id === where.id : r.sysmlUuid === where.sysmlUuid)) ?? null);
  db.project.findMany.mockImplementation(async () => rows.filter(r => !r.sysmlUuid));
  db.projectShare.findMany.mockResolvedValue([]);
});
const get = async (id: string) => { const r = await fetch(base + id); return { status: r.status, body: await r.json() as any }; };

describe('GET /projects/by-api-id/:apiId', () => {
  it('answers only the ids of the project and its main file, in either letter case', async () => {
    const wanted = { status: 200, body: { data: { projectId: 'p1', fileId: 'f1' } } };
    expect(await get(projectUuid('p1'))).toEqual(wanted);
    expect(await get(projectUuid('p1').toUpperCase())).toEqual(wanted);
  });

  it('finds a project whose API id is not stored yet', async () => {
    expect((await get(projectUuid('fresh'))).body.data.projectId).toBe('fresh');
  });

  it('a project the user cannot read, an unknown id and a malformed one get the same answer', async () => {
    user.id = 'stranger';
    const unknown = await get(projectUuid('yok'));
    expect(unknown.status).toBe(404);
    for (const id of [projectUuid('p1'), projectUuid('fresh'), projectUuid('team'), 'p1', 'bozuk', `${projectUuid('p1')}x`, '%00', "'%20OR%201=1", 'a'.repeat(5000)]) {
      expect(await get(id), id.slice(0, 50)).toEqual(unknown);
    }
  });

  it('an address that cannot be decoded is not a server error', async () => {
    expect((await get('%ZZ')).status).toBe(400);
  });

  it('follows the usual permissions: system projects, startup members, admins', async () => {
    user.id = 'stranger';
    expect((await get(projectUuid('sys'))).status).toBe(200);
    db.startupMember.findUnique.mockResolvedValue({ role: 'STARTUP_USER' });
    expect((await get(projectUuid('team'))).status).toBe(200);
    user.role = 'admin';
    expect((await get(projectUuid('p1'))).status).toBe(200);
  });

  it('needs a session', async () => {
    user.id = null;
    expect((await get(projectUuid('p1'))).status).toBe(401);
    expect(db.project.findUnique).not.toHaveBeenCalled();
  });
});

describe('main file', () => {
  it.each([
    ['the only file', 'Kapı Zili', ['Baska.sysml'], 'Baska.sysml'],
    ['not the copy of the shared library', 'Kapı Zili', ['payandacore.sysml', 'Baska.sysml'], 'Baska.sysml'],
    ['the one named like the project', 'Kapı Zili', ['A.sysml', 'KapiZili.sysml'], 'KapiZili.sysml'],
    ['capital İ and punctuation', 'İTÜ-Robot 2', ['A.sysml', 'itu_robot2.sysml'], 'itu_robot2.sysml'],
    ['two named like it: undecided', 'Kapı Zili', ['kapi zili.sysml', 'KapiZili.sysml'], null],
    ['none named like it: undecided', 'Kapı Zili', ['A.sysml', 'KapiZili2.sysml'], null],
    ['a project name without letters: undecided', '--', ['A.sysml', '-.sysml'], null],
    ['no file', 'Kapı Zili', [], null],
  ])('%s', (_rule, name, files, wanted) => {
    expect(mainFile(name, files.map(n => ({ name: n })))?.name ?? null).toBe(wanted);
    expect(mainFile(name, files.map(n => ({ name: n })).reverse())?.name ?? null).toBe(wanted); // the order does not matter
  });
});
