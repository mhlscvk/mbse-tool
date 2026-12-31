import { describe, expect, it } from 'vitest';
import { shiftBetween } from './text-shift';

/** '|' marks the position; the result shows where it lands. */
const move = (marked: string, after: string) => {
  const at = shiftBetween(marked.replace('|', ''), after)(marked.indexOf('|'));
  return `${after.slice(0, at)}|${after.slice(at)}`;
};

describe('shiftBetween', () => {
  it.each([
    ['text added above', 'a;\nb|c;', 'yeni;\na;\nbc;', 'yeni;\na;\nb|c;'],
    ['text removed above', 'x;\na;\nb|c;', 'a;\nbc;', 'a;\nb|c;'],
    ['text changed below', 'a|b;\nc;', 'ab;\nddd;', 'a|b;\nddd;'],
    ['the text around it replaced', 'a{12|34}b', 'a{x}b', 'a{x|}b'],
    ['everything replaced by less', 'uzun metin|', 'k', 'k|'],
    ['nothing changed', 'a|b', 'ab', 'a|b'],
    ['emptied', 'a|b', '', '|'],
    ['repeated text', 'aa|a', 'aaaa', 'aa|aa'],
    ['changed above and below', 'x;\na;\nb|c;\nd;\ne;', 'y;\nyeni;\na;\nbc;\nd;\nf;', 'y;\nyeni;\na;\nb|c;\nd;\nf;'],
    ['its own line edited, others too', 'x;\na;\nb|c;\nd;\ne;', 'a;\nbcc;\nd;\nf;', 'a;\nb|cc;\nd;\nf;'],
    ['another line moved', 'm;\na;\nb|;\nc;', 'a;\nb;\nc;\nm;\n', 'a;\nb|;\nc;\nm;\n'],
    ['its line and the ones around it repeat', '}\n}\n|}\n', 'x\n}\n}\n}\n', 'x\n}\n}\n|}\n'],
  ])('%s', (_name, before, after, expected) => expect(move(before, after)).toBe(expected));

  it('a large file takes no noticeable time', () => {
    const lines = Array.from({ length: 50_000 }, (_, i) => `part p${i};`);
    const before = lines.join('\n');
    const after = ['part yeni;', ...lines.map((line, i) => (i === 40_000 ? 'part x;' : line))].join('\n');
    const started = performance.now();
    expect(shiftBetween(before, after)(before.indexOf('p30000;'))).toBe(after.indexOf('p30000;'));
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
