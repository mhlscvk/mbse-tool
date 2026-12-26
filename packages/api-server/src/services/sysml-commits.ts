/**
 * SysML v2 API commits.
 *
 * When any file of a project is saved, all of the project's files are frozen
 * into an immutable commit. The commit's elements are produced in the
 * background by the sysml-pilot service (OMG SysML v2 Pilot Implementation)
 * and stored content-addressed, so unchanged elements are shared across commits.
 *
 * - MCP / AI chat writes: one commit per call, id returned to the caller.
 * - Web editor saves: debounced per project (SYSML_COMMIT_DEBOUNCE_MS).
 * - A save that leaves the snapshot unchanged returns the current head commit.
 * - No save is left without a commit: pending web commits are written at
 *   shutdown, and at startup and every few minutes a project whose files differ
 *   from its head commit gets one.
 * - Parse failures never fail the save: the commit is stored with
 *   parseStatus failed/partial and the pilot's issues.
 */
import { createHash, randomUUID } from 'crypto';
import { prisma } from '../db.js';
import { withSharedLibraries, SHARED_LIBRARY_FILE_NAME } from '../extensions/library.js';
import {
  SYSML_COMMIT_DEBOUNCE_MS,
  SYSML_COMMIT_SWEEP_MS,
  SYSML_COMMIT_SWEEP_MIN_AGE_MS,
  SYSML_COMMIT_SWEEP_BATCH,
  SYSML_PILOT_TIMEOUT_MS,
  SYSML_PILOT_RETRY_MS,
  SYSML_PILOT_MAX_RETRIES,
  SYSML_PILOT_RECOVERY_CHECK_MS,
  SYSML_ID_SCHEME,
} from '../config/constants.js';
import { projectUuid } from '../lib/sysml-uuid.js';
import type { ChangeSource } from './project-change.js';

/** `payanda-writeback`: Payanda plm's metadata write-back (extensions/payanda/writeback.ts). */
export type CommitSource = 'web' | 'mcp' | 'ai_chat' | 'api' | 'payanda-writeback';

export interface PilotIssue {
  file: string; severity: 'error' | 'warning' | 'info'; line: number; column: number; message: string;
  endLine?: number; endColumn?: number;
}

export interface PilotResult {
  pilotVersion: string;
  idScheme: number;
  status: 'ok' | 'partial' | 'failed';
  files: { name: string; status: string }[];
  issues: PilotIssue[];
  warnings: string[];
  roots: string[];
  elements: Record<string, unknown>[];
}

export function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function sourceOf(change: ChangeSource): CommitSource {
  return change === 'mcp' || change === 'ai_chat' ? change : 'web';
}

// ── Per-project serialization ───────────────────────────────────────────────

const projectLocks = new Map<string, Promise<unknown>>();

async function withProjectLock<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
  const prev = projectLocks.get(projectId) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  projectLocks.set(projectId, run);
  try {
    return await run;
  } finally {
    if (projectLocks.get(projectId) === run) projectLocks.delete(projectId);
  }
}

// ── Commit creation ─────────────────────────────────────────────────────────

/**
 * Freeze the project's current files into a commit and queue it for parsing.
 * Returns the new commit id, or the head commit id if nothing changed.
 */
export async function createCommit(
  projectId: string,
  opts: { source: CommitSource; authorId?: string; description?: string },
): Promise<string> {
  return withProjectLock(projectId, async () => {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, sysmlUuid: true, sysmlIdScheme: true, updatedAt: true },
    });
    if (!project) throw new Error('Project not found');

    const files = await prisma.sysMLFile.findMany({
      where: { projectId },
      select: { id: true, name: true, content: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    const snapshot = files.map(f => ({ fileId: f.id, name: f.name, sha256: sha256(f.content) }));
    const snapshotHash = sha256(JSON.stringify(snapshot));

    const head = await prisma.sysmlCommit.findFirst({
      where: { projectId },
      orderBy: { seq: 'desc' },
      select: { id: true, snapshotHash: true },
    });
    if (head && head.snapshotHash === snapshotHash) return head.id;

    if (files.length > 0) {
      await prisma.sysmlBlob.createMany({
        data: files.map((f, i) => ({ sha256: snapshot[i].sha256, content: f.content })),
        skipDuplicates: true,
      });
    }

    const idScheme = project.sysmlIdScheme ?? SYSML_ID_SCHEME;
    if (!project.sysmlUuid || project.sysmlIdScheme == null) {
      await prisma.project.update({
        where: { id: projectId },
        // System fields only: keep updatedAt (user edits are tracked on the files).
        data: { sysmlUuid: project.sysmlUuid ?? projectUuid(projectId), sysmlIdScheme: idScheme, updatedAt: project.updatedAt },
      });
    }

    const commit = await prisma.sysmlCommit.create({
      data: {
        id: randomUUID(),
        projectId,
        previousCommitId: head?.id ?? null,
        source: opts.source,
        authorId: opts.authorId ?? null,
        description: opts.description ?? null,
        files: snapshot,
        snapshotHash,
        idScheme,
      },
      select: { id: true },
    });
    enqueueParse(commit.id);
    // The engineering view is asked for on its own, not through the parse queue (services/engineering-view.ts).
    void import('./engineering-view.js')
      .then(v => v.startView(projectId, commit.id, project.sysmlUuid ?? projectUuid(projectId)))
      .catch(() => undefined);
    return commit.id;
  });
}

// ── Change hook (registered in index.ts) ───────────────────────────────────

const debounceTimers = new Map<string, { timer: NodeJS.Timeout; commit: () => Promise<void> }>();
const debounceNotes = new Map<string, Set<string>>();

/**
 * Called after every file write. Immediate commit (returns its id) for MCP and
 * AI chat; debounced commit (returns null) for web saves.
 */
export async function recordProjectChange(
  projectId: string,
  change: { source: ChangeSource; userId?: string; note?: string },
): Promise<string | null> {
  const source = sourceOf(change.source);
  if (source !== 'web') {
    return createCommit(projectId, {
      source,
      authorId: change.userId,
      description: change.note ? `${source}: ${change.note}` : `Saved via ${source}`,
    });
  }

  const pending = debounceTimers.get(projectId);
  if (pending) clearTimeout(pending.timer);
  const notes = debounceNotes.get(projectId) ?? new Set<string>();
  if (change.note) notes.add(change.note);
  debounceNotes.set(projectId, notes);
  const commit = async () => {
    debounceTimers.delete(projectId);
    debounceNotes.delete(projectId);
    await createCommit(projectId, {
      source: 'web',
      authorId: change.userId,
      description: notes.size ? `web: ${[...notes].slice(0, 5).join('; ')}` : 'Saved in the web editor',
    }).catch(err => console.error('[sysml-api] web commit failed:', err instanceof Error ? err.message : err));
  };
  const timer = setTimeout(() => { void commit(); }, SYSML_COMMIT_DEBOUNCE_MS);
  timer.unref?.();
  debounceTimers.set(projectId, { timer, commit });
  return null;
}

/** Write the web commits still waiting for their debounce. Called at shutdown. */
export async function flushPendingCommits(): Promise<number> {
  const pending = [...debounceTimers.values()];
  pending.forEach(p => clearTimeout(p.timer));
  await Promise.all(pending.map(p => p.commit()));
  return pending.length;
}

/**
 * Give a commit to every project whose saved files differ from its head commit
 * (the process died before the debounced commit, or the commit failed).
 * `minAgeMs` skips projects saved that recently. At most SYSML_COMMIT_SWEEP_BATCH
 * projects per call; the next sweep takes the rest. Returns the number committed.
 */
export async function commitUnsavedProjects(minAgeMs = 0): Promise<number> {
  const seconds = minAgeMs / 1000;
  const behind = await prisma.$queryRaw<{ id: string }[]>`
    SELECT p.id FROM projects p
    LEFT JOIN LATERAL (
      SELECT c.files FROM sysml_commits c WHERE c."projectId" = p.id ORDER BY c.seq DESC LIMIT 1
    ) head ON true
    WHERE NOT EXISTS (
      SELECT 1 FROM sysml_files f WHERE f."projectId" = p.id
        AND f."updatedAt" > (now() AT TIME ZONE 'utc') - make_interval(secs => ${seconds}::double precision)
    )
    AND ARRAY(
      SELECT f.id || '|' || f.name || '|' || encode(sha256(convert_to(f.content, 'UTF8')), 'hex')
      FROM sysml_files f WHERE f."projectId" = p.id ORDER BY 1
    ) IS DISTINCT FROM ARRAY(
      SELECT (e->>'fileId') || '|' || (e->>'name') || '|' || (e->>'sha256')
      FROM jsonb_array_elements(COALESCE(head.files::jsonb, '[]'::jsonb)) e ORDER BY 1
    )`;
  if (behind.length > SYSML_COMMIT_SWEEP_BATCH) {
    console.log(`[sysml-api] ${behind.length} projects saved without a commit; committing ${SYSML_COMMIT_SWEEP_BATCH} now`);
  }
  let done = 0;
  for (const { id } of behind) {
    if (done >= SYSML_COMMIT_SWEEP_BATCH) break;
    if (debounceTimers.has(id)) continue;
    try {
      await createCommit(id, { source: 'web', description: 'Recovered: saved without a commit' });
      done++;
    } catch (err) {
      console.error(`[sysml-api] recovery commit of project ${id} failed:`, err instanceof Error ? err.message : err);
    }
  }
  return done;
}

let sweepTimer: NodeJS.Timeout | null = null;

/** Recover commits lost before this start, then keep checking. Called once at startup. */
export function startCommitSweep(intervalMs = SYSML_COMMIT_SWEEP_MS): void {
  if (sweepTimer) return;
  const run = (minAgeMs: number) => commitUnsavedProjects(minAgeMs)
    .then(n => { if (n > 0) console.log(`[sysml-api] committed ${n} project(s) saved without a commit`); })
    .catch(err => console.error('[sysml-api] commit sweep failed:', err instanceof Error ? err.message : err));
  void run(0);
  sweepTimer = setInterval(() => { void run(SYSML_COMMIT_SWEEP_MIN_AGE_MS); }, intervalMs);
  sweepTimer.unref?.();
}

/**
 * Current parse status of a commit, for write-tool responses. A write that
 * changed nothing returns the existing head, which may be parsed already.
 */
export async function commitParseStatus(commitId: string): Promise<string> {
  const c = await prisma.sysmlCommit.findUnique({ where: { id: commitId }, select: { parseStatus: true } });
  return c?.parseStatus ?? 'pending';
}

/** A project with no commits gets one on first API access, so branches have a head. */
export async function ensureInitialCommit(projectId: string): Promise<void> {
  const any = await prisma.sysmlCommit.findFirst({ where: { projectId }, select: { id: true } });
  if (!any) await createCommit(projectId, { source: 'api', description: 'Initial snapshot' });
}

// ── Parse queue ─────────────────────────────────────────────────────────────

const queue: string[] = [];
const retries = new Map<string, number>();
let draining = false;

export function enqueueParse(commitId: string): void {
  if (!queue.includes(commitId)) queue.push(commitId);
  void drain();
}

async function drain(): Promise<void> {
  if (draining) return;
  draining = true;
  try {
    while (queue.length > 0) {
      const id = queue.shift()!;
      try {
        await parseCommit(id);
      } catch (err) {
        console.error(`[sysml-api] parse of commit ${id} failed:`, err instanceof Error ? err.message : err);
      }
    }
  } finally {
    draining = false;
  }
}

/** Re-queue commits left pending by a restart. Called once at startup. */
export async function resumePendingCommits(): Promise<number> {
  const pending = await prisma.sysmlCommit.findMany({
    where: { parseStatus: 'pending' },
    orderBy: { seq: 'asc' },
    select: { id: true },
  });
  pending.forEach(c => enqueueParse(c.id));
  return pending.length;
}

class PilotUnavailable extends Error {}

export function pilotUrl(): string {
  return (process.env.SYSML_PILOT_URL ?? 'http://127.0.0.1:3004').replace(/\/+$/, '');
}

export async function callPilot(namespace: string, files: { name: string; content: string }[]): Promise<PilotResult> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const token = process.env.INTERNAL_API_TOKEN;
  if (token) headers['x-internal-token'] = token;

  let res: Response;
  try {
    res = await fetch(`${pilotUrl()}/parse`, {
      method: 'POST',
      headers,
      // A project that uses PayandaCore without its own copy gets the shared library as one more file.
      body: JSON.stringify({ namespace, files: withSharedLibraries(files) }),
      signal: AbortSignal.timeout(SYSML_PILOT_TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    if (timedOut) throw new Error(`SysML pilot timed out after ${SYSML_PILOT_TIMEOUT_MS / 1000}s`);
    throw new PilotUnavailable('SysML pilot unavailable');
  }
  if (res.status === 503) throw new PilotUnavailable('SysML pilot is loading');
  if (!res.ok) throw new Error(`SysML pilot returned HTTP ${res.status}`);
  let result: PilotResult;
  try {
    result = await res.json() as PilotResult;
  } catch {
    throw new Error('SysML pilot returned an incomplete response');
  }
  // The shared library is not one of the project's files: its elements stay (models refer
  // to them), its file entry and issues do not.
  if (Array.isArray(result.files)) result.files = result.files.filter(f => f?.name !== SHARED_LIBRARY_FILE_NAME);
  if (Array.isArray(result.issues)) result.issues = result.issues.filter(i => i?.file !== SHARED_LIBRARY_FILE_NAME);
  return result;
}

function idsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(v => (v && typeof v === 'object' ? (v as Record<string, unknown>)['@id'] : undefined))
    .filter((v): v is string => typeof v === 'string');
}

async function parseCommit(commitId: string): Promise<void> {
  const commit = await prisma.sysmlCommit.findUnique({ where: { id: commitId } });
  if (!commit || commit.parseStatus !== 'pending') return;

  const snapshot = commit.files as { fileId: string; name: string; sha256: string }[];
  const blobs = await prisma.sysmlBlob.findMany({ where: { sha256: { in: snapshot.map(f => f.sha256) } } });
  const contentBySha = new Map(blobs.map(b => [b.sha256, b.content]));
  const files = snapshot.map(f => ({ name: f.name, content: contentBySha.get(f.sha256) ?? '' }));

  let result: PilotResult;
  try {
    result = await callPilot(projectUuid(commit.projectId), files);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const unavailable = err instanceof PilotUnavailable;
    const attempt = (retries.get(commitId) ?? 0) + 1;
    if (unavailable && attempt <= SYSML_PILOT_MAX_RETRIES) {
      retries.set(commitId, attempt);
      setTimeout(() => enqueueParse(commitId), SYSML_PILOT_RETRY_MS).unref?.();
      return;
    }
    retries.delete(commitId);
    // A commit that failed only because the pilot was unreachable is marked
    // `pilot_unavailable` and re-queued when the pilot is back
    // (requeueUnavailableCommits). Other failures are final.
    const reason: FailReason = unavailable ? 'pilot_unavailable' : 'pilot_error';
    const text = unavailable ? `SysML pilot unavailable after ${SYSML_PILOT_MAX_RETRIES} retries (${message})` : message;
    await prisma.sysmlCommit.update({
      where: { id: commitId },
      data: {
        parseStatus: 'failed',
        parseResult: {
          reason,
          issues: [{ file: '', severity: 'error', line: 0, column: 0, message: text }],
          warnings: [],
          files: [],
        },
        elementCount: 0,
        parsedAt: new Date(),
      },
    });
    return;
  }
  retries.delete(commitId);
  await storeParseResult(commitId, result);
  // The pilot answered, so commits that failed while it was down can go now.
  void requeueUnavailableCommits();
}

type FailReason = 'pilot_unavailable' | 'pilot_error';

export async function pilotHealthy(): Promise<boolean> {
  try {
    const res = await fetch(`${pilotUrl()}/health`, { signal: AbortSignal.timeout(5_000) });
    if (!res.ok) return false;
    const body = await res.json() as { status?: string };
    return body.status === 'ok';
  } catch {
    return false;
  }
}

let recovering = false;

/**
 * Re-queue commits that failed only because the pilot was unavailable, once
 * the pilot reports healthy. Commits that failed for any other reason (pilot
 * error, timeout) are left alone. Returns the number re-queued.
 */
export async function requeueUnavailableCommits(): Promise<number> {
  if (recovering) return 0;
  recovering = true;
  try {
    const failed = await prisma.sysmlCommit.findMany({
      where: { parseStatus: 'failed', parseResult: { path: ['reason'], equals: 'pilot_unavailable' } },
      orderBy: { seq: 'asc' },
      select: { id: true },
    });
    if (failed.length === 0 || !(await pilotHealthy())) return 0;
    const ids = failed.map(c => c.id);
    await prisma.sysmlCommit.updateMany({
      where: { id: { in: ids }, parseStatus: 'failed' },
      data: { parseStatus: 'pending', parseResult: { issues: [], warnings: [], files: [] }, parsedAt: null, elementCount: null },
    });
    ids.forEach(enqueueParse);
    console.log(`[sysml-api] pilot is back: re-queued ${ids.length} commit(s)`);
    return ids.length;
  } catch (err) {
    console.error('[sysml-api] re-queue failed:', err instanceof Error ? err.message : err);
    return 0;
  } finally {
    recovering = false;
  }
}

let recoveryTimer: NodeJS.Timeout | null = null;

/** Periodically re-queue pilot_unavailable commits. Called once at startup. */
export function startPilotRecoveryWatch(intervalMs = SYSML_PILOT_RECOVERY_CHECK_MS): void {
  if (recoveryTimer) return;
  recoveryTimer = setInterval(() => { void requeueUnavailableCommits(); }, intervalMs);
  recoveryTimer.unref?.();
}

/** Persist the pilot's elements for a commit and finish its parse state. */
export async function storeParseResult(commitId: string, result: PilotResult): Promise<void> {
  const roots = new Set(result.roots ?? []);
  const warnings = [...(result.warnings ?? [])];
  const dataRows = new Map<string, unknown>();
  const elementRows: {
    commitId: string; elementId: string; type: string; isRoot: boolean;
    sourceIds: string[]; targetIds: string[]; dataSha256: string;
  }[] = [];
  const seen = new Set<string>();

  for (const el of result.elements ?? []) {
    const id = el['@id'];
    const type = el['@type'];
    if (typeof id !== 'string' || typeof type !== 'string') continue;
    if (seen.has(id)) {
      // StableIds already disambiguates; this is a last line of defence.
      warnings.push(`Duplicate @id ${id} (${type}) dropped`);
      continue;
    }
    seen.add(id);
    const json = JSON.stringify(el);
    const hash = sha256(json);
    dataRows.set(hash, el);
    elementRows.push({
      commitId, elementId: id, type, isRoot: roots.has(id),
      sourceIds: idsOf(el.source), targetIds: idsOf(el.target), dataSha256: hash,
    });
  }

  const CHUNK = 1000;
  const dataList = [...dataRows.entries()].map(([sha, data]) => ({ sha256: sha, data: data as object }));
  await prisma.$transaction(async (tx) => {
    for (let i = 0; i < dataList.length; i += CHUNK) {
      await tx.sysmlElementData.createMany({ data: dataList.slice(i, i + CHUNK), skipDuplicates: true });
    }
    for (let i = 0; i < elementRows.length; i += CHUNK) {
      await tx.sysmlCommitElement.createMany({ data: elementRows.slice(i, i + CHUNK), skipDuplicates: true });
    }
    await tx.sysmlCommit.update({
      where: { id: commitId },
      data: {
        parseStatus: result.status,
        parseResult: { issues: result.issues ?? [], warnings, files: result.files ?? [] } as object,
        pilotVersion: result.pilotVersion ?? null,
        elementCount: elementRows.length,
        parsedAt: new Date(),
      },
    });
  }, { timeout: 120_000, maxWait: 10_000 });
}

/** Test hook: clear in-memory state. */
export function _resetForTests(): void {
  for (const { timer } of debounceTimers.values()) clearTimeout(timer);
  debounceTimers.clear();
  debounceNotes.clear();
  if (sweepTimer) { clearInterval(sweepTimer); sweepTimer = null; }
  queue.length = 0;
  retries.clear();
  projectLocks.clear();
  draining = false;
  recovering = false;
  if (recoveryTimer) { clearInterval(recoveryTimer); recoveryTimer = null; }
}
