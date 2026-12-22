import { describe, it, expect } from 'vitest';
import { newUnmapped, unmappedOfFile, viewWarningNote, toViewWarning } from './view-warnings.js';

const e = (name: string, line = 3, extra = {}) => ({ kind: 'AttributeUsage', reason: 'non-literal-value', owner: 'P::Pod', name, loc: { file: 'f1', line, column: 5 }, ...extra });

describe('view warnings', () => {
  it('turns an entry into a warning with the view source, position and a hint', () => {
    const w = toViewWarning(e('mass'));
    expect(w).toMatchObject({ severity: 'warning', source: 'Görünüm', line: 3, column: 5 });
    expect(w.message).toContain('AttributeUsage "mass" in P::Pod');
    expect(w.message).toContain('4.5 [kg]');
  });

  it('only entries the saved project lacks are new; moved lines are not', () => {
    const out = newUnmapped([e('mass', 9), e('len', 4)], [e('mass', 3)]);
    expect([...out.values()].flat().map(w => w.message)).toEqual([expect.stringContaining('"len"')]);
  });

  it('counts duplicates: a second identical entry is new', () => {
    expect([...newUnmapped([e('a'), e('a')], [e('a')]).values()].flat()).toHaveLength(1);
  });

  it('lists the entries of one file', () => {
    expect(unmappedOfFile([e('a'), e('b', 1, { loc: { file: 'f2', line: 1 } })], 'f2')).toHaveLength(1);
  });

  it('writes nothing when nothing is new, and cuts a long list', () => {
    expect(viewWarningNote(new Map())).toBe('');
    const many = new Map([['f1', Array.from({ length: 25 }, (_, i) => toViewWarning(e('n' + i)))]]);
    expect(viewWarningNote(many)).toContain('… and 5 more');
  });

  it('the implicit conjugate of a port definition is not reported twice', () => {
    const c = e('~P', 1, { kind: 'ConjugatedPortDefinition' });
    expect(unmappedOfFile([c], 'f1')).toHaveLength(0);
    expect(newUnmapped([c], []).size).toBe(0);
  });
});
