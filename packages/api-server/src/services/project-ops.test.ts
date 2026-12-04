import { describe, it, expect, vi } from 'vitest';

vi.mock('../db.js', () => ({ prisma: { project: { create: vi.fn(async ({ data }) => ({ id: 'p1', ...data })) } } }));

import { prisma } from '../db.js';
import { createUserProject } from './project-ops.js';

describe('createUserProject', () => {
  it('creates a top-level USER project owned by the caller with a USR display ID', async () => {
    const p = await createUserProject('clx1234abc', 'Demo', 'desc');
    const data = (prisma.project.create as any).mock.calls[0][0].data;
    expect(data).toMatchObject({
      name: 'Demo', description: 'desc', ownerId: 'clx1234abc', depth: 0, isSystem: false, projectType: 'USER',
    });
    expect(data.parentId).toBeUndefined();
    expect(data.startupId).toBeUndefined();
    expect(p.displayId).toMatch(/^PRJ-USR-UABC-[A-Z0-9]{5}$/);
  });
});
