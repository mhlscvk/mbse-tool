/** The same line in both texts: where it starts in each, and its length with the line end. */
interface Kept { before: number; after: number; length: number }

/** Lines that occur once in each text, in the longest run that has the same order in both. */
function keptLines(before: string, after: string): Kept[] {
  const once = (text: string) => {
    const at = new Map<string, number>(); // line → offset, -1 when it occurs again
    let offset = 0;
    for (const line of text.split(/(?<=\n)/)) {
      at.set(line, at.has(line) ? -1 : offset);
      offset += line.length;
    }
    return at;
  };
  const inAfter = once(after);
  const pairs: Kept[] = [];
  for (const [line, offset] of once(before)) {
    const other = inAfter.get(line);
    if (offset >= 0 && other !== undefined && other >= 0) pairs.push({ before: offset, after: other, length: line.length });
  }
  pairs.sort((a, b) => a.before - b.before);
  // Longest increasing subsequence of `after`
  const ends: number[] = []; // ends[n]: the pair that ends the best run of n + 1
  const previous: number[] = [];
  pairs.forEach((pair, i) => {
    let low = 0, high = ends.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (pairs[ends[middle]].after < pair.after) low = middle + 1; else high = middle;
    }
    previous[i] = low > 0 ? ends[low - 1] : -1;
    ends[low] = i;
  });
  const run: Kept[] = [];
  for (let i = ends.at(-1) ?? -1; i >= 0; i = previous[i]) run.push(pairs[i]);
  return run.reverse();
}

/** `offset` when one stretch of the text was replaced; inside it, as near to its place as the new text allows. */
function shiftInStretch(before: string, after: string, offset: number): number {
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before[start] === after[start]) start++;
  if (offset <= start) return offset;
  let same = 0;
  while (same < shorter - start && before[before.length - 1 - same] === after[after.length - 1 - same]) same++;
  if (offset >= before.length - same) return offset + after.length - before.length;
  return Math.min(offset, after.length - same);
}

/** Where a position in `before` is in `after`: it stays on its line, also when several places of the text changed. */
export function shiftBetween(before: string, after: string): (offset: number) => number {
  const kept = keptLines(before, after);
  return (offset) => {
    let from = { before: 0, after: 0 };
    for (const line of kept) {
      if (offset < line.before) {
        return from.after + shiftInStretch(before.slice(from.before, line.before), after.slice(from.after, line.after), offset - from.before);
      }
      if (offset < line.before + line.length) return line.after + offset - line.before;
      from = { before: line.before + line.length, after: line.after + line.length };
    }
    return from.after + shiftInStretch(before.slice(from.before), after.slice(from.after), offset - from.before);
  };
}
