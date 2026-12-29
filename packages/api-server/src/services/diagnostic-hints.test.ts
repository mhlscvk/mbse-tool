import { describe, it, expect } from 'vitest';
import { hintFor, addHints } from './diagnostic-hints.js';

// Messages are the SysML Pilot's (0.63.1) and the parser's exact words for the
// mistakes Gemini web made in QueueCaller on 2026-12-18.
const PILOT = 'SysML Pilot';

describe('hintFor: allocate end that is a plain action', () => {
  const content = [
    'package M {',                                   // 1
    '  part def ControlUnit {',                      // 2
    '    action manageQueue : ManageQueue;',         // 3
    '  }',                                           // 4
    '  part def Device {',                           // 5
    '    part controlUnit : ControlUnit;',           // 6
    '    allocate f to controlUnit.manageQueue;',    // 7
    '  }',                                           // 8
    '}',
  ].join('\n');

  it('points at the declaration and offers "perform action" with the exact range', () => {
    const h = hintFor({
      source: PILOT, line: 7, column: 19,
      message: 'Must be an accessible feature (use dot notation for nesting)',
    }, content);
    expect(h?.hint).toContain("'manageQueue' is declared as a plain `action`");
    expect(h?.hint).toContain('perform action manageQueue');
    expect(h?.fixes).toEqual([{
      title: "Change to 'perform action manageQueue'", newText: 'perform action',
      range: { startLine: 3, startColumn: 5, endLine: 3, endColumn: 11 },
    }]);
  });

  it('applying the fix gives `perform action`', () => {
    const h = hintFor({ source: PILOT, line: 7, column: 19, message: 'Must be an accessible feature (use dot notation for nesting)' }, content)!;
    const r = h.fixes![0].range!;
    const line = content.split('\n')[r.startLine - 1];
    const fixed = line.slice(0, r.startColumn - 1) + h.fixes![0].newText + line.slice(r.endColumn - 1);
    expect(fixed).toBe('    perform action manageQueue : ManageQueue;');
  });

  it('a perform action is not offered again; the generic hint is given', () => {
    const performed = content.replace('    action manageQueue', '    perform action manageQueue');
    const h = hintFor({ source: PILOT, line: 7, column: 19, message: 'Must be an accessible feature (use dot notation for nesting)' }, performed);
    expect(h?.fixes).toBeUndefined();
    expect(h?.hint).toContain('dot notation');
  });

  it('only the pilot\'s message triggers it', () => {
    expect(hintFor({ source: 'Systemodel', line: 7, column: 19, message: 'Must be an accessible feature (use dot notation for nesting)' }, content)).toBeNull();
  });
});

describe('hintFor: unresolved reference', () => {
  const content = [
    'package M {',
    '  part def Device {',
    '    part displayRender : Display;',
    '    allocate show to displayRenderer;',
    '  }',
    '}',
  ].join('\n');

  it('lists similar names and offers to replace the name', () => {
    const h = hintFor({ source: PILOT, line: 4, column: 22, message: "Couldn't resolve reference to Feature 'displayRenderer'." }, content);
    expect(h?.hint).toContain("'displayRenderer' is not defined here");
    expect(h?.hint).toContain('displayRender');
    expect(h?.fixes?.[0]).toEqual({
      title: "Change to 'displayRender'", newText: 'displayRender',
      range: { startLine: 4, startColumn: 22, endLine: 4, endColumn: 37 },
    });
  });

  it('with nothing similar: hint only, no fixes', () => {
    const h = hintFor({ source: PILOT, line: 3, column: 26, message: "Couldn't resolve reference to Type 'Bogus'." },
      'package M {\n  part def D {\n    part x : Bogus;\n  }\n}');
    expect(h?.hint).toContain("no type with that name");
    expect(h?.fixes).toBeUndefined();
  });
});

describe('hintFor: allocate syntax', () => {
  it('two targets joined by a comma', () => {
    const content = 'package M {\n  allocate f to a.x, b.y;\n}';
    const h = hintFor({ source: PILOT, line: 2, column: 20, message: "no viable alternative at input ','" }, content);
    expect(h?.hint).toContain('exactly one source and one target');
  });

  it('targets joined by "veya"', () => {
    const content = 'package M {\n  allocate f to a.x veya b.y;\n}';
    const h = hintFor({ source: 'Systemodel', line: 2, column: 21, message: "no viable alternative at input 'veya'" }, content);
    expect(h?.hint).toContain('two allocate statements');
  });

  it('a syntax error elsewhere gets no allocate hint', () => {
    expect(hintFor({ source: PILOT, line: 2, column: 8, message: "no viable alternative at input ','" }, 'package M {\n  part a, b;\n}')).toBeNull();
  });
});

describe('hintFor: import without visibility', () => {
  it('offers "private import"', () => {
    const content = 'package M {\n  import ScalarValues::*;\n}';
    const h = hintFor({
      source: PILOT, line: 2, column: 3,
      message: "'ScalarValues' is the name of a standard library package; the SysML Pilot does not load a model element with that name. Rename it.",
    }, content);
    expect(h?.fixes).toEqual([{ title: "Add 'private'", newText: 'private import',
      range: { startLine: 2, startColumn: 3, endLine: 2, endColumn: 9 } }]);
  });

  it('offers it for the message that names the import too', () => {
    const h = hintFor({
      source: PILOT, line: 2, column: 1,
      message: "'ScalarValues' is a standard library package imported without visibility. SysML v2 needs it on every import: write `private import ScalarValues::*;` (or `public import`).",
    }, 'package M {\n  import ScalarValues::*;\n}');
    expect(h?.hint).toContain('private import');
    expect(h?.fixes?.[0].newText).toBe('private import');
  });

  it('a real package named like a library gets no import hint', () => {
    const h = hintFor({
      source: PILOT, line: 1, column: 9,
      message: "'Connections' is the name of a standard library package; the SysML Pilot does not load a model element with that name. Rename it.",
    }, 'package Connections {\n}');
    expect(h).toBeNull();
  });
});

describe('hintFor: part typed by a non-part def', () => {
  it('explains the typing rule', () => {
    const h = hintFor({ source: PILOT, line: 3, column: 5, message: 'An occurrence, item or part must be typed by occurrence definitions.' }, 'x');
    expect(h?.hint).toContain('typed by a `part def`');
  });
});

describe('addHints', () => {
  it('keeps unknown diagnostics as they are and merges fixes', () => {
    const items = [
      { severity: 'error' as const, message: 'Something else', source: PILOT, line: 1, column: 1, endLine: 1, endColumn: 2 },
      { severity: 'error' as const, message: "'ScalarValues' is the name of a standard library package; the SysML Pilot does not load a model element with that name. Rename it.",
        source: PILOT, line: 2, column: 3, endLine: 2, endColumn: 9, fixes: [{ title: 'Existing', newText: 'x' }] },
    ];
    const out = addHints(items, 'package M {\n  import ScalarValues::*;\n}');
    expect(out[0]).toEqual(items[0]);
    expect(out[1].hint).toContain('private import');
    expect(out[1].fixes?.map(f => f.title)).toEqual(['Existing', "Add 'private'"]);
  });
});
