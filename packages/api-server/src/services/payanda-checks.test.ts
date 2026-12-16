import { describe, it, expect } from 'vitest';
import { blankComments, payandaChecks, payandaChecksApply, PAYANDA_SOURCE } from './payanda-checks.js';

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
    expect(msgs[0]).toMatch(/"PYD-BUT-0001" is used 2 times .*A\.sysml line 1/);
  });

  it('counts plain partNumber values as duplicates too', () => {
    const content = 'part btnNext { attribute partNumber : String = "PYD-BUT-0001"; }\npart btnReset { attribute partNumber : String = "PYD-BUT-0001"; }';
    const msgs = messages(payandaChecks([{ key: 'f', content }]), 'f');
    expect(msgs.filter(m => /used 2 times/.test(m))).toHaveLength(2);
    expect(msgs.find(m => /used 2 times/.test(m))).toMatch(/also line 2/);
  });

  it('skips a file that declares PayandaCore itself', () => {
    const core = 'library package PayandaCore { metadata def PayandaItem { attribute partNumber : ScalarValues::String; } }';
    expect(payandaChecks([{ key: 'core', content: core }]).has('core')).toBe(false);
  });
});
