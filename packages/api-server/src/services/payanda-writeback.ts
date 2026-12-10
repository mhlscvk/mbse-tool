/**
 * Payanda plm → model write-back: changes allowlisted metadata values (the `revision`
 * and `lifecycle` of `@PayandaItem`) and allowlisted attribute values of `@PayandaItem`
 * part defs (the envelope: `envelopeLength/Width/Height`) in one project, as one commit.
 *
 * - Elements are located by the SysML Pilot (`/parse` with `locate`): the same
 *   parse and the same stable ids as the project's commits, so a MetadataUsage
 *   `@id` read from the SysML v2 API names the same element here. The pilot
 *   returns character ranges; only the value ranges of the edited fields are
 *   replaced, so the rest of every file stays byte for byte as it was.
 * - Conflicts: with `baseCommit`, the element's text in that commit must equal its
 *   text now, else 409. Other changes in the file are not a conflict.
 * - All edits or none: they are validated together (Systemodel parser + pilot; a
 *   new error anywhere is 422), written in one transaction that fails if any file
 *   changed meanwhile, then frozen into one commit authored by `payanda-writeback`.
 * - Access: the caller's own personal (USER) projects only, as for MCP writes.
 */
import { prisma } from '../db.js';
import { mcpEvents } from '../mcp/events.js';
import {
  PAYANDA_ATTRIBUTE_ALLOWLIST, PAYANDA_METADATA_ALLOWLIST, PAYANDA_WRITEBACK_MAX_EDITS, PAYANDA_WRITEBACK_MAX_MESSAGE,
  PAYANDA_WRITEBACK_LOCATE_TIMEOUT_MS,
} from '../config/constants.js';
import { projectUuid } from '../lib/sysml-uuid.js';
import { assertOwnedPersonalProject, assertContentSize } from './file-ops.js';
import { createCommit, pilotUrl, sha256 } from './sysml-commits.js';
import { requestDiagnostics } from './diagnostics-ops.js';
import { pilotIssues } from './pilot-diagnostics.js';

export const WRITEBACK_SOURCE = 'payanda-writeback';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An error with the status and body the endpoint answers with. */
export class WritebackError extends Error {
  constructor(public status: number, message: string, public element?: string) {
    super(message);
  }
}

/** Either a metadata edit (`metadata` + `values`) or an attribute edit (`attributes`) of one element. */
export interface MetadataEdit {
  element: string; metadata?: string; values?: Record<string, unknown>; attributes?: Record<string, unknown>;
}
export interface WritebackRequest { baseCommit: string | null; message: string; edits: MetadataEdit[] }
export interface WritebackResult { commitId: string | null; changed: string[] }

// ── Request validation ──────────────────────────────────────────────────────

export interface CheckedEdit {
  element: string; kind: 'metadata' | 'attribute'; metadata: string; values: Map<string, string>;
}

/** Shape and allowlist checks; nothing is read yet. Throws 422. */
export function checkRequest(body: unknown): { baseCommit: string | null; message: string; edits: CheckedEdit[] } {
  const b = (body ?? {}) as Record<string, unknown>;
  const fail = (msg: string, element?: string): never => { throw new WritebackError(422, msg, element); };

  const baseCommit = b.baseCommit ?? null;
  if (baseCommit !== null && (typeof baseCommit !== 'string' || !UUID_RE.test(baseCommit))) fail('baseCommit must be a commit id or null');
  const message = b.message;
  if (typeof message !== 'string' || !message.trim() || message.length > PAYANDA_WRITEBACK_MAX_MESSAGE) {
    fail(`message must be 1-${PAYANDA_WRITEBACK_MAX_MESSAGE} characters`);
  }
  if (!Array.isArray(b.edits) || b.edits.length === 0 || b.edits.length > PAYANDA_WRITEBACK_MAX_EDITS) {
    fail(`edits must be a list of 1-${PAYANDA_WRITEBACK_MAX_EDITS} edits`);
  }

  const seen = new Set<string>();
  const edits = (b.edits as unknown[]).map((raw): CheckedEdit => {
    const e = (raw ?? {}) as Record<string, unknown>;
    const element = typeof e.element === 'string' ? e.element.toLowerCase() : '';
    if (!UUID_RE.test(element)) fail('element must be an element @id');
    if (seen.has(element)) fail('the same element is edited twice', element);
    seen.add(element);

    if (e.attributes !== undefined) {
      if (e.metadata !== undefined || e.values !== undefined) fail('an edit sets either metadata values or attributes', element);
      const attrs = e.attributes;
      if (!attrs || typeof attrs !== 'object' || Array.isArray(attrs) || Object.keys(attrs).length === 0) {
        fail('attributes must name at least one attribute', element);
      }
      const out = new Map<string, string>();
      for (const [name, value] of Object.entries(attrs as Record<string, unknown>)) {
        if (!PAYANDA_ATTRIBUTE_ALLOWLIST.names.includes(name)) fail(`attribute '${name}' may not be edited`, element);
        if (typeof value !== 'string' || !PAYANDA_ATTRIBUTE_ALLOWLIST.value.test(value)) {
          fail(`invalid ${name} '${String(value)}': expected e.g. "66 [mm]"`, element);
        }
        out.set(name, value as string);
      }
      return { element, kind: 'attribute', metadata: '', values: out };
    }

    const allowed = typeof e.metadata === 'string' ? PAYANDA_METADATA_ALLOWLIST[e.metadata] : undefined;
    if (!allowed || !Object.prototype.hasOwnProperty.call(PAYANDA_METADATA_ALLOWLIST, e.metadata as string)) {
      fail(`metadata '${String(e.metadata)}' may not be edited`, element);
    }
    const values = e.values;
    if (!values || typeof values !== 'object' || Array.isArray(values) || Object.keys(values).length === 0) {
      fail('values must name at least one field', element);
    }
    const out = new Map<string, string>();
    for (const [field, value] of Object.entries(values as Record<string, unknown>)) {
      const rule = Object.prototype.hasOwnProperty.call(allowed!.fields, field) ? allowed!.fields[field] : undefined;
      if (!rule) fail(`field '${field}' of ${e.metadata} may not be edited`, element);
      if (typeof value !== 'string') fail(`${field} must be a string`, element);
      const v = value as string;
      if (rule!.kind === 'string' && !rule!.pattern.test(v)) fail(`invalid ${field} '${v}'`, element);
      if (rule!.kind === 'enum' && !rule!.literals.includes(v)) {
        fail(`invalid ${field} '${v}': expected one of ${rule!.literals.join(', ')}`, element);
      }
      out.set(field, v);
    }
    return { element, kind: 'metadata', metadata: e.metadata as string, values: out };
  });
  return { baseCommit: baseCommit as string | null, message: (message as string).trim(), edits };
}

// ── Pilot: element locations ────────────────────────────────────────────────

export interface FeatureLocation { name: string; start: number; end: number; valueStart?: number; valueEnd?: number }
export interface ElementLocation {
  id: string; file: string; type: string; start: number; end: number;
  metadataDefinition?: string; features: FeatureLocation[];
}

interface WireFile { name: string; content: string }

/** Ask the pilot where the elements are (same namespace and names as a commit parse). */
export async function locateElements(projectId: string, files: WireFile[], ids: string[]): Promise<Map<string, ElementLocation>> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const token = process.env.INTERNAL_API_TOKEN;
  if (token) headers['x-internal-token'] = token;
  let res: Response;
  try {
    res = await fetch(`${pilotUrl()}/parse`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ namespace: projectUuid(projectId), files, locate: ids }),
      signal: AbortSignal.timeout(PAYANDA_WRITEBACK_LOCATE_TIMEOUT_MS),
    });
  } catch {
    throw new WritebackError(503, 'SysML pilot unavailable');
  }
  if (!res.ok) throw new WritebackError(503, `SysML pilot returned HTTP ${res.status}`);
  let body: { locations?: ElementLocation[] };
  try {
    body = await res.json() as typeof body;
  } catch {
    throw new WritebackError(503, 'SysML pilot returned an incomplete response');
  }
  if (!Array.isArray(body.locations)) throw new WritebackError(503, 'SysML pilot does not support locate');
  return new Map(body.locations.map(l => [l.id, l]));
}

// ── Edits on text ───────────────────────────────────────────────────────────

const STRING_LITERAL = /^"((?:[^"\\\r\n]|\\.)*)"$/;
const QUALIFIED_NAME = /^[A-Za-z_]\w*(?:::[A-Za-z_]\w*)*$/;

export interface Replacement { file: string; start: number; end: number; text: string; element: string }

/**
 * The replacements one edit needs in its element's text (none when the model
 * already has these values). Throws 422 when the element is not an allowlisted
 * metadata usage or lacks a field, 500 when the located text is not what the
 * pilot said (never write then).
 */
export function replacementsFor(edit: CheckedEdit, loc: ElementLocation, content: string): Replacement[] {
  if (edit.kind === 'attribute') return attributeReplacements(edit, loc, content);
  const allowed = PAYANDA_METADATA_ALLOWLIST[edit.metadata];
  if (loc.type !== 'MetadataUsage' || loc.metadataDefinition !== allowed.definition) {
    throw new WritebackError(422, `element is not a @${edit.metadata} usage`, edit.element);
  }
  if (!(loc.start >= 0 && loc.start < loc.end && loc.end <= content.length)) {
    throw new WritebackError(500, 'element location is outside its file', edit.element);
  }
  const out: Replacement[] = [];
  for (const [field, value] of edit.values) {
    const f = loc.features.find(x => x.name === field);
    if (!f || f.valueStart === undefined || f.valueEnd === undefined) {
      throw new WritebackError(422, `${edit.metadata} has no '${field}' value in the model`, edit.element);
    }
    if (!(loc.start <= f.valueStart && f.valueStart < f.valueEnd && f.valueEnd <= loc.end)) {
      throw new WritebackError(500, `the value of '${field}' is outside its element`, edit.element);
    }
    const current = content.slice(f.valueStart, f.valueEnd);
    const rule = allowed.fields[field];
    let next: string;
    if (rule.kind === 'string') {
      const m = STRING_LITERAL.exec(current);
      if (!m) throw new WritebackError(422, `'${field}' is not a string literal in the model`, edit.element);
      if (m[1] === value) continue;
      next = `"${value}"`;
    } else {
      if (!QUALIFIED_NAME.test(current)) {
        throw new WritebackError(422, `'${field}' is not an enumeration literal in the model`, edit.element);
      }
      if (current.split('::').pop() === value) continue;
      next = `${rule.enumName}::${value}`;
    }
    out.push({ file: loc.file, start: f.valueStart, end: f.valueEnd, text: next, element: edit.element });
  }
  return out;
}

const QUANTITY_LITERAL = /^[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\s*\[\s*[A-Za-z]+\s*\]$/;

/**
 * Attribute edits: the element must be a part def carrying `@PayandaItem`, and each named attribute
 * must already have a quantity literal value (`= 60 [mm]`); only that value is replaced.
 */
function attributeReplacements(edit: CheckedEdit, loc: ElementLocation, content: string): Replacement[] {
  if (loc.type !== 'PartDefinition') throw new WritebackError(422, 'element is not a part def', edit.element);
  if (!(loc.start >= 0 && loc.start < loc.end && loc.end <= content.length)) {
    throw new WritebackError(500, 'element location is outside its file', edit.element);
  }
  if (!PAYANDA_ATTRIBUTE_ALLOWLIST.owner.test(content.slice(loc.start, loc.end))) {
    throw new WritebackError(422, 'part def has no @PayandaItem', edit.element);
  }
  const out: Replacement[] = [];
  for (const [name, value] of edit.values) {
    const f = loc.features.find(x => x.name === name);
    if (!f || f.valueStart === undefined || f.valueEnd === undefined) {
      throw new WritebackError(422, `part def has no '${name}' value in the model`, edit.element);
    }
    if (!(loc.start <= f.valueStart && f.valueStart < f.valueEnd && f.valueEnd <= loc.end)) {
      throw new WritebackError(500, `the value of '${name}' is outside its element`, edit.element);
    }
    const current = content.slice(f.valueStart, f.valueEnd);
    if (!QUANTITY_LITERAL.test(current)) {
      throw new WritebackError(422, `'${name}' is not a number with a unit in the model`, edit.element);
    }
    if (current.replace(/\s+/g, '') === value.replace(/\s+/g, '')) continue;
    out.push({ file: loc.file, start: f.valueStart, end: f.valueEnd, text: value, element: edit.element });
  }
  return out;
}

/** Apply replacements to one file's text (any order given; ranges must not overlap). */
export function applyReplacements(content: string, reps: Replacement[]): string {
  const sorted = [...reps].sort((a, b) => b.start - a.start);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].end > sorted[i - 1].start) throw new WritebackError(422, 'edits overlap', sorted[i].element);
  }
  let out = content;
  for (const r of sorted) out = out.slice(0, r.start) + r.text + out.slice(r.end);
  return out;
}

// ── Validation: no new errors ───────────────────────────────────────────────

/** Errors (Systemodel parser + pilot) by file; keys ignore columns, which an edit may shift. */
async function errorKeys(files: WireFile[]): Promise<Set<string>> {
  const [systemodel, pilot] = await Promise.all([requestDiagnostics(files), pilotIssues(files)]);
  if (pilot.status !== 'ok') throw new WritebackError(503, pilot.message);
  const keys = new Set<string>();
  for (const [file, list] of systemodel) {
    for (const d of list) if (d.severity === 'error') keys.add(`${file}|Systemodel|${d.line}|${d.message}`);
  }
  for (const [file, list] of pilot.byFile) {
    for (const d of list) if (d.severity === 'error') keys.add(`${file}|SysML Pilot|${d.line}|${d.message}`);
  }
  return keys;
}

// ── The write ───────────────────────────────────────────────────────────────

const locks = new Map<string, Promise<unknown>>();

/** One write-back per project at a time. */
async function withLock<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(projectId) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  locks.set(projectId, run);
  try {
    return await run;
  } finally {
    if (locks.get(projectId) === run) locks.delete(projectId);
  }
}

async function resolveOwnedProject(apiId: string, userId: string): Promise<string> {
  let row: { id: string } | null = null;
  if (UUID_RE.test(apiId)) {
    row = await prisma.project.findUnique({ where: { sysmlUuid: apiId.toLowerCase() }, select: { id: true } });
  } else if (/^[a-z0-9]{20,40}$/i.test(apiId)) {
    row = await prisma.project.findUnique({ where: { id: apiId }, select: { id: true } });
  }
  if (!row) throw new WritebackError(404, 'Project not found');
  try {
    await assertOwnedPersonalProject(row.id, userId);
  } catch {
    throw new WritebackError(403, 'Write-back is allowed only in your own personal projects');
  }
  return row.id;
}

async function baseFiles(projectId: string, commitId: string): Promise<WireFile[]> {
  const commit = await prisma.sysmlCommit.findFirst({
    where: { id: commitId.toLowerCase(), projectId }, select: { files: true },
  });
  if (!commit) throw new WritebackError(422, 'baseCommit is not a commit of this project');
  const snapshot = commit.files as { name: string; sha256: string }[];
  const blobs = await prisma.sysmlBlob.findMany({ where: { sha256: { in: snapshot.map(f => f.sha256) } } });
  const bySha = new Map(blobs.map(b => [b.sha256, b.content]));
  return snapshot.map(f => ({ name: f.name, content: bySha.get(f.sha256) ?? '' }));
}

export async function writeMetadata(apiProjectId: string, body: unknown, userId: string): Promise<WritebackResult> {
  const req = checkRequest(body);
  const projectId = await resolveOwnedProject(apiProjectId, userId);

  return withLock(projectId, async () => {
    const stored = await prisma.sysMLFile.findMany({
      where: { projectId },
      select: { id: true, name: true, content: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    const current: WireFile[] = stored.map(f => ({ name: f.name, content: f.content }));
    const ids = req.edits.map(e => e.element);
    const now = await locateElements(projectId, current, ids);

    if (req.baseCommit) {
      const base = await baseFiles(projectId, req.baseCommit);
      const same = sha256(JSON.stringify(base)) === sha256(JSON.stringify(current));
      const then = same ? now : await locateElements(projectId, base, ids);
      const textOf = (files: WireFile[], l: ElementLocation) =>
        files.find(f => f.name === l.file)?.content.slice(l.start, l.end);
      for (const e of req.edits) {
        const b = then.get(e.element);
        const c = now.get(e.element);
        if (!b) throw new WritebackError(409, 'element is not in baseCommit', e.element);
        if (!c) throw new WritebackError(409, 'element no longer exists', e.element);
        if (b.file !== c.file || textOf(base, b) !== textOf(current, c)) {
          throw new WritebackError(409, 'element changed since baseCommit', e.element);
        }
      }
    }

    const reps: Replacement[] = [];
    for (const e of req.edits) {
      const loc = now.get(e.element);
      if (!loc) throw new WritebackError(409, 'element not found in the project', e.element);
      const file = current.find(f => f.name === loc.file);
      if (!file) throw new WritebackError(500, 'element location names an unknown file', e.element);
      reps.push(...replacementsFor(e, loc, file.content));
    }
    if (reps.length === 0) return { commitId: null, changed: [] };

    const next = current.map(f => {
      const mine = reps.filter(r => r.file === f.name);
      return mine.length ? { name: f.name, content: applyReplacements(f.content, mine) } : f;
    });
    next.forEach(f => assertContentSize(f.content));

    // A new error anywhere (Systemodel parser or pilot) refuses the whole request.
    const [before, after] = await Promise.all([errorKeys(current), errorKeys(next)]);
    const introduced = [...after].filter(k => !before.has(k));
    if (introduced.length > 0) {
      const [file, source, line, message] = introduced[0].split('|');
      throw new WritebackError(422, `the edit would add an error (${source}, ${file}:${line}: ${message})`);
    }

    const changedFiles = stored.filter((f, i) => next[i].content !== f.content);
    await prisma.$transaction(async tx => {
      for (const f of changedFiles) {
        const content = next[stored.indexOf(f)].content;
        const n = await tx.sysMLFile.updateMany({
          where: { id: f.id, content: f.content },
          data: { content, size: Buffer.byteLength(content, 'utf8') },
        });
        if (n.count !== 1) throw new WritebackError(409, `${f.name} changed during the write; retry`);
      }
    });
    for (const f of changedFiles) mcpEvents.emitFileChange({ fileId: f.id, userId, action: 'updated' });

    const commitId = await createCommit(projectId, { source: WRITEBACK_SOURCE, authorId: userId, description: req.message });
    return { commitId, changed: [...new Set(reps.map(r => r.element))] };
  });
}
