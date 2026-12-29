/**
 * Payanda's part of the MCP write gate (services/write-gate.ts, decision 2026-12-18), for projects
 * linked to Payanda: the checks as errors on both sides of the write, part changes, and new part
 * numbers checked with Payanda plm. Also the sentences it adds to the gate's notes.
 */
import { WRITE_DIAGNOSTICS_PREVIEW } from '../../config/constants.js';
import { prisma } from '../../db.js';
import { savedViewFor } from '../../services/engineering-view.js';
import type { PilotCheck } from '../../services/pilot-diagnostics.js';
import { resolvedView, type ResolvedView } from '../../services/view-model.js';
import type { GateResult } from '../../services/write-gate.js';
import { payandaChecks, payandaItemChanges, newPartNumbers, PAYANDA_SOURCE, type PayandaDiagnostic } from './checks.js';
import { checkPartNumbers } from './numbers.js';

interface GateFile { name: string; content: string }

const isError = (d: PayandaDiagnostic) => d.severity === 'error';

export interface LinkedGate {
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

/** Payanda errors of the project before and after the write. */
async function payandaGate(
  projectId: string,
  before: { key: string; name: string; content: string }[],
  after: { key: string; name: string; content: string }[],
  views: { before: ResolvedView; after: ResolvedView } | null,
): Promise<LinkedGate> {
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
  let numbers: LinkedGate['numbers'] = 'ok';
  if (fresh.length) {
    const check = await checkPartNumbers(projectId, fresh.map(n => n.value));
    if (check.status === 'unavailable') {
      numbers = { unavailable: check.message };
    } else {
      for (const n of fresh) {
        const status = check.status === 'ok' ? check.results.get(n.value) : 'unauthorized';
        if (status !== 'not_issued' && status !== 'used_elsewhere' && status !== 'unauthorized') continue;
        const message = status === 'unauthorized'
          ? `Part number "${n.value}" could not be checked: Payanda refused Systemodel's service token (401). This is a `
            + 'server configuration error (PAYANDA_INTERNAL_SECRET of the two services is missing or differs), so '
            + 'retrying will not help: ask the administrator to fix it. Until then new part numbers are not saved; '
            + 'writes that add no new part number still work.'
          : status === 'not_issued'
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
 * The gate of a linked project, or null when the project is not linked. `before` and `after` are the
 * project's files keyed by id (`name`), `names` their file names.
 */
export async function linkedGate(
  projectId: string, before: GateFile[], after: GateFile[], names: Map<string, string>,
  pilot: PilotCheck | null, savedCheck: () => Promise<PilotCheck>,
): Promise<LinkedGate | null> {
  let linked = false;
  try {
    linked = !!(await prisma.project.findUnique({ where: { id: projectId }, select: { payandaLinked: true } }))?.payandaLinked;
  } catch { /* unknown → not linked: the Payanda rules stay warnings */ }
  if (!linked) return null;
  const named = (files: GateFile[]) => files.map(f => ({ key: f.name, name: names.get(f.name) ?? f.name, content: f.content }));
  // Names resolved by the pilot's view of both sides; without both, the rules stay text-level.
  const candidate = resolvedView(pilot);
  // The saved side: the stored view of these very files when there is one, else one more pilot run.
  let stored: ResolvedView | null = null;
  if (candidate) {
    try {
      stored = await savedViewFor(projectId, before);
    } catch { /* no stored view to use: ask the pilot */ }
    stored ??= resolvedView(await savedCheck());
  }
  return payandaGate(projectId, named(before), named(after),
    candidate && stored ? { before: stored, after: candidate } : null);
}

/** Said when the pilot did not check a project linked to Payanda: its name-resolving rules ran on the text. */
const PAYANDA_TEXT_LEVEL = ' Payanda rules were applied to the text only (imports and short names are not followed).';

/** The sentences the Payanda rules add to a gate result's notes; empty where they did not run. */
export function gateNotes(g: GateResult) {
  return {
    rules: g.payandaNumbers ? ', Payanda rules' : '',
    textLevel: g.payandaNumbers && g.pilot && g.pilot !== 'ok' ? PAYANDA_TEXT_LEVEL : '',
    numbers: g.payandaNumbers && g.payandaNumbers !== 'ok'
      ? ` New part numbers were not checked with Payanda (${g.payandaNumbers.unavailable}); check them with get_diagnostics later.`
      : '',
    skipped: g.payandaSkipped?.length
      ? `\nWarning (source "${PAYANDA_SOURCE}"): the write was saved, but Payanda will skip ${g.payandaSkipped.length} new construct(s):\n`
        + g.payandaSkipped.slice(0, WRITE_DIAGNOSTICS_PREVIEW).map(d => `- line ${d.line}: ${d.message}`).join('\n')
      : '',
  };
}
