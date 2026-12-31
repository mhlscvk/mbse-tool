/**
 * What remove_part must know about Payanda parts (decision 2026-12-30): only a part that was never
 * released may leave the model this way.
 *
 * The state is read from the model: Payanda plm owns revision and lifecycle and writes them back into
 * `@PayandaItem`, and it has no endpoint that tells an item's state. The mark is read twice, from the
 * text and from the pilot's view of the saved model; where they differ, or one cannot be read, the part
 * is not removed. The answer says that Payanda's own record was not asked.
 */
import type { ViewPartDef } from '../../services/view-model.js';
import { blankComments } from '../../lib/sysml-text.js';
import { partDefsOf } from './checks.js';

const MARK = /\bPayandaItem\b/;
const FIELDS = ['partNumber', 'revision', 'lifecycle'] as const;
/** Marks other applications write: design files, production, changes, evidence. */
const RECORDS = /@\s*(?:PayandaCore\s*::\s*)?(DesignArtifact|ProductionRef|ChangeRef|Evidence|Suspect)\b/g;

export type RemovalState = { refuse: string } | { part: string } | null;

/**
 * May the part def written at `nameStart` leave the model? `{ refuse }` with the reason, `{ part }` for a
 * draft part (what was read), null for a part def that is no Payanda part. `view` is undefined when the
 * pilot's view does not cover the part def.
 */
export function removalState(
  def: { name: string; content: string; nameStart: number; end: number }, view: ViewPartDef | undefined,
): RemovalState {
  const written = MARK.test(blankComments(def.content).slice(def.nameStart, def.end));
  const seen = view?.payandaItem?.values;
  if (!written && !seen) {
    return view ? null : { refuse: `the SysML Pilot gave no view of '${def.name}', so it is not known whether it is a Payanda part` };
  }
  const item = partDefsOf('', def.content).find(d => d.nameStart === def.nameStart)?.item;
  // A nested part def may hold the mark: it is asked on its own.
  if (!item && !seen && view) return null;
  if (!item || !seen) return { refuse: `the state of the Payanda part '${def.name}' cannot be read from its @PayandaItem` };
  const differs = FIELDS.find(f => item[f] === undefined || String(seen[f] ?? '') !== item[f]);
  if (differs) return { refuse: `the ${differs} of the Payanda part '${def.name}' cannot be read, or the text and the pilot's view differ` };
  const what = `${item.partNumber}, revision ${item.revision}, ${item.lifecycle}`;
  if (item.lifecycle !== 'draft') {
    return { refuse: `'${def.name}' (${what}) is not a draft. A part that was released leaves the product through an engineering change (MDE) in Payanda plm` };
  }
  if (item.revision !== 'A') {
    return { refuse: `'${def.name}' (${what}) is past its first revision, so an earlier one was released. It leaves the product through an engineering change (MDE) in Payanda plm` };
  }
  return { part: what };
}

/** Names of the records other applications keep in this text (a part with one is not removed). */
export const recordsIn = (text: string): string[] => [...text.matchAll(RECORDS)].map(m => m[1]);

export const STATE_SOURCE_NOTE = "The state was read from the model; Payanda's own record was not asked.";
