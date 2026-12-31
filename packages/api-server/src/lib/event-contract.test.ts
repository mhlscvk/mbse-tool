import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveSchema, type Schema } from './view-contract.js';

const CONTRACT = new URL('../../../../sozlesme/olaylar/v1/', import.meta.url);
const read = (name: string) => JSON.parse(readFileSync(new URL(name, CONTRACT), 'utf-8'));
const consumers = () => readdirSync(new URL('kullananlar/', CONTRACT)).filter((f) => f.endsWith('.json'));

/** Whether the `a.b` path of a consumer file is in the event stream's schema. */
function declared(path: string): boolean {
  const doc = read('sema.json') as Schema;
  let schema = doc;
  for (const part of path.split('.')) {
    let s = resolveSchema(doc, schema);
    while (s.items) s = resolveSchema(doc, s.items);
    const next = s.properties?.[part];
    if (!next) return false;
    schema = next;
  }
  return true;
}

describe('event stream contract v1', () => {
  it('has the fields Payanda reads declared', () => {
    const payanda = read('kullananlar/payanda.json');
    expect(payanda.kullanan).toBe('payanda');
    expect(payanda.kullanim['GET /events/v1'].length).toBeGreaterThan(0);
  });

  it('keeps every field a consumer reads', () => {
    for (const file of consumers()) {
      const usage = read(`kullananlar/${file}`).kullanim as Record<string, string[]>;
      expect(Object.values(usage).flat().filter((p) => !declared(p)), file).toEqual([]);
    }
  });

  it('notices a field the schema does not have', () => {
    expect(declared('olaylar.tur')).toBe(true);
    expect(declared('olaylar.yok')).toBe(false);
  });
});
