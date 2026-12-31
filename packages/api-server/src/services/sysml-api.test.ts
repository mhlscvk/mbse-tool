import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../db.js', () => ({
  prisma: {
    project: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    startupMember: { findMany: vi.fn() },
    user: { findUnique: vi.fn() },
    sysmlCommit: { findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn() },
    sysmlCommitElement: { findMany: vi.fn(), findUnique: vi.fn() },
    sysmlElementData: { findMany: vi.fn() },
    sysmlBlob: { findUnique: vi.fn() },
  },
}));
vi.mock('../lib/auth-helpers.js', () => ({ assertProjectAccess: vi.fn() }));
vi.mock('./project-share-ops.js', () => ({ sharedProjectsFor: vi.fn(async () => new Map()) }));
vi.mock('./sysml-commits.js', () => ({ ensureInitialCommit: vi.fn() }));
vi.mock('./sysml-library.js', () => ({
  getLibraryElement: vi.fn(),
  LibraryUnavailable: class LibraryUnavailable extends Error {},
}));

import { prisma } from '../db.js';
import { assertProjectAccess } from '../lib/auth-helpers.js';
import * as api from './sysml-api.js';
import { getLibraryElement, LibraryUnavailable } from './sysml-library.js';
import { projectUuid, mainBranchUuid } from '../lib/sysml-uuid.js';

const p = prisma as any;
const access = assertProjectAccess as unknown as ReturnType<typeof vi.fn>;
const library = getLibraryElement as unknown as ReturnType<typeof vi.fn>;

const PROJECT = {
  id: 'cmprojpayandacore000001', name: 'PayandaCore', description: null,
  createdAt: new Date('2026-12-01T10:00:00Z'), updatedAt: new Date('2026-12-02T09:00:00Z'),
  sysmlUuid: projectUuid('cmprojpayandacore000001'),
};
const PID = PROJECT.sysmlUuid;
const COMMIT_ID = '11111111-2222-4333-8444-555555555555';
const page = (o: Partial<api.Page> = {}): api.Page => ({ size: 100, ...o });

beforeEach(() => {
  vi.clearAllMocks();
  access.mockResolvedValue({ allowed: true, isSystem: false, isAdmin: false });
  p.project.findUnique.mockResolvedValue(PROJECT);
  p.startupMember.findMany.mockResolvedValue([]);
  library.mockResolvedValue(null);
});

describe('pagination', () => {
  const items = ['a', 'b', 'c', 'd', 'e'];
  it('first page, then page[after], then page[before]', () => {
    expect(api.paginate(items, x => x, page({ size: 2 }))).toEqual({ items: ['a', 'b'], next: 'b', prev: undefined });
    expect(api.paginate(items, x => x, page({ size: 2, after: 'b' }))).toEqual({ items: ['c', 'd'], next: 'd', prev: 'c' });
    expect(api.paginate(items, x => x, page({ size: 2, before: 'c' }))).toEqual({ items: ['a', 'b'], next: 'b', prev: undefined });
  });
  it('parses page[...] from nested and flat query forms and caps the size', () => {
    expect(api.parsePage({ page: { size: '5', after: 'x' } })).toEqual({ size: 5, after: 'x', before: undefined });
    expect(api.parsePage({ 'page[size]': '5000' }).size).toBe(1000);
    expect(() => api.parsePage({ page: { size: '0' } })).toThrow(api.ApiError);
    expect(() => api.parsePage({ page: { after: 'a', before: 'b' } })).toThrow(api.ApiError);
  });
  it('rejects unknown cursors', () => {
    expect(() => api.paginate(items, x => x, page({ after: 'zz' }))).toThrow(api.ApiError);
  });
});

describe('projects', () => {
  it('lists only owned and startup-member projects in the OMG Project shape', async () => {
    p.project.findMany.mockResolvedValue([PROJECT]);
    const r = await api.listProjects('u1', page());
    const where = p.project.findMany.mock.calls[0][0].where;
    expect(where).toEqual({ OR: [{ ownerId: 'u1' }] });
    expect(r.items[0]).toEqual({
      '@id': PID, '@type': 'Project', alias: [], created: '2026-12-01T10:00:00.000Z',
      defaultBranch: { '@id': mainBranchUuid(PID) }, description: null, name: 'PayandaCore',
    });
  });

  it('shows the plan draft only on a project opened from one', async () => {
    p.project.findUnique.mockResolvedValue({ ...PROJECT, planDraft: { draftId: 'pd-1' } });
    expect(await api.getProject(PID, 'u1')).toMatchObject({ '@id': PID, 'x-systemodel-plan-draft': 'pd-1' });
    p.project.findUnique.mockResolvedValue({ ...PROJECT, planDraft: null });
    expect(await api.getProject(PID, 'u1')).not.toHaveProperty('x-systemodel-plan-draft');
  });

  it('backfilling the API id (listing, lookup by internal id) keeps updatedAt', async () => {
    const legacy = { ...PROJECT, sysmlUuid: null };
    p.project.findMany.mockResolvedValue([legacy]);
    p.project.update.mockResolvedValue({});
    await api.listProjects('u1', page());
    p.project.findUnique.mockResolvedValue({ ...PROJECT, sysmlUuid: null });
    await api.getProject(PROJECT.id, 'u1');
    expect(p.project.update).toHaveBeenCalledTimes(2);
    for (const [args] of p.project.update.mock.calls) {
      expect(args.data).toEqual({ sysmlUuid: PID, updatedAt: PROJECT.updatedAt });
    }
  });

  it('includes projects of startups the user belongs to', async () => {
    p.startupMember.findMany.mockResolvedValue([{ startupId: 's1' }]);
    p.project.findMany.mockResolvedValue([]);
    await api.listProjects('u1', page());
    expect(p.project.findMany.mock.calls[0][0].where.OR[1]).toEqual({ projectType: 'STARTUP', startupId: { in: ['s1'] } });
  });

  it("another user's project is 404, not 403", async () => {
    access.mockResolvedValue({ allowed: false, isSystem: false, isAdmin: false });
    await expect(api.getProject(PID, 'intruder')).rejects.toMatchObject({ status: 404 });
  });

  it('accepts the internal project id as well as the API UUID', async () => {
    await api.getProject(PROJECT.id, 'u1');
    expect(p.project.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: PROJECT.id } }));
  });
});

describe('branches and commits', () => {
  it('exposes a single main branch whose head is the newest commit', async () => {
    p.sysmlCommit.findFirst.mockResolvedValue({ id: COMMIT_ID });
    const r = await api.listBranches(PID, 'u1', undefined, page());
    expect(r.items).toEqual([{
      '@id': mainBranchUuid(PID), '@type': 'Branch', alias: [], created: '2026-12-01T10:00:00.000Z',
      deleted: null, description: null, head: { '@id': COMMIT_ID }, name: 'main',
      owningProject: { '@id': PID }, referencedCommit: { '@id': COMMIT_ID },
    }]);
  });

  it('commit carries the OMG fields plus x-systemodel-parse', async () => {
    p.sysmlCommit.findFirst.mockResolvedValue({
      id: COMMIT_ID, createdAt: new Date('2026-12-04T12:00:00Z'), description: 'mcp: update SensorPod.sysml',
      previousCommitId: 'prev', parseStatus: 'ok', idScheme: 1, pilotVersion: '0.63.1', elementCount: 946,
      parsedAt: new Date('2026-12-04T12:00:03Z'), source: 'mcp',
      parseResult: { issues: [{ severity: 'warning', message: 'w' }, { severity: 'error', message: 'e' }], warnings: [], files: [] },
    });
    const c = await api.getCommit(PID, COMMIT_ID, 'u1');
    expect(Object.keys(c).filter(k => !k.startsWith('x-')).sort())
      .toEqual(['@id', '@type', 'alias', 'created', 'description', 'name', 'owningProject', 'previousCommit'].sort());
    expect(c.previousCommit).toEqual([{ '@id': 'prev' }]);
    expect(c['x-systemodel-parse']).toMatchObject({ status: 'ok', idScheme: 1, elementCount: 946, errors: 1 });
  });

  it('x-systemodel-parse lists each issue once, with its source; errors is the count', async () => {
    const base = {
      id: COMMIT_ID, createdAt: new Date('2026-12-04T12:00:00Z'), description: null, previousCommitId: null,
      idScheme: 1, pilotVersion: '0.63.1', elementCount: 0, parsedAt: null, source: 'mcp',
    };
    p.sysmlCommit.findFirst.mockResolvedValue({
      ...base, parseStatus: 'partial',
      parseResult: { issues: [{ severity: 'error', line: 3, message: 'e' }, { severity: 'warning', line: 5, message: 'w' }], warnings: [], files: [] },
    });
    const x = (await api.getCommit(PID, COMMIT_ID, 'u1'))['x-systemodel-parse'];
    expect(x.issues).toEqual([
      { severity: 'error', line: 3, message: 'e', source: 'SysML Pilot' },
      { severity: 'warning', line: 5, message: 'w', source: 'SysML Pilot' },
    ]);
    expect(x.errors).toBe(1);
    expect(JSON.stringify(x).match(/"message":"e"/g)).toHaveLength(1); // not repeated

    // A failed parse (pilot unavailable): Systemodel's own message.
    p.sysmlCommit.findFirst.mockResolvedValue({
      ...base, parseStatus: 'failed',
      parseResult: { reason: 'pilot_unavailable', issues: [{ file: '', severity: 'error', line: 0, column: 0, message: 'SysML pilot unavailable' }], warnings: [], files: [] },
    });
    const f = (await api.getCommit(PID, COMMIT_ID, 'u1'))['x-systemodel-parse'];
    expect(f.issues[0].source).toBe('Systemodel');
    expect(f.errors).toBe(1);
  });
});

describe('elements', () => {
  beforeEach(() => {
    p.sysmlCommit.findFirst.mockResolvedValue({ id: COMMIT_ID, parseStatus: 'ok' });
  });

  it('pages elements by id and returns their stored JSON', async () => {
    p.sysmlCommitElement.findMany.mockResolvedValue([
      { elementId: 'a', dataSha256: 'h1' }, { elementId: 'b', dataSha256: 'h2' },
    ]);
    p.sysmlElementData.findMany.mockResolvedValue([
      { sha256: 'h1', data: { '@id': 'a', '@type': 'Package' } },
      { sha256: 'h2', data: { '@id': 'b', '@type': 'PartDefinition' } },
    ]);
    const r = await api.listElements(PID, COMMIT_ID, 'u1', undefined, page({ size: 1 }));
    expect(r.items).toEqual([{ '@id': 'a', '@type': 'Package' }]);
    expect(r.next).toBe('a');
  });

  it('roots filter on isRoot', async () => {
    p.sysmlCommitElement.findMany.mockResolvedValue([]);
    await api.listRoots(PID, COMMIT_ID, 'u1', undefined, page());
    expect(p.sysmlCommitElement.findMany.mock.calls[0][0].where).toEqual({ commitId: COMMIT_ID, isRoot: true });
  });

  it('relationships honour direction', async () => {
    const el = '99999999-2222-4333-8444-555555555555';
    p.sysmlCommitElement.findUnique.mockResolvedValue({ elementId: el });
    p.sysmlCommitElement.findMany.mockResolvedValue([]);
    await api.listRelationships(PID, COMMIT_ID, el, 'out', 'u1', undefined, page());
    expect(p.sysmlCommitElement.findMany.mock.calls[0][0].where).toEqual({ commitId: COMMIT_ID, OR: [{ sourceIds: { has: el } }] });
    await api.listRelationships(PID, COMMIT_ID, el, 'both', 'u1', undefined, page());
    expect(p.sysmlCommitElement.findMany.mock.calls[1][0].where.OR).toHaveLength(2);
    expect(() => api.parseDirection('sideways')).toThrow(api.ApiError);
  });

  it('unknown element is 404', async () => {
    p.sysmlCommitElement.findUnique.mockResolvedValue(null);
    await expect(api.getElement(PID, COMMIT_ID, '99999999-2222-4333-8444-555555555555', 'u1'))
      .rejects.toMatchObject({ status: 404 });
  });

  it('an id not in the commit resolves to its standard library element (kg in `0.9 [kg]`)', async () => {
    const KG = 'bb1d79c2-1306-5b35-a807-93e46fc3431c';
    const summary = {
      '@id': KG, '@type': 'AttributeUsage', elementId: KG, declaredName: 'kilogram', declaredShortName: 'kg',
      name: 'kilogram', shortName: 'kg', qualifiedName: 'SI::kilogram', isLibraryElement: true,
    };
    p.sysmlCommitElement.findUnique.mockResolvedValue(null);
    library.mockResolvedValue(summary);
    await expect(api.getElement(PID, COMMIT_ID, KG.toUpperCase(), 'u1')).resolves.toEqual(summary);
    expect(library).toHaveBeenCalledWith(KG.toUpperCase());
  });

  it('elements of the commit never go to the library', async () => {
    p.sysmlCommitElement.findUnique.mockResolvedValue({ dataSha256: 'h1' });
    p.sysmlElementData.findMany.mockResolvedValue([{ sha256: 'h1', data: { '@id': 'x', '@type': 'PartUsage' } }]);
    await api.getElement(PID, COMMIT_ID, '99999999-2222-4333-8444-555555555555', 'u1');
    expect(library).not.toHaveBeenCalled();
  });

  it('library lookup unavailable is 503, not 404', async () => {
    p.sysmlCommitElement.findUnique.mockResolvedValue(null);
    library.mockRejectedValue(new LibraryUnavailable('down'));
    await expect(api.getElement(PID, COMMIT_ID, '99999999-2222-4333-8444-555555555555', 'u1'))
      .rejects.toMatchObject({ status: 503 });
  });

  it('library lookup needs project access first', async () => {
    access.mockRejectedValue(Object.assign(new Error('Forbidden'), { statusCode: 403 }));
    await expect(api.getElement(PID, COMMIT_ID, 'bb1d79c2-1306-5b35-a807-93e46fc3431c', 'u1')).rejects.toThrow();
    expect(library).not.toHaveBeenCalled();
  });

  it('commit of another project is 404', async () => {
    p.sysmlCommit.findFirst.mockResolvedValue(null);
    await expect(api.listElements(PID, COMMIT_ID, 'u1', undefined, page())).rejects.toMatchObject({ status: 404 });
  });
});

describe('getByUrl (MCP sysml_api_get)', () => {
  const opts = { defaultPageSize: 25, maxChars: 1_000_000 };
  const three = () => [PROJECT, { ...PROJECT, id: 'p2', sysmlUuid: projectUuid('p2') }, { ...PROJECT, id: 'p3', sysmlUuid: projectUuid('p3') }];

  it('accepts /projects, /api/sysml/v2/projects and a full URL alike', async () => {
    p.project.findMany.mockResolvedValue([PROJECT]);
    for (const path of ['/projects', '/api/sysml/v2/projects', 'https://systemodel.com/api/sysml/v2/projects']) {
      const r = await api.getByUrl(path, 'u1', undefined, opts);
      expect(r.status).toBe(200);
      expect((r.body as any[])[0]['@id']).toBe(PID);
    }
  });

  it('applies the same access rule as REST: another user\'s project is 404', async () => {
    access.mockResolvedValue({ allowed: false, isSystem: false, isAdmin: false });
    const r = await api.getByUrl(`/projects/${PID}`, 'intruder', undefined, opts);
    expect(r).toEqual({ status: 404, body: { '@type': 'Error', description: 'Project not found' } });
  });

  it('pages lists and returns links that carry the page size and other params', async () => {
    p.project.findMany.mockResolvedValue(three());
    const r = await api.getByUrl('/projects', 'u1', undefined, { ...opts, query: { 'page[size]': '2' } });
    const first = (r.body as any[]).map(x => x['@id']);
    expect(first.length).toBe(2);
    expect(r.links?.next).toBe(`/projects?page[after]=${first[1]}&page[size]=2`);
    const r2 = await api.getByUrl(r.links!.next!, 'u1', undefined, opts);
    const second = (r2.body as any[]).map(x => x['@id']);
    expect(second.length).toBe(1);
    expect(first).not.toContain(second[0]);
    expect(r2.links?.prev).toBe(`/projects?page[before]=${second[0]}&page[size]=2`);
  });

  it('uses the MCP default page size when none is given', async () => {
    p.project.findMany.mockResolvedValue(three());
    const r = await api.getByUrl('/projects', 'u1', undefined, { ...opts, defaultPageSize: 1 });
    expect((r.body as unknown[]).length).toBe(1);
  });

  it('refuses a response over the size limit with a hint', async () => {
    p.project.findMany.mockResolvedValue(three());
    const r = await api.getByUrl('/projects', 'u1', undefined, { ...opts, maxChars: 100 });
    expect(r.status).toBe(413);
    expect((r.body as any).description).toMatch(/smaller page\[size\]/);
  });

  it('unknown paths and bad parameters come back as API errors, not exceptions', async () => {
    expect((await api.getByUrl('/nope', 'u1', undefined, opts)).status).toBe(404);
    expect((await api.getByUrl('/projects/x/commits/y/elements/z/relationships?direction=up', 'u1', undefined, opts)).status).toBe(400);
    expect((await api.getByUrl('/projects', 'u1', undefined, { ...opts, query: { 'page[size]': '0' } })).status).toBe(400);
  });
});

describe('commit source files (x-systemodel-files)', () => {
  const FILES = [{ fileId: 'f2', name: 'PanBasligi.sysml', sha256: 'bb' }, { fileId: 'f1', name: 'A.sysml', sha256: 'aa' }];
  beforeEach(() => {
    p.sysmlCommit.findFirst.mockResolvedValue({ id: COMMIT_ID });
    p.sysmlCommit.findUnique.mockResolvedValue({ files: FILES });
  });

  it('lists names and hashes of the commit, sorted, without contents', async () => {
    expect(await api.listCommitFiles(PID, COMMIT_ID, 'u1')).toEqual([
      { name: 'A.sysml', sha256: 'aa' }, { name: 'PanBasligi.sysml', sha256: 'bb' }]);
  });

  it('returns one file as text from its content-addressed blob', async () => {
    p.sysmlBlob.findUnique.mockResolvedValue({ sha256: 'bb', content: 'package P {}' });
    expect(await api.getCommitFile(PID, COMMIT_ID, 'PanBasligi.sysml', 'u1')).toEqual({
      name: 'PanBasligi.sysml', sha256: 'bb', commit: COMMIT_ID, content: 'package P {}' });
  });

  it('unknown file name is 404 and the route is reachable through dispatchGet', async () => {
    await expect(api.getCommitFile(PID, COMMIT_ID, 'yok.sysml', 'u1')).rejects.toMatchObject({ status: 404 });
    p.sysmlBlob.findUnique.mockResolvedValue({ sha256: 'aa', content: 'x' });
    const out = await api.dispatchGet(`/projects/${PID}/commits/${COMMIT_ID}/x-systemodel-files/A.sysml`, {}, 'u1');
    expect((out.body as any).content).toBe('x');
  });
});
