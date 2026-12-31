/**
 * Engineering view of a commit (contract sozlesme/gorunum/v1, read by Payanda).
 *
 * The pilot reads the commit's files (`view` request, see sysml-pilot ViewExporter) and the
 * answer is cut to the contract's schema, then stored with the commit (sysml_commit_views,
 * content-addressed in sysml_view_data): a commit never changes, so neither does its view.
 * It does not go through the commit parse queue: a new commit asks for its view right away
 * (createCommit), the pilot serves it before waiting full exports, and an older commit without
 * a view gets it on the first request. That request waits a few seconds, then answers 503 with
 * Retry-After while the view is still being made.
 */
import { prisma } from '../db.js';
import { withSharedLibraries, SHARED_LIBRARY_FILE_NAME } from '../extensions/library.js';
import { SYSML_VIEW_TIMEOUT_MS, SYSML_VIEW_CACHE_MAX, SYSML_VIEW_WAIT_MS, SYSML_VIEW_RETRY_AFTER_S, VIEW_EXPORTER_REVISION, VIEW_FLOW_BLOCKS_REVISION } from '../config/constants.js';
import { createHash } from 'node:crypto';
import { UUID_RE, projectUuid } from '../lib/sysml-uuid.js';
import { projectView, validateView } from '../lib/view-contract.js';
import { ApiError, resolveProject } from './sysml-api.js';
import { ensureInitialCommit, pilotUrl } from './sysml-commits.js';
import { viewOfBody, type ResolvedView } from './view-model.js';

/** 503 while a view is still being made; the client asks again after `retryAfter` seconds. */
export class ViewPending extends ApiError {
  constructor(public retryAfter: number = SYSML_VIEW_RETRY_AFTER_S) { super(503, 'The view is being made; ask again shortly'); }
}

const cache = new Map<string, unknown>();
const inFlight = new Map<string, Promise<unknown>>();

async function callPilotView(
  namespace: string, files: { name: string; content: string }[], projectId: string, commitId: string,
): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const token = process.env.INTERNAL_API_TOKEN;
  if (token) headers['x-internal-token'] = token;
  let res: Response;
  try {
    res = await fetch(`${pilotUrl()}/parse`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ namespace, files: withSharedLibraries(files), view: { projectId, commitId } }),
      signal: AbortSignal.timeout(SYSML_VIEW_TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    throw new ApiError(timedOut ? 504 : 503, timedOut ? 'The pilot did not answer in time' : 'The SysML pilot is unavailable');
  }
  if (res.status === 503) throw new ApiError(503, 'The SysML pilot is loading');
  if (!res.ok) throw new ApiError(502, `The SysML pilot returned HTTP ${res.status}`);
  try {
    return await res.json() as Record<string, unknown>;
  } catch {
    throw new ApiError(502, 'The SysML pilot returned an incomplete response');
  }
}

/** The pilot's verdict next to the view (`parse`), without the shared library's own file and issues. */
function withParse(raw: Record<string, unknown>): Record<string, unknown> {
  const { status, files, issues, ...view } = raw;
  const notCore = (x: unknown, key: string) => (x as Record<string, unknown>)?.[key] !== SHARED_LIBRARY_FILE_NAME;
  return {
    ...view,
    parse: {
      status,
      files: (Array.isArray(files) ? files : []).filter(f => notCore(f, 'name')),
      issues: (Array.isArray(issues) ? issues : []).filter(i => notCore(i, 'file')),
    },
  };
}

async function buildView(projectId: string, commitId: string, apiProjectId: string): Promise<unknown> {
  const commit = await prisma.sysmlCommit.findUnique({ where: { id: commitId }, select: { files: true } });
  const snapshot = (commit?.files ?? []) as { name: string; sha256: string }[];
  const blobs = await prisma.sysmlBlob.findMany({ where: { sha256: { in: snapshot.map(f => f.sha256) } } });
  const contentBySha = new Map(blobs.map(b => [b.sha256, b.content]));
  const files = snapshot.map(f => ({ name: f.name, content: contentBySha.get(f.sha256) ?? '' }));
  const raw = await callPilotView(projectUuid(projectId), files, apiProjectId, commitId);
  const view = projectView(withParse(raw));
  const problems = validateView(view);
  if (problems.length > 0) {
    console.error('[gorunum] the pilot answered outside the contract:', problems.slice(0, 5).join('; '));
    throw new ApiError(502, 'The view does not match the contract');
  }
  return view;
}

function remember(commitId: string, view: unknown): void {
  cache.delete(commitId);
  cache.set(commitId, view);
  while (cache.size > SYSML_VIEW_CACHE_MAX) cache.delete(cache.keys().next().value as string);
}

/**
 * A stored view made before behavior flows (every part definition now has `flows`) or the mark list (`marks`) is
 * made again on the next request; one without part definitions has nothing to lack. So is one with action nodes
 * made before those had their condition, branches, loop body and assignments, or with an entry, do, exit or effect made
 * before conditional assignments were left out, those of a definition were read and the steps were given: the view does not say so, the
 * revision (`made`, 0 when unknown) does.
 */
export function hasCurrentFormat(view: unknown, made: number): boolean {
  const { partDefinitions: defs, marks } = (view ?? {}) as { partDefinitions?: unknown; marks?: unknown };
  if (!Array.isArray(marks) || !Array.isArray(defs)) return false;
  type Flow = { nodes?: { kind?: string }[]; edges?: object[] };
  const flows = defs.map(d => (d as { flows?: Flow[] })?.flows);
  if (!flows.every(f => Array.isArray(f))) return false;
  if (made >= VIEW_FLOW_BLOCKS_REVISION) return true;
  const acts = (x: object) => Object.entries(x).some(([k, v]) => /(?:Assigns|Conditional)$/.test(k) || (/^(?:entry|do|exit|effect)$/.test(k) && !!v));
  return !flows.some(f => f!.some(x => x.nodes?.some(n => n.kind === 'action' || acts(n)) || x.edges?.some(acts)));
}

/** The `pilotVersion` column of a commit view made now: the pilot's version and the exporter revision. */
const storedVersion = (pilotVersion: string) => `${pilotVersion}+r${VIEW_EXPORTER_REVISION}`;

/** The stored view of a commit and the exporter revision that made it, or null. */
async function storedView(commitId: string): Promise<{ view: unknown; revision: number } | null> {
  const row = await prisma.sysmlCommitView.findUnique({ where: { commitId }, select: { sha256: true, pilotVersion: true } });
  if (!row) return null;
  const data = await prisma.sysmlViewData.findUnique({ where: { sha256: row.sha256 } });
  return data ? { view: data.data, revision: Number(/\+r(\d+)$/.exec(row.pilotVersion ?? '')?.[1] ?? 0) } : null;
}

/**
 * Make sure the commit has a stored view and return it. Simultaneous calls for the commit share one
 * pilot call. Nothing is stored when the pilot fails (unavailable, timeout, outside the contract).
 */
export function ensureView(projectId: string, commitId: string, apiProjectId: string): Promise<unknown> {
  const cached = cache.get(commitId);
  if (cached) { remember(commitId, cached); return Promise.resolve(cached); }
  let pending = inFlight.get(commitId);
  if (!pending) {
    pending = (async () => {
      const stored = await storedView(commitId);
      if (stored && hasCurrentFormat(stored.view, stored.revision)) return stored.view;
      const view = await buildView(projectId, commitId, apiProjectId);
      const json = JSON.stringify(view);
      const sha = createHash('sha256').update(json).digest('hex');
      const pilotVersion = storedVersion(String((view as { pilotVersion?: unknown }).pilotVersion ?? ''));
      await prisma.$transaction([
        prisma.sysmlViewData.createMany({ data: [{ sha256: sha, data: view as object }], skipDuplicates: true }),
        prisma.sysmlCommitView.upsert({
          where: { commitId },
          create: { commitId, sha256: sha, pilotVersion },
          update: { sha256: sha, pilotVersion },
        }),
      ]);
      return view;
    })()
      .then(view => { remember(commitId, view); return view; })
      .finally(() => inFlight.delete(commitId));
    inFlight.set(commitId, pending);
  }
  return pending;
}

/** For createCommit: ask for the view of a new commit in the background; a failure only leaves it for the first request. */
export function startView(projectId: string, commitId: string, apiProjectId: string): void {
  ensureView(projectId, commitId, apiProjectId).catch(err => {
    console.error(`[gorunum] view of commit ${commitId} not made yet:`, err instanceof Error ? err.message : err);
  });
}

/** The view of `commit` ("head" = the project's newest commit) of a project the caller may read. */
export async function getEngineeringView(apiId: string, commit: string, userId: string, userRole?: string): Promise<unknown> {
  const p = await resolveProject(apiId, userId, userRole);
  let commitId: string;
  if (commit === 'head') {
    await ensureInitialCommit(p.id);
    const head = await prisma.sysmlCommit.findFirst({ where: { projectId: p.id }, orderBy: { seq: 'desc' }, select: { id: true } });
    if (!head) throw new ApiError(404, 'Commit not found');
    commitId = head.id;
  } else {
    if (!UUID_RE.test(commit)) throw new ApiError(404, 'Commit not found');
    const c = await prisma.sysmlCommit.findFirst({ where: { id: commit.toLowerCase(), projectId: p.id }, select: { id: true } });
    if (!c) throw new ApiError(404, 'Commit not found');
    commitId = c.id;
  }

  const made = ensureView(p.id, commitId, p.sysmlUuid!);
  made.catch(() => undefined); // a failure is reported below; if we stopped waiting it must not go unhandled
  let timer: NodeJS.Timeout | undefined;
  const waited = new Promise<'wait'>(resolve => { timer = setTimeout(() => resolve('wait'), SYSML_VIEW_WAIT_MS); });
  try {
    const first = await Promise.race([made, waited]);
    if (first === 'wait') throw new ViewPending();
    return first;
  } finally {
    clearTimeout(timer);
  }
}

/** Test hook. */
export function _resetViewCache(): void {
  cache.clear();
  inFlight.clear();
}

/**
 * `unmapped` of the stored view of the project's newest commit, but only when that commit holds exactly
 * these files (id and content): a web save that is still waiting its 2 s makes them differ, and then
 * the stored view says nothing about the files as they are. Null when there is no such view.
 */
export async function storedUnmappedFor(projectId: string, files: { name: string; content: string }[]): Promise<unknown[] | null> {
  const head = await prisma.sysmlCommit.findFirst({ where: { projectId }, orderBy: { seq: 'desc' }, select: { id: true, files: true } });
  if (!head) return null;
  const snapshot = (head.files ?? []) as { fileId: string; sha256: string }[];
  const sha = (text: string) => createHash('sha256').update(text).digest('hex');
  const now = new Map(files.map(f => [f.name, sha(f.content)]));
  if (snapshot.length !== now.size || snapshot.some(f => now.get(f.fileId) !== f.sha256)) return null;
  // A view of an older exporter revision may lack entries: the caller then asks the pilot about the saved files.
  const made = await prisma.sysmlCommitView.findUnique({ where: { commitId: head.id }, select: { pilotVersion: true } });
  if (!made?.pilotVersion?.endsWith(`+r${VIEW_EXPORTER_REVISION}`)) return null;
  const view = (await storedView(head.id))?.view as { unmapped?: unknown[] } | undefined;
  return Array.isArray(view?.unmapped) ? view.unmapped : null;
}

/**
 * The view of the project as saved, without another pilot run when it is there already: the view of the
 * newest commit, only when that commit holds exactly `files` (keyed by file id in `name`), so a rule never
 * decides on an older model. A view that is still being made is waited for (the call is shared). Files are
 * renamed to their ids; files with errors are not covered. Null when there is no such commit or view.
 */
export async function savedViewFor(projectId: string, files: { name: string; content: string }[]): Promise<ResolvedView | null> {
  const head = await prisma.sysmlCommit.findFirst({ where: { projectId }, orderBy: { seq: 'desc' }, select: { id: true, files: true } });
  if (!head) return null;
  const snapshot = (head.files ?? []) as { fileId: string; name: string; sha256: string }[];
  const sha = (text: string) => createHash('sha256').update(text).digest('hex');
  const now = new Map(files.map(f => [f.name, sha(f.content)]));
  if (snapshot.length !== now.size || snapshot.some(f => now.get(f.fileId) !== f.sha256)) return null;
  const idOf = new Map(snapshot.map(f => [f.name, f.fileId]));
  if (idOf.size !== snapshot.length) return null; // two files of one name: the view could not tell them apart

  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { sysmlUuid: true } });
  const made = await ensureView(projectId, head.id, project?.sysmlUuid ?? projectUuid(projectId)) as Record<string, unknown>;
  const view = viewOfBody(made);
  if (!view) return null;
  const rename = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(rename);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [
      k, k === 'loc' && v && typeof v === 'object' ? { ...v, file: idOf.get((v as { file: string }).file) ?? '' } : rename(v),
    ]));
  };
  const issues = ((made.parse as { issues?: { file: string; severity: string }[] } | undefined)?.issues ?? []);
  const broken = new Set(issues.filter(i => i.severity === 'error').map(i => i.file));
  return {
    view: rename(view) as ResolvedView['view'],
    covered: new Set(snapshot.filter(f => !broken.has(f.name)).map(f => f.fileId)),
  };
}
