import { describe, it, expect } from 'vitest';
import { commentBox, COMMENT_LINE_H } from './commentBox.js';
import { textWidth } from './textMetrics.js';

describe('commentBox', () => {
  const body = 'Every one of the sixteen keys shall send its assigned shortcut to the connected computer over USB.';

  it('does not repeat the kind as a name', () => {
    expect(commentBox('[doc]', body).showName).toBe(false);
    expect(commentBox('note', body).showName).toBe(true);
  });

  it('wraps the same way at the width it returns', () => {
    const box = commentBox('[doc]', body);
    expect(box.w).toBeLessThanOrEqual(240);
    expect(commentBox('[doc]', body, box.w).lines).toEqual(box.lines);
    expect(box.h).toBe(box.headerH + box.lines.length * COMMENT_LINE_H + 10);
  });

  it('splits a word longer than the box', () => {
    expect(commentBox('[doc]', 'x'.repeat(100), 120).lines.every((l) => textWidth(l) <= 104)).toBe(true);
  });
});
