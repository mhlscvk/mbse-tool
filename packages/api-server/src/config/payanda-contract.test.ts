/**
 * The one Payanda write contract (config/constants.ts). The views the write-back code checks are derived from
 * it; these tests pin them to exactly the rules that were allowlisted before, so folding the lists into one
 * contract cannot widen what Payanda may write.
 */
import { readFileSync } from 'fs';
import { describe, it, expect } from 'vitest';
import {
  PAYANDA_ADD_PART, PAYANDA_ATTRIBUTE_ALLOWLIST, PAYANDA_METADATA_ALLOWLIST, PAYANDA_VERIFICATION, PAYANDA_WRITE_CONTRACT,
} from './constants.js';

const src = (r: RegExp) => r.source;

describe('PAYANDA_WRITE_CONTRACT', () => {
  it('has the kinds of Payanda\'s write queue, in the same words', () => {
    expect(Object.keys(PAYANDA_WRITE_CONTRACT.kinds)).toEqual(
      ['item', 'envelope', 'assembly_add', 'production', 'evidence', 'computed', 'verification']);
  });

  it('names every metadata definition in exactly one kind', () => {
    const names = Object.values(PAYANDA_WRITE_CONTRACT.kinds)
      .flatMap(k => ('metadata' in k ? Object.keys(k.metadata) : []));
    expect(new Set(names).size).toBe(names.length);
    expect(Object.keys(PAYANDA_METADATA_ALLOWLIST).sort()).toEqual([...names].sort());
  });

  it('derives the metadata allowlist with the same definitions and fields as before', () => {
    const view = Object.fromEntries(Object.entries(PAYANDA_METADATA_ALLOWLIST).map(([n, r]) => [n, {
      definition: r.definition,
      requires: r.requires ?? null,
      fields: Object.fromEntries(Object.entries(r.fields).map(([f, rule]) => [f,
        rule.kind === 'string' ? `string ${src(rule.pattern)}`
          : rule.kind === 'enum' ? `enum ${rule.enumName} ${rule.literals.join('|')}` : 'natural'])),
    }]));
    expect(view).toEqual({
      PayandaItem: {
        definition: 'PayandaCore::PayandaItem', requires: null,
        fields: {
          revision: 'string ^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$',
          lifecycle: 'enum LifecycleState draft|inReview|released|obsolete',
        },
      },
      ProductionRef: {
        definition: 'PayandaCore::ProductionRef', requires: null,
        fields: { builtRevision: 'string ^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$', unitsBuilt: 'natural', openWorkOrders: 'natural' },
      },
      Evidence: {
        definition: 'PayandaCore::Evidence', requires: null,
        fields: {
          result: 'enum EvidenceResult passed|failed|inconclusive',
          producedBy: 'string ^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$',
          runRef: 'string ^pyd:payanda:Run:[0-9A-Z]{26}$',
          producedAt: 'string ^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$',
        },
      },
      ValueSource: {
        definition: 'PayandaCore::ValueSource', requires: { field: 'source', literal: 'computed' },
        fields: {
          sourceRef: 'string ^pyd:payanda:Run:[0-9A-Z]{26}$',
          recordedAt: 'string ^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$',
        },
      },
    });
  });

  it('derives the attribute allowlist and addPart rules unchanged', () => {
    expect({
      names: [...PAYANDA_ATTRIBUTE_ALLOWLIST.names],
      value: src(PAYANDA_ATTRIBUTE_ALLOWLIST.value),
      owner: src(PAYANDA_ATTRIBUTE_ALLOWLIST.owner),
      computedName: src(PAYANDA_ATTRIBUTE_ALLOWLIST.computedName),
      computedValue: src(PAYANDA_ATTRIBUTE_ALLOWLIST.computedValue),
    }).toEqual({
      names: ['envelopeLength', 'envelopeWidth', 'envelopeHeight'],
      value: '^(?:0|[1-9]\\d{0,5})(?:\\.\\d{1,6})? \\[(?:mm|cm|m)\\]$',
      owner: '@\\s*(?:PayandaCore::)?PayandaItem\\b',
      computedName: '^[a-z][A-Za-z0-9_]{0,60}Computed$',
      computedValue: '^-?(?:0|[1-9]\\d{0,11})(?:\\.\\d{1,12})?(?: \\[[A-Za-z]{1,8}\\])?$',
    });
    expect({
      name: src(PAYANDA_ADD_PART.name), partNumber: src(PAYANDA_ADD_PART.partNumber),
      material: src(PAYANDA_ADD_PART.material), maxMultiplicity: PAYANDA_ADD_PART.maxMultiplicity,
      envelope: [...PAYANDA_ADD_PART.envelope],
    }).toEqual({
      name: '^[A-Za-z][A-Za-z0-9_]{0,59}$', partNumber: '^[A-Z0-9][A-Z0-9-]{2,39}$',
      material: '^[^"\\\\\\r\\n]{1,60}$', maxMultiplicity: 100,
      envelope: ['envelopeLength', 'envelopeWidth', 'envelopeHeight'],
    });
  });

  it('derives the test case rules (verification, decision 2026-12-16)', () => {
    const v = PAYANDA_VERIFICATION;
    expect({
      shortName: src(v.shortName), name: src(v.name), reference: src(v.reference), criterionValue: src(v.criterionValue),
      operators: [...v.operators], maxVerifies: v.maxVerifies, maxCriteria: v.maxCriteria, maxDoc: v.maxDoc,
    }).toEqual({
      shortName: '^[A-Z0-9][A-Z0-9-]{2,39}$', name: '^[A-Z][A-Za-z0-9_]{0,59}$', reference: '^[A-Za-z_][A-Za-z0-9_]{0,60}$',
      criterionValue: '^-?(?:0|[1-9]\\d{0,11})(?:\\.\\d{1,12})?(?: \\[[A-Za-z]{1,8}\\])?$',
      operators: ['<=', '>=', '<', '>', '=='], maxVerifies: 20, maxCriteria: 10, maxDoc: 2000,
    });
  });

  it('cannot be widened at run time', () => {
    expect(Object.isFrozen(PAYANDA_METADATA_ALLOWLIST)).toBe(true);
    expect(Object.isFrozen(PAYANDA_ATTRIBUTE_ALLOWLIST)).toBe(true);
  });
});

// The same list is kept in payanda-platform (`sozlesme/geri-yazim/v1/turler.json`), where CI compares
// the two copies and `model_writeback.CONTRACT` with it.
describe('sozlesme/geri-yazim/v1', () => {
  it('lists exactly what the contract lets Payanda write', () => {
    const file = new URL('../../../../sozlesme/geri-yazim/v1/turler.json', import.meta.url);
    const published = JSON.parse(readFileSync(file, 'utf8')) as { turler: unknown };
    const sorted = (names: readonly string[]) => [...names].sort();
    const kinds = Object.fromEntries(Object.entries(PAYANDA_WRITE_CONTRACT.kinds).map(([kind, rule]) => [kind, {
      ...('metadata' in rule ? {
        metadata: Object.fromEntries(Object.entries(rule.metadata).map(([name, m]) => [name, sorted(Object.keys(m.fields))])),
      } : {}),
      ...('attributes' in rule ? {
        oznitelikler: 'names' in rule.attributes ? sorted(rule.attributes.names) : ['*Computed'],
      } : {}),
      ...('addPart' in rule ? { parcaEkleme: true } : {}),
      ...('verification' in rule ? { vaka: true } : {}),
    }]));
    expect(published.turler).toEqual(kinds);
  });
});
