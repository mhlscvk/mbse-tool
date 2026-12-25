/**
 * Diagnostics for MCP tools — the same diagnostics the editor shows, produced
 * by diagram-service's parser, with every file of the project resolved
 * together (cross-file `import Pkg::*`).
 *
 * get_diagnostics and validate_content add the OMG SysML v2 Pilot's own
 * errors/warnings (source "SysML Pilot", services/pilot-diagnostics.ts), so
 * a file the editor accepts but the reference implementation rejects is
 * visible. Write-tool summaries stay Systemodel-only (fast); the write's
 * commit reports the pilot's verdict as parseStatus.
 *
 * Payanda's part-number warnings (source "Payanda", services/payanda-checks.ts)
 * are added everywhere, write summaries included, for projects linked to
 * Payanda or using @PayandaItem.
 *
 * diagram-service exposes `POST /internal/diagnostics` (loopback only, plus
 * INTERNAL_API_TOKEN when configured). Files are sent keyed by their DB id so
 * duplicate names in a project can't collide.
 */
import type { DiagramDiagnostic } from '@systemodel/shared-types';
import { prisma } from '../db.js';
import {
  MAX_DIAGNOSTICS,
  WRITE_DIAGNOSTICS_PREVIEW,
  DIAGNOSTICS_TIMEOUT_MS,
  MAX_DIAGNOSTICS_PROJECT_FILES,
  MAX_VALIDATE_OVERRIDES,
} from '../config/constants.js';
import { NotFound, BadRequest, ServiceUnavailable } from '../lib/errors.js';
import { readFileWithAccessCheck, sanitizeFileName, assertContentSize } from './file-ops.js';
import { pilotIssues, PILOT_SOURCE, type PilotCheck } from './pilot-diagnostics.js';
import { resolvedView, type ResolvedView } from './view-model.js';
import { unmappedOfFile } from './view-warnings.js';
import { payandaChecks, payandaChecksApply } from './payanda-checks.js';
import { addHints } from './diagnostic-hints.js';
import { commonFields } from './common-errors.js';

export const DIAGNOSTICS_SOURCE = 'Systemodel';

/** A raw diagnostic, tagged with the engine that produced it (default Systemodel). */
export type SourcedDiagnostic = DiagramDiagnostic & { source?: string };

export interface DiagnosticItem {
  severity: 'error' | 'warning' | 'info';
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  message: string;
  source: string;
  /** `range` (1-based, as apply_edit) when the fix replaces text other than the diagnostic's own range. */
  fixes?: { title: string; newText: string; range?: { startLine: number; startColumn: number; endLine: number; endColumn: number } }[];
  /** What to write instead, for messages an agent can't act on alone (services/diagnostic-hints.ts). */
  hint?: string;
}

export interface DiagnosticsSummary { errors: number; warnings: number; infos: number }

/** Whether the SysML Pilot's diagnostics are included, and its counts for the file. */
export type PilotStatus =
  | ({ status: 'ok'; pilotVersion: string } & DiagnosticsSummary)
  | { status: 'unavailable'; message: string };

export interface DiagnosticsResult {
  fileId: string | null;
  fileName: string;
  /** All sources together. */
  summary: DiagnosticsSummary;
  diagnostics: DiagnosticItem[];
  truncated: boolean;
  /** Present when the SysML Pilot was asked (get_diagnostics, validate_content). */
  pilot?: PilotStatus;
}

export interface OtherFileDiagnostics extends DiagnosticsResult {
  /** Diagnostics this file already had in the saved project (not caused by the change). */
  preexisting: number;
}

export interface ValidateResult extends DiagnosticsResult {
  /**
   * Sibling files that get NEW errors/warnings because of the substitution,
   * compared with the saved project. `diagnostics`/`summary` cover only the
   * introduced ones.
   */
  otherFiles: OtherFileDiagnostics[];
}

interface WireFile { name: string; content: string }

// ── Transport ────────────────────────────────────────────────────────────────

function diagramServiceUrl(): string {
  return (process.env.DIAGRAM_SERVICE_URL ?? 'http://localhost:3002').replace(/\/+$/, '');
}

/** POST files to diagram-service; returns key → raw diagnostics. */
export async function requestDiagnostics(files: WireFile[], targets?: string[]): Promise<Map<string, DiagramDiagnostic[]>> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const token = process.env.INTERNAL_API_TOKEN;
  if (token) headers['x-internal-token'] = token;

  let res: Response;
  try {
    res = await fetch(`${diagramServiceUrl()}/internal/diagnostics`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ files, targets }),
      signal: AbortSignal.timeout(DIAGNOSTICS_TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    throw ServiceUnavailable(timedOut
      ? `Diagnostics timed out after ${DIAGNOSTICS_TIMEOUT_MS / 1000}s`
      : 'Diagnostics service unavailable');
  }
  if (!res.ok) throw ServiceUnavailable(`Diagnostics service returned HTTP ${res.status}`);

  const body = await res.json() as { files?: { name: string; diagnostics: DiagramDiagnostic[] }[] };
  const out = new Map<string, DiagramDiagnostic[]>();
  for (const f of body.files ?? []) out.set(f.name, Array.isArray(f.diagnostics) ? f.diagnostics : []);
  return out;
}

// ── Formatting ───────────────────────────────────────────────────────────────

export function formatDiagnostics(
  raw: SourcedDiagnostic[],
  fileId: string | null,
  fileName: string,
  limit: number = MAX_DIAGNOSTICS,
): DiagnosticsResult {
  const order = { error: 0, warning: 1, info: 2 } as const;
  const sorted = [...raw].sort((a, b) =>
    (order[a.severity] ?? 3) - (order[b.severity] ?? 3) || a.line - b.line || a.column - b.column);

  const summary: DiagnosticsSummary = { errors: 0, warnings: 0, infos: 0 };
  for (const d of raw) {
    if (d.severity === 'error') summary.errors++;
    else if (d.severity === 'warning') summary.warnings++;
    else summary.infos++;
  }

  const diagnostics = sorted.slice(0, limit).map((d): DiagnosticItem => ({
    severity: d.severity,
    line: d.line,
    column: d.column,
    endLine: d.endLine ?? d.line,
    endColumn: d.endColumn ?? d.column + 1,
    message: d.message,
    source: d.source ?? DIAGNOSTICS_SOURCE,
    ...(d.fixes?.length ? { fixes: d.fixes.map(f => ({ title: f.title, newText: f.newText })) } : {}),
  }));

  return { fileId, fileName, summary, diagnostics, truncated: raw.length > limit };
}

function countOf(raw: DiagramDiagnostic[]): DiagnosticsSummary {
  const s: DiagnosticsSummary = { errors: 0, warnings: 0, infos: 0 };
  for (const d of raw) {
    if (d.severity === 'error') s.errors++;
    else if (d.severity === 'warning') s.warnings++;
    else s.infos++;
  }
  return s;
}

/** The pilot's diagnostics for one key, tagged with their source. */
function pilotFor(check: PilotCheck | null, key: string): SourcedDiagnostic[] {
  if (check?.status !== 'ok') return [];
  return (check.byFile.get(key) ?? []).map(d => ({ ...d, source: PILOT_SOURCE }));
}

function pilotStatus(check: PilotCheck, key: string): PilotStatus {
  if (check.status !== 'ok') return { status: 'unavailable', message: check.message };
  return { status: 'ok', pilotVersion: check.pilotVersion, ...countOf(check.byFile.get(key) ?? []) };
}

// ── Project loading ──────────────────────────────────────────────────────────

export async function loadProjectFiles(projectId: string) {
  return prisma.sysMLFile.findMany({
    where: { projectId },
    select: { id: true, name: true, content: true },
    orderBy: { name: 'asc' },
    take: MAX_DIAGNOSTICS_PROJECT_FILES,
  });
}

/**
 * Payanda's checks for `targets` (services/payanda-checks.ts): errors when the
 * project is linked to Payanda, warnings when it only uses @PayandaItem; never throws.
 */
async function payandaFor(
  projectId: string, files: { key: string; name: string; content: string }[], targets: string[],
  view: ResolvedView | null = null,
): Promise<Map<string, SourcedDiagnostic[]>> {
  try {
    const project = await prisma.project.findUnique({ where: { id: projectId }, select: { payandaLinked: true } });
    const linked = !!project?.payandaLinked;
    if (!payandaChecksApply(linked, files.map(f => f.content))) return new Map();
    return payandaChecks(files, targets, { linked, view });
  } catch {
    return new Map();
  }
}

// ── Public operations ────────────────────────────────────────────────────────

/** Diagnostics for a stored file (read access, same rule as read_file). */
export async function getFileDiagnostics(fileId: string, userId: string, userRole?: string): Promise<DiagnosticsResult> {
  const file = await readFileWithAccessCheck(fileId, userId, userRole);
  return diagnoseStoredFile(file.id, file.name, file.projectId, undefined, { pilot: true });
}

/**
 * Diagnostics for a stored file without an access check — for callers that
 * already checked access (the write tools, after a successful write).
 */
export async function diagnoseStoredFile(
  fileId: string, fileName: string, projectId: string, limit?: number, opts: { pilot?: boolean } = {},
): Promise<DiagnosticsResult> {
  const files = await loadProjectFiles(projectId);
  if (!files.some(f => f.id === fileId)) {
    const self = await prisma.sysMLFile.findUnique({ where: { id: fileId }, select: { id: true, name: true, content: true } });
    if (!self) throw NotFound('File');
    files.push(self);
  }
  const wire = files.map(f => ({ name: f.id, content: f.content }));
  const pilotCheck = opts.pilot ? pilotIssues(wire, { view: true }) : Promise.resolve(null);
  const [result, pilot, payanda] = await Promise.all([
    requestDiagnostics(wire, [fileId]),
    pilotCheck,
    pilotCheck.then(check => payandaFor(
      projectId, files.map(f => ({ key: f.id, name: f.name, content: f.content })), [fileId], resolvedView(check))),
  ]);
  const raw: SourcedDiagnostic[] = [
    ...(result.get(fileId) ?? []), ...pilotFor(pilot, fileId), ...(payanda.get(fileId) ?? []),
    ...(pilot?.status === 'ok' ? unmappedOfFile(pilot.unmapped ?? [], fileId) : []),
  ];
  const formatted = formatDiagnostics(raw, fileId, fileName, limit);
  formatted.diagnostics = addHints(formatted.diagnostics, files.find(f => f.id === fileId)?.content ?? '').map(commonFields);
  return {
    ...formatted,
    ...(pilot ? { pilot: pilotStatus(pilot, fileId) } : {}),
  };
}

/** Short diagnostics block for write-tool responses; never throws. */
export async function writeDiagnosticsSummary(fileId: string, fileName: string, projectId: string) {
  try {
    const r = await diagnoseStoredFile(fileId, fileName, projectId, WRITE_DIAGNOSTICS_PREVIEW);
    return { summary: r.summary, diagnostics: r.diagnostics, truncated: r.truncated };
  } catch (err) {
    return { diagnosticsError: err instanceof Error ? err.message : 'Diagnostics unavailable' };
  }
}

const NEW_FILE_KEY = '__validate_target__';

/**
 * Validate content as if it replaced `fileName` in the project (or was added
 * to it), resolving against the project's other files. Saves nothing.
 * `overrides` substitutes further files in memory for multi-file what-ifs.
 */
export async function validateContent(
  input: { projectId: string; fileName: string; content: string; overrides?: { fileName: string; content: string }[] },
  userId: string,
  userRole?: string,
): Promise<ValidateResult> {
  const { assertProjectAccess } = await import('../lib/auth-helpers.js');
  const access = await assertProjectAccess(input.projectId, userId, userRole);
  if (!access.allowed) throw NotFound('Project');

  const overrides = input.overrides ?? [];
  if (overrides.length > MAX_VALIDATE_OVERRIDES) throw BadRequest(`At most ${MAX_VALIDATE_OVERRIDES} overrides`);

  const targetName = sanitizeFileName(input.fileName);
  assertContentSize(input.content);
  const overrideByName = new Map<string, string>();
  for (const o of overrides) {
    assertContentSize(o.content);
    overrideByName.set(sanitizeFileName(o.fileName), o.content);
  }
  overrideByName.delete(targetName); // the main content always wins for the target

  const stored = await loadProjectFiles(input.projectId);
  const target = stored.find(f => f.name === targetName);
  const targetKey = target?.id ?? NEW_FILE_KEY;

  const wire: WireFile[] = [];
  const nameByKey = new Map<string, { id: string | null; name: string }>();
  for (const f of stored) {
    if (f.id === targetKey) continue;
    const content = overrideByName.get(f.name) ?? f.content;
    overrideByName.delete(f.name);
    wire.push({ name: f.id, content });
    nameByKey.set(f.id, { id: f.id, name: f.name });
  }
  // Overrides naming files that don't exist yet are added as new in-memory files.
  let n = 0;
  for (const [name, content] of overrideByName) {
    const key = `__override_${n++}__`;
    wire.push({ name: key, content });
    nameByKey.set(key, { id: null, name });
  }
  wire.push({ name: targetKey, content: input.content });

  const pilotCheck = pilotIssues(wire, { view: true });
  const [systemodel, pilot, payanda] = await Promise.all([
    requestDiagnostics(wire),
    pilotCheck,
    pilotCheck.then(check => payandaFor(input.projectId,
      wire.map(f => ({ key: f.name, name: nameByKey.get(f.name)?.name ?? targetName, content: f.content })), [targetKey],
      resolvedView(check))),
  ]);
  const result = mergeSources(systemodel, pilot);
  const formattedMain = formatDiagnostics([
    ...(result.get(targetKey) ?? []), ...(payanda.get(targetKey) ?? []),
    ...(pilot.status === 'ok' ? unmappedOfFile(pilot.unmapped ?? [], targetKey) : []),
  ], target?.id ?? null, targetName);
  formattedMain.diagnostics = addHints(formattedMain.diagnostics, input.content).map(commonFields);
  const main = { ...formattedMain, pilot: pilotStatus(pilot, targetKey) };

  // otherFiles = only diagnostics the substitution *introduces* in sibling
  // files, compared with the project as saved. Siblings that already had
  // problems before the change are diffed against that baseline.
  const isProblem = (d: SourcedDiagnostic) => d.severity === 'error' || d.severity === 'warning';
  const siblingsWithProblems = [...result.entries()]
    .filter(([key, raw]) => key !== targetKey && nameByKey.has(key) && raw.some(isProblem));

  const otherFiles: OtherFileDiagnostics[] = [];
  if (siblingsWithProblems.length > 0) {
    const storedKeys = siblingsWithProblems.map(([key]) => key).filter(key => !key.startsWith('__override_'));
    const storedWire = stored.map(f => ({ name: f.id, content: f.content }));
    const pilotSiblings = siblingsWithProblems.some(([, raw]) => raw.some(d => d.source === PILOT_SOURCE && isProblem(d)));
    const [baseSystemodel, basePilot] = storedKeys.length > 0
      ? await Promise.all([
        requestDiagnostics(storedWire, storedKeys),
        pilotSiblings ? pilotIssues(storedWire) : Promise.resolve(null),
      ])
      : [new Map<string, DiagramDiagnostic[]>(), null];
    const baseline = mergeSources(baseSystemodel, basePilot);

    for (const [key, all] of siblingsWithProblems) {
      // Without a pilot baseline the pilot's sibling diagnostics can't be diffed: leave them out.
      const raw = basePilot?.status === 'ok' ? all : all.filter(d => d.source !== PILOT_SOURCE);
      const meta = nameByKey.get(key)!;
      const before = new Set((baseline.get(key) ?? []).map(diagnosticKey));
      const introduced = raw.filter(d => !before.has(diagnosticKey(d)));
      if (!introduced.some(isProblem)) continue;
      const formatted = formatDiagnostics(introduced, meta.id, meta.name, WRITE_DIAGNOSTICS_PREVIEW);
      formatted.diagnostics = addHints(formatted.diagnostics, wire.find(f => f.name === key)?.content ?? '').map(commonFields);
      otherFiles.push({ ...formatted, preexisting: raw.length - introduced.length });
    }
  }

  return { ...main, otherFiles };
}

/** Systemodel's diagnostics plus the pilot's (tagged), per key. */
export function mergeSources(systemodel: Map<string, DiagramDiagnostic[]>, pilot: PilotCheck | null): Map<string, SourcedDiagnostic[]> {
  const out = new Map<string, SourcedDiagnostic[]>();
  for (const [key, raw] of systemodel) out.set(key, [...raw]);
  if (pilot?.status === 'ok') {
    for (const key of pilot.byFile.keys()) out.set(key, [...(out.get(key) ?? []), ...pilotFor(pilot, key)]);
  }
  return out;
}

/** Identity of a diagnostic for baseline comparison. */
function diagnosticKey(d: SourcedDiagnostic): string {
  return `${d.source ?? DIAGNOSTICS_SOURCE}|${d.severity}|${d.line}|${d.column}|${d.message}`;
}
