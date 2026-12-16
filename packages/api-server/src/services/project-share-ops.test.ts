import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../db.js', () => ({
  prisma: {
    project: { findUnique: vi.fn(), findMany: vi.fn() },
    projectShare: {
      findMany: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn(), count: vi.fn(),
      create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), delete: vi.fn(), deleteMany: vi.fn(),
    },
    user: { findUnique: vi.fn() },
  },
}));
vi.mock('../lib/mailer.js', () => ({
  sendMail: vi.fn(async () => undefined),
  escHtml: (s: string) => s,
  appUrl: () => 'https://systemodel.test',
}));

import { prisma } from '../db.js';
import { sendMail } from '../lib/mailer.js';
import * as ops from './project-share-ops.js';
import { SHARE_INVITE_TTL_MS, MAX_SHARE_INVITES_PER_DAY } from '../config/constants.js';

const p = prisma as any;
const mine = { id: 'p1', name: 'Perde', ownerId: 'alice', projectType: 'USER', isSystem: false, parentId: null };
const now = () => new Date();

beforeEach(() => {
  vi.resetAllMocks();
  p.projectShare.findMany.mockResolvedValue([]);
  p.projectShare.count.mockResolvedValue(0);
  (sendMail as any).mockResolvedValue(undefined);
});

describe('createShare', () => {
  beforeEach(() => {
    p.project.findUnique.mockResolvedValue(mine);
    p.user.findUnique.mockResolvedValue({ name: 'Alice', email: 'alice@x.com' });
    p.projectShare.findUnique.mockResolvedValue(null);
    p.projectShare.create.mockImplementation(async ({ data }: any) => ({
      id: 's1', status: 'PENDING', createdAt: now(), acceptedAt: null, user: null, ...data,
    }));
  });

  it('creates a pending share with the address lowercased and mails it', async () => {
    const share = await ops.createShare('p1', 'alice', ' Bob@X.com ', 'EDITOR');
    expect(p.projectShare.create.mock.calls[0][0].data).toEqual({ projectId: 'p1', email: 'bob@x.com', role: 'EDITOR', invitedById: 'alice' });
    expect(share).toMatchObject({ email: 'bob@x.com', role: 'EDITOR', status: 'PENDING', expired: false, userName: null });
    await Promise.resolve();
    expect(sendMail).toHaveBeenCalledWith('bob@x.com', expect.any(String), expect.stringContaining('Perde'));
  });

  it('never looks up whether the address has an account', async () => {
    await ops.createShare('p1', 'alice', 'bob@x.com', 'VIEWER');
    expect(p.user.findUnique).toHaveBeenCalledTimes(1);
    expect(p.user.findUnique.mock.calls[0][0].where).toEqual({ id: 'alice' });
  });

  it('hides a project the caller cannot see', async () => {
    p.project.findUnique.mockResolvedValue({ ...mine, ownerId: 'dave' });
    await expect(ops.createShare('p1', 'alice', 'bob@x.com', 'VIEWER')).rejects.toThrow('not found');
  });

  it('tells a person it is shared with that only the owner can share', async () => {
    p.project.findUnique.mockResolvedValue({ ...mine, ownerId: 'dave' });
    p.projectShare.findMany.mockResolvedValue([{ role: 'EDITOR' }]);
    await expect(ops.createShare('p1', 'alice', 'bob@x.com', 'VIEWER')).rejects.toThrow('Only the project owner');
  });

  it('shares only personal projects', async () => {
    p.project.findUnique.mockResolvedValue({ ...mine, projectType: 'STARTUP' });
    await expect(ops.createShare('p1', 'alice', 'bob@x.com', 'VIEWER')).rejects.toThrow('personal projects');
  });

  it('refuses the owner\'s own address', async () => {
    await expect(ops.createShare('p1', 'alice', 'ALICE@x.com', 'VIEWER')).rejects.toThrow('yourself');
  });

  it('refuses an address that already has a live share', async () => {
    p.projectShare.findUnique.mockResolvedValue({ id: 's0', status: 'PENDING', createdAt: now() });
    await expect(ops.createShare('p1', 'alice', 'bob@x.com', 'VIEWER')).rejects.toThrow('already shared');
  });

  it('replaces an expired invitation with a fresh one', async () => {
    p.projectShare.findUnique.mockResolvedValue({ id: 's0', status: 'PENDING', createdAt: new Date(Date.now() - SHARE_INVITE_TTL_MS - 1000) });
    p.projectShare.update.mockImplementation(async ({ data }: any) => ({ id: 's0', email: 'bob@x.com', ...data, user: null }));
    const share = await ops.createShare('p1', 'alice', 'bob@x.com', 'VIEWER');
    expect(p.projectShare.update.mock.calls[0][0].data).toMatchObject({ status: 'PENDING', userId: null, role: 'VIEWER' });
    expect(share.expired).toBe(false);
  });

  it('limits invitations per day', async () => {
    p.projectShare.count.mockImplementation(async ({ where }: any) => (where.invitedById ? MAX_SHARE_INVITES_PER_DAY : 0));
    await expect(ops.createShare('p1', 'alice', 'bob@x.com', 'VIEWER')).rejects.toThrow('a day');
  });
});

describe('accepting an invitation', () => {
  const pending = { id: 's1', projectId: 'p1', email: 'bob@x.com', role: 'VIEWER', status: 'PENDING', createdAt: now() };

  it('accepts an invitation to the caller\'s verified address', async () => {
    p.user.findUnique.mockResolvedValue({ email: 'Bob@x.com', emailVerified: true });
    p.projectShare.findUnique.mockResolvedValue(pending);
    p.projectShare.updateMany.mockResolvedValue({ count: 1 });
    expect(await ops.acceptInvitation('s1', 'bob')).toEqual({ projectId: 'p1', role: 'VIEWER' });
    const arg = p.projectShare.updateMany.mock.calls[0][0];
    expect(arg.where).toEqual({ id: 's1', status: 'PENDING' });
    expect(arg.data).toMatchObject({ status: 'ACCEPTED', userId: 'bob' });
  });

  it('does not let another account accept it', async () => {
    p.user.findUnique.mockResolvedValue({ email: 'mallory@x.com', emailVerified: true });
    p.projectShare.findUnique.mockResolvedValue(pending);
    await expect(ops.acceptInvitation('s1', 'mallory')).rejects.toThrow('not found');
    expect(p.projectShare.updateMany).not.toHaveBeenCalled();
  });

  it('asks for a verified address first', async () => {
    p.user.findUnique.mockResolvedValue({ email: 'bob@x.com', emailVerified: false });
    p.projectShare.findUnique.mockResolvedValue(pending);
    await expect(ops.acceptInvitation('s1', 'bob')).rejects.toThrow('Verify');
  });

  it('refuses an expired invitation', async () => {
    p.user.findUnique.mockResolvedValue({ email: 'bob@x.com', emailVerified: true });
    p.projectShare.findUnique.mockResolvedValue({ ...pending, createdAt: new Date(Date.now() - SHARE_INVITE_TTL_MS - 1000) });
    await expect(ops.acceptInvitation('s1', 'bob')).rejects.toThrow('not found');
  });

  it('refuses an invitation revoked in the meantime', async () => {
    p.user.findUnique.mockResolvedValue({ email: 'bob@x.com', emailVerified: true });
    p.projectShare.findUnique.mockResolvedValue(pending);
    p.projectShare.updateMany.mockResolvedValue({ count: 0 });
    await expect(ops.acceptInvitation('s1', 'bob')).rejects.toThrow('not found');
  });

  it('lists no invitations for an unverified address', async () => {
    p.user.findUnique.mockResolvedValue({ email: 'bob@x.com', emailVerified: false });
    expect(await ops.listMyInvitations('bob')).toEqual([]);
    expect(p.projectShare.findMany).not.toHaveBeenCalled();
  });

  it('declines by deleting the pending row', async () => {
    p.user.findUnique.mockResolvedValue({ email: 'bob@x.com', emailVerified: true });
    p.projectShare.findUnique.mockResolvedValue(pending);
    await ops.declineInvitation('s1', 'bob');
    expect(p.projectShare.deleteMany).toHaveBeenCalledWith({ where: { id: 's1', status: 'PENDING' } });
  });

  it('lets only the recipient leave an accepted share', async () => {
    p.projectShare.findUnique.mockResolvedValue({ ...pending, status: 'ACCEPTED', userId: 'bob' });
    await expect(ops.leaveShare('s1', 'mallory')).rejects.toThrow('not found');
    await ops.leaveShare('s1', 'bob');
    expect(p.projectShare.delete).toHaveBeenCalledWith({ where: { id: 's1' } });
  });
});

describe('sharedProjectsFor', () => {
  it('includes subprojects with the inherited role and skips the user\'s own projects', async () => {
    p.projectShare.findMany.mockResolvedValue([
      { id: 's1', role: 'VIEWER', projectId: 'root', project: { ownerId: 'alice', owner: { name: 'Alice', email: 'alice@x.com' } } },
      { id: 's2', role: 'EDITOR', projectId: 'mineToo', project: { ownerId: 'bob', owner: { name: 'Bob', email: 'bob@x.com' } } },
    ]);
    p.project.findMany
      .mockResolvedValueOnce([{ id: 'child', parentId: 'root', ownerId: 'alice' }])
      .mockResolvedValueOnce([{ id: 'grandchild', parentId: 'child', ownerId: 'alice' }])
      .mockResolvedValueOnce([]);
    const map = await ops.sharedProjectsFor('bob');
    expect([...map.keys()].sort()).toEqual(['child', 'grandchild', 'root']);
    expect(map.get('root')).toMatchObject({ role: 'VIEWER', shareId: 's1', sharedBy: { email: 'alice@x.com' } });
    expect(map.get('grandchild')).toMatchObject({ role: 'VIEWER', sharedBy: { name: 'Alice' } });
    expect(map.get('grandchild')!.shareId).toBeUndefined();
  });
});

describe('owner management', () => {
  it('lets only the owner revoke a share', async () => {
    p.project.findUnique.mockResolvedValue({ ...mine, ownerId: 'dave' });
    await expect(ops.revokeShare('p1', 's1', 'alice')).rejects.toThrow('not found');
    p.project.findUnique.mockResolvedValue(mine);
    p.projectShare.findFirst.mockResolvedValue({ id: 's1' });
    await ops.revokeShare('p1', 's1', 'alice');
    expect(p.projectShare.delete).toHaveBeenCalledWith({ where: { id: 's1' } });
  });
});
