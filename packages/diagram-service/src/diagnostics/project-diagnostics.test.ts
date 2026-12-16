import { describe, it, expect } from 'vitest';
import { diagnoseProject, extractPackageSymbols } from './project-diagnostics.js';
import { parseSysMLText } from '../parser/sysml-text-parser.js';

const CORE = `package PayandaCore {
  private import ScalarValues::*;
  metadata def PayandaItem { attribute code : String; }
  enum def LifecycleState { enum draft; enum released; }
  part def PowerSupplyUnit { attribute outputVoltage : Real; }
  requirement def OutputVoltageReq;
  package Electrical { port def PowerPort; }
}`;

const ORNEK = `package PayandaCore_Ornek {
  private import PayandaCore::*;
  part psu : PowerSupplyUnit;
  attribute state : LifecycleState;
  port p : PowerPort;
}`;

const files = () => [
  { name: 'PayandaCore.sysml', content: CORE },
  { name: 'PayandaCore_Ornek.sysml', content: ORNEK },
];

const messages = (d: { diagnostics: { message: string }[] }) => d.diagnostics.map(x => x.message);

describe('extractPackageSymbols', () => {
  it('collects definitions under the top-level package, flattening nested packages', () => {
    const syms = extractPackageSymbols(CORE);
    expect(Object.keys(syms)).toEqual(['PayandaCore']);
    expect(syms.PayandaCore.PowerSupplyUnit.kind).toBe('PartDefinition');
    expect(syms.PayandaCore.LifecycleState.kind).toBe('EnumDefinition');
    expect(syms.PayandaCore.PayandaItem.kind).toBe('MetadataDefinition');
    expect(syms.PayandaCore.PowerPort.kind).toBe('PortDefinition');
    expect(syms.PayandaCore.Real).toBeUndefined(); // stdlib types are not re-exported
  });

  it('assigns definitions to the right package when a file has several top-level packages', () => {
    const syms = extractPackageSymbols('package A { part def X; }\npackage B { part def Y; }');
    expect(Object.keys(syms.A)).toEqual(['X']);
    expect(Object.keys(syms.B)).toEqual(['Y']);
  });

  it('returns nothing for a file without packages', () => {
    expect(Object.keys(extractPackageSymbols('part def Loose;'))).toEqual([]);
  });
});

describe('diagnoseProject', () => {
  it('resolves sibling-file imports: no unknown types, no "not a recognized" info', () => {
    const result = diagnoseProject(files());
    expect(result.map(r => r.name)).toEqual(['PayandaCore.sysml', 'PayandaCore_Ornek.sysml']);
    for (const r of result) {
      expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
      expect(messages(r).join('\n')).not.toMatch(/not a recognized standard library package/);
      expect(messages(r).join('\n')).not.toMatch(/Unknown type/);
    }
  });

  it('without the sibling file the same import is unresolved (single-file editor behavior)', () => {
    // (PayandaCore itself is a built-in library, payanda-core.test.ts; any other package name shows the rule.)
    const { diagnostics } = parseSysMLText('o.sysml', ORNEK.replaceAll('PayandaCore', 'OtherCore'));
    expect(diagnostics.map(d => d.message).join('\n')).toMatch(/not a recognized standard library package/);
    expect(diagnostics.map(d => d.message).join('\n')).toMatch(/Unknown type: 'PowerSupplyUnit'/);
  });

  it('reports a misspelled type at its 1-based position', () => {
    const broken = ORNEK.replace('part psu : PowerSupplyUnit;', 'part psu : PowerSupplyUnitt;');
    const [ornek] = diagnoseProject(
      [{ name: 'PayandaCore.sysml', content: CORE }, { name: 'PayandaCore_Ornek.sysml', content: broken }],
      new Set(['PayandaCore_Ornek.sysml']),
    );
    const d = ornek.diagnostics.find(x => x.message.includes("Unknown type: 'PowerSupplyUnitt'"));
    expect(d).toBeDefined();
    expect(d!.line).toBe(3);
    expect(d!.column).toBe(14);
  });

  it('cross-file: renaming a definition surfaces as unknown type in the other file', () => {
    const renamed = CORE.replace('enum def LifecycleState', 'enum def LifecycleStat');
    const result = diagnoseProject([
      { name: 'PayandaCore.sysml', content: renamed },
      { name: 'PayandaCore_Ornek.sysml', content: ORNEK },
    ]);
    const ornek = result.find(r => r.name === 'PayandaCore_Ornek.sysml')!;
    expect(messages(ornek)).toContain("Unknown type: 'LifecycleState' is not defined");
  });

  it('resolves a fully qualified reference to a sibling package without an import', () => {
    const q = 'package Q { attribute s : PayandaCore::LifecycleState; }';
    const [r] = diagnoseProject([{ name: 'c.sysml', content: CORE }, { name: 'q.sysml', content: q }], new Set(['q.sysml']));
    expect(messages(r).join('\n')).not.toMatch(/Unknown type/);
  });

  it('a file does not resolve against its own package via the external table', () => {
    // Only siblings feed the table; a lone file keeps its single-file diagnostics.
    const [r] = diagnoseProject([{ name: 'o.sysml', content: ORNEK.replaceAll('PayandaCore', 'OtherCore') }]);
    expect(messages(r).join('\n')).toMatch(/not a recognized standard library package/);
  });

  it('stdlib wins over a sibling package with the same name', () => {
    const fake = 'package ScalarValues { part def Real; }';
    const user = 'package U { private import ScalarValues::*; attribute x : Real; }';
    const [r] = diagnoseProject([{ name: 'f.sysml', content: fake }, { name: 'u.sysml', content: user }], new Set(['u.sysml']));
    expect(r.diagnostics.filter(d => d.severity !== 'info')).toEqual([]);
  });

  it('prototype-like names in user packages are harmless', () => {
    const evil = 'package constructor { part def __proto__; part def toString; }';
    const user = 'package U { private import constructor::*; part a : toString; part b : hasOwnProperty; }';
    const [r] = diagnoseProject([{ name: 'e.sysml', content: evil }, { name: 'u.sysml', content: user }], new Set(['u.sysml']));
    expect(messages(r)).toContain("Unknown type: 'hasOwnProperty' is not defined");
    expect(messages(r).join('\n')).not.toMatch(/'toString'/);
  });

  it('honors the target filter', () => {
    const result = diagnoseProject(files(), new Set(['PayandaCore.sysml']));
    expect(result.map(r => r.name)).toEqual(['PayandaCore.sysml']);
  });
});
