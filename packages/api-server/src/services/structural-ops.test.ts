import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../db.js', () => ({ prisma: { user: { findUnique: vi.fn() } } }));
vi.mock('./diagnostics-ops.js', () => ({ loadProjectFiles: vi.fn() }));
vi.mock('../extensions/payanda/numbers.js', () => ({ issuePartNumber: vi.fn() }));
vi.mock('./write-gate.js', () => ({ checkWrites: vi.fn() }));
vi.mock('./file-ops.js', () => ({ updateFilesContent: vi.fn(), assertContentSize: vi.fn() }));

import { prisma } from '../db.js';
import { loadProjectFiles } from './diagnostics-ops.js';
import { issuePartNumber } from '../extensions/payanda/numbers.js';
import { checkWrites } from './write-gate.js';
import { updateFilesContent } from './file-ops.js';
import {
  planAddPart, planMovePart, planAllocateFunction, planMarkPayandaItem, runPlan, type Plan,
} from './structural-ops.js';

const mockFiles = loadProjectFiles as ReturnType<typeof vi.fn>;
const mockIssue = issuePartNumber as ReturnType<typeof vi.fn>;
const mockGate = checkWrites as ReturnType<typeof vi.fn>;
const mockSave = updateFilesContent as ReturnType<typeof vi.fn>;

const OK_GATE = { ok: true, checked: true, pilot: 'ok', introducedCount: 0, introduced: [] };

let files: { id: string; name: string; content: string }[];
function project(...contents: [string, string][]) {
  files = contents.map(([name, content], i) => ({ id: `f${i + 1}`, name, content }));
}

/** Runs a plan through the (mocked) gate and returns the new contents by file name. */
async function apply(plan: Plan): Promise<Record<string, string>> {
  const out = await runPlan('p1', 'u1', plan, 'test');
  expect(out.saved).toBe(true);
  const changes = mockSave.mock.calls.at(-1)![1] as { fileId: string; content: string }[];
  return Object.fromEntries(changes.map(c => [files.find(f => f.id === c.fileId)!.name, c.content]));
}

beforeEach(() => {
  vi.clearAllMocks();
  mockFiles.mockImplementation(async () => files);
  (prisma as any).user.findUnique.mockResolvedValue({ email: 'agent@example.com' });
  mockIssue.mockResolvedValue({ status: 'ok', partNumber: 'PYD-123456' });
  mockGate.mockResolvedValue(OK_GATE);
  mockSave.mockResolvedValue('commit-1');
});

const DEVICE = [
  'package Device {',
  '  private import PayandaCore::*;',
  '  part def Mcu;',
  '  part def Board :> ElektronikKart {',
  '    @PayandaItem { partNumber = "PYD-265817"; revision = "A"; lifecycle = LifecycleState::draft; }',
  '    part mcu : Mcu;',
  '  }',
  '  part def Enclosure {',
  '    part cover : Mcu;',
  '  }',
  '  action def ShowNumber;',
  '  part def Cihaz {',
  '    part board : Board;',
  '    part enclosure : Enclosure;',
  '  }',
  '}',
].join('\n');

describe('add_part', () => {
  it('adds a usage of an existing part def after the last part usage', async () => {
    project(['Device.sysml', DEVICE]);
    const plan = await planAddPart('p1', 'u1', { parent: 'Cihaz', usage: 'spare', multiplicity: 2, type: 'Board' });
    const out = await apply(plan);
    expect(out['Device.sysml']).toContain('    part enclosure : Enclosure;\n    part spare[2] : Board;\n  }');
    expect(mockIssue).not.toHaveBeenCalled();
    expect(plan.summary[0]).toContain('part spare[2] : Board;');
  });

  it('creates a new part def with discipline and a reserved part number', async () => {
    project(['Device.sysml', DEVICE]);
    const plan = await planAddPart('p1', 'u1', { parent: 'Cihaz', usage: 'housing', newType: { name: 'Housing', discipline: 'mechanical' } });
    expect(plan.partNumber).toBe('PYD-123456');
    expect(mockIssue).toHaveBeenCalledWith('agent@example.com');
    const out = (await apply(plan))['Device.sysml'];
    expect(out).toContain('    part housing : Housing;\n  }');
    expect(out).toContain([
      '  }',
      '',
      '  part def Housing :> MekanikParca {',
      '    @PayandaItem { partNumber = "PYD-123456"; revision = "A"; lifecycle = LifecycleState::draft; }',
      '  }',
      '}',
    ].join('\n'));
    // The import is already there: not added twice.
    expect(out.match(/import PayandaCore/g)).toHaveLength(1);
  });

  it('adds the PayandaCore import when the package lacks it', async () => {
    project(['A.sysml', 'package A {\n    private import SI::*;\n    part def Top {\n    }\n}\n']);
    const out = (await apply(await planAddPart('p1', 'u1', { parent: 'Top', usage: 'x', newType: { name: 'X' } })))['A.sysml'];
    expect(out).toBe([
      'package A {',
      '    private import SI::*;',
      '    private import PayandaCore::*;',
      '    part def Top {',
      '        part x : X;',
      '    }',
      '',
      '    part def X {',
      '        @PayandaItem { partNumber = "PYD-123456"; revision = "A"; lifecycle = LifecycleState::draft; }',
      '    }',
      '}',
      '',
    ].join('\n'));
  });

  it('keeps CRLF line endings', async () => {
    project(['A.sysml', 'package A {\r\n  part def T;\r\n  part def Top {\r\n    part a : T;\r\n  }\r\n}\r\n']);
    const out = (await apply(await planAddPart('p1', 'u1', { parent: 'Top', usage: 'b', type: 'T' })))['A.sysml'];
    expect(out).toBe('package A {\r\n  part def T;\r\n  part def Top {\r\n    part a : T;\r\n    part b : T;\r\n  }\r\n}\r\n');
  });

  it('writes a qualified type when the type is in another package', async () => {
    project(['A.sysml', 'package A {\n  part def Top {\n  }\n}\n'], ['B.sysml', 'package B {\n  part def Gear;\n}\n']);
    const out = (await apply(await planAddPart('p1', 'u1', { parent: 'Top', usage: 'g', type: 'Gear' })))['A.sysml'];
    expect(out).toContain('    part g : B::Gear;');
  });

  it('refuses a missing parent with similar names, and an ambiguous one with candidates', async () => {
    project(['A.sysml', 'package A {\n  part def Engine {}\n}\n'], ['B.sysml', 'package B {\n  part def Engine {}\n}\n']);
    await expect(planAddPart('p1', 'u1', { parent: 'Engin', usage: 'x', type: 'Engine' })).rejects.toThrow(/No part def named "Engin".*Similar names: Engine/);
    await expect(planAddPart('p1', 'u1', { parent: 'Engine', usage: 'x', type: 'A::Engine' })).rejects.toThrow(/A::Engine in A.sysml, B::Engine in B.sysml/);
    expect(mockIssue).not.toHaveBeenCalled();
  });

  it('refuses a usage name that exists and a new type name that is taken, before reserving a number', async () => {
    project(['Device.sysml', DEVICE]);
    await expect(planAddPart('p1', 'u1', { parent: 'Cihaz', usage: 'board', type: 'Board' })).rejects.toThrow(/already has a feature named 'board'/);
    await expect(planAddPart('p1', 'u1', { parent: 'Cihaz', usage: 'b2', newType: { name: 'Board' } })).rejects.toThrow(/already defined.*pass it as type/);
    await expect(planAddPart('p1', 'u1', { parent: 'Cihaz', usage: 'b2' })).rejects.toThrow(/either type .* or newType/);
    expect(mockIssue).not.toHaveBeenCalled();
  });

  it('refuses when Payanda cannot give a number, and takes a given one instead', async () => {
    project(['Device.sysml', DEVICE]);
    mockIssue.mockResolvedValueOnce({ status: 'unavailable', message: 'timeout' });
    await expect(planAddPart('p1', 'u1', { parent: 'Cihaz', usage: 'h', newType: { name: 'H' } })).rejects.toThrow(/next_part_number/);
    const plan = await planAddPart('p1', 'u1', { parent: 'Cihaz', usage: 'h', newType: { name: 'H', partNumber: 'PYD-777777' } });
    expect(plan.partNumber).toBe('PYD-777777');
    await expect(planAddPart('p1', 'u1', { parent: 'Cihaz', usage: 'h', newType: { name: 'H', partNumber: 'bad number' } })).rejects.toThrow(/is not a part number/);
  });
});

describe('move_part', () => {
  it('moves the statement and removes its line', async () => {
    project(['Device.sysml', DEVICE]);
    const out = (await apply(await planMovePart('p1', { from: 'Enclosure', usage: 'cover', to: 'Board' })))['Device.sysml'];
    expect(out).toContain('  part def Enclosure {\n  }');
    expect(out).toContain('    part mcu : Mcu;\n    part cover : Mcu;\n  }');
  });

  it('keeps the comments around the moved statement and in the new parent', async () => {
    project(['A.sysml', 'package A {\n  part def G;\n  part def Old {\n    part g : G; // why\n  }\n  part def New {\n    // later\n  }\n}\n']);
    expect((await apply(await planMovePart('p1', { from: 'Old', usage: 'g', to: 'New' })))['A.sysml'])
      .toBe('package A {\n  part def G;\n  part def Old {\n     // why\n  }\n  part def New {\n    // later\n    part g : G;\n  }\n}\n');
  });

  it('moves across files and qualifies the type', async () => {
    project(['A.sysml', 'package A {\n  part def Gear;\n  part def Old {\n    part g : Gear {\n      attribute n = 3;\n    }\n  }\n}\n'],
      ['B.sysml', 'package B {\n\tpart def New {\n\t}\n}\n']);
    const plan = await planMovePart('p1', { from: 'Old', usage: 'g', to: 'New' });
    const out = await apply(plan);
    expect(out['A.sysml']).toBe('package A {\n  part def Gear;\n  part def Old {\n  }\n}\n');
    expect(out['B.sysml']).toBe('package B {\n\tpart def New {\n\t\tpart g : A::Gear {\n\t\t  attribute n = 3;\n\t\t}\n\t}\n}\n');
    expect(plan.primaryFileId).toBe('f2');
  });

  it('refuses when other statements of the old parent refer to the usage', async () => {
    project(['A.sysml', 'package A {\n  part def T;\n  part def Old {\n    part g : T;\n    part h : T;\n    connect g to h;\n  }\n  part def New {}\n}\n']);
    await expect(planMovePart('p1', { from: 'Old', usage: 'g', to: 'New' })).rejects.toThrow(/"connect g to h;"/);
    await expect(planMovePart('p1', { from: 'Old', usage: 'x', to: 'New' })).rejects.toThrow(/no part usage 'x'. Its part usages: g, h/);
  });
});

describe('allocate_function', () => {
  it('adds perform and allocate together when there are no allocations', async () => {
    project(['Device.sysml', DEVICE]);
    const plan = await planAllocateFunction('p1', { context: 'Cihaz', function: 'ShowNumber', to: 'board.mcu' });
    if ('already' in plan) throw new Error('unexpected');
    const out = (await apply(plan))['Device.sysml'];
    expect(out).toContain('    part enclosure : Enclosure;\n    perform action showNumber : ShowNumber;\n    allocate showNumber to board.mcu;\n  }');
  });

  it('reuses an existing perform and appends after the last allocate; reports an existing allocation', async () => {
    project(['A.sysml', [
      'package A {',
      '  action def F;',
      '  part def M;',
      '  part def C {',
      '    part m : M;',
      '    part n : M;',
      '    perform action f : F;',
      '    allocate f to m;',
      '  }',
      '}',
    ].join('\n')]);
    const plan = await planAllocateFunction('p1', { context: 'C', function: 'F', to: 'n' });
    if ('already' in plan) throw new Error('unexpected');
    const out = (await apply(plan))['A.sysml'];
    expect(out).toContain('    allocate f to m;\n    allocate f to n;\n  }');
    expect(out.match(/perform action/g)).toHaveLength(1);
    expect(await planAllocateFunction('p1', { context: 'C', function: 'F', to: 'm' })).toEqual({ already: expect.stringContaining('already allocated') });
  });

  it('refuses a wrong path step with the usages that exist', async () => {
    project(['Device.sysml', DEVICE]);
    await expect(planAllocateFunction('p1', { context: 'Cihaz', function: 'ShowNumber', to: 'board.cpu' }))
      .rejects.toThrow(/In 'board' \(part def Board\) there is no part usage 'cpu'. Its part usages: mcu/);
    await expect(planAllocateFunction('p1', { context: 'Cihaz', function: 'Show', to: 'board' })).rejects.toThrow(/No action def named "Show".*ShowNumber/);
  });
});

describe('mark_payanda_item', () => {
  it('marks a part def without a body and adds the discipline', async () => {
    project(['Device.sysml', DEVICE]);
    const plan = await planMarkPayandaItem('p1', 'u1', { partDef: 'Mcu' });
    expect((await apply(plan))['Device.sysml']).toContain(
      '  part def Mcu {\n    @PayandaItem { partNumber = "PYD-123456"; revision = "A"; lifecycle = LifecycleState::draft; }\n  }\n');
    const plan2 = await planMarkPayandaItem('p1', 'u1', { partDef: 'Enclosure', discipline: 'mechanical' });
    expect((await apply(plan2))['Device.sysml']).toContain(
      '  part def Enclosure :> MekanikParca {\n    @PayandaItem { partNumber = "PYD-123456"; revision = "A"; lifecycle = LifecycleState::draft; }\n    part cover : Mcu;\n  }');
  });

  it('appends the discipline to a specialization list, and imports PayandaCore', async () => {
    project(['A.sysml', 'package A {\n  part def Base;\n  part def X :> Base { }\n}\n']);
    const out = (await apply(await planMarkPayandaItem('p1', 'u1', { partDef: 'X', discipline: 'software' })))['A.sysml'];
    expect(out).toBe([
      'package A {',
      '  private import PayandaCore::*;',
      '  part def Base;',
      '  part def X :> Base, YazilimBileseni {',
      '    @PayandaItem { partNumber = "PYD-123456"; revision = "A"; lifecycle = LifecycleState::draft; }',
      '  }',
      '}',
      '',
    ].join('\n'));
  });

  it('keeps the comments of a body that has nothing else', async () => {
    const mark = '@PayandaItem { partNumber = "PYD-123456"; revision = "A"; lifecycle = LifecycleState::draft; }';
    const body = async (text: string) => {
      project(['A.sysml', `package A {\n  private import PayandaCore::*;\n  part def X {${text}}\n}\n`]);
      const out = (await apply(await planMarkPayandaItem('p1', 'u1', { partDef: 'X' })))['A.sysml'];
      return out.slice(out.indexOf('part def X {') + 12, out.lastIndexOf('}\n}'));
    };
    expect(await body('\n    // note\n  ')).toBe(`\n    ${mark}\n    // note\n  `);
    expect(await body(' // note\n  ')).toBe(` // note\n    ${mark}\n  `);
    expect(await body(' /* note */ ')).toBe(`\n    ${mark}\n     /* note */ `);
    expect(await body(' /* a\n  b */\n  ')).toBe(`\n    ${mark}\n     /* a\n  b */\n  `);
  });

  it('refuses an already marked part def and a second discipline, without reserving a number', async () => {
    project(['Device.sysml', DEVICE]);
    await expect(planMarkPayandaItem('p1', 'u1', { partDef: 'Board' })).rejects.toThrow(/already a Payanda part/);
    project(['A.sysml', 'package A {\n  private import PayandaCore::*;\n  part def X :> MekanikParca {}\n}\n']);
    await expect(planMarkPayandaItem('p1', 'u1', { partDef: 'X', discipline: 'electronic' })).rejects.toThrow(/already specializes MekanikParca/);
    expect(mockIssue).not.toHaveBeenCalled();
  });
});

describe('runPlan', () => {
  it('checks all changed files with the primary first and saves nothing when the gate refuses', async () => {
    project(['A.sysml', 'package A {\n  part def Gear;\n  part def Old {\n    part g : Gear;\n  }\n}\n'], ['B.sysml', 'package B {\n  part def New {}\n}\n']);
    mockGate.mockResolvedValueOnce({ ...OK_GATE, ok: false, introducedCount: 1 });
    const out = await runPlan('p1', 'u1', await planMovePart('p1', { from: 'Old', usage: 'g', to: 'New' }), 'n');
    expect(out.saved).toBe(false);
    expect(mockGate.mock.calls[0][1].map((c: any) => c.fileName)).toEqual(['B.sysml', 'A.sysml']);
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('saves both files in one call and returns the commit', async () => {
    project(['A.sysml', 'package A {\n  part def Gear;\n  part def Old {\n    part g : Gear;\n  }\n}\n'], ['B.sysml', 'package B {\n  part def New {}\n}\n']);
    const out = await runPlan('p1', 'u1', await planMovePart('p1', { from: 'Old', usage: 'g', to: 'New' }), 'note');
    expect(out).toMatchObject({ saved: true, commitId: 'commit-1' });
    expect(mockSave).toHaveBeenCalledTimes(1);
    const changes = mockSave.mock.calls[0][1];
    expect(changes.map((c: any) => c.expected)).toEqual([files[1].content, files[0].content]);
    expect(mockSave.mock.calls[0].slice(2)).toEqual(['u1', 'mcp', 'note']);
  });
});
