/**
 * What Payanda does with an element that gets another name (rename_element, decision 2026-12-30).
 *
 * Payanda knows a part by its number and a requirement or test case by its short name; a part def without a
 * number, a function, a requirement without a short name and a BOM line only by name (payanda-platform
 * `sync.desired_state`). It pairs a renamed element with the old one when the rest of it is the same and the
 * match is one to one (`sync.detect_renames`), never a BOM line.
 */
import { prisma } from '../../db.js';
import { partDefsOf } from './checks.js';

export interface RenamedElement {
  kind: string; shortName: string | null;
  /** Metaclass of the owner; null at the top of a file. */
  ownerKind: string | null;
  /** The part def itself, or the one that holds the usage. */
  partDef?: { content: string; nameStart: number };
}

/** A sentence for the tool's answer; empty when Payanda does not know the element by its name or the project is not linked. */
export async function renameNote(projectId: string, e: RenamedElement): Promise<string> {
  const marked = !!e.partDef && !!partDefsOf('', e.partDef.content).find(d => d.nameStart === e.partDef!.nameStart)?.item;
  const top = e.ownerKind === null || e.ownerKind === 'Package';
  const byName = (e.kind === 'PartDefinition' && !marked)
    || (e.kind === 'RequirementUsage' && !e.shortName && top)
    || (e.kind === 'PerformActionUsage' && (top || e.ownerKind === 'PartDefinition'))
    || (e.kind === 'ActionUsage' && top);
  const bomLine = e.kind === 'PartUsage' && marked;
  if (!byName && !bomLine) return '';
  try {
    if (!(await prisma.project.findUnique({ where: { id: projectId }, select: { payandaLinked: true } }))?.payandaLinked) return '';
  } catch {
    return '';
  }
  return bomLine
    ? ' Payanda knows a BOM line by its usage name: if the type of this usage is a Payanda part, its line is retired there and a new one is made. The part and its number stay.'
    : ' Payanda knows this element by its name only. It carries history and links over when it can match the renamed element by its unchanged '
      + 'content; otherwise it becomes a new element there and the old one is retired. Tell the user to check it in Payanda plm after the sync.';
}
