import type { SEdge } from '@systemodel/shared-types';

/** Relations the nested view writes inside the box instead of drawing all the time. */
export const BOXED_RELATIONS = new Set(['satisfy', 'allocate']);

/** Rows per box: a satisfying element lists its requirements, an allocation target what it was given. */
export function relationRows(edges: SEdge[], nameOf: (id: string) => string | undefined): Map<string, string[]> {
  const rows = new Map<string, string[]>();
  for (const e of edges) {
    const kind = e.cssClasses?.[0] ?? '';
    if (!BOXED_RELATIONS.has(kind)) continue;
    const [box, other] = kind === 'satisfy' ? [e.sourceId, e.targetId] : [e.targetId, e.sourceId];
    const name = nameOf(other)?.split(' : ')[0];
    if (!name || nameOf(box) === undefined) continue;
    const row = `${kind === 'satisfy' ? 'satisfies' : 'allocated'}: ${name}`;
    const list = rows.get(box) ?? [];
    if (!list.includes(row)) rows.set(box, [...list, row]);
  }
  return rows;
}
