/**
 * Read side of the SysML v2 API (Systems Modeling API and Services 1.0,
 * read-only subset): projects, the single `main` branch, commits, elements,
 * roots and relationships. Response shapes follow the OMG OpenAPI schemas;
 * the only addition is `x-systemodel-parse` on commits.
 *
 * Access: listing = projects the caller owns plus projects of startups they
 * belong to (other users' projects are never listed). Single-project access =
 * the same role-based read rule as MCP read_file (assertProjectAccess).
 */
import { prisma } from '../db.js';
import { assertProjectAccess } from '../lib/auth-helpers.js';
import { projectUuid, mainBranchUuid, UUID_RE } from '../lib/sysml-uuid.js';
import { SYSML_PAGE_SIZE_DEFAULT, SYSML_PAGE_SIZE_MAX, SYSML_PARSE_WAIT_MS } from '../config/constants.js';
import { ensureInitialCommit } from './sysml-commits.js';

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

type ProjectRow = { id: string; name: string; description: string | null; createdAt: Date; sysmlUuid: string | null };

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
  };
}

const PROJECT_SELECT = { id: true, name: true, description: true, createdAt: true, sysmlUuid: true } as const;

export async function listProjects(userId: string, page: Page) {
  const memberships = await prisma.startupMember.findMany({ where: { userId }, select: { startupId: true } });
  const startupIds = memberships.map(m => m.startupId);
  const rows: ProjectRow[] = await prisma.project.findMany({
    where: {
      OR: [
        { ownerId: userId },
        ...(startupIds.length ? [{ projectType: 'STARTUP' as const, startupId: { in: startupIds } }] : []),
      ],
    },
    select: PROJECT_SELECT,
  });

  // Store the deterministic API id so it can be looked up later.
  const missing = rows.filter(r => !r.sysmlUuid);
  for (const r of missing) {
    r.sysmlUuid = projectUuid(r.id);
    await prisma.project.update({ where: { id: r.id }, data: { sysmlUuid: r.sysmlUuid } }).catch(() => undefined);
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
    await prisma.project.update({ where: { id: row.id }, data: { sysmlUuid: row.sysmlUuid } }).catch(() => undefined);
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

function commitJson(c: CommitRow, projectApiId: string) {
  const r = (c.parseResult ?? {}) as { issues?: unknown[]; warnings?: unknown[]; files?: unknown[] };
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
      errors: (r.issues ?? []).filter(i => (i as { severity?: string }).severity === 'error'),
      issues: r.issues ?? [],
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
  if (!row) throw notFound('Element');
  const [data] = await elementData([row]);
  if (!data) throw notFound('Element');
  return data;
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
