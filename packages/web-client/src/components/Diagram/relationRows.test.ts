import { describe, it, expect } from 'vitest';
import type { SEdge } from '@systemodel/shared-types';
import { relationRows } from './relationRows.js';

const edge = (kind: string, sourceId: string, targetId: string) =>
  ({ sourceId, targetId, cssClasses: [kind] }) as unknown as SEdge;
const names: Record<string, string> = { pad: 'pad : Keypad', req: 'sendKey : SendKey', fn: 'detect' };

describe('relationRows', () => {
  it('writes satisfy on the satisfying box and allocate on the target', () => {
    const rows = relationRows(
      [edge('satisfy', 'pad', 'req'), edge('allocate', 'fn', 'pad'), edge('flow', 'pad', 'req')],
      (id) => names[id],
    );
    expect(rows).toEqual(new Map([['pad', ['satisfies: sendKey', 'allocated: detect']]]));
  });

  it('skips a relation whose box or other end is hidden', () => {
    expect(relationRows([edge('satisfy', 'pad', 'gone'), edge('satisfy', 'gone', 'req')], (id) => names[id]).size).toBe(0);
  });
});
