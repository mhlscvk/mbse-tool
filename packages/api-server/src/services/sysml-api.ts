/**
 * Read side of the SysML v2 API (Systems Modeling API and Services 1.0,
 * read-only subset): projects, the single `main` branch, commits, elements,
 * roots and relationships. Response shapes follow the OMG OpenAPI schemas;
 * the additions are `x-systemodel-plan-draft` on projects opened from a plan
 * draft, `x-systemodel-parse` on commits and standard library
 * element summaries from elements/{id} (see sysml-library.ts).
 *
 * Access: listing = projects the caller owns plus projects of startups they
 * belong to (other users' projects are never listed). Single-project access =
 * the same role-based read rule as MCP read_file (assertProjectAccess).
 */
import { isPayandaService } from './service-identity.js';
import { prisma } from '../db.js';
import { assertProjectAccess } from '../lib/auth-helpers.js';
import { sharedProjectsFor } from './project-share-ops.js';
import { projectUuid, mainBranchUuid, UUID_RE } from '../lib/sysml-uuid.js';
import { SYSML_PAGE_SIZE_DEFAULT, SYSML_PAGE_SIZE_MAX, SYSML_PARSE_WAIT_MS } from '../config/constants.js';
import { ensureInitialCommit } from './sysml-commits.js';
import { getLibraryElement, LibraryUnavailable } from './sysml-library.js';

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const notFound = (what: string) => new ApiError(404, `${what} not found`);

export interface Page { after?: string; before?: string; size: number }

export interface PageResult<T> { items: T[]; next?: string; prev?: string }

export function parsePage(query: Record<string, unknown>): Page {
  // Express parses "page[size]=10" either as page: {size} (qs) or a flat key.
  const nested = (query.page && typeof query.page === 'object' ? query.page : {}) as Record<string, unknown>;
  const pick = (k: string) => {
    const v = nested[k] ?? query[`page[${k}]`];
    return typeof v === 'string' && v.length > 0 ? v : undefined;
  };
  const rawSize = pick('size');
  let size = SYSML_PAGE_SIZE_DEFAULT;
  if (rawSize !== undefined) {
    const n = Number(rawSize);
    if (!Number.isInteger(n) || n < 1) throw new ApiError(400, 'page[size] must be a positive integer');
    size = Math.min(n, SYSML_PAGE_SIZE_MAX);
  }
  const after = pick('after');
  const before = pick('before');
  if (after && before) throw new ApiError(400, 'Use page[after] or page[before], not both');
  return { after, before, size };
}

/**
 * Keyset pagination over a list already sorted by `key`. `before` returns the
 * page that ends right before the cursor.
 */
export function paginate<T>(sorted: T[], key: (t: T) => string, page: Page): PageResult<T> {
  let start = 0;
  let end = sorted.length;
  if (page.after) {
    const i = sorted.findIndex(t => key(t) === page.after);
    if (i < 0) throw new ApiError(400, 'Unknown page[after] cursor');
    start = i + 1;
    end = Math.min(sorted.length, start + page.size);
  } else if (page.before) {
    const i = sorted.findIndex(t => key(t) === page.before);
    if (i < 0) throw new ApiError(400, 'Unknown page[before] cursor');
    end = i;
    start = Math.max(0, end - page.size);
  } else {
    end = Math.min(sorted.length, page.size);
  }
  const items = sorted.slice(start, end);
  return {
    items,
    next: end < sorted.length && items.length > 0 ? key(items[items.length - 1]) : undefined,
    prev: start > 0 && items.length > 0 ? key(items[0]) : undefined,
  };
}

// ── Projects ────────────────────────────────────────────────────────────────

type ProjectRow = {
  id: string; name: string; description: string | null; createdAt: Date; updatedAt: Date; sysmlUuid: string | null;
  planDraft?: { draftId: string } | null;
};

function projectJson(p: ProjectRow) {
  const id = p.sysmlUuid ?? projectUuid(p.id);
  return {
    '@id': id,
    '@type': 'Project',
    alias: [] as string[],
    created: p.createdAt.toISOString(),
    defaultBranch: { '@id': mainBranchUuid(id) },
    description: p.description ?? null,
    name: p.name,
    ...(p.planDraft ? { 'x-systemodel-plan-draft': p.planDraft.draftId } : {}),
  };
}

const PROJECT_SELECT = {
  id: true, name: true, description: true, createdAt: true, updatedAt: true, sysmlUuid: true,
  planDraft: { select: { draftId: true } },
} as const;

/**
 * Backfill of a system field: keeps updatedAt (Prisma's @updatedAt would set it
 * to now, and the project would look edited although no user changed it).
 */
function storeSysmlUuid(r: ProjectRow): Promise<unknown> {
  return prisma.project.update({
    where: { id: r.id },
    data: { sysmlUuid: r.sysmlUuid, updatedAt: r.updatedAt },
  }).catch(() => undefined);
}

/** The projects the user can read: own, of their startups, and shared with them. */
async function readableWhere(userId: string) {
  const memberships = await prisma.startupMember.findMany({ where: { userId }, select: { startupId: true } });
  const startupIds = memberships.map(m => m.startupId);
  const sharedIds = [...(await sharedProjectsFor(userId)).keys()];
  const service = await isPayandaService(userId);
  return {
    OR: [
      { ownerId: userId },
      ...(service ? [{ payandaLinked: true }] : []),
      ...(startupIds.length ? [{ projectType: 'STARTUP' as const, startupId: { in: startupIds } }] : []),
      ...(sharedIds.length ? [{ projectType: 'USER' as const, id: { in: sharedIds } }] : []),
    ],
  };
}

/** Internal id → API project id, for every project the user can read. */
export async function readableProjects(userId: string): Promise<Map<string, string>> {
  const rows = await prisma.project.findMany({ where: await readableWhere(userId), select: { id: true, sysmlUuid: true } });
  return new Map(rows.map(r => [r.id, r.sysmlUuid ?? projectUuid(r.id)]));
}

export async function listProjects(userId: string, page: Page) {
  const rows: ProjectRow[] = await prisma.project.findMany({ where: await readableWhere(userId), select: PROJECT_SELECT });

  // Store the deterministic API id so it can be looked up later.
  const missing = rows.filter(r => !r.sysmlUuid);
  for (const r of missing) {
    r.sysmlUuid = projectUuid(r.id);
    await storeSysmlUuid(r);
  }

  const sorted = rows.map(projectJson).sort((a, b) => a['@id'].localeCompare(b['@id']));
  return paginate(sorted, p => p['@id'], page);
}

/** Resolve an API project id (UUID, or the internal id) and check read access. */
export async function resolveProject(apiId: string, userId: string, userRole?: string): Promise<ProjectRow> {
  let row: ProjectRow | null = null;
  if (UUID_RE.test(apiId)) {
    row = await prisma.project.findUnique({ where: { sysmlUuid: apiId.toLowerCase() }, select: PROJECT_SELECT });
  } else if (/^[a-z0-9]{20,40}$/i.test(apiId)) {
    row = await prisma.project.findUnique({ where: { id: apiId }, select: PROJECT_SELECT });
  }
  if (!row) throw notFound('Project');
  const access = await assertProjectAccess(row.id, userId, userRole);
  if (!access.allowed) throw notFound('Project');
  if (!row.sysmlUuid) {
    row.sysmlUuid = projectUuid(row.id);
    await storeSysmlUuid(row);
  }
  return row;
}

export async function getProject(apiId: string, userId: string, userRole?: string) {
  return projectJson(await resolveProject(apiId, userId, userRole));
}

// ── Branches ────────────────────────────────────────────────────────────────

async function headCommit(projectId: string) {
  return prisma.sysmlCommit.findFirst({ where: { projectId }, orderBy: { seq: 'desc' }, select: { id: true } });
}

async function branchJson(p: ProjectRow) {
  await ensureInitialCommit(p.id);
  const head = await headCommit(p.id);
  const projectId = p.sysmlUuid ?? projectUuid(p.id);
  return {
    '@id': mainBranchUuid(projectId),
    '@type': 'Branch',
    alias: [] as string[],
    created: p.createdAt.toISOString(),
    deleted: null,
    description: null,
    head: head ? { '@id': head.id } : null,
    name: 'main',
    owningProject: { '@id': projectId },
    referencedCommit: head ? { '@id': head.id } : null,
  };
}

export async function listBranches(apiId: string, userId: string, userRole: string | undefined, page: Page) {
  const p = await resolveProject(apiId, userId, userRole);
  return paginate([await branchJson(p)], b => b['@id'], page);
}

export async function getBranch(apiId: string, branchId: string, userId: string, userRole?: string) {
  const p = await resolveProject(apiId, userId, userRole);
  const b = await branchJson(p);
  if (b['@id'] !== branchId.toLowerCase()) throw notFound('Branch');
  return b;
}

// ── Commits ─────────────────────────────────────────────────────────────────

type CommitRow = {
  id: string; createdAt: Date; description: string | null; previousCommitId: string | null;
  parseStatus: string; parseResult: unknown; idScheme: number; pilotVersion: string | null;
  elementCount: number | null; parsedAt: Date | null; source: string;
};

const COMMIT_SELECT = {
  id: true, createdAt: true, description: true, previousCommitId: true, parseStatus: true,
  parseResult: true, idScheme: true, pilotVersion: true, elementCount: true, parsedAt: true, source: true,
} as const;

type ParseIssue = { severity?: string; source?: string } & Record<string, unknown>;

/**
 * One list of issues, each with its source: the pilot's validation issues
 * ("SysML Pilot"), or Systemodel's own message when the parse itself failed
 * (pilot unavailable or erroring; parseResult.reason is set then). `errors` is
 * only the count of error issues (it used to repeat them as a second list).
 */
function parseIssues(r: { issues?: unknown[]; reason?: string }): ParseIssue[] {
  const fallback = r.reason ? 'Systemodel' : 'SysML Pilot';
  return (r.issues ?? []).map(i => ({ ...(i as ParseIssue), source: (i as ParseIssue).source ?? fallback }));
}

function commitJson(c: CommitRow, projectApiId: string) {
  const r = (c.parseResult ?? {}) as { issues?: unknown[]; warnings?: unknown[]; files?: unknown[]; reason?: string };
  const issues = parseIssues(r);
  return {
    '@id': c.id,
    '@type': 'Commit',
    alias: [] as string[],
    created: c.createdAt.toISOString(),
    description: c.description ?? null,
    name: null,
    owningProject: { '@id': projectApiId },
    previousCommit: c.previousCommitId ? [{ '@id': c.previousCommitId }] : [],
    'x-systemodel-parse': {
      status: c.parseStatus,
      errors: issues.filter(i => i.severity === 'error').length,
      issues,
      warnings: r.warnings ?? [],
      files: r.files ?? [],
      idScheme: c.idScheme,
      pilotVersion: c.pilotVersion,
      elementCount: c.elementCount,
      parsedAt: c.parsedAt ? c.parsedAt.toISOString() : null,
      source: c.source,
    },
  };
}

export async function listCommits(apiId: string, userId: string, userRole: string | undefined, page: Page) {
  const p = await resolveProject(apiId, userId, userRole);
  await ensureInitialCommit(p.id);
  const rows = await prisma.sysmlCommit.findMany({
    where: { projectId: p.id },
    orderBy: { seq: 'desc' }, // newest first
    select: COMMIT_SELECT,
  });
  const projectApiId = p.sysmlUuid!;
  return paginate(rows.map(c => commitJson(c, projectApiId)), c => c['@id'], page);
}

async function resolveCommit(p: ProjectRow, commitId: string): Promise<CommitRow> {
  if (!UUID_RE.test(commitId)) throw notFound('Commit');
  const c = await prisma.sysmlCommit.findFirst({ where: { id: commitId.toLowerCase(), projectId: p.id }, select: COMMIT_SELECT });
  if (!c) throw notFound('Commit');
  return c;
}

export async function getCommit(apiId: string, commitId: string, userId: string, userRole?: string) {
  const p = await resolveProject(apiId, userId, userRole);
  return commitJson(await resolveCommit(p, commitId), p.sysmlUuid!);
}

// ── Source files of a commit (Systemodel extension) ─────────────────────────

/** Source files frozen in a commit: names and sha256 (`x-systemodel-files`). */
export async function listCommitFiles(apiId: string, commitId: string, userId: string, userRole?: string) {
  const p = await resolveProject(apiId, userId, userRole);
  const c = await resolveCommit(p, commitId);
  const row = await prisma.sysmlCommit.findUnique({ where: { id: c.id }, select: { files: true } });
  const files = (row?.files ?? []) as { name: string; sha256: string }[];
  return files.map(f => ({ name: f.name, sha256: f.sha256 })).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * One source file of a commit, as text. Lets a service that only has a
 * `sysml-api:read` token (e.g. a customer's verification CI) run against exactly
 * the model a commit id names. Same access rule as the rest of the API.
 */
export async function getCommitFile(apiId: string, commitId: string, name: string, userId: string, userRole?: string) {
  const files = await listCommitFiles(apiId, commitId, userId, userRole);
  const f = files.find(x => x.name === name);
  if (!f) throw notFound('File');
  const blob = await prisma.sysmlBlob.findUnique({ where: { sha256: f.sha256 } });
  if (!blob) throw notFound('File');
  return { name: f.name, sha256: f.sha256, commit: commitId.toLowerCase(), content: blob.content };
}

/** Wait (bounded) for a pending commit's elements, so write-then-read works. */
async function waitForParse(commitId: string, status: string, maxMs = SYSML_PARSE_WAIT_MS): Promise<void> {
  if (status !== 'pending') return;
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 500));
    const c = await prisma.sysmlCommit.findUnique({ where: { id: commitId }, select: { parseStatus: true } });
    if (!c || c.parseStatus !== 'pending') return;
  }
  throw new ApiError(503, 'Commit is still being parsed; retry shortly (see x-systemodel-parse.status)');
}

// ── Elements ────────────────────────────────────────────────────────────────

async function commitForElements(apiId: string, commitId: string, userId: string, userRole?: string) {
  const p = await resolveProject(apiId, userId, userRole);
  const c = await resolveCommit(p, commitId);
  await waitForParse(c.id, c.parseStatus);
  return c;
}

async function elementData(rows: { dataSha256: string }[]): Promise<Record<string, unknown>[]> {
  if (rows.length === 0) return [];
  const data = await prisma.sysmlElementData.findMany({ where: { sha256: { in: [...new Set(rows.map(r => r.dataSha256))] } } });
  const bySha = new Map(data.map(d => [d.sha256, d.data as Record<string, unknown>]));
  return rows.map(r => bySha.get(r.dataSha256)).filter((d): d is Record<string, unknown> => !!d);
}

async function pageOfElements(where: object, page: Page) {
  const rows = await prisma.sysmlCommitElement.findMany({
    where, orderBy: { elementId: 'asc' }, select: { elementId: true, dataSha256: true },
  });
  const p = paginate(rows, r => r.elementId, page);
  return { ...p, items: await elementData(p.items) };
}

export async function listElements(apiId: string, commitId: string, userId: string, userRole: string | undefined, page: Page) {
  const c = await commitForElements(apiId, commitId, userId, userRole);
  return pageOfElements({ commitId: c.id }, page);
}

export async function listRoots(apiId: string, commitId: string, userId: string, userRole: string | undefined, page: Page) {
  const c = await commitForElements(apiId, commitId, userId, userRole);
  return pageOfElements({ commitId: c.id, isRoot: true }, page);
}

export async function getElement(apiId: string, commitId: string, elementId: string, userId: string, userRole?: string) {
  const c = await commitForElements(apiId, commitId, userId, userRole);
  if (!UUID_RE.test(elementId)) throw notFound('Element');
  const row = await prisma.sysmlCommitElement.findUnique({
    where: { commitId_elementId: { commitId: c.id, elementId: elementId.toLowerCase() } },
    select: { dataSha256: true },
  });
  if (!row) return libraryElementOr404(elementId);
  const [data] = await elementData([row]);
  if (!data) throw notFound('Element');
  return data;
}

/**
 * An id that is not in the commit may be a standard library element the model
 * references (e.g. SI::kilogram in `0.9 [kg]`): answer it with the library
 * summary from the pilot, else 404.
 */
async function libraryElementOr404(elementId: string): Promise<Record<string, unknown>> {
  try {
    const lib = await getLibraryElement(elementId);
    if (lib) return lib;
  } catch (err) {
    if (err instanceof LibraryUnavailable) {
      throw new ApiError(503, 'Element not in this commit; the standard library lookup is unavailable, retry later');
    }
    throw err;
  }
  throw notFound('Element');
}

export type Direction = 'in' | 'out' | 'both';

export function parseDirection(v: unknown): Direction {
  if (v === undefined || v === '') return 'both';
  if (v === 'in' || v === 'out' || v === 'both') return v;
  throw new ApiError(400, 'direction must be in, out or both');
}

/** Relationships whose source (out), target (in) or either (both) is the element. */
export async function listRelationships(
  apiId: string, commitId: string, relatedElementId: string, direction: Direction,
  userId: string, userRole: string | undefined, page: Page,
) {
  const c = await commitForElements(apiId, commitId, userId, userRole);
  if (!UUID_RE.test(relatedElementId)) throw notFound('Element');
  const id = relatedElementId.toLowerCase();
  const exists = await prisma.sysmlCommitElement.findUnique({
    where: { commitId_elementId: { commitId: c.id, elementId: id } }, select: { elementId: true },
  });
  if (!exists) throw notFound('Element');
  const cond = direction === 'out' ? [{ sourceIds: { has: id } }]
    : direction === 'in' ? [{ targetIds: { has: id } }]
    : [{ sourceIds: { has: id } }, { targetIds: { has: id } }];
  return pageOfElements({ commitId: c.id, OR: cond }, page);
}

// ── Path dispatch (shared by the REST route and the MCP sysml_api_get tool) ──

export interface GetResult {
  body: unknown;
  /** Set for paged lists: cursors for the next / previous page. */
  page?: { next?: string; prev?: string; size: number };
}

type Handler = (seg: string[], q: Record<string, unknown>, userId: string, role: string | undefined, page: Page) => Promise<unknown>;

/** Path patterns after /api/sysml/v2; `:x` matches one segment. */
const ROUTES: [string, Handler][] = [
  ['projects', (_s, _q, u, _r, pg) => listProjects(u, pg)],
  ['projects/:p', (s, _q, u, r) => getProject(s[1], u, r)],
  ['projects/:p/branches', (s, _q, u, r, pg) => listBranches(s[1], u, r, pg)],
  ['projects/:p/branches/:b', (s, _q, u, r) => getBranch(s[1], s[3], u, r)],
  ['projects/:p/commits', (s, _q, u, r, pg) => listCommits(s[1], u, r, pg)],
  ['projects/:p/commits/:c', (s, _q, u, r) => getCommit(s[1], s[3], u, r)],
  ['projects/:p/commits/:c/elements', (s, _q, u, r, pg) => listElements(s[1], s[3], u, r, pg)],
  ['projects/:p/commits/:c/elements/:e', (s, _q, u, r) => getElement(s[1], s[3], s[5], u, r)],
  ['projects/:p/commits/:c/elements/:e/relationships', (s, q, u, r, pg) =>
    listRelationships(s[1], s[3], s[5], parseDirection(q.direction), u, r, pg)],
  ['projects/:p/commits/:c/x-systemodel-files', (s, _q, u, r) => listCommitFiles(s[1], s[3], u, r)],
  ['projects/:p/commits/:c/x-systemodel-files/:n', (s, _q, u, r) => getCommitFile(s[1], s[3], s[5], u, r)],
  ['projects/:p/commits/:c/roots', (s, _q, u, r, pg) => listRoots(s[1], s[3], u, r, pg)],
];

function matches(pattern: string, seg: string[]): boolean {
  const parts = pattern.split('/');
  return parts.length === seg.length && parts.every((p, i) => p.startsWith(':') || p === seg[i]);
}

/**
 * Resolve a read-only SysML v2 API path (relative to /api/sysml/v2, e.g.
 * `/projects/{id}/commits`) for a user. Throws ApiError (404 for unknown paths).
 */
export async function dispatchGet(
  path: string, query: Record<string, unknown>, userId: string, userRole?: string,
): Promise<GetResult> {
  let seg: string[];
  try {
    seg = path.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    throw new ApiError(404, 'Not found');
  }
  const route = ROUTES.find(([pattern]) => matches(pattern, seg));
  if (!route) throw new ApiError(404, 'Not found');
  const page = parsePage(query);
  const out = await route[1](seg, query, userId, userRole, page);
  if (out && typeof out === 'object' && 'items' in out && Array.isArray((out as PageResult<unknown>).items)) {
    const pr = out as PageResult<unknown>;
    return { body: pr.items, page: { next: pr.next, prev: pr.prev, size: page.size } };
  }
  return { body: out };
}

export interface UrlGetResult {
  status: number;
  body: unknown;
  /** Paths (with query) for the next / previous page of a list. */
  links?: { next?: string; prev?: string };
}

const API_PREFIX = '/api/sysml/v2';

/**
 * GET a SysML v2 API path given as a URL string, as the REST API would answer
 * it for this user (same access rules). Used by the MCP sysml_api_get tool.
 * Accepts `/projects/...`, `/api/sysml/v2/projects/...` or a full URL.
 * Errors come back as `{status, body: {@type: Error, description}}`, never thrown.
 */
export async function getByUrl(
  rawUrl: string, userId: string, userRole: string | undefined,
  opts: { defaultPageSize: number; maxChars: number; query?: Record<string, string> },
): Promise<UrlGetResult> {
  const error = (status: number, description: string): UrlGetResult =>
    ({ status, body: { '@type': 'Error', description } });

  let url: URL;
  try {
    url = new URL(rawUrl.trim(), 'http://sysml.local');
  } catch {
    return error(400, 'Invalid path');
  }
  let path = url.pathname;
  if (path === API_PREFIX || path.startsWith(`${API_PREFIX}/`)) path = path.slice(API_PREFIX.length);

  const query: Record<string, unknown> = {};
  url.searchParams.forEach((v, k) => { query[k] = v; });
  for (const [k, v] of Object.entries(opts.query ?? {})) query[k] = String(v);
  if (query['page[size]'] === undefined) query['page[size]'] = String(opts.defaultPageSize);

  try {
    const out = await dispatchGet(path, query, userId, userRole);
    const result: UrlGetResult = { status: 200, body: out.body };
    if (out.page && (out.page.next || out.page.prev)) {
      const link = (key: string, cursor: string) => {
        const q = new URLSearchParams();
        for (const [k, v] of Object.entries(query)) {
          if (!k.startsWith('page[') && typeof v === 'string') q.set(k, v);
        }
        q.set(key, cursor);
        q.set('page[size]', String(out.page!.size));
        return `${path}?${q.toString().replace(/%5B/g, '[').replace(/%5D/g, ']')}`;
      };
      result.links = {
        ...(out.page.next ? { next: link('page[after]', out.page.next) } : {}),
        ...(out.page.prev ? { prev: link('page[before]', out.page.prev) } : {}),
      };
    }
    const size = JSON.stringify(result.body).length;
    if (size > opts.maxChars) {
      return error(413, `Response is ${size} characters (limit ${opts.maxChars}). `
        + 'Use a smaller page[size] or fetch single elements.');
    }
    return result;
  } catch (err) {
    if (err instanceof ApiError) return error(err.status, err.message);
    throw err;
  }
}
