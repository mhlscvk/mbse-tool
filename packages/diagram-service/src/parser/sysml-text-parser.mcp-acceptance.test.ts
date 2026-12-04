/**
 * Regressions from the MCP production acceptance run (2026-12-04,
 * claude_md_files/systemodel-mcp-kabul-testi-sonuclari.md). Each case is the
 * report's reproduction verbatim. The editor shares this parser, so these
 * also cover editor marker positions.
 */
import { describe, it, expect } from 'vitest';
import { parseSysMLText, stripShortNames } from './sysml-text-parser.js';
import { diagnoseProject } from '../diagnostics/project-diagnostics.js';

const diags = (src: string) => parseSysMLText('t.sysml', src).diagnostics;
const msgs = (src: string) => diags(src).map(d => d.message);

describe('Bug 1: positions after multi-line block comments', () => {
  it('reports the real line/column after a /* … */ spanning lines', () => {
    const src = 'package P {\n    /* a\n     * b\n     */\n    part x : Nope;\n}';
    const [d] = diags(src);
    expect(d).toMatchObject({ message: "Unknown type: 'Nope' is not defined", line: 5, column: 14, endLine: 5, endColumn: 18 });
  });

  it('stays correct after several block comments and a doc comment', () => {
    const src = [
      'package P {',
      '    /* one',
      '       two */',
      '    doc /* documentation',
      '           spanning lines */',
      '    /* three */ part a : A1;',
      '    /*',
      '     * four',
      '     */',
      '    part b : B1;',
      '}',
    ].join('\n');
    const byMsg = Object.fromEntries(diags(src).map(d => [d.message, [d.line, d.column]]));
    expect(byMsg["Unknown type: 'A1' is not defined"]).toEqual([6, 26]);
    expect(byMsg["Unknown type: 'B1' is not defined"]).toEqual([10, 14]);
  });

  it('a diagnostic position slices the offending token out of the source', () => {
    const src = 'package P {\n  /*\n   long\n   comment\n  */\n  part def Q;\n  part q : Qq;\n}';
    const [d] = diags(src);
    const line = src.split('\n')[d.line - 1];
    expect(line.slice(d.column - 1, d.endColumn! - 1)).toBe('Qq');
  });
});

describe('Bug 2: short names', () => {
  it("part def <'X-1'> Foo declares Foo", () => {
    expect(diags("package P {\n    part def <'X-1'> Foo;\n    part f : Foo;\n}")).toEqual([]);
  });

  it('references through the quoted short name resolve', () => {
    expect(diags("package P {\n    part def <'X-1'> Foo;\n    part g : 'X-1';\n}")).toEqual([]);
  });

  it('unquoted short names work (SI style: attribute <kg> kilogram)', () => {
    expect(diags('package P {\n  attribute def <mv> MassVal;\n  attribute m : mv;\n  attribute n : MassVal;\n}')).toEqual([]);
  });

  it('requirement ids', () => {
    const src = "package P {\n  requirement def <'PWR-001'> OutputVoltageReq;\n  requirement r : 'PWR-001';\n  requirement s : OutputVoltageReq;\n}";
    expect(diags(src)).toEqual([]);
  });

  it('keeps offsets: an error after a short-named declaration is located correctly', () => {
    const src = "package P {\n  part def <'A-1'> Foo;\n  part z : Fooo;\n}";
    expect(diags(src)[0]).toMatchObject({ line: 3, column: 12, message: "Unknown type: 'Fooo' is not defined" });
  });

  it('does not treat comparison operators as short names', () => {
    const { text, shortNames } = stripShortNames('calc def C { in x : Real; x < y > z }');
    expect(shortNames.size).toBe(0);
    expect(text).toContain('x < y > z');
  });

  it('short names resolve across files', () => {
    const core = "package Core {\n  requirement def <'PWR-001'> OutputVoltageReq;\n}";
    const user = "package U {\n  private import Core::*;\n  requirement r : 'PWR-001';\n}";
    const [r] = diagnoseProject([{ name: 'c', content: core }, { name: 'u', content: user }], new Set(['u']));
    expect(r.diagnostics).toEqual([]);
  });
});

describe('quoted names used as types', () => {
  it("part p : 'My Part' resolves to part def 'My Part'", () => {
    expect(diags("package P {\n    part def 'My Part';\n    part p : 'My Part';\n}")).toEqual([]);
  });

  it('unknown quoted type shows the real name, not the internal placeholder', () => {
    expect(msgs("package P {\n    part p : 'No Such Part';\n}")).toContain("Unknown type: 'No Such Part' is not defined");
  });
});

describe('Bug 3: ISQ / SI re-exports', () => {
  it('ISQ::* exposes the sub-package quantities', () => {
    const src = 'package P {\n    private import ISQ::*;\n    attribute v : ElectricPotentialValue;\n    attribute m : MassValue;\n}';
    expect(diags(src)).toEqual([]);
  });

  it('sub-packages are importable directly', () => {
    expect(diags('package P { private import ISQElectromagnetism::*; attribute v : ElectricPotentialValue; }')).toEqual([]);
    expect(diags('package P { private import ISQSpaceTime::*; attribute s : SpeedValue; }')).toEqual([]);
    expect(diags('package P { private import ISQBase::*; attribute l : LengthValue; attribute c : ElectricCurrentValue; }')).toEqual([]);
    expect(diags('package P { private import ISQMechanics::*; attribute f : ForceValue; }')).toEqual([]);
  });

  it('SI::* re-exports ISQ quantities and has units (long and short)', () => {
    expect(diags('package P { private import SI::*; attribute m : MassValue; attribute u : kilogram; attribute v : kg; }')).toEqual([]);
  });

  it('specific imports from ISQ reach sub-package members', () => {
    expect(diags('package P { private import ISQ::ElectricPotentialValue; attribute v : ElectricPotentialValue; }')).toEqual([]);
  });

  it('non-ASCII quoted quantity names are present (ISQCharacteristicNumbers)', () => {
    expect(diags("package P { private import ISQ::*; attribute n : 'PécletNumberValue'; }")).toEqual([]);
  });

  it('hand-written legacy names still work', () => {
    expect(diags('package P { private import ISQ::*; attribute v : VoltageValue; attribute t : TorqueValue; }')).toEqual([]);
  });

  it('an unknown name under ISQ is still reported', () => {
    expect(msgs('package P { private import ISQ::*; attribute v : ElectricPotentialValu; }'))
      .toContain("Unknown type: 'ElectricPotentialValu' is not defined");
  });

  it('importing ISQ does not add unused library nodes to the diagram model', () => {
    const { model } = parseSysMLText('t.sysml', 'package P { private import ISQ::*; attribute m : MassValue; }');
    expect(model.nodes.length).toBeLessThan(5);
  });
});
