import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../db.js', () => {
  const prisma: Record<string, any> = {
    project: { findUnique: vi.fn(), update: vi.fn() },
    sysMLFile: { findMany: vi.fn() },
    sysmlCommit: {
      findFirst: vi.fn(), create: vi.fn(), findUnique: vi.fn(), update: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(),
    },
    sysmlBlob: { createMany: vi.fn(), findMany: vi.fn() },
    sysmlElementData: { createMany: vi.fn() },
    sysmlCommitElement: { createMany: vi.fn() },
  };
  prisma.$queryRaw = vi.fn();
  prisma.$transaction = vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma));
  return { prisma };
});

import { prisma } from '../db.js';
import {
  createCommit, recordProjectChange, storeParseResult, enqueueParse, sha256, _resetForTests, type PilotResult,
  requeueUnavailableCommits, commitParseStatus, flushPendingCommits, commitUnsavedProjects,
} from './sysml-commits.js';
import { projectUuid } from '../lib/sysml-uuid.js';

const p = prisma as any;

const FILES = [
  { id: 'f1', name: 'PayandaCore.sysml', content: 'package PayandaCore;' },
  { id: 'f2', name: 'SensorPod.sysml', content: 'package SensorPodModel;' },
];

function pilotResult(over: Partial<PilotResult> = {}): PilotResult {
  return {
    pilotVersion: '0.63.1', idScheme: 1, status: 'ok',
    files: [{ name: 'SensorPod.sysml', status: 'ok' }], issues: [], warnings: [], roots: ['r1'],
    elements: [
      { '@id': 'r1', '@type': 'Package', declaredName: 'SensorPodModel' },
      { '@id': 'm1', '@type': 'OwningMembership', source: [{ '@id': 'r1' }], target: [{ '@id': 'e1' }] },
      { '@id': 'e1', '@type': 'PartDefinition', declaredName: 'SensorPod' },
    ],
    ...over,
  };
}

let fetchMock: ReturnType<typeof vi.fn>;
/** The project's last user edit; system writes must keep it. */
const EDITED = new Date('2026-05-22T18:42:49.310Z');

beforeEach(() => {
  vi.clearAllMocks();
  _resetForTests();
  p.project.findUnique.mockResolvedValue({ id: 'proj1', sysmlUuid: null, sysmlIdScheme: null, updatedAt: EDITED });
  p.sysMLFile.findMany.mockResolvedValue(FILES);
  p.sysmlCommit.findFirst.mockResolvedValue(null);
  p.sysmlCommit.create.mockImplementation(async ({ data }: any) => ({ id: data.id }));
  p.sysmlCommit.findUnique.mockResolvedValue(null); // parse worker: nothing to do unless a test says so
  p.sysmlCommit.findMany.mockResolvedValue([]); // no pilot_unavailable commits to re-queue
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('createCommit', () => {
  it('freezes all project files into an immutable, pending commit', async () => {
    p.sysmlCommit.findFirst.mockResolvedValue({ id: 'prev', snapshotHash: 'other' });
    const id = await createCommit('proj1', { source: 'mcp', authorId: 'u1', description: 'mcp: update SensorPod.sysml' });

    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const data = p.sysmlCommit.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ projectId: 'proj1', previousCommitId: 'prev', source: 'mcp', authorId: 'u1', idScheme: 1 });
    expect(data.files).toEqual([
      { fileId: 'f1', name: 'PayandaCore.sysml', sha256: sha256('package PayandaCore;') },
      { fileId: 'f2', name: 'SensorPod.sysml', sha256: sha256('package SensorPodModel;') },
    ]);
    expect(p.sysmlBlob.createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));
  });

  it('stores the project API id and idScheme 1 on the first commit', async () => {
    await createCommit('proj1', { source: 'web' });
    expect(p.project.update).toHaveBeenCalledWith({
      where: { id: 'proj1' }, data: { sysmlUuid: projectUuid('proj1'), sysmlIdScheme: 1, updatedAt: EDITED },
    });
  });

  it('a commit of a project whose files did not change leaves updatedAt alone', async () => {
    // First commit: the identity backfill passes the old updatedAt explicitly (no @updatedAt bump).
    await createCommit('proj1', { source: 'web' });
    for (const [args] of p.project.update.mock.calls) expect(args.data.updatedAt).toBe(EDITED);
    // Later commits of an unchanged project do not write the project at all.
    p.project.update.mockClear();
    p.project.findUnique.mockResolvedValue({ id: 'proj1', sysmlUuid: projectUuid('proj1'), sysmlIdScheme: 1, updatedAt: EDITED });
    p.sysmlCommit.findFirst.mockResolvedValue({ id: 'head', snapshotHash: 'other' });
    await createCommit('proj1', { source: 'mcp' });
    expect(p.project.update).not.toHaveBeenCalled();
  });

  it('keeps an existing idScheme (rule changes never rewrite a project)', async () => {
    p.project.findUnique.mockResolvedValue({ id: 'proj1', sysmlUuid: 'x', sysmlIdScheme: 7 });
    await createCommit('proj1', { source: 'web' });
    expect(p.project.update).not.toHaveBeenCalled();
    expect(p.sysmlCommit.create.mock.calls[0][0].data.idScheme).toBe(7);
  });

  it('returns the head commit when nothing changed', async () => {
    const snapshot = FILES.map(f => ({ fileId: f.id, name: f.name, sha256: sha256(f.content) }));
    p.sysmlCommit.findFirst.mockResolvedValue({ id: 'head', snapshotHash: sha256(JSON.stringify(snapshot)) });
    expect(await createCommit('proj1', { source: 'mcp' })).toBe('head');
    expect(p.sysmlCommit.create).not.toHaveBeenCalled();
  });
});

describe('recordProjectChange', () => {
  it('MCP and AI chat writes commit immediately and return the id', async () => {
    const a = await recordProjectChange('proj1', { source: 'mcp', userId: 'u1', note: 'update SensorPod.sysml' });
    expect(a).toMatch(/^[0-9a-f-]{36}$/);
    expect(p.sysmlCommit.create.mock.calls[0][0].data.description).toBe('mcp: update SensorPod.sysml');
    const b = await recordProjectChange('proj1', { source: 'ai_chat', userId: 'u1' });
    expect(b).toMatch(/^[0-9a-f-]{36}$/);
    expect(p.sysmlCommit.create).toHaveBeenCalledTimes(2);
  });

  it('web saves are debounced into one commit per project', async () => {
    vi.useFakeTimers();
    expect(await recordProjectChange('proj1', { source: 'rest', note: 'update A.sysml' })).toBeNull();
    expect(await recordProjectChange('proj1', { source: undefined, note: 'update B.sysml' })).toBeNull();
    expect(p.sysmlCommit.create).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2500);
    expect(p.sysmlCommit.create).toHaveBeenCalledTimes(1);
    const data = p.sysmlCommit.create.mock.calls[0][0].data;
    expect(data.source).toBe('web');
    expect(data.description).toBe('web: update A.sysml; update B.sysml');
  });
});

describe('no save without a commit', () => {
  it('writes a pending web commit at once on flush, and only once', async () => {
    vi.useFakeTimers();
    await recordProjectChange('proj1', { source: 'rest', note: 'update A.sysml' });
    expect(await flushPendingCommits()).toBe(1);
    expect(p.sysmlCommit.create).toHaveBeenCalledTimes(1);
    expect(p.sysmlCommit.create.mock.calls[0][0].data.description).toBe('web: update A.sysml');
    await vi.advanceTimersByTimeAsync(2500);
    expect(p.sysmlCommit.create).toHaveBeenCalledTimes(1);
  });

  it('commits projects whose files differ from their head, leaving a pending debounce alone', async () => {
    vi.useFakeTimers();
    await recordProjectChange('proj2', { source: 'rest' });
    p.$queryRaw.mockResolvedValue([{ id: 'proj1' }, { id: 'proj2' }]);
    expect(await commitUnsavedProjects()).toBe(1);
    expect(p.sysmlCommit.create).toHaveBeenCalledTimes(1);
    expect(p.sysmlCommit.create.mock.calls[0][0].data).toMatchObject({ projectId: 'proj1', source: 'web' });
  });

  it('commits a large backlog a batch at a time', async () => {
    p.$queryRaw.mockResolvedValue(Array.from({ length: 25 }, (_, i) => ({ id: `proj${i}` })));
    expect(await commitUnsavedProjects()).toBeLessThanOrEqual(10);
    expect(p.sysmlCommit.create.mock.calls.length).toBeLessThanOrEqual(10);
  });
});

describe('storeParseResult', () => {
  it('stores elements content-addressed with roots and relationship ends', async () => {
    await storeParseResult('c1', pilotResult());
    const rows = p.sysmlCommitElement.createMany.mock.calls[0][0].data;
    expect(rows).toHaveLength(3);
    expect(rows.find((r: any) => r.elementId === 'r1')).toMatchObject({ isRoot: true, type: 'Package' });
    expect(rows.find((r: any) => r.elementId === 'm1')).toMatchObject({ sourceIds: ['r1'], targetIds: ['e1'], isRoot: false });
    expect(p.sysmlElementData.createMany.mock.calls[0][0]).toMatchObject({ skipDuplicates: true });
    expect(p.sysmlCommit.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'c1' },
      data: expect.objectContaining({ parseStatus: 'ok', pilotVersion: '0.63.1', elementCount: 3 }),
    }));
  });

  it('storing a parse result (index rebuild) never writes the project', async () => {
    await storeParseResult('c1', pilotResult());
    expect(p.project.update).not.toHaveBeenCalled();
  });

  it('keeps pilot warnings with status ok', async () => {
    const issues = [{ file: 'SensorPod.sysml', severity: 'warning' as const, line: 110, column: 5, message: 'Bound features should have conforming types' }];
    await storeParseResult('c1', pilotResult({ issues }));
    const data = p.sysmlCommit.update.mock.calls[0][0].data;
    expect(data.parseStatus).toBe('ok');
    expect(data.parseResult.issues).toEqual(issues);
  });

  it('never stores a duplicate @id (drops it and records a warning)', async () => {
    const r = pilotResult();
    r.elements.push({ '@id': 'e1', '@type': 'PartDefinition', declaredName: 'Dup' });
    await storeParseResult('c1', r);
    expect(p.sysmlCommitElement.createMany.mock.calls[0][0].data).toHaveLength(3);
    expect(p.sysmlCommit.update.mock.calls[0][0].data.parseResult.warnings[0]).toMatch(/Duplicate @id e1/);
  });
});

describe('parse worker', () => {
  const pending = {
    id: 'c1', projectId: 'proj1', parseStatus: 'pending',
    files: [{ fileId: 'f2', name: 'SensorPod.sysml', sha256: 'h2' }],
  };

  it('sends the snapshot to sysml-pilot with the project namespace and stores the result', async () => {
    p.sysmlCommit.findUnique.mockResolvedValue(pending);
    p.sysmlBlob.findMany.mockResolvedValue([{ sha256: 'h2', content: 'package SensorPodModel;' }]);
    fetchMock.mockResolvedValue(new Response(JSON.stringify(pilotResult()), { status: 200 }));
    enqueueParse('c1');
    await vi.waitFor(() => expect(p.sysmlCommit.update).toHaveBeenCalled());
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toEqual({ namespace: projectUuid('proj1'), files: [{ name: 'SensorPod.sysml', content: 'package SensorPodModel;' }] });
  });

  it('marks the commit failed (with the reason) when the pilot errors', async () => {
    p.sysmlCommit.findUnique.mockResolvedValue(pending);
    p.sysmlBlob.findMany.mockResolvedValue([]);
    fetchMock.mockResolvedValue(new Response('boom', { status: 500 }));
    enqueueParse('c1');
    await vi.waitFor(() => expect(p.sysmlCommit.update).toHaveBeenCalled());
    const data = p.sysmlCommit.update.mock.calls[0][0].data;
    expect(data.parseStatus).toBe('failed');
    expect(data.parseResult.issues[0].message).toMatch(/HTTP 500/);
  });

  it('keeps the commit pending and retries while the pilot is unreachable', async () => {
    vi.useFakeTimers();
    p.sysmlCommit.findUnique.mockResolvedValue(pending);
    p.sysmlBlob.findMany.mockResolvedValue([]);
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(new Response(JSON.stringify(pilotResult()), { status: 200 }));
    enqueueParse('c1');
    await vi.advanceTimersByTimeAsync(0);
    expect(p.sysmlCommit.update).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_500);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(p.sysmlCommit.update.mock.calls[0][0].data.parseStatus).toBe('ok');
  });

  it('marks the commit failed with reason pilot_unavailable after the last retry (never pending forever)', async () => {
    vi.useFakeTimers();
    p.sysmlCommit.findUnique.mockResolvedValue(pending);
    p.sysmlBlob.findMany.mockResolvedValue([]);
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    enqueueParse('c1');
    await vi.advanceTimersByTimeAsync(31 * 10_000 + 500);
    expect(fetchMock).toHaveBeenCalledTimes(31); // first try + 30 retries
    expect(p.sysmlCommit.update).toHaveBeenCalledTimes(1);
    const data = p.sysmlCommit.update.mock.calls[0][0].data;
    expect(data.parseStatus).toBe('failed');
    expect(data.parseResult.reason).toBe('pilot_unavailable');
    expect(data.parseResult.issues[0]).toMatchObject({ severity: 'error' });
    expect(data.parseResult.issues[0].message).toMatch(/unavailable after 30 retries/);
  });

  it('marks a pilot error as pilot_error (not re-queued later)', async () => {
    p.sysmlCommit.findUnique.mockResolvedValue(pending);
    p.sysmlBlob.findMany.mockResolvedValue([]);
    fetchMock.mockResolvedValue(new Response('boom', { status: 500 }));
    enqueueParse('c1');
    await vi.waitFor(() => expect(p.sysmlCommit.update).toHaveBeenCalled());
    expect(p.sysmlCommit.update.mock.calls[0][0].data.parseResult.reason).toBe('pilot_error');
  });
});

describe('requeueUnavailableCommits', () => {
  const healthy = () => new Response(JSON.stringify({ status: 'ok' }), { status: 200 });

  it('selects only failed commits whose reason is pilot_unavailable', async () => {
    fetchMock.mockResolvedValue(healthy());
    await requeueUnavailableCommits();
    expect(p.sysmlCommit.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { parseStatus: 'failed', parseResult: { path: ['reason'], equals: 'pilot_unavailable' } },
    }));
  });

  it('re-queues them as pending once the pilot reports healthy', async () => {
    p.sysmlCommit.findMany.mockResolvedValueOnce([{ id: 'c1' }, { id: 'c2' }]);
    fetchMock.mockResolvedValue(healthy());
    expect(await requeueUnavailableCommits()).toBe(2);
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/health$/);
    const call = p.sysmlCommit.updateMany.mock.calls[0][0];
    expect(call.where).toEqual({ id: { in: ['c1', 'c2'] }, parseStatus: 'failed' });
    expect(call.data.parseStatus).toBe('pending');
    // the worker picks them up
    await vi.waitFor(() => expect(p.sysmlCommit.findUnique).toHaveBeenCalledWith({ where: { id: 'c1' } }));
  });

  it('leaves them failed while the pilot is still down or loading', async () => {
    p.sysmlCommit.findMany.mockResolvedValue([{ id: 'c1' }]);
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect(await requeueUnavailableCommits()).toBe(0);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ status: 'loading' }), { status: 200 }));
    expect(await requeueUnavailableCommits()).toBe(0);
    expect(p.sysmlCommit.updateMany).not.toHaveBeenCalled();
  });

  it('does not probe the pilot when nothing needs re-queuing', async () => {
    expect(await requeueUnavailableCommits()).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('commitParseStatus (MCP write responses)', () => {
  it('reports the stored status, so an unchanged write shows its parsed head as ok', async () => {
    p.sysmlCommit.findUnique.mockResolvedValueOnce({ parseStatus: 'ok' });
    expect(await commitParseStatus('head')).toBe('ok');
    expect(p.sysmlCommit.findUnique).toHaveBeenCalledWith({ where: { id: 'head' }, select: { parseStatus: true } });
  });

  it('falls back to pending for an unknown id', async () => {
    expect(await commitParseStatus('missing')).toBe('pending');
  });
});
