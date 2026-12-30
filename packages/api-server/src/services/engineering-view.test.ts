import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const COMMIT = '11111111-1111-4111-8111-111111111111';
const HEAD = '22222222-2222-4222-8222-222222222222';
const PROJECT_API = '33333333-3333-4333-8333-333333333333';

const prismaMock = vi.hoisted(() => ({
  sysmlCommit: { findUnique: vi.fn(), findFirst: vi.fn() },
  sysmlBlob: { findMany: vi.fn() },
  sysmlCommitView: { findUnique: vi.fn(), upsert: vi.fn(async (_args: { create: { commitId: string; sha256: string; pilotVersion: string }; update: { sha256: string } }) => ({})) },
  sysmlViewData: { findUnique: vi.fn(), createMany: vi.fn(async (_args: { data: { sha256: string }[] }) => ({ count: 1 })) },
  $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
}));
vi.mock('../db.js', () => ({ prisma: prismaMock }));
vi.mock('./sysml-api.js', () => ({
  ApiError: class ApiError extends Error { constructor(public status: number, message: string) { super(message); } },
  resolveProject: vi.fn(async () => ({ id: 'proj1', sysmlUuid: PROJECT_API })),
}));
vi.mock('./sysml-commits.js', () => ({ ensureInitialCommit: vi.fn(async () => undefined), pilotUrl: () => 'http://pilot.test' }));

import { getEngineeringView, ensureView, ViewPending, storedUnmappedFor, _resetViewCache } from './engineering-view.js';
import { VIEW_EXPORTER_REVISION } from '../config/constants.js';

const example = JSON.parse(readFileSync(new URL('../../../../sozlesme/gorunum/v1/ornek.json', import.meta.url), 'utf-8'));
const { parse: _drop, ...exampleBody } = example;
const pilotAnswer = (over: Record<string, unknown> = {}) => ({
  ...exampleBody, status: 'ok', files: [{ name: 'A.sysml', status: 'ok' }, { name: 'PayandaCore.library.sysml', status: 'ok' }],
  issues: [{ file: 'PayandaCore.library.sysml', severity: 'warning', line: 1, column: 1, message: 'x' }], extra: 'dropped', ...over,
});
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  _resetViewCache();
  fetchMock = vi.fn(async () => reply(pilotAnswer()));
  vi.stubGlobal('fetch', fetchMock);
  prismaMock.sysmlCommit.findFirst.mockReset().mockResolvedValue({ id: COMMIT });
  prismaMock.sysmlCommit.findUnique.mockReset().mockResolvedValue({ files: [{ name: 'A.sysml', sha256: 'aa' }] });
  prismaMock.sysmlCommitView.findUnique.mockReset().mockResolvedValue(null);
  prismaMock.sysmlViewData.findUnique.mockReset().mockResolvedValue(null);
  prismaMock.sysmlCommitView.upsert.mockClear();
  prismaMock.sysmlViewData.createMany.mockClear();
  prismaMock.sysmlBlob.findMany.mockReset().mockResolvedValue([{ sha256: 'aa', content: 'package A {}' }]);
  process.env.INTERNAL_API_TOKEN = 'internal-test-value';
});
afterEach(() => { vi.unstubAllGlobals(); delete process.env.INTERNAL_API_TOKEN; });

describe('getEngineeringView', () => {
  it('asks the pilot for a view of the commit files and cuts the answer to the contract', async () => {
    const view = await getEngineeringView(PROJECT_API, COMMIT, 'u1') as Record<string, unknown>;
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://pilot.test/parse');
    expect(init.headers['x-internal-token']).toBe('internal-test-value');
    const sent = JSON.parse(init.body);
    expect(sent.view).toEqual({ projectId: PROJECT_API, commitId: COMMIT });
    expect(sent.files.map((f: { name: string }) => f.name)).toContain('A.sysml');
    expect(view.extra).toBeUndefined();
    expect(view.status).toBeUndefined();
    expect(view.parse).toEqual({ status: 'ok', files: [{ name: 'A.sysml', status: 'ok' }], issues: [] });
  });

  it('gives the view of a model that defines a name twice: qualified names may repeat, ids may not be missing', async () => {
    const [first] = exampleBody.partDefinitions;
    const twin = { ...first, id: '44444444-4444-5444-8444-444444444444' };
    fetchMock.mockImplementation(async () => reply(pilotAnswer({ partDefinitions: [first, twin] })));
    const view = await getEngineeringView(PROJECT_API, COMMIT, 'u1') as unknown as { partDefinitions: { qualifiedName: string }[] };
    expect(view.partDefinitions.map(d => d.qualifiedName)).toEqual([first.qualifiedName, first.qualifiedName]);
    _resetViewCache();
    fetchMock.mockImplementation(async () => reply(pilotAnswer({ partDefinitions: [first, { ...twin, qualifiedName: null }] })));
    await expect(getEngineeringView(PROJECT_API, COMMIT, 'u1')).rejects.toMatchObject({ status: 502 });
  });

  it('resolves "head" to the newest commit', async () => {
    prismaMock.sysmlCommit.findFirst.mockResolvedValue({ id: HEAD });
    await getEngineeringView(PROJECT_API, 'head', 'u1');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).view.commitId).toBe(HEAD);
  });

  it('keeps a view per commit: a second call does not ask the pilot again', async () => {
    await getEngineeringView(PROJECT_API, COMMIT, 'u1');
    await getEngineeringView(PROJECT_API, COMMIT, 'u1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('shares one pilot call between simultaneous requests for the same commit', async () => {
    await Promise.all([getEngineeringView(PROJECT_API, COMMIT, 'u1'), getEngineeringView(PROJECT_API, COMMIT, 'u2')]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refuses a commit that is not a UUID or not in the project (404)', async () => {
    await expect(getEngineeringView(PROJECT_API, 'nope', 'u1')).rejects.toMatchObject({ status: 404 });
    prismaMock.sysmlCommit.findFirst.mockResolvedValue(null);
    await expect(getEngineeringView(PROJECT_API, COMMIT, 'u1')).rejects.toMatchObject({ status: 404 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('503 when the pilot is down or loading, 502 on an error answer, and nothing is kept', async () => {
    fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await expect(getEngineeringView(PROJECT_API, COMMIT, 'u1')).rejects.toMatchObject({ status: 503 });
    fetchMock.mockResolvedValueOnce(reply({ error: 'Pilot is loading' }, 503));
    await expect(getEngineeringView(PROJECT_API, COMMIT, 'u1')).rejects.toMatchObject({ status: 503 });
    fetchMock.mockResolvedValueOnce(reply({ error: 'View failed' }, 500));
    await expect(getEngineeringView(PROJECT_API, COMMIT, 'u1')).rejects.toMatchObject({ status: 502 });
    await getEngineeringView(PROJECT_API, COMMIT, 'u1'); // a later call goes to the pilot again
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('502 when the pilot answers outside the contract', async () => {
    fetchMock.mockResolvedValueOnce(reply(pilotAnswer({ commitId: 5 })));
    await expect(getEngineeringView(PROJECT_API, COMMIT, 'u1')).rejects.toMatchObject({ status: 502 });
  });

  it('reports a failed parse in `parse` instead of refusing', async () => {
    fetchMock.mockResolvedValueOnce(reply(pilotAnswer({
      status: 'failed', files: [{ name: 'A.sysml', status: 'failed' }],
      issues: [{ file: 'A.sysml', severity: 'error', line: 1, column: 1, message: 'bad' }],
    })));
    const view = await getEngineeringView(PROJECT_API, COMMIT, 'u1') as { parse: { status: string; issues: unknown[] } };
    expect(view.parse.status).toBe('failed');
    expect(view.parse.issues).toHaveLength(1);
  });

  it('stores the view with the commit (content-addressed) after the pilot made it', async () => {
    await getEngineeringView(PROJECT_API, COMMIT, 'u1');
    const data = prismaMock.sysmlViewData.createMany.mock.calls[0][0].data[0];
    const link = prismaMock.sysmlCommitView.upsert.mock.calls[0][0].create;
    expect(link).toMatchObject({ commitId: COMMIT, sha256: data.sha256, pilotVersion: `ornek+r${VIEW_EXPORTER_REVISION}` });
    expect(data.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('serves a stored view without the pilot, also after the memory is gone (restart)', async () => {
    const stored = { ...exampleBody, commitId: COMMIT, parse: { status: 'ok', files: [], issues: [] } };
    prismaMock.sysmlCommitView.findUnique.mockResolvedValue({ sha256: 'ab', pilotVersion: `0.63.1+r${VIEW_EXPORTER_REVISION}` });
    prismaMock.sysmlViewData.findUnique.mockResolvedValue({ data: stored });
    await expect(getEngineeringView(PROJECT_API, COMMIT, 'u1')).resolves.toEqual(stored);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(prismaMock.sysmlCommitView.upsert).not.toHaveBeenCalled();
  });

  it('makes a stored view again when it was made before behavior flows were in the view', async () => {
    const old = { ...exampleBody, commitId: COMMIT, partDefinitions: exampleBody.partDefinitions.map(({ flows: _f, ...d }: Record<string, unknown>) => d) };
    prismaMock.sysmlCommitView.findUnique.mockResolvedValue({ sha256: 'ab' });
    prismaMock.sysmlViewData.findUnique.mockResolvedValue({ data: old });
    const view = await getEngineeringView(PROJECT_API, COMMIT, 'u1') as { partDefinitions: { flows: unknown[] }[] };
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(view.partDefinitions.every(d => Array.isArray(d.flows))).toBe(true);
    const link = prismaMock.sysmlCommitView.upsert.mock.calls[0][0];
    expect(link.update.sha256).toBe(link.create.sha256);
  });

  it('makes a stored view with action nodes again when an older revision made it, any other view not', async () => {
    const stored = { ...exampleBody, commitId: COMMIT };
    const stateOnly = { ...stored, partDefinitions: stored.partDefinitions.map((d: { flows: { kind: string }[] }) =>
      ({ ...d, flows: d.flows.filter(f => f.kind === 'state') })) };
    const calls = async (pilotVersion: string, data: unknown) => {
      _resetViewCache();
      fetchMock.mockClear();
      prismaMock.sysmlCommitView.findUnique.mockResolvedValue({ sha256: 'ab', pilotVersion });
      prismaMock.sysmlViewData.findUnique.mockResolvedValue({ data });
      await getEngineeringView(PROJECT_API, COMMIT, 'u1');
      return fetchMock.mock.calls.length;
    };
    expect(await calls('0.63.1', stored)).toBe(1);
    expect(await calls('0.63.1+r5', stored)).toBe(1);
    // States only: made again just when it has an entry, do, exit or effect, whose assignments may be missing or conditional.
    type Flow = { nodes: Record<string, unknown>[]; edges: Record<string, unknown>[] };
    const bare = (x: Record<string, unknown>) => Object.fromEntries(Object.entries(x).filter(([k]) => !/Assigns$|Conditional$|^(?:entry|do|exit|effect)$/.test(k)));
    const plain = { ...stateOnly, partDefinitions: stateOnly.partDefinitions.map((d: { flows: Flow[] }) =>
      ({ ...d, flows: d.flows.map(f => ({ ...f, nodes: f.nodes.map(bare), edges: f.edges.map(bare) })) })) };
    const withOne = (part: 'nodes' | 'edges', key: string, value: unknown = [{ target: 'x' }]) => ({ ...plain, partDefinitions: [...plain.partDefinitions,
      { ...plain.partDefinitions[0], flows: [{ kind: 'state', nodes: [], edges: [], [part]: [{ id: 'x', [key]: value }] }] }] });
    expect(await calls('0.63.1+r5', plain)).toBe(0);
    expect(await calls('0.63.1+r5', withOne('nodes', 'entryAssigns'))).toBe(1);
    expect(await calls('0.63.1+r5', withOne('edges', 'effectAssigns'))).toBe(1);
    expect(await calls('0.63.1+r5', withOne('nodes', 'entry', 'ilk'))).toBe(1);
    expect(await calls('0.63.1+r5', withOne('edges', 'effect', null))).toBe(0);
    expect(await calls('0.63.1+r6', withOne('nodes', 'entryConditional', ['x']))).toBe(1);
    expect(await calls('0.63.1+r6', plain)).toBe(0);
    expect(await calls(`0.63.1+r${VIEW_EXPORTER_REVISION}`, stored)).toBe(0);
  });

  it('stores nothing when the pilot fails', async () => {
    fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await expect(getEngineeringView(PROJECT_API, COMMIT, 'u1')).rejects.toMatchObject({ status: 503 });
    expect(prismaMock.sysmlCommitView.upsert).not.toHaveBeenCalled();
  });

  it('answers 503 with a retry time while the view is still being made, and keeps making it', async () => {
    vi.useFakeTimers();
    try {
      let release!: (r: Response) => void;
      fetchMock.mockImplementationOnce(() => new Promise<Response>(r => { release = r; }));
      const asked = getEngineeringView(PROJECT_API, COMMIT, 'u1');
      const outcome = asked.then(() => 'view', e => e);
      await vi.advanceTimersByTimeAsync(6_000);
      const err = await outcome;
      expect(err).toBeInstanceOf(ViewPending);
      expect(err).toMatchObject({ status: 503, retryAfter: 3 });
      release(reply(pilotAnswer()));
      await vi.advanceTimersByTimeAsync(10);
      // the next request finds the finished view without another pilot call
      await expect(getEngineeringView(PROJECT_API, COMMIT, 'u1')).resolves.toMatchObject({ commitId: example.commitId });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ensureView (new commit) shares the one pilot call with a request', async () => {
    const [a, b] = await Promise.all([ensureView('proj1', COMMIT, PROJECT_API), getEngineeringView(PROJECT_API, COMMIT, 'u1')]);
    expect(a).toEqual(b);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('storedUnmappedFor', () => {
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');
  const files = [{ name: 'f1', content: 'A' }, { name: 'f2', content: 'B' }];
  const snapshot = (over: Record<string, string> = {}) => [
    { fileId: 'f1', name: 'a.sysml', sha256: over.f1 ?? sha('A') },
    { fileId: 'f2', name: 'b.sysml', sha256: over.f2 ?? sha('B') },
  ];
  beforeEach(() => {
    prismaMock.sysmlCommitView.findUnique.mockResolvedValue({ sha256: 'v', pilotVersion: `0.63.1+r${VIEW_EXPORTER_REVISION}` });
    prismaMock.sysmlViewData.findUnique.mockResolvedValue({ data: { unmapped: [{ kind: 'X' }] } });
  });

  it('gives the unmapped list of the newest commit when it holds exactly these files', async () => {
    prismaMock.sysmlCommit.findFirst.mockResolvedValue({ id: COMMIT, files: snapshot() });
    await expect(storedUnmappedFor('proj1', files)).resolves.toEqual([{ kind: 'X' }]);
  });

  it('gives null when a file differs (web save still waiting) or the commit has other files', async () => {
    prismaMock.sysmlCommit.findFirst.mockResolvedValue({ id: COMMIT, files: snapshot({ f2: sha('old') }) });
    await expect(storedUnmappedFor('proj1', files)).resolves.toBeNull();
    prismaMock.sysmlCommit.findFirst.mockResolvedValue({ id: COMMIT, files: snapshot().slice(0, 1) });
    await expect(storedUnmappedFor('proj1', files)).resolves.toBeNull();
  });

  it('gives null when the commit has no stored view yet', async () => {
    prismaMock.sysmlCommit.findFirst.mockResolvedValue({ id: COMMIT, files: snapshot() });
    prismaMock.sysmlCommitView.findUnique.mockResolvedValue(null);
    await expect(storedUnmappedFor('proj1', files)).resolves.toBeNull();
  });

  it('gives null for a view made by an older exporter revision', async () => {
    prismaMock.sysmlCommit.findFirst.mockResolvedValue({ id: COMMIT, files: snapshot() });
    prismaMock.sysmlCommitView.findUnique.mockResolvedValue({ sha256: 'v', pilotVersion: '0.63.1' });
    await expect(storedUnmappedFor('proj1', files)).resolves.toBeNull();
  });

  it('knows which ViewExporter.java the revision stands for (raise VIEW_EXPORTER_REVISION, then update the hash)', () => {
    const source = readFileSync(new URL('../../../sysml-pilot/src/com/systemodel/pilot/ViewExporter.java', import.meta.url), 'utf-8');
    expect([VIEW_EXPORTER_REVISION, sha(source.replace(/\r\n/g, '\n'))])
      .toEqual([7, '97c91b4ba538b9e8606382a96398624407dcb9a9ef755b46c64e3b0bed2db63f']);
  });
});

