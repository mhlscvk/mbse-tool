/**
 * Rules and structural tools over the engineering view: the cases the
 * text-level code misses (qualified names, imports, short names), and the
 * parity with Payanda's reader. The views are written the way the pilot gives
 * them for the model below.
 */
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../db.js', () => ({ prisma: { user: { findUnique: vi.fn() } } }));
vi.mock('./diagnostics-ops.js', () => ({ loadProjectFiles: vi.fn() }));
vi.mock('./pilot-diagnostics.js', () => ({ pilotIssues: vi.fn() }));
vi.mock('./engineering-view.js', () => ({ savedViewFor: vi.fn() }));
vi.mock('../extensions/payanda/numbers.js', () => ({ issuePartNumber: vi.fn() }));
vi.mock('./write-gate.js', () => ({ checkWrites: vi.fn() }));
vi.mock('./file-ops.js', () => ({ updateFilesContent: vi.fn(), assertContentSize: vi.fn() }));

import { loadProjectFiles } from './diagnostics-ops.js';
import { pilotIssues } from './pilot-diagnostics.js';
import { savedViewFor } from './engineering-view.js';
import { planAllocateFunction, planAddPart } from './structural-ops.js';
import { payandaChecks, payandaItemChanges, PAYANDA_SKIP_RULES } from '../extensions/payanda/checks.js';
import { VIEW_CONTRACT_DIR } from '../lib/view-contract.js';
import type { ResolvedView, ViewPartDef, ViewRef } from './view-model.js';

const item = (n: string) => `@PayandaItem { partNumber = "${n}"; revision = "A"; lifecycle = LifecycleState::draft; }`;

const MODEL = [
  /*  1 */ 'package Lib {',
  /*  2 */ `  part def <'M1'> Mcu { ${item('PYD-1')} }`,
  /*  3 */ '}',
  /*  4 */ 'package P {',
  /*  5 */ '  private import Lib::*;',
  /*  6 */ `  part def AnaKart :> ElektronikKart { ${item('PYD-2')} part mcu : Mcu; }`,
  /*  7 */ `  part def Cihaz { ${item('PYD-3')}`,
  /*  8 */ '    part kart : AnaKart;',
  /*  9 */ '    part yedek : M1;',
  /* 10 */ '    ref part dis : M1;',
  /* 11 */ '  }',
  /* 12 */ '  action def Say;',
  /* 13 */ '}',
  /* 14 */ 'package Other { part def Mcu; }',
].join('\n');

const ref = (id: string, name: string): ViewRef => ({ id, name });
const usage = (name: string, definition: ViewRef, line: number) => ({ id: `u-${name}`, name, definition, loc: { file: 'f', line } });
const def = (id: string, name: string, pkg: string, line: number, extra: Partial<ViewPartDef> = {}): ViewPartDef => ({
  id, name, qualifiedName: `${pkg}::${name}`, discipline: null, payandaItem: { values: {} }, usages: [], actions: [],
  loc: { file: 'f', line }, ...extra,
});

const MCU = ref('mcu', 'Mcu');
function resolved(over: Partial<ResolvedView['view']> = {}): ResolvedView {
  return {
    covered: new Set(['f']),
    view: {
      partDefinitions: [
        def('mcu', 'Mcu', 'Lib', 2),
        def('kart', 'AnaKart', 'P', 6, { discipline: 'electronic', usages: [usage('mcu', MCU, 6)] }),
        def('cihaz', 'Cihaz', 'P', 7, {
          usages: [usage('kart', ref('kart', 'AnaKart'), 8), usage('yedek', MCU, 9), usage('dis', MCU, 10)],
        }),
        def('other', 'Mcu', 'Other', 14, { payandaItem: null }),
      ],
      requirements: [], requirementDefinitions: [], actionDefinitions: [], actions: [], relations: [], verifications: [],
      ...over,
    },
  };
}

const files = [{ key: 'f', content: MODEL }];
const rulesOf = (r: ResolvedView) => (payandaChecks(files, undefined, { linked: true, view: r }).get('f') ?? []);

describe('payandaChecks over the view', () => {
  it('finds a board component written by its short name elsewhere; a ref part is not counted', () => {
    expect(payandaChecks(files, undefined, { linked: true }).get('f')).toEqual([]); // text level misses it
    const found = rulesOf(resolved()).filter(d => d.severity === 'error');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ line: 9 });
    expect(found[0].message).toContain("'Mcu' is a component of the board 'AnaKart', so using it in 'Cihaz' too");
  });

  it('falls back to text for a file the view does not cover', () => {
    const r = resolved();
    r.covered = new Set();
    expect(rulesOf(r).filter(d => d.severity === 'error')).toEqual([]);
  });

  it('warns about what Payanda would skip, with a rule per reason', () => {
    const end = (element: ViewRef, definition?: ViewRef) => ({ element, definition: definition ?? null });
    const loc = (line: number) => ({ file: 'f', line });
    const r = resolved({
      relations: [
        { kind: 'satisfy', source: end(ref('x', 'x')), target: end(ref('r', 'Req')), owner: null, loc: loc(11) },
        { kind: 'allocate', source: end(ref('act', 'say')), target: end(ref('y', 'y')), owner: null, loc: loc(12) },
        { kind: 'allocate', source: end(ref('z', 'z')), target: end(ref('y', 'y')), owner: null, loc: loc(13) },
      ],
      actions: [{ id: 'act', name: 'say' }],
      verifications: [{ name: 'Olc', shortName: null, subject: null, loc: loc(13) }],
    });
    const found = rulesOf(r).filter(d => d.rule);
    expect(found.every(d => d.severity === 'warning')).toBe(true);
    expect(found.map(d => d.rule).sort()).toEqual(
      ['allocate-source', 'allocate-target', 'duplicate-name', 'satisfy-unresolved', 'verification-incomplete']);
  });

  it('matches existing parts by qualified name, so a same-named part def of another package is another part', () => {
    const before = [{ key: 'f', content: `package A { part def Cover { ${item('PYD-10')} } }\npackage B { part def Cover { ${item('PYD-20')} } }` }];
    const after = [{ key: 'f', content: `package A { part def Cover { ${item('PYD-11')} } }\npackage B { part def Cover { ${item('PYD-20')} } }` }];
    const view: ResolvedView = resolved({ partDefinitions: [def('a', 'Cover', 'A', 1), def('b', 'Cover', 'B', 2)] });
    // By name the second Cover hides the first: the text level blames the change on the wrong part.
    expect(payandaItemChanges(before, after).get('f')![0].message).toContain('from "PYD-20" to "PYD-11"');
    const out = payandaItemChanges(before, after, { before: view, after: view });
    expect(out.get('f')).toHaveLength(1);
    expect(out.get('f')![0].message).toContain('from "PYD-10" to "PYD-11"');
  });

  it('tells parts defined twice under one name apart by their part number', () => {
    const twice = (...numbers: string[]) => [{ key: 'f', content: numbers.map(n => `part def Cover { ${n && item(n)} }`).join('\n') }];
    const view = (n: number) => resolved({ partDefinitions: Array.from({ length: n }, (_, i) => def(`c${i}`, 'Cover', 'A', i + 1)) });
    const change = (before: string[], after: string[]) => (payandaItemChanges(twice(...before), twice(...after),
      { before: view(before.length), after: view(after.length) }).get('f') ?? []).map(d => d.message);
    expect(change(['PYD-10', 'PYD-20'], ['PYD-10', 'PYD-20'])).toEqual([]);
    expect(change(['PYD-10', 'PYD-20'], ['PYD-20'])).toEqual([]);
    expect(change(['PYD-10'], ['PYD-10', 'PYD-20'])).toEqual([]);
    expect(change(['PYD-10'], ['PYD-10', ''])).toEqual([]);
    expect(change(['PYD-10', 'PYD-20'], ['PYD-10', 'PYD-21'])).toEqual([expect.stringContaining('from "PYD-20" to "PYD-21"')]);
    expect(change(['PYD-10', 'PYD-20'], ['PYD-10', ''])).toEqual([expect.stringMatching(/was removed.*PYD-20/)]);
  });
});

describe('structural tools over the view', () => {
  const load = (r: ResolvedView | null) => {
    vi.mocked(loadProjectFiles).mockResolvedValue([{ id: 'f', name: 'M.sysml', content: MODEL }]);
    vi.mocked(pilotIssues).mockResolvedValue(r
      ? { status: 'ok', pilotVersion: 't', byFile: new Map([['f', []]]), view: r.view }
      : { status: 'unavailable', message: 'down' });
  };

  it('follows a path through a type written by its short name, which two packages use as a name', async () => {
    const r = resolved();
    r.view.partDefinitions[0].usages = [usage('pin', ref('other', 'Mcu'), 2)];
    load(r);
    await expect(planAllocateFunction('p', { context: 'P::Cihaz', function: 'Say', to: 'yedek.nothing' }))
      .rejects.toThrow(/part def Mcu\) there is no part usage 'nothing'/);
    load(null);
    const plan = await planAddPart('p', 'u', { parent: 'Cihaz', usage: 'ikinci', type: 'M1' });
    expect(plan.summary[0]).toContain('part ikinci : Lib::');
    expect(plan.model.resolved).toBeNull();
  });
});

describe('parity with Payanda', () => {
  const declared = JSON.parse(readFileSync(new URL('kullananlar/payanda.json', VIEW_CONTRACT_DIR), 'utf-8')) as
    { atlama_nedenleri: Record<string, string> };

  it('every reason Payanda skips a construct for has a write-time rule', () => {
    expect(Object.keys(declared.atlama_nedenleri).sort()).toEqual(Object.keys(PAYANDA_SKIP_RULES).sort());
  });
});

describe('the stored view of the saved project', () => {
  it('is used instead of a pilot run when the structural tools have one', async () => {
    vi.mocked(pilotIssues).mockClear();
    vi.mocked(loadProjectFiles).mockResolvedValue([{ id: 'f', name: 'M.sysml', content: MODEL }]);
    vi.mocked(savedViewFor).mockResolvedValueOnce(resolved());
    const plan = await planAddPart('p', 'u', { parent: 'Cihaz', usage: 'ucuncu', type: 'M1' });
    expect(plan.model.resolved).not.toBeNull();
    expect(pilotIssues).not.toHaveBeenCalled();
  });
});
