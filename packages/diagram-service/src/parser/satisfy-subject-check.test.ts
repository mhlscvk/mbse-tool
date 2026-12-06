/**
 * `satisfy R by X` where X is R's own subject (claude_md_files/
 * systemodel-acik-isler-teslim-raporu.md §5): the inherited subject shadows
 * the package-level element, so the satisfy binds the subject to itself.
 */
import { describe, it, expect } from 'vitest';
import { parseSysMLText } from './sysml-text-parser.js';

const satisfyWarnings = (src: string) =>
  parseSysMLText('t.sysml', src).diagnostics.filter(d => d.message.includes("requirement's own subject"));

const model = (opts: { subject?: string; by?: string; satisfyKeyword?: string } = {}) => [
  'package SensorPodModel {',
  '  private import ISQ::*;',
  '  part def PowerSupplyUnit;',
  '  part def SensorPod { part psu : PowerSupplyUnit; }',
  '  requirement def MassReq {',
  `    subject ${opts.subject ?? 'pod'} : SensorPod;`,
  '  }',
  '  requirement totalMass : MassReq;',
  '  part pod : SensorPod;',
  `  ${opts.satisfyKeyword ?? 'satisfy'} totalMass by ${opts.by ?? 'pod'};`,
  '}',
  '',
].join('\n');

describe('satisfy … by <the requirement\'s own subject>', () => {
  it('warns on the SensorPod case: subject `pod` inherited from the requirement def', () => {
    const [w, ...rest] = satisfyWarnings(model());
    expect(rest).toHaveLength(0);
    expect(w).toMatchObject({ severity: 'warning', line: 10, column: 24, endLine: 10, endColumn: 27 });
    expect(w.message).toBe("'pod' in 'satisfy totalMass by pod' resolves to the requirement's own subject 'pod', "
      + 'not to an element of the enclosing package: the satisfy binds the subject to itself. '
      + "Rename the subject, or use a qualified name such as 'Package::pod'.");
  });

  it('warns with the `satisfy requirement R by X` form', () => {
    expect(satisfyWarnings(model({ satisfyKeyword: 'satisfy requirement' }))).toHaveLength(1);
  });

  // Pilot 0.63.1: with `subject pod : SensorPod` and a package-level `part pod : OtherPod`,
  // `satisfy R by pod.psu` resolves to SensorPod::psu, i.e. through the subject.
  it('warns on a chain whose first name is the subject', () => {
    const [w] = satisfyWarnings(model({ by: 'pod.psu' }));
    expect(w?.message).toContain("'satisfy totalMass by pod.psu'");
    expect(w).toMatchObject({ column: 24, endColumn: 27 });
  });

  it('is silent for a qualified name', () => {
    expect(satisfyWarnings(model({ by: 'SensorPodModel::pod' }))).toHaveLength(0);
  });

  it('is silent when the subject has another name', () => {
    expect(satisfyWarnings(model({ subject: 'target' }))).toHaveLength(0);
    expect(satisfyWarnings(model({ subject: 'target', by: 'pod.psu' }))).toHaveLength(0);
  });

  it('finds a subject declared on the requirement usage itself', () => {
    const src = [
      'package P {',
      '  part def Pod;',
      '  requirement totalMass { subject pod : Pod; }',
      '  part pod : Pod;',
      '  satisfy totalMass by pod;',
      '}',
    ].join('\n');
    expect(satisfyWarnings(src)).toHaveLength(1);
  });

  it('follows specialization of requirement defs', () => {
    const src = [
      'package P {',
      '  part def Pod;',
      '  requirement def Base { subject pod : Pod; }',
      '  requirement def Derived :> Base { }',
      '  requirement r : Derived;',
      '  part pod : Pod;',
      '  satisfy r by pod;',
      '}',
    ].join('\n');
    expect(satisfyWarnings(src)).toHaveLength(1);
  });

  it('ignores a subject in a nested block', () => {
    const src = [
      'package P {',
      '  part def Pod;',
      '  requirement def R {',
      '    subject s : Pod;',
      '    requirement inner { subject pod : Pod; }',
      '  }',
      '  requirement r : R;',
      '  part pod : Pod;',
      '  satisfy r by pod;',
      '}',
    ].join('\n');
    expect(satisfyWarnings(src)).toHaveLength(0);
  });

  it('is silent when same-named requirements have different subjects', () => {
    const src = [
      'package A { part def Pod; requirement r { subject pod : Pod; } }',
      'package B { part def Pod; requirement r { subject target : Pod; } part pod : Pod; satisfy r by pod; }',
    ].join('\n');
    expect(satisfyWarnings(src)).toHaveLength(0);
  });

  it('handles quoted names', () => {
    const src = [
      'package P {',
      '  part def Pod;',
      "  requirement 'total mass' { subject 'the pod' : Pod; }",
      "  part 'the pod' : Pod;",
      "  satisfy 'total mass' by 'the pod';",
      '}',
    ].join('\n');
    const [w] = satisfyWarnings(src);
    expect(w?.message).toContain("'the pod' in 'satisfy total mass by the pod'");
    expect(w).toMatchObject({ line: 5, column: 27, endColumn: 36 });
  });

  it('ignores satisfy in comments and requirements without a subject', () => {
    const src = [
      'package P {',
      '  part def Pod;',
      '  requirement def R { subject pod : Pod; }',
      '  requirement r : R;',
      '  requirement plain;',
      '  part pod : Pod;',
      '  // satisfy r by pod;',
      '  /* satisfy r by pod; */',
      '  satisfy plain by pod;',
      '}',
    ].join('\n');
    expect(satisfyWarnings(src)).toHaveLength(0);
  });
});
