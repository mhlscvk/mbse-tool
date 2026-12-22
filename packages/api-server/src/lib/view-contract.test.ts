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
