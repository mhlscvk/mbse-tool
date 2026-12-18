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
 */
import type { DiagramDiagnostic } from '@systemodel/shared-types';
import { WRITE_DIAGNOSTICS_PREVIEW } from '../config/constants.js';
import {
  requestDiagnostics, formatDiagnostics, loadProjectFiles, mergeSources,
  DIAGNOSTICS_SOURCE, type DiagnosticItem, type SourcedDiagnostic,
} from './diagnostics-ops.js';
import { pilotIssues, PILOT_SOURCE, type PilotCheck } from './pilot-diagnostics.js';
import { addHints } from './diagnostic-hints.js';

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
}

interface WireFile { name: string; content: string }

const isError = (d: DiagramDiagnostic) => d.severity === 'error';
const errorKey = (file: string, d: SourcedDiagnostic) => `${file}|${d.source ?? DIAGNOSTICS_SOURCE}|${d.message}`;

async function errorsOf(wire: WireFile[], withPilot: boolean): Promise<{ byFile: Map<string, SourcedDiagnostic[]>; pilot: PilotCheck | null }> {
  const [systemodel, pilot] = await Promise.all([
    requestDiagnostics(wire),
    withPilot ? pilotIssues(wire) : Promise.resolve(null),
  ]);
  const merged = mergeSources(systemodel, pilot);
  const byFile = new Map<string, SourcedDiagnostic[]>();
  for (const [key, list] of merged) byFile.set(key, list.filter(isError));
  return { byFile, pilot };
}

/**
 * Would replacing (fileId) or adding (fileId null) `content` as `fileName`
 * add errors to the project? Saves nothing.
 */
export async function checkWrite(
  projectId: string,
  change: { fileId: string | null; fileName: string; content: string },
): Promise<GateResult> {
  const stored = await loadProjectFiles(projectId);
  const key = change.fileId ?? NEW_FILE_KEY;
  const names = new Map<string, string>(stored.map(f => [f.id, f.name]));
  names.set(key, change.fileName);

  const before: WireFile[] = stored.map(f => ({ name: f.id, content: f.content }));
  const after: WireFile[] = before.filter(f => f.name !== key);
  after.push({ name: key, content: change.content });
  const contentOf = new Map(after.map(f => [f.name, f.content]));

  let next: Awaited<ReturnType<typeof errorsOf>>;
  try {
    next = await errorsOf(after, true);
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

  const total = [...next.byFile.values()].reduce((n, l) => n + l.length, 0);
  if (total === 0) {
    return { ok: true, introduced: [], introducedCount: 0, preexistingCount: 0, pilot, checked: true };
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

  // The changed file first, then siblings broken by the change.
  const order = [...introducedByFile.keys()].sort((a, b) => (a === key ? -1 : b === key ? 1 : 0));
  const introduced: GateError[] = [];
  for (const file of order) {
    const formatted = formatDiagnostics(introducedByFile.get(file)!, file === NEW_FILE_KEY ? null : file, names.get(file) ?? file);
    for (const d of addHints(formatted.diagnostics, contentOf.get(file) ?? '')) {
      if (introduced.length < WRITE_DIAGNOSTICS_PREVIEW) introduced.push({ ...d, fileName: formatted.fileName });
    }
  }

  return { ok: introducedCount === 0, introduced, introducedCount, preexistingCount, pilot, checked: true };
}

/** One line for a saved write's response. */
export function gateNote(g: GateResult): string {
  if (!g.checked) return `Not checked before saving: ${g.reason ?? 'diagnostics unavailable'}.`;
  const engines = g.pilot === 'ok' ? 'Systemodel parser and SysML Pilot' : 'Systemodel parser only';
  const pilotNote = g.pilot === 'ok' ? '' : ` (SysML Pilot did not check: ${g.pilot.unavailable})`;
  return `Checked before saving (${engines}): no new errors${pilotNote}.`
    + (g.preexistingCount ? ` ${g.preexistingCount} error(s) the project already had remain.` : '');
}

/** The response of a refused write. */
export function gateRefusal(g: GateResult, positions: 'content' | 'edit' = 'content'): string {
  const where = positions === 'edit'
    ? 'Line/column positions refer to the file as it would be after your edit.'
    : 'Line/column positions refer to the content you sent.';
  return `Not saved: this write would add ${g.introducedCount} error(s) to the model, so nothing was changed. `
    + `Fix them and write again (validate_content checks content without saving). ${where}\n\n`
    + JSON.stringify({
      introducedErrors: g.introduced,
      ...(g.introducedCount > g.introduced.length ? { notShown: g.introducedCount - g.introduced.length } : {}),
      preexistingErrors: g.preexistingCount,
      pilot: g.pilot,
    }, null, 2);
}
