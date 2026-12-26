import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../db.js', () => ({
  prisma: {
    project: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn(async ({ data }) => ({ id: 'p', ...data })) },
    startupMember: { findUnique: vi.fn(), findMany: vi.fn() },
    user: { findMany: vi.fn(), findUnique: vi.fn() },
  },
}));
vi.mock('../../services/project-share-ops.js', () => ({ shareReadersFor: vi.fn(async () => new Map()) }));

import { prisma } from '../../db.js';
import { setPayandaLink, listLinkedProjects } from './projects.js';
import { shareReadersFor } from '../../services/project-share-ops.js';

const p = prisma as any;
const U = (id: string) => ({ id, email: `${id.toUpperCase()}@x.com` });

const own = { id: 'p1', name: 'Mine', sysmlUuid: 'uuid-1', isSystem: false, projectType: 'USER', ownerId: 'alice', startupId: null, payandaLinked: false };
const team = { id: 'p2', name: 'Team', sysmlUuid: null, isSystem: false, projectType: 'STARTUP', ownerId: 'carol', startupId: 's1', payandaLinked: true };
const sys = { id: 'p3', name: 'Lib', sysmlUuid: 'uuid-3', isSystem: true, projectType: 'SYSTEM', ownerId: 'admin', startupId: null, payandaLinked: true };
const other = { id: 'p4', name: 'Dave', sysmlUuid: 'uuid-4', isSystem: false, projectType: 'USER', ownerId: 'dave', startupId: null, payandaLinked: true };

beforeEach(() => vi.clearAllMocks());

describe('setPayandaLink', () => {
  it('lets the owner link a personal project', async () => {
    p.project.findUnique.mockResolvedValue(own);
    await setPayandaLink('p1', 'alice', 'EDITOR', true);
    expect(p.project.update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { payandaLinked: true } });
  });

  it('hides another user\'s project', async () => {
    p.project.findUnique.mockResolvedValue(own);
    await expect(setPayandaLink('p1', 'bob', 'EDITOR', true)).rejects.toMatchObject({ status: 404 });
    expect(p.project.update).not.toHaveBeenCalled();
  });

  it('needs a startup admin for a startup project', async () => {
    p.project.findUnique.mockResolvedValue(team);
    p.startupMember.findUnique.mockResolvedValue({ role: 'STARTUP_USER' });
    await expect(setPayandaLink('p2', 'bob', 'EDITOR', false)).rejects.toMatchObject({ status: 403 });
    p.startupMember.findUnique.mockResolvedValue({ role: 'STARTUP_ADMIN' });
    await setPayandaLink('p2', 'bob', 'EDITOR', false);
    expect(p.project.update).toHaveBeenCalledTimes(1);
  });

  it('keeps system projects to site admins', async () => {
    p.project.findUnique.mockResolvedValue({ ...sys, payandaLinked: false });
    await expect(setPayandaLink('p3', 'alice', 'EDITOR', true)).rejects.toMatchObject({ status: 403 });
    await setPayandaLink('p3', 'admin', 'ADMIN', true);
    expect(p.project.update).toHaveBeenCalledTimes(1);
  });

  it('does not write when nothing changes', async () => {
    p.project.findUnique.mockResolvedValue({ ...own, payandaLinked: true });
    await setPayandaLink('p1', 'alice', 'EDITOR', true);
    expect(p.project.update).not.toHaveBeenCalled();
  });
});

describe('listLinkedProjects', () => {
  beforeEach(() => {
    p.project.findMany.mockResolvedValue([{ ...own, payandaLinked: true }, team, sys, other]);
    p.startupMember.findMany.mockResolvedValue([
      { startupId: 's1', role: 'STARTUP_USER', user: U('bob') }, { startupId: 's1', role: 'STARTUP_ADMIN', user: U('carol') },
    ]);
    p.user.findMany.mockImplementation(async ({ where }: any) =>
      where.role ? [U('admin')] : where.id.in.map(U));
  });

  it('asks only for linked projects', async () => {
    await listLinkedProjects('alice', 'EDITOR');
    expect(p.project.findMany.mock.calls[0][0].where).toEqual({ payandaLinked: true });
  });

  it('lists what the caller can read, with the Systemodel read rule', async () => {
    const list = await listLinkedProjects('bob', 'EDITOR');
    expect(list.map(x => x.name).sort()).toEqual(['Lib', 'Team']);
    const t = list.find(x => x.name === 'Team')!;
    expect(t.readers.map(r => r.id)).toEqual(['bob', 'carol']);
    expect(t.readers[0].email).toBe('bob@x.com');
    expect(t.id).toMatch(/^[0-9a-f-]{36}$/);              // API id computed when not stored yet
    const l = list.find(x => x.name === 'Lib')!;
    expect(l).toMatchObject({ id: 'uuid-3', public: true, readers: [] });
  });

  it('gives a personal project to its owner only, not to the site admins', async () => {
    const list = await listLinkedProjects('alice', 'EDITOR');
    const m = list.find(x => x.name === 'Mine')!;
    expect(m.readers.map(r => r.id)).toEqual(['alice']);
    expect(list.some(x => x.name === 'Dave')).toBe(false);
  });

  it('gives a personal project also to the people it is shared with', async () => {
    (shareReadersFor as any).mockResolvedValueOnce(new Map([['p4', [U('erin')]]]));
    const list = await listLinkedProjects('erin', 'EDITOR');
    expect(list.map(x => x.name).sort()).toEqual(['Dave', 'Lib']);
    expect(list.find(x => x.name === 'Dave')!.readers.map(r => r.id)).toEqual(['dave', 'erin']);
  });

  it('shows a site admin every linked project, without putting them on its team', async () => {
    const list = await listLinkedProjects('admin', 'ADMIN');
    expect(list).toHaveLength(4);
    expect(list.flatMap(x => x.readers).some(r => r.id === 'admin')).toBe(false);
  });

  it('says how each reader reaches the project', async () => {
    (shareReadersFor as any).mockResolvedValueOnce(new Map([
      ['p1', [{ ...U('erin'), role: 'EDITOR' }, { ...U('fred'), role: 'VIEWER' }, { ...U('admin'), role: 'VIEWER' }]],
    ]));
    const list = await listLinkedProjects('admin', 'ADMIN');
    const access = (name: string) => Object.fromEntries(list.find(x => x.name === name)!.readers.map(r => [r.id, r.access]));
    // a site admin is on a team only through a share or a membership
    expect(access('Mine')).toEqual({ admin: 'viewer', alice: 'owner', erin: 'editor', fred: 'viewer' });
    expect(access('Team')).toEqual({ bob: 'startup_user', carol: 'startup_admin' });
    expect(access('Dave')).toEqual({ dave: 'owner' });
  });
});
