/**
 * The check that runs before an MCP write is saved.
 *
 * An agent connected over MCP may ignore the diagnostics a write returns
 * (Gemini web reported "done" with three SysML Pilot errors in the model,
 * 2026-12-18). So update_file, apply_edit and create_file validate the
 * candidate project first, with both engines (Systemodel's parser and the
 * SysML Pilot), and refuse a write that would ADD an error. Errors the project
 * already had don't block: the comparison counts errors per file, source and
 * message, so moved lines don't look new (same idea as Payanda write-back's
 * errorKeys, without line numbers). Warnings never block.
 *
 * When the pilot is down, loading or past its timeout the decision uses
 * Systemodel's parser alone and says so; when diagram-service is down the
 * write is not checked (as before the gate) and says so.
 *
 * In a project linked to Payanda the Payanda rules are errors too
 * (extensions/payanda/checks.ts, decision 2026-12-18): the text rules, changes
 * to an existing part's number, revision, lifecycle or mark, and new part
 * numbers that Payanda never gave out or that another project's part has
 * (extensions/payanda/numbers.ts). Payanda unreachable → the number rule is
 * skipped and the response says so.
 */
import type { DiagramDiagnostic } from '@systemodel/shared-types';
import { WRITE_DIAGNOSTICS_PREVIEW } from '../config/constants.js';
import {
  requestDiagnostics, formatDiagnostics, loadProjectFiles, mergeSources,
  DIAGNOSTICS_SOURCE, type DiagnosticItem, type SourcedDiagnostic,
} from './diagnostics-ops.js';
import { pilotIssues, PILOT_SOURCE, type PilotCheck } from './pilot-diagnostics.js';
import { addHints } from './diagnostic-hints.js';
import { commonFields } from './common-errors.js';
import { linkedGate, gateNotes, type LinkedGate, type PayandaDiagnostic } from '../extensions/index.js';
import { newUnmapped, viewWarningNote, type ViewWarning, type UnmappedEntry } from './view-warnings.js';
import { storedUnmappedFor } from './engineering-view.js';

/** Key of a file that doesn't exist yet (create_file). */
export const NEW_FILE_KEY = '__new_file__';

export type GateError = DiagnosticItem & { fileName: string };

export interface GateResult {
  /** True when the write may be saved. */
  ok: boolean;
  /** Errors the write would add (at most WRITE_DIAGNOSTICS_PREVIEW), with hints. */
  introduced: GateError[];
  /** How many errors the write would add in total. */
  introducedCount: number;
  /** Errors the project already had and still has (they don't block). */
  preexistingCount: number;
  /** 'ok', or why the pilot did not take part. */
  pilot: 'ok' | { unavailable: string };
  /** False when nothing could be checked (diagram-service down); the write goes ahead. */
  checked: boolean;
  reason?: string;
  /** Linked projects only: whether the new part numbers were checked with Payanda. */
  payandaNumbers?: 'ok' | { unavailable: string };
  /** Warnings only (never block): constructs the write adds that Payanda's engineering view cannot read, by file. */
  viewWarnings?: Map<string, ViewWarning[]>;
  /** Warnings only (never block): constructs the write adds that Payanda's reader would skip. */
  payandaSkipped?: PayandaDiagnostic[];
  /** Set when the candidate has unreadable constructs but the saved project's view could not be had to tell which are new. */
  viewCompare?: { unavailable: string };
}

interface WireFile { name: string; content: string }

const isError = (d: DiagramDiagnostic) => d.severity === 'error';
const errorKey = (file: string, d: SourcedDiagnostic) => `${file}|${d.source ?? DIAGNOSTICS_SOURCE}|${d.message}`;

async function errorsOf(wire: WireFile[], withPilot: boolean, view = false): Promise<{ byFile: Map<string, SourcedDiagnostic[]>; pilot: PilotCheck | null }> {
  const [systemodel, pilot] = await Promise.all([
    requestDiagnostics(wire),
    withPilot ? pilotIssues(wire, { view }) : Promise.resolve(null),
  ]);
  const merged = mergeSources(systemodel, pilot);
  const byFile = new Map<string, SourcedDiagnostic[]>();
  for (const [key, list] of merged) byFile.set(key, list.filter(isError));
  return { byFile, pilot };
}

/**
 * Unmapped constructs of the candidate that the project as saved does not have. The saved project's
 * view comes from the database (the newest commit's stored view, if that commit holds exactly the saved
 * files); otherwise the pilot is asked once; if that fails too the response says it could not compare.
 */
async function newViewWarnings(
  projectId: string, candidate: PilotCheck | null, before: WireFile[], savedCheck: () => Promise<PilotCheck>,
): Promise<{ warnings: Map<string, ViewWarning[]>; compare?: { unavailable: string } }> {
  if (candidate?.status !== 'ok' || !candidate.unmapped?.length) return { warnings: new Map() };
  let saved: UnmappedEntry[] | null = null;
  try {
    saved = await storedUnmappedFor(projectId, before) as UnmappedEntry[] | null;
  } catch { /* no stored view to use: ask the pilot */ }
  if (!saved) {
    const base = await savedCheck();
    if (base.status === 'ok' && base.unmapped) saved = base.unmapped;
    else return { warnings: new Map(), compare: { unavailable: base.status === 'unavailable' ? base.message : 'no view of the saved project' } };
  }
  return { warnings: newUnmapped(candidate.unmapped, saved) };
}

export interface WriteChange { fileId: string | null; fileName: string; content: string }

/**
 * Would replacing (fileId) or adding (fileId null) `content` as `fileName`
 * add errors to the project? Saves nothing.
 */
export async function checkWrite(projectId: string, change: WriteChange): Promise<GateResult> {
  return checkWrites(projectId, [change]);
}

/**
 * Same check for a change that touches several files at once (the structural
 * MCP tools, e.g. move_part between two files): all changes are applied
 * together and compared with the project as saved. At most one new file.
 */
export async function checkWrites(projectId: string, changes: readonly WriteChange[]): Promise<GateResult> {
  const stored = await loadProjectFiles(projectId);
  const names = new Map<string, string>(stored.map(f => [f.id, f.name]));
  const changed = new Map<string, string>();
  for (const c of changes) {
    const key = c.fileId ?? NEW_FILE_KEY;
    names.set(key, c.fileName);
    changed.set(key, c.content);
  }
  const key = changes[0]?.fileId ?? NEW_FILE_KEY;

  const before: WireFile[] = stored.map(f => ({ name: f.id, content: f.content }));
  const after: WireFile[] = before.filter(f => !changed.has(f.name));
  for (const [k, content] of changed) after.push({ name: k, content });
  const contentOf = new Map(after.map(f => [f.name, f.content]));

  let next: Awaited<ReturnType<typeof errorsOf>>;
  try {
    next = await errorsOf(after, true, true);
  } catch (err) {
    return {
      ok: true, introduced: [], introducedCount: 0, preexistingCount: 0, checked: false,
      pilot: { unavailable: 'not asked' },
      reason: err instanceof Error ? err.message : 'Diagnostics unavailable',
    };
  }
  let pilotOk = next.pilot?.status === 'ok';
  const pilotState = (check: PilotCheck | null): GateResult['pilot'] =>
    check?.status === 'ok' ? 'ok' : { unavailable: check?.status === 'unavailable' ? check.message : 'not asked' };
  let pilot = pilotState(next.pilot);

  let saved: Promise<PilotCheck> | undefined;
  const savedCheck = () => (saved ??= pilotIssues(before, { view: true }));
  const view = await newViewWarnings(projectId, next.pilot, before, savedCheck);
  const withViewWarnings = {
    ...(view.warnings.size ? { viewWarnings: view.warnings } : {}),
    ...(view.compare ? { viewCompare: view.compare } : {}),
  };

  const payanda = await linkedGate(projectId, before, after, names, next.pilot, savedCheck);
  for (const [file, list] of payanda?.next ?? []) next.byFile.set(file, [...(next.byFile.get(file) ?? []), ...list]);
  const payandaNumbers = {
    ...(payanda ? { payandaNumbers: payanda.numbers } : {}),
    ...(payanda?.skipped.length ? { payandaSkipped: payanda.skipped } : {}),
  };

  const total = [...next.byFile.values()].reduce((n, l) => n + l.length, 0);
  if (total === 0) {
    return { ok: true, introduced: [], introducedCount: 0, preexistingCount: 0, pilot, checked: true, ...payandaNumbers, ...withViewWarnings };
  }

  // Some errors: compare with the project as saved.
  let base: Awaited<ReturnType<typeof errorsOf>>;
  try {
    base = await errorsOf(before, pilotOk);
  } catch (err) {
    return {
      ok: true, introduced: [], introducedCount: 0, preexistingCount: 0, pilot, checked: false,
      reason: err instanceof Error ? err.message : 'Diagnostics unavailable',
    };
  }
  if (payanda) for (const [file, list] of payanda.base) base.byFile.set(file, [...(base.byFile.get(file) ?? []), ...list]);
  if (pilotOk && base.pilot?.status !== 'ok') {
    // No pilot baseline: the pilot's errors can't be diffed, so leave them out.
    pilotOk = false;
    pilot = pilotState(base.pilot);
  }

  const remaining = new Map<string, number>();
  for (const [file, list] of base.byFile) {
    for (const d of list) {
      if (!pilotOk && d.source === PILOT_SOURCE) continue;
      remaining.set(errorKey(file, d), (remaining.get(errorKey(file, d)) ?? 0) + 1);
    }
  }

  const introducedByFile = new Map<string, SourcedDiagnostic[]>();
  let introducedCount = 0;
  let preexistingCount = 0;
  for (const [file, list] of next.byFile) {
    for (const d of list) {
      if (!pilotOk && d.source === PILOT_SOURCE) continue;
      const k = errorKey(file, d);
      const left = remaining.get(k) ?? 0;
      if (left > 0) {
        remaining.set(k, left - 1);
        preexistingCount++;
      } else {
        introducedCount++;
        introducedByFile.set(file, [...(introducedByFile.get(file) ?? []), d]);
      }
    }
  }

  // The changed files first (the first change leading), then siblings broken by the change.
  const rank = (f: string) => (f === key ? 0 : changed.has(f) ? 1 : 2);
  const order = [...introducedByFile.keys()].sort((a, b) => rank(a) - rank(b));
  const introduced: GateError[] = [];
  for (const file of order) {
    const formatted = formatDiagnostics(introducedByFile.get(file)!, file === NEW_FILE_KEY ? null : file, names.get(file) ?? file);
    for (const d of addHints(formatted.diagnostics, contentOf.get(file) ?? '')) {
      if (introduced.length < WRITE_DIAGNOSTICS_PREVIEW) introduced.push({ ...commonFields(d), fileName: formatted.fileName });
    }
  }

  return { ok: introducedCount === 0, introduced, introducedCount, preexistingCount, pilot, checked: true, ...payandaNumbers, ...withViewWarnings };
}

/** One line for a saved write's response. */
export function gateNote(g: GateResult): string {
  if (!g.checked) return `Not checked before saving: ${g.reason ?? 'diagnostics unavailable'}.`;
  const engines = g.pilot === 'ok' ? 'Systemodel parser and SysML Pilot' : 'Systemodel parser only';
  const pilotNote = g.pilot === 'ok' ? '' : ` (SysML Pilot did not check: ${g.pilot.unavailable})`;
  const notes = gateNotes(g);
  return `Checked before saving (${engines}${notes.rules}): no new errors${pilotNote}.`
    + notes.textLevel
    + (g.preexistingCount ? ` ${g.preexistingCount} error(s) the project already had remain.` : '')
    + notes.numbers
    + viewWarningNote(g.viewWarnings ?? new Map())
    + notes.skipped
    + (g.viewCompare
      ? `\nWarning (source "Görünüm"): this write adds constructs that Payanda's engineering view cannot read, but which of them are new could not be told (${g.viewCompare.unavailable}); run get_diagnostics on the file to see them.`
      : '');
}

/** The response of a refused write. */
export function gateRefusal(g: GateResult, positions: 'content' | 'edit' = 'content'): string {
  const where = positions === 'edit'
    ? 'Line/column positions refer to the file as it would be after your edit.'
    : 'Line/column positions refer to the content you sent.';
  return `Not saved: this write would add ${g.introducedCount} error(s) to the model, so nothing was changed. `
    + `Fix them and write again (validate_content checks content without saving). ${where}${gateNotes(g).textLevel}\n\n`
    + JSON.stringify({
      introducedErrors: g.introduced,
      ...(g.introducedCount > g.introduced.length ? { notShown: g.introducedCount - g.introduced.length } : {}),
      preexistingErrors: g.preexistingCount,
      pilot: g.pilot,
      ...(g.payandaNumbers ? { payandaNumbers: g.payandaNumbers } : {}),
    }, null, 2);
}
