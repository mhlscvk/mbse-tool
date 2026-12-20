import { describe, it, expect } from 'vitest';
import type { SNode } from '@systemodel/shared-types';
import { bySourceOrder } from './sourceOrder.js';

const node = (id: string, line?: number, character = 0) =>
  ({ id, data: line === undefined ? {} : { range: { start: { line, character } } } }) as unknown as SNode;

describe('bySourceOrder', () => {
  it('follows line, then column, and puts boxes without a range last', () => {
    const boxes = [node('done'), node('doc', 9), node('b', 2, 8), node('a', 2, 4)];
    expect(boxes.sort(bySourceOrder).map((n) => n.id)).toEqual(['a', 'b', 'doc', 'done']);
  });
});
