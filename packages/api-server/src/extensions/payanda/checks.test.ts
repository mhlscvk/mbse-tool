import { describe, it, expect } from 'vitest';
import {
  payandaChecks, payandaChecksApply, payandaItemChanges, newPartNumbers, PAYANDA_SOURCE,
} from './checks.js';
import { blankComments } from '../../lib/sysml-text.js';

const messages = (m: Map<string, { message: string }[]>, key: string) => (m.get(key) ?? []).map(d => d.message);

describe('payandaChecksApply', () => {
  it('applies to linked projects and to files that use @PayandaItem', () => {
    expect(payandaChecksApply(true, ['package P;'])).toBe(true);
    expect(payandaChecksApply(false, ['part def A { @PayandaItem { partNumber = "X-1"; } }'])).toBe(true);
    expect(payandaChecksApply(false, ['part def A { attribute partNumber = "X"; }'])).toBe(false);
  });
});

describe('blankComments', () => {
  it('keeps offsets and newlines, leaves strings alone', () => {
    const text = 'a // x\n/* y\nz */ b "//no" \'/*q*/\'';
    const out = blankComments(text);
    expect(out).toHaveLength(text.length);
    expect(out.split('\n')).toHaveLength(3);
    expect(out).toContain('"//no"');
    expect(out).toContain("'/*q*/'");
    expect(out).not.toContain('x');
    expect(out).not.toContain('y');
  });
});

describe('payandaChecks', () => {
  it('flags a plain partNumber attribute, also on an untyped part usage (Gemini, QueueCaller)', () => {
    const content = [
      'package M {',
      '  part def ElectronicSubsystem {',
      '    attribute partNumber : String = "PYD-PCB-0002";',
      '    part topCover { attribute partNumber : String = "PYD-UST-0001"; }',
      '  }',
      '}',
    ].join('\n');
    const out = payandaChecks([{ key: 'f', content }]);
    const diags = out.get('f')!;
    expect(diags).toHaveLength(2);
    expect(diags.every(d => d.source === PAYANDA_SOURCE && d.severity === 'warning')).toBe(true);
    expect(diags[0].message).toMatch(/plain partNumber attribute/);
    expect(diags[0].message).toMatch(/next_part_number/);
    expect(diags[0]).toMatchObject({ line: 3, column: 5 });
    expect(diags[1]).toMatchObject({ line: 4, column: 21 });
  });

  it('accepts a correct @PayandaItem and ignores commented-out text', () => {
    const content = [
      'package M {',
      '  private import PayandaCore::*;',
      '  // attribute partNumber = "OLD";',
      '  part def Govde { @PayandaItem { partNumber = "QC-GVD-0001"; revision = "A"; lifecycle = LifecycleState::draft; } }',
      '  /* part def X { @PayandaItem; } */',
      '}',
    ].join('\n');
    expect(payandaChecks([{ key: 'f', content }]).get('f')).toEqual([]);
  });

  it('flags @PayandaItem without a part number and a malformed part number', () => {
    const content = [
      'part def A { @PayandaItem; }',
      'part def B { @PayandaItem { revision = "A"; } }',
      'part def C { @PayandaCore::PayandaItem { partNumber = "qc 1"; } }',
    ].join('\n');
    const msgs = messages(payandaChecks([{ key: 'f', content }]), 'f');
    expect(msgs).toHaveLength(3);
    expect(msgs.filter(m => /has no partNumber/.test(m))).toHaveLength(2);
    expect(msgs[2]).toMatch(/"qc 1" is not valid/);
  });

  it('flags duplicate part numbers across the files of the project, only in the targets', () => {
    const a = 'part def BtnNext { @PayandaItem { partNumber = "PYD-BUT-0001"; } }';
    const b = 'part def BtnReset { @PayandaItem { partNumber = "PYD-BUT-0001"; } }\npart def Other { @PayandaItem { partNumber = "PYD-OTH-0001"; } }';
    const out = payandaChecks([{ key: 'a', name: 'A.sysml', content: a }, { key: 'b', name: 'B.sysml', content: b }], ['b']);
    expect(out.has('a')).toBe(false);
    const msgs = messages(out, 'b');
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatch(/"PYD-BUT-0001" is used 2 times .*also in A\.sysml\)/);
    expect(msgs[0]).not.toMatch(/line \d/); // no line numbers: the write gate compares messages
  });

  it('counts plain partNumber values as duplicates too', () => {
    const content = 'part btnNext { attribute partNumber : String = "PYD-BUT-0001"; }\npart btnReset { attribute partNumber : String = "PYD-BUT-0001"; }';
    const msgs = messages(payandaChecks([{ key: 'f', content }]), 'f');
    expect(msgs.filter(m => /used 2 times/.test(m))).toHaveLength(2);
    expect(msgs.find(m => /used 2 times/.test(m))).toMatch(/also in this file/);
  });

  it('skips a file that declares PayandaCore itself', () => {
    const core = 'library package PayandaCore { metadata def PayandaItem { attribute partNumber : ScalarValues::String; } }';
    expect(payandaChecks([{ key: 'core', content: core }]).has('core')).toBe(false);
  });
});

const item = (pn: string, rev = 'A', life = 'draft') =>
  `@PayandaItem { partNumber = "${pn}"; revision = "${rev}"; lifecycle = LifecycleState::${life}; }`;

describe('payandaChecks: severity and structure', () => {
  it('errors in a linked project, warnings elsewhere', () => {
    const f = [{ key: 'a', content: 'part def A { @PayandaItem { revision = "A"; } }' }];
    expect(payandaChecks(f, undefined, { linked: true }).get('a')![0].severity).toBe('error');
    expect(payandaChecks(f).get('a')![0].severity).toBe('warning');
  });

  it('flags an untyped part usage in a @PayandaItem part def, not a typed or ref one', () => {
    const content = `package P {
  part def Kapak { ${item('PYD-111111')} }
  part def Cihaz {
    ${item('PYD-222222')}
    part kapak : Kapak;
    part vida[4] { attribute d = 3; }
    ref part disari;
    part :>> x;
  }
  part def Mantiksal { part serbest; }
}`;
    const msgs = messages(payandaChecks([{ key: 'a', content }], undefined, { linked: true }), 'a');
    expect(msgs.filter(m => /has no type/.test(m))).toEqual([expect.stringContaining("Part usage 'vida' in the Payanda part 'Cihaz'")]);
  });

  it('a board component used outside its board is flagged; a mechanical part in two places is not', () => {
    const content = `package P {
  private import PayandaCore::*;
  part def Mcu { ${item('PYD-300001')} }
  part def Vida :> MekanikParca { ${item('PYD-300002')} }
  part def KartTabani :> ElektronikKart { }
  part def AnaKart :> KartTabani {
    ${item('PYD-300003')}
    part mcu : Mcu;
    part vida : Vida;
  }
  part def Govde :> MekanikParca { ${item('PYD-300004')} part vida[4] : Vida; }
  part def Cihaz {
    ${item('PYD-300005')}
    part kart : AnaKart;
    part govde : Govde;
    part mcu : Mcu;
  }
}`;
    const msgs = messages(payandaChecks([{ key: 'a', content }], undefined, { linked: true }), 'a');
    const flagged = msgs.filter(m => /component of the board/.test(m));
    expect(flagged).toHaveLength(1);
    expect(flagged[0]).toMatch(/'Mcu' is a component of the board 'AnaKart', so using it in 'Cihaz'/);
  });
});

describe('payandaItemChanges', () => {
  const before = [{ key: 'a', content: `part def Kapak :> MekanikParca { ${item('PYD-QUE-0001')} }\npart def Eski { ${item('PYD-100001')} }` }];

  it('a moved part keeping its number and fields is fine; a deleted part def is fine', () => {
    const after = [{ key: 'b', content: `package Yeni {\n  part def Kapak :> MekanikParca {\n    ${item('PYD-QUE-0001')}\n  }\n}` }];
    expect(payandaItemChanges(before, after).size).toBe(0);
  });

  it('flags a changed number, revision, lifecycle and a removed mark', () => {
    const changed = [{ key: 'a', content: `part def Kapak :> MekanikParca { ${item('PYD-482913', 'B', 'released')} }\npart def Eski { }` }];
    const msgs = messages(payandaItemChanges(before, changed), 'a');
    expect(msgs).toHaveLength(4);
    expect(msgs[0]).toMatch(/keeps its number.*partNumber = "PYD-QUE-0001"/);
    expect(msgs.some(m => /revision of the Payanda part 'Kapak' changed from A to B.*MDE/.test(m))).toBe(true);
    expect(msgs.some(m => /lifecycle .* keep lifecycle = LifecycleState::draft;/.test(m))).toBe(true);
    expect(msgs.some(m => /@PayandaItem was removed from the Payanda part 'Eski'/.test(m))).toBe(true);
    expect(payandaItemChanges(before, changed).get('a')!.every(d => d.severity === 'error' && d.source === PAYANDA_SOURCE)).toBe(true);
  });
});

describe('newPartNumbers', () => {
  it('lists marked numbers that the saved project does not have, with their position', () => {
    const before = [{ key: 'a', content: `part def A { ${item('PYD-100001')} }` }];
    const after = [
      { key: 'a', content: `part def A { ${item('PYD-100001')} }` },
      { key: 'n', content: `part def B {\n  ${item('PYD-482913')}\n}\npart def C { attribute partNumber = "PYD-999999"; }` },
    ];
    expect(newPartNumbers(before, after)).toEqual([
      expect.objectContaining({ key: 'n', value: 'PYD-482913', line: 2 }),
    ]);
  });
});
