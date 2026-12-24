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
 * (services/payanda-checks.ts, decision 2026-12-18): the text rules, changes
 * to an existing part's number, revision, lifecycle or mark, and new part
 * numbers that Payanda never gave out or that another project's part has
 * (services/payanda-numbers.ts). Payanda unreachable → the number rule is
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
import { prisma } from '../db.js';
import {
  payandaChecks, payandaItemChanges, newPartNumbers, PAYANDA_SOURCE, type PayandaDiagnostic,
} from './payanda-checks.js';
import { checkPartNumbers } from './payanda-numbers.js';
import { newUnmapped, viewWarningNote, type ViewWarning, type UnmappedEntry } from './view-warnings.js';
import { savedViewFor, storedUnmappedFor } from './engineering-view.js';
import { resolvedView, type ResolvedView } from './view-model.js';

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

interface PayandaGate {
  next: Map<string, PayandaDiagnostic[]>;
  base: Map<string, PayandaDiagnostic[]>;
  numbers: 'ok' | { unavailable: string };
  /** Warnings the write adds: what Payanda's reader would skip (PAYANDA_SKIP_RULES). */
  skipped: PayandaDiagnostic[];
}

function addTo(map: Map<string, PayandaDiagnostic[]>, from: Map<string, PayandaDiagnostic[]>) {
  for (const [file, list] of from) {
    const errors = list.filter(isError);
    if (errors.length) map.set(file, [...(map.get(file) ?? []), ...errors]);
  }
}

/** Payanda errors of the project before and after the write (linked projects). */
async function payandaGate(
  projectId: string,
  before: { key: string; name: string; content: string }[],
  after: { key: string; name: string; content: string }[],
  views: { before: ResolvedView; after: ResolvedView } | null,
): Promise<PayandaGate> {
  const next = new Map<string, PayandaDiagnostic[]>();
  const base = new Map<string, PayandaDiagnostic[]>();
  // Errors are compared by count, so both sides are read the same way: by view only for the files
  // both views cover (a file the write adds has no saved side).
  let pair = views;
  if (views) {
    const saved = new Set(before.map(f => f.key));
    const covered = new Set([...views.after.covered].filter(k => !saved.has(k) || views.before.covered.has(k)));
    pair = { before: { ...views.before, covered }, after: { ...views.after, covered } };
  }
  const errorsOnly = (m: Map<string, PayandaDiagnostic[]>) => new Map([...m].map(([k, l]) => [k, l.filter(d => d.severity === 'error')]));
  const checkedAfter = payandaChecks(after, undefined, { linked: true, view: pair?.after });
  const checkedBefore = payandaChecks(before, undefined, { linked: true, view: pair?.before });
  addTo(next, errorsOnly(checkedAfter));
  addTo(next, payandaItemChanges(before, after, pair));
  addTo(base, errorsOnly(checkedBefore));

  // By message, so a moved line doesn't make an old warning look new.
  const skips = (m: Map<string, PayandaDiagnostic[]>) => [...m].flatMap(([file, l]) => l.filter(d => d.rule).map(d => ({ key: `${file}|${d.message}`, d })));
  const had = skips(checkedBefore).map(x => x.key);
  const skipped = skips(checkedAfter).filter(x => {
    const at = had.indexOf(x.key);
    if (at >= 0) had.splice(at, 1);
    return at < 0;
  }).map(x => x.d);

  const fresh = newPartNumbers(before, after);
  let numbers: PayandaGate['numbers'] = 'ok';
  if (fresh.length) {
    const check = await checkPartNumbers(projectId, fresh.map(n => n.value));
    if (check.status === 'unavailable') {
      numbers = { unavailable: check.message };
    } else {
      for (const n of fresh) {
        const status = check.results.get(n.value);
        if (status !== 'not_issued' && status !== 'used_elsewhere') continue;
        const message = status === 'not_issued'
          ? `Part number "${n.value}" was not given out by Payanda. Never invent part numbers: call Payanda's MCP tool `
            + 'next_part_number (it reserves the number in your name) and write the number it gives.'
          : `Part number "${n.value}" belongs to a part of another Payanda project, and a part number names one part `
            + 'across all projects. Take a new one from Payanda\'s MCP tool next_part_number.';
        next.set(n.key, [...(next.get(n.key) ?? []), {
          severity: 'error', message, line: n.line, column: n.column, endLine: n.endLine, endColumn: n.endColumn,
          source: PAYANDA_SOURCE,
        }]);
      }
    }
  }
  return { next, base, numbers, skipped };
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

  let linked = false;
  try {
    linked = !!(await prisma.project.findUnique({ where: { id: projectId }, select: { payandaLinked: true } }))?.payandaLinked;
  } catch { /* unknown → not linked: the Payanda rules stay warnings */ }
  let payanda: PayandaGate | null = null;
  if (linked) {
    const named = (files: WireFile[]) => files.map(f => ({ key: f.name, name: names.get(f.name) ?? f.name, content: f.content }));
    // Names resolved by the pilot's view of both sides; without both, the rules stay text-level.
    const candidate = resolvedView(next.pilot);
    // The saved side: the stored view of these very files when there is one, else one more pilot run.
    let stored: ResolvedView | null = null;
    if (candidate) {
      try {
        stored = await savedViewFor(projectId, before);
      } catch { /* no stored view to use: ask the pilot */ }
      stored ??= resolvedView(await savedCheck());
    }
    payanda = await payandaGate(projectId, named(before), named(after),
      candidate && stored ? { before: stored, after: candidate } : null);
    for (const [file, list] of payanda.next) next.byFile.set(file, [...(next.byFile.get(file) ?? []), ...list]);
  }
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
/** Said when the pilot did not check a project linked to Payanda: its name-resolving rules ran on the text. */
const PAYANDA_TEXT_LEVEL = ' Payanda rules were applied to the text only (imports and short names are not followed).';
const payandaLevel = (g: GateResult) => (g.payandaNumbers && g.pilot && g.pilot !== 'ok' ? PAYANDA_TEXT_LEVEL : '');

export function gateNote(g: GateResult): string {
  if (!g.checked) return `Not checked before saving: ${g.reason ?? 'diagnostics unavailable'}.`;
  const engines = g.pilot === 'ok' ? 'Systemodel parser and SysML Pilot' : 'Systemodel parser only';
  const pilotNote = g.pilot === 'ok' ? '' : ` (SysML Pilot did not check: ${g.pilot.unavailable})`;
  return `Checked before saving (${engines}${g.payandaNumbers ? ', Payanda rules' : ''}): no new errors${pilotNote}.`
    + payandaLevel(g)
    + (g.preexistingCount ? ` ${g.preexistingCount} error(s) the project already had remain.` : '')
    + (g.payandaNumbers && g.payandaNumbers !== 'ok'
      ? ` New part numbers were not checked with Payanda (${g.payandaNumbers.unavailable}); check them with get_diagnostics later.`
      : '')
    + viewWarningNote(g.viewWarnings ?? new Map())
    + (g.payandaSkipped?.length
      ? `\nWarning (source "${PAYANDA_SOURCE}"): the write was saved, but Payanda will skip ${g.payandaSkipped.length} new construct(s):\n`
        + g.payandaSkipped.slice(0, WRITE_DIAGNOSTICS_PREVIEW).map(d => `- line ${d.line}: ${d.message}`).join('\n')
      : '')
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
    + `Fix them and write again (validate_content checks content without saving). ${where}${payandaLevel(g)}\n\n`
    + JSON.stringify({
      introducedErrors: g.introduced,
      ...(g.introducedCount > g.introduced.length ? { notShown: g.introducedCount - g.introduced.length } : {}),
      preexistingErrors: g.preexistingCount,
      pilot: g.pilot,
      ...(g.payandaNumbers ? { payandaNumbers: g.payandaNumbers } : {}),
    }, null, 2);
}
