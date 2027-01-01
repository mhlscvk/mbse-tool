import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../db.js', () => {
  const prisma: Record<string, any> = {
    sysMLFile: { update: vi.fn(), findUnique: vi.fn(), create: vi.fn(), findFirst: vi.fn() },
    project: { findFirst: vi.fn() },
  };
  prisma.$transaction = vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma));
  return { prisma };
});
vi.mock('../lib/auth-helpers.js', () => ({
  assertProjectAccess: vi.fn().mockResolvedValue({ allowed: true, isSystem: false, isAdmin: false }),
}));

import { prisma } from '../db.js';
import { setProjectChangeHandler, projectChanged } from './project-change.js';
import * as fileOps from './file-ops.js';

const p = prisma as any;
const handler = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  handler.mockResolvedValue('commit-1');
  setProjectChangeHandler(handler);
});
afterEach(() => setProjectChangeHandler(null));

describe('project-change hook', () => {
  it('is a no-op without a handler', async () => {
    setProjectChangeHandler(null);
    expect(await projectChanged('p1', { source: 'mcp' })).toBeNull();
  });

  it('never throws: a failing commit does not fail the write', async () => {
    handler.mockRejectedValue(new Error('db down'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await projectChanged('p1', { source: 'mcp' })).toBeNull();
    spy.mockRestore();
  });

  it('updateFileContent reports the commit of an MCP write', async () => {
    p.sysMLFile.update.mockResolvedValue({ id: 'f1', name: 'SensorPod.sysml', projectId: 'p1', size: 3 });
    const r = await fileOps.updateFileContent('f1', 'abc', 'u1', 'mcp');
    expect(handler).toHaveBeenCalledWith('p1', { source: 'mcp', userId: 'u1', note: 'update SensorPod.sysml' });
    expect(r.commitId).toBe('commit-1');
  });

  it('applyEdit reports the commit and the project of the edited file', async () => {
    p.sysMLFile.findUnique.mockResolvedValue({ id: 'f1', name: 'A.sysml', projectId: 'p9', content: 'abc', project: { ownerId: 'u1' } });
    const r = await fileOps.applyEdit('f1', 1, 1, 1, 2, 'X', 'u1', 'mcp');
    expect(r).toEqual({ error: null, commitId: 'commit-1', version: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(handler).toHaveBeenCalledWith('p9', { source: 'mcp', userId: 'u1', note: 'edit A.sysml' });
  });

  it('web saves pass source undefined (debounced by the handler)', async () => {
    p.sysMLFile.update.mockResolvedValue({ id: 'f1', name: 'A.sysml', projectId: 'p1', size: 3 });
    await fileOps.updateFileContent('f1', 'abc', 'u1');
    expect(handler.mock.calls[0][1].source).toBeUndefined();
  });
});
