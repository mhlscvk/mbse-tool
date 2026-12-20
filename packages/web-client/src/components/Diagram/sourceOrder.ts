import type { SNode } from '@systemodel/shared-types';

type Range = { start?: { line: number; character: number } };

/** Sorts boxes the way their declarations are written in the file. Boxes without a place in the
 *  text (start/done dots) stay after the others, in the order they came. */
export function bySourceOrder(a: SNode | undefined, b: SNode | undefined): number {
  const at = (n?: SNode) => (n?.data?.range as Range | undefined)?.start;
  const x = at(a), y = at(b);
  if (!x || !y) return x ? -1 : y ? 1 : 0;
  return x.line - y.line || x.character - y.character;
}
