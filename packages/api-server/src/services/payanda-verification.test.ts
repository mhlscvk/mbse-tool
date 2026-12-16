/**
 * Payanda write-back, kind `verification` (services/payanda-verification.ts): test cases written from
 * system2product's Koştur page. The text helpers are pure; the request check goes through checkRequest.
 */
import { describe, it, expect } from 'vitest';
import { checkRequest, WritebackError } from './payanda-writeback.js';
import {
  checkVerification, readManagedDef, renderDef, verificationReplacements, VerificationRefused, type VerificationEdit,
} from './payanda-verification.js';

const MODEL = [
  'package PanModel {',
  '    part def PanUnit {',
  '        @PayandaItem { partNumber = "PYD-PAN-0001"; revision = "A"; lifecycle = LifecycleState::draft; }',
  '        attribute slewTime90 : DurationValue;',
  '    }',
  '    requirement slewTime : SlewTimeReq;',
  '    verification def <\'PAN-VC-002\'> DonusSuresiDogrulama {',
  '        doc /* Tesis FMU\'su + Renode SIL ile 90° adım yanıtı. */',
  '        subject target : PanUnit;',
  '        objective { verify slewTime; }',
  '    }',
  '    verification donusSuresi : DonusSuresiDogrulama {',
  '        @Evidence { result = EvidenceResult::passed; }',
  '    }',
  '    verification ikinci : DonusSuresiDogrulama;',
  '}',
  '',
].join('\n');

const at = (needle: string, end: string) => {
  const s = MODEL.indexOf(needle);
  return { start: s, end: MODEL.indexOf(end, s) + end.length };
};
const DEF = { file: 'Pan.sysml', type: 'VerificationCaseDefinition', ...at("verification def <'PAN-VC-002'>", '}\n    }') };
const PART = { file: 'Pan.sysml', type: 'PartDefinition', ...at('part def PanUnit', '}\n    }') };
const files = [{ name: 'Pan.sysml', content: MODEL }];

const apply = (content: string, reps: { start: number; end: number; text: string }[]) =>
  [...reps].sort((a, b) => b.start - a.start).reduce((c, r) => c.slice(0, r.start) + r.text + c.slice(r.end), content);

const edit = (o: Partial<VerificationEdit> = {}): VerificationEdit => ({
  shortName: 'PAN-VC-002', name: 'DonusSuresiDogrulama', doc: 'Senaryo: 2 kg yük, 90° dönüş.',
  verifies: ['slewTime'], criteria: [{ feature: 'slewTime90', op: '<=', value: '0.9 [s]' }], ...o,
});

describe('checkVerification', () => {
  const fail = (msg: string): never => { throw new Error(msg); };
  it('accepts a test case and trims its doc', () => {
    expect(checkVerification({ shortName: 'PAN-VC-011', name: 'Yeni', doc: '  a\r\nb ', verifies: ['x'], criteria: [] }, 'e', fail))
      .toEqual({ shortName: 'PAN-VC-011', name: 'Yeni', doc: 'a\nb', verifies: ['x'], criteria: [] });
  });
  it.each([
    [{ shortName: 'pan-vc-1' }, 'shortName'],
    [{ name: 'kucuk' }, 'capital'],
    [{ doc: 'a */ b' }, '*/'],
    [{ verifies: [] }, 'verifies'],
    [{ verifies: ['a', 'a'] }, 'twice'],
    [{ verifies: ['a b'] }, 'usage names'],
    [{ criteria: [{ feature: 'x', op: '!=', value: '1' }] }, 'op'],
    [{ criteria: [{ feature: 'x', op: '<', value: '1 kg' }] }, 'value'],
    [{ criteria: [{ feature: 'x.y', op: '<', value: '1' }] }, 'feature'],
  ])('refuses %j', (bad, msg) => {
    const base = { shortName: 'PAN-VC-011', name: 'Yeni', verifies: ['x'], criteria: [] };
    expect(() => checkVerification({ ...base, ...bad }, 'e', fail)).toThrow(msg);
  });
  it('is its own edit kind in a request', () => {
    const e = '7aa0c1e2-0000-5000-8000-000000000001';
    const req = checkRequest({ baseCommit: null, message: 'm', edits: [{ element: e, verification: { shortName: 'A-1', name: 'A', verifies: ['r'] } }] });
    expect(req.edits[0].kind).toBe('verification');
    expect(() => checkRequest({ baseCommit: null, message: 'm', edits: [{ element: e, verification: { shortName: 'A-1', name: 'A', verifies: ['r'] }, attributes: {} }] }))
      .toThrow(WritebackError);
  });
});

describe('readManagedDef', () => {
  it('reads a def in the managed shape', () => {
    expect(readManagedDef(MODEL.slice(DEF.start, DEF.end)))
      .toEqual({ shortName: 'PAN-VC-002', name: 'DonusSuresiDogrulama', subjectParam: 'target', subjectType: 'PanUnit' });
  });
  it('reads back what it writes', () => {
    const t = renderDef(edit({ criteria: [{ feature: 'a', op: '>=', value: '-0.5' }, { feature: 'b', op: '==', value: '3 [mm]' }] }), 'target', 'PanUnit', '    ', '\n');
    expect(readManagedDef(t)).toMatchObject({ shortName: 'PAN-VC-002', subjectType: 'PanUnit' });
  });
  it.each([
    ["verification def <'X-1'> A { subject t : P; action a; }", 'body'],
    ["verification def <'X-1'> A { subject t : P; objective { verify r; doc /* x */ } }", 'objective'],
    ["verification def <'X-1'> A { subject t : P; objective { require constraint { t.a < 1 and t.b > 2 } } }", 'simple'],
    ["verification def <'X-1'> A { objective { verify r; } }", 'subject'],
    ["verification def A { subject t : P; }", 'short name'],
    ["verification def <'X-1'> A { subject t : P; // yorum\n }", 'body'],
  ])('refuses %s', (text, msg) => {
    expect(readManagedDef(text)).toContain(msg);
  });
});

describe('verificationReplacements', () => {
  it('rewrites an existing test case in place and leaves the rest of the file', () => {
    const out = apply(MODEL, verificationReplacements(edit(), DEF, files));
    expect(out).toContain([
      "    verification def <'PAN-VC-002'> DonusSuresiDogrulama {",
      '        doc /* Senaryo: 2 kg yük, 90° dönüş. */',
      '        subject target : PanUnit;',
      '        objective {',
      '            verify slewTime;',
      '            require constraint { target.slewTime90 <= 0.9 [s] }',
      '        }',
      '    }',
      '    verification donusSuresi : DonusSuresiDogrulama {',
    ].join('\n'));
    expect(out.startsWith(MODEL.slice(0, DEF.start))).toBe(true);
    expect(out.endsWith(MODEL.slice(DEF.end))).toBe(true);
    // the same edit again changes nothing
    const again = MODEL.slice(0, DEF.start) + out.slice(DEF.start);
    const loc = { ...DEF, end: again.indexOf('}\n    }', DEF.start + 200) + 7 };
    expect(verificationReplacements(edit(), loc, [{ name: 'Pan.sysml', content: again }])).toEqual([]);
  });

  it('renames the def and its usages', () => {
    const out = apply(MODEL, verificationReplacements(edit({ name: 'HizliDonus' }), DEF, files));
    expect(out).toContain("verification def <'PAN-VC-002'> HizliDonus {");
    expect(out).toContain('verification donusSuresi : HizliDonus {');
    expect(out).toContain('verification ikinci : HizliDonus;');
    expect(out).not.toContain('DonusSuresiDogrulama');
  });

  it('refuses a name already used and a different short name', () => {
    expect(() => verificationReplacements(edit({ name: 'PanUnit' }), DEF, files)).toThrow(VerificationRefused);
    expect(() => verificationReplacements(edit({ shortName: 'PAN-VC-009' }), DEF, files)).toThrow('not PAN-VC-009');
  });

  it('creates a test case after the last verification usage', () => {
    const v = edit({ shortName: 'PAN-VC-011', name: 'HizliDonus', doc: 'iki\nsatır' });
    const out = apply(MODEL, verificationReplacements(v, PART, files));
    expect(out).toContain([
      '    verification ikinci : DonusSuresiDogrulama;',
      '',
      "    verification def <'PAN-VC-011'> HizliDonus {",
      '        doc /* iki',
      '           satır */',
      '        subject target : PanUnit;',
      '        objective {',
      '            verify slewTime;',
      '            require constraint { target.slewTime90 <= 0.9 [s] }',
      '        }',
      '    }',
      '    verification hizliDonus : HizliDonus;',
      '}',
    ].join('\n'));
    // retried after it happened: nothing more
    expect(verificationReplacements(v, PART, [{ name: 'Pan.sysml', content: out }])).toEqual([]);
  });

  it('refuses a create whose short name or name is taken, or whose element is not a @PayandaItem part def', () => {
    expect(() => verificationReplacements(edit({ name: 'Yeni' }), PART, files)).toThrow('already used');
    expect(() => verificationReplacements(edit({ shortName: 'PAN-VC-011', name: 'PanUnit' }), PART, files)).toThrow('already used');
    const plain = 'package P { part def X { } }';
    expect(() => verificationReplacements(edit({ shortName: 'PAN-VC-011', name: 'Yeni' }),
      { file: 'P.sysml', type: 'PartDefinition', start: 12, end: 26 }, [{ name: 'P.sysml', content: plain }])).toThrow('@PayandaItem');
  });
});
