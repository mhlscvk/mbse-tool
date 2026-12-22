/**
 * Warnings about constructs the engineering view cannot read (plan step 4,
 * contract sozlesme/gorunum/v1 `unmapped`). Payanda reads the view, so a
 * construct that lands in `unmapped` is invisible to it. Writes never fail
 * for this: the agent is told, as a warning with source "Görünüm", so it can
 * rewrite the construct in a form the view reads.
 */
import type { DiagramDiagnostic } from '@systemodel/shared-types';
import { WRITE_DIAGNOSTICS_PREVIEW } from '../config/constants.js';

export const VIEW_SOURCE = 'Görünüm';

/** An `unmapped` entry of the view (the fields used here). */
export interface UnmappedEntry {
  kind: string;
  reason: string;
  owner?: string | null;
  name?: string | null;
  message?: string | null;
  loc?: { file: string; line: number; column?: number } | null;
}

export type ViewWarning = DiagramDiagnostic & { source: string };

const REASON_HINT: Record<string, string> = {
  'non-literal-value': 'write the value as a number with an optional unit, e.g. `attribute mass = 4.5 [kg];`',
  'unsupported-kind': 'Payanda does not read this kind of element; it stays in the model but is not shown in plm',
  'unresolved-allocation': 'check that both ends of the allocation name existing elements',
};

/** Entries that only echo another one (the implicit conjugate of a port definition). */
const isEcho = (e: UnmappedEntry) => e.kind === 'ConjugatedPortDefinition';

/** Identity without ids and positions, so moved lines don't look new. */
const entryKey = (e: UnmappedEntry) => `${e.kind}|${e.reason}|${e.owner ?? ''}|${e.name ?? ''}`;

function messageOf(e: UnmappedEntry): string {
  const what = e.name ? `${e.kind} "${e.name}"` : e.kind;
  const where = e.owner ? ` in ${e.owner}` : '';
  const hint = REASON_HINT[e.reason];
  return `${what}${where} is not read by the engineering view that Payanda uses (${e.reason}).${hint ? ` ${hint}.` : ''}`;
}

export function toViewWarning(e: UnmappedEntry): ViewWarning {
  const line = Math.max(1, Number(e.loc?.line) || 1);
  const column = Math.max(1, Number(e.loc?.column) || 1);
  return { severity: 'warning', message: messageOf(e), line, column, endLine: line, endColumn: column + 1, source: VIEW_SOURCE };
}

/** Entries of `candidate` that `baseline` does not have (counted per key), by file. */
export function newUnmapped(candidate: readonly UnmappedEntry[], baseline: readonly UnmappedEntry[]): Map<string, ViewWarning[]> {
  const left = new Map<string, number>();
  for (const e of baseline.filter(x => !isEcho(x))) left.set(entryKey(e), (left.get(entryKey(e)) ?? 0) + 1);
  const out = new Map<string, ViewWarning[]>();
  for (const e of candidate.filter(x => !isEcho(x))) {
    const k = entryKey(e);
    const n = left.get(k) ?? 0;
    if (n > 0) { left.set(k, n - 1); continue; }
    const file = e.loc?.file ?? '';
    out.set(file, [...(out.get(file) ?? []), toViewWarning(e)]);
  }
  return out;
}

/** All entries of one file as warnings (get_diagnostics, validate_content). */
export function unmappedOfFile(entries: readonly UnmappedEntry[], file: string): ViewWarning[] {
  return entries.filter(e => e.loc?.file === file && !isEcho(e)).map(toViewWarning);
}

/** One sentence for a saved write's response; empty when there is nothing new. */
export function viewWarningNote(byFile: Map<string, ViewWarning[]>): string {
  const all = [...byFile.values()].flat();
  if (all.length === 0) return '';
  const shown = all.slice(0, WRITE_DIAGNOSTICS_PREVIEW).map(w => `- line ${w.line}: ${w.message}`);
  const more = all.length > shown.length ? `\n- … and ${all.length - shown.length} more` : '';
  return `\nWarning (source "${VIEW_SOURCE}"): ${all.length} new construct(s) that Payanda's engineering view cannot read; the write was saved.\n${shown.join('\n')}${more}`;
}
