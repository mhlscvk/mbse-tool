import { describe, it, expect, vi, beforeEach } from 'vitest';
import { projectUuid } from '../lib/sysml-uuid.js';

const rows = [
  { id: 'cmaaa', name: 'Kisayol', sysmlUuid: null },
  { id: 'cmbbb', name: 'Twin', sysmlUuid: null },
  { id: 'cmccc', name: 'twin', sysmlUuid: null },
];
vi.mock('../db.js', () => ({
  prisma: { project: {
    findUnique: vi.fn(async ({ where }: { where: { id: string } }) => rows.find(r => r.id === where.id) ?? null),
    findMany: vi.fn(async () => rows),
  } },
}));
vi.mock('./project-share-ops.js', () => ({ sharedProjectsFor: vi.fn(async () => new Map()) }));

const { resolveProjectRef } = await import('./project-ref.js');

describe('resolveProjectRef', () => {
  beforeEach(() => vi.clearAllMocks());
  it('takes the own id, the SysML v2 API id and a unique name', async () => {
    expect(await resolveProjectRef('cmaaa', 'u')).toBe('cmaaa');
    expect(await resolveProjectRef(projectUuid('cmaaa').toUpperCase(), 'u')).toBe('cmaaa');
    expect(await resolveProjectRef('kisayol', 'u')).toBe('cmaaa');
  });
  it('leaves an unknown or ambiguous value for the access check to refuse', async () => {
    expect(await resolveProjectRef('twin', 'u')).toBe('twin');
    expect(await resolveProjectRef('nothing', 'u')).toBe('nothing');
    expect(await resolveProjectRef('00000000-0000-0000-0000-000000000000', 'u')).toBe('00000000-0000-0000-0000-000000000000');
  });
});
