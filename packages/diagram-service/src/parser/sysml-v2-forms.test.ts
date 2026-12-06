/**
 * SysML v2 spellings the parser recognizes alongside the legacy ones that the
 * repo examples used before they were made valid for the OMG pilot:
 * `analysis def` / `verification def`, named `while` / `loop` / `for` actions,
 * `objective { verify R; }`, and `expose` / `render rendering` in views.
 */
import { describe, it, expect } from 'vitest';
import { parseSysMLText } from './sysml-text-parser.js';

const model = (src: string) => parseSysMLText('t.sysml', src).model;
const nodes = (src: string) => model(src).nodes.map(n => `${n.kind} ${n.name}`);
const edges = (src: string) => {
  const m = model(src);
  const name = new Map(m.nodes.map(n => [n.id, n.name]));
  return m.connections.map(c => `${c.kind} ${name.get(c.sourceId)} -> ${name.get(c.targetId)}`);
};

describe('analysis and verification cases', () => {
  it('recognizes `analysis def` / `verification def` and their usages', () => {
    const src = [
      'package P {',
      '  part def V;',
      '  analysis def Fuel { subject v : V; }',
      '  analysis fuel : Fuel;',
      '  verification def MassTest { subject v : V; }',
      '  verification massTest : MassTest;',
      '}',
    ].join('\n');
    const n = nodes(src);
    expect(n).toContain('AnalysisCaseDefinition Fuel');
    expect(n).toContain('AnalysisCaseUsage fuel');
    expect(n).toContain('VerificationCaseDefinition MassTest');
    expect(n).toContain('VerificationCaseUsage massTest');
  });

  it('still recognizes the legacy `analysis case def` / `verification case` spellings', () => {
    const n = nodes('package P { analysis case def A; analysis case a : A; verification case def T; verification case t : T; }');
    expect(n).toEqual(expect.arrayContaining(['AnalysisCaseDefinition A', 'AnalysisCaseUsage a', 'VerificationCaseDefinition T', 'VerificationCaseUsage t']));
  });

  it('draws «verify» from `objective { verify R; }` inside a verification', () => {
    const src = [
      'package P {',
      '  part def V;',
      '  requirement spec { requirement massReq; }',
      '  verification def MassTest { subject v : V; }',
      '  verification massTest : MassTest {',
      '    objective { verify spec.massReq; }',
      '  }',
      '}',
    ].join('\n');
    expect(edges(src)).toContain('verify massTest -> massReq');
  });

  it('ignores `verify` outside a verification', () => {
    const src = 'package P { requirement r; part def X { requirement q { verify r; } } }';
    expect(edges(src).filter(e => e.startsWith('verify'))).toHaveLength(0);
  });
});

describe('loops', () => {
  it('names `action x while <cond> { … }` after the action', () => {
    const src = 'package P { action def A { attribute ok; action monitor while not ok { action read; } } }';
    expect(nodes(src)).toContain('WhileLoopActionUsage monitor');
  });

  it('recognizes `action x loop { … } until …;`', () => {
    const src = 'package P { action def A { attribute ok; action retry loop { action attempt; } until ok; } }';
    expect(nodes(src)).toContain('WhileLoopActionUsage retry');
  });

  it('keeps the legacy `while loop name { … }` name', () => {
    expect(nodes('package P { action def A { while loop poll { action read; } } }')).toContain('WhileLoopActionUsage poll');
  });

  it('recognizes a typed, named `for` loop and the legacy form', () => {
    const typed = 'package P { part def S; action def A { in ref part ss : S[*]; action calibrateAll for s : S in ss { action c; } } }';
    expect(nodes(typed)).toContain('ForLoopActionUsage calibrateAll');
    expect(nodes('package P { action def A { for s in ss { action c; } } }')).toContain('ForLoopActionUsage for_s');
  });
});

describe('views', () => {
  const src = [
    'package P {',
    '  part def V;',
    '  rendering def Tree;',
    '  view def TreeView { render rendering asTree : Tree; }',
    '  view tree : TreeView {',
    '    expose P::*;',
    '    expose P::V;',
    '  }',
    '}',
  ].join('\n');

  it('puts `expose` under the view usage', () => {
    const e = edges(src);
    expect(e).toContain('composition tree -> expose_P::*');
    expect(e).toContain('composition tree -> expose_P::V');
  });

  it('shows `render rendering x : T` as one rendering membership, not also a rendering usage', () => {
    const n = nodes(src);
    expect(n).toContain('ViewRenderingMembership asTree');
    expect(n).not.toContain('RenderingUsage asTree');
  });
});
