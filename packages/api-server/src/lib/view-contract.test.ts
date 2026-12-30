import { readFileSync, readdirSync } from 'node:fs';
import type { EngineeringView } from '@systemodel/shared-types';
import { describe, expect, it } from 'vitest';
import { VIEW_CONTRACT_DIR, projectView, resolveSchema, validateView, viewSchema, type Schema } from './view-contract.js';

const read = (name: string) => JSON.parse(readFileSync(new URL(name, VIEW_CONTRACT_DIR), 'utf-8'));
const example = (): EngineeringView => read('ornek.json');

/** Kullananlar dosyasındaki `a.b.c` yolu şemada var mı. */
function declared(path: string): boolean {
  const doc = viewSchema();
  let schema: Schema = { $ref: '#/$defs/EngineeringView' };
  for (const part of path.split('.')) {
    let s = resolveSchema(doc, schema);
    while (s.anyOf || s.items) s = resolveSchema(doc, s.anyOf ? s.anyOf.find((b) => b.type !== 'null')! : s.items!);
    const next = s.properties?.[part];
    if (!next) return false;
    schema = next;
  }
  return true;
}

describe('engineering view contract v1', () => {
  it('accepts the example', () => {
    expect(validateView(example())).toEqual([]);
  });

  it('rejects a value that does not match the schema', () => {
    const broken = example() as unknown as Record<string, unknown>;
    delete broken.commitId;
    (broken.relations as Array<Record<string, unknown>>)[0].kind = 'verify';
    expect(validateView(broken)).toHaveLength(2);
  });

  it('accepts a verification without a short name', () => {
    const v = example();
    v.verifications = [{ id: 'v1', name: 'V', shortName: null, verifies: [] }];
    expect(validateView(v)).toEqual([]);
  });

  it('accepts a number, a boolean and a text as the constant of an expression, nothing else', () => {
    const at = (v: unknown) => validateView({ k: 'sabit', v }, viewSchema(), { $ref: '#/$defs/Ifade' });
    for (const v of [1, 2.5, true, false, 'a', '']) expect(at(v), JSON.stringify(v)).toEqual([]);
    expect(at([1])).toEqual(['$.v: number|boolean|string bekleniyordu, array geldi']);
    expect(at({})).toEqual(['$.v: number|boolean|string bekleniyordu, object geldi']);
    expect(at(null)).toEqual(['$.v: null olamaz']);
  });

  it('has a boolean and a text constant in a condition and in an assignment of the example', () => {
    const found = new Set<string>();
    const walk = (x: unknown, where: string): void => {
      if (Array.isArray(x)) { x.forEach(i => walk(i, where)); return; }
      if (!x || typeof x !== 'object') return;
      const o = x as Record<string, unknown>;
      if (o.k === 'sabit') found.add(`${where} ${typeof o.v}`);
      for (const [k, v] of Object.entries(o)) walk(v, k.endsWith('Expr') ? 'condition' : /assigns$/i.test(k) ? 'assignment' : where);
    };
    walk(example().partDefinitions, '');
    expect([...found]).toEqual(expect.arrayContaining(['condition boolean', 'condition string', 'assignment boolean', 'assignment string']));
  });

  it('names the place of an error inside the one branch that is not null, and picks the branch that fits', () => {
    const doc: Schema = { $defs: {
      A: { type: 'object', required: ['a'], properties: { a: { type: 'string' } } },
      B: { type: 'object', required: ['b'], properties: { b: { type: 'string' } } },
    } };
    const either: Schema = { anyOf: [{ $ref: '#/$defs/A' }, { $ref: '#/$defs/B' }] };
    expect(validateView({ a: 1 }, doc, { anyOf: [{ $ref: '#/$defs/A' }, { type: 'null' }] })).toEqual(['$.a: string bekleniyordu, integer geldi']);
    expect(validateView({}, doc, either)).toEqual(['$: A|B bekleniyordu, object geldi']);
    expect(projectView({ b: 'x', other: 1 }, doc, either)).toEqual({ b: 'x' });
  });

  it('drops fields the schema does not declare', () => {
    const extra = { ...example(), internal: 1 };
    expect(projectView(extra)).toEqual(example());
  });

  it('keeps every field a consumer reads', () => {
    for (const file of readdirSync(new URL('kullananlar/', VIEW_CONTRACT_DIR))) {
      const usage = read(`kullananlar/${file}`).kullanim as Record<string, string[]>;
      const missing = Object.values(usage).flat().filter((p) => !declared(p));
      expect(missing, file).toEqual([]);
    }
  });
});
