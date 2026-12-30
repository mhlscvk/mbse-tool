/**
 * The pilot's answers here are real ones, recorded: RECORD_PILOT=http://127.0.0.1:<port> npx vitest run
 * src/services/structural-changes.test.ts writes fixtures/pilot-answers.json again (needed when a model below changes).
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../db.js', () => ({ prisma: { project: { findUnique: vi.fn(async () => null) }, sysmlCommit: { findUnique: async () => null } } }));
vi.mock('./diagnostics-ops.js', async (original) => ({ ...(await original() as object), loadProjectFiles: vi.fn(), writeDiagnosticsSummary: vi.fn(async () => '') }));
vi.mock('./engineering-view.js', () => ({ savedViewFor: vi.fn(async () => null) }));
vi.mock('./write-gate.js', async (original) => ({ ...(await original() as object), checkWrites: vi.fn() }));
vi.mock('./project-ref.js', () => ({ resolveProjectRef: async (id: string) => id }));
vi.mock('./file-ops.js', () => ({ assertOwnedPersonalProject: vi.fn(async () => undefined), updateFilesContent: vi.fn(async () => 'commit-1'), assertContentSize: vi.fn() }));

import { prisma } from '../db.js';
import { loadProjectFiles } from './diagnostics-ops.js';
import { checkWrites } from './write-gate.js';
import { updateFilesContent } from './file-ops.js';
import { registerTools } from '../mcp/tools.js';
import { runPlan, type Plan } from './structural-ops.js';
import { planAddVerificationCase, planRemovePart, planRenameElement, planSetLevel } from './structural-changes.js';

const FIXTURE = new URL('./fixtures/pilot-answers.json', import.meta.url);
const record = process.env.RECORD_PILOT;
const answers: Record<string, unknown> = !record && existsSync(FIXTURE) ? JSON.parse(readFileSync(FIXTURE, 'utf-8')) : {};
const realFetch = globalThis.fetch;
let down = false;
if (record) vi.setConfig({ testTimeout: 60_000 });

/** Only what is about the project's own files (`f1`, `f2` …): the shared library's part is large and not read. */
function trim(body: any): unknown {
  const own = (f?: string) => !!f && /^f\d+$/.test(f);
  if (body.references) {
    return { ...body, elements: body.elements.filter((e: any) => own(e.file)), references: body.references.filter((r: any) => own(r.file)) };
  }
  const lists = ['partDefinitions', 'requirements', 'requirementDefinitions', 'actionDefinitions', 'actions', 'relations', 'verifications'];
  return {
    ...Object.fromEntries(lists.map(k => [k, body[k].filter((e: any) => own(e.loc?.file))])),
    pilotVersion: body.pilotVersion, status: body.status, files: body.files, issues: body.issues,
  };
}

vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
  if (down) throw new Error('ECONNREFUSED');
  const sent = JSON.parse(init.body);
  const own = sent.files.filter((f: { name: string }) => /^f\d+$/.test(f.name));
  const key = `${sent.references ? 'references' : 'view'}:${createHash('sha256').update(JSON.stringify(own)).digest('hex').slice(0, 16)}`;
  if (record && !answers[key]) {
    const res = await realFetch(`${record}/parse`, { method: 'POST', body: init.body, headers: { 'content-type': 'application/json', 'x-internal-token': 'gecici-duman-testi' } });
    if (!res.ok) throw new Error(`pilot ${res.status}`);
    answers[key] = trim(await res.json());
  }
  if (!answers[key]) throw new Error(`no recorded pilot answer for ${key}`);
  return new Response(JSON.stringify(answers[key]));
}));
afterAll(() => { if (record) writeFileSync(FIXTURE, `{\n${Object.keys(answers).sort().map(k => `${JSON.stringify(k)}: ${JSON.stringify(answers[k])}`).join(',\n')}\n}\n`); });

let files: { id: string; name: string; content: string }[];
function project(...contents: [string, string][]) {
  files = contents.map(([name, content], i) => ({ id: `f${i + 1}`, name, content }));
}
async function apply(plan: Plan | { already: string }): Promise<Record<string, string>> {
  if ('already' in plan) throw new Error(plan.already);
  const out = await runPlan('p1', 'u1', plan, 'test');
  expect(out.saved).toBe(true);
  const changes = vi.mocked(updateFilesContent).mock.calls.at(-1)![1] as unknown as { fileId: string; content: string }[];
  return Object.fromEntries(changes.map(c => [files.find(f => f.id === c.fileId)!.name, c.content]));
}

beforeEach(() => {
  vi.mocked(updateFilesContent).mockClear();
  vi.mocked(loadProjectFiles).mockImplementation(async () => files as never);
  vi.mocked(checkWrites).mockResolvedValue({ ok: true, checked: true, pilot: 'ok', introducedCount: 0, introduced: [], preexistingCount: 0 } as never);
  down = false;
});

const item = (pn: string, revision = 'A', lifecycle = 'draft') =>
  `@PayandaItem { partNumber = "${pn}"; revision = "${revision}"; lifecycle = LifecycleState::${lifecycle}; }`;

const LIB = [
  '// Cover in a comment',
  'package Lib {',
  '  private import PayandaCore::*;',
  "  part def <'C1'> Cover {",
  `    ${item('PYD-100001')}`,
  '    attribute mass : ScalarValues::Real; port p : Pt;',
  '  }',
  '  port def Pt;',
  "  part def 'Big Box' { part cover : Cover; }",
  '}',
].join('\r\n');
const TOP = [
  'package Top {',
  '  private import Lib::*;',
  '  private import Lib::Cover;',
  '  doc /* Cover text */',
  '  part def Lid :> Cover { attribute :>> mass; attribute note = "Cover"; }',
  "  part def Box { part c : Cover; part d : C1; part k : Lid; part b : Lib::'Big Box'; attribute m = c.mass + k.mass; connect c.p to d.p; }",
  "  requirement def R; requirement <'R-1'> r : R;",
  '  part box : Box { satisfy r by c; }',
  "  verification def <'V-1'> Check { subject s : Lib::Cover; objective { verify r; require constraint { s.mass <= 5.0 } } }",
  '  part def CoverPlate;',
  '}',
].join('\n');

describe('rename_element', () => {
  it('changes the declaration and every reference in all files, and nothing else', async () => {
    project(['Lib.sysml', LIB], ['Top.sysml', TOP]);
    const plan = await planRenameElement('p1', { element: 'Lib::Cover', newName: 'Kapak' });
    const out = await apply(plan);
    expect(out['Lib.sysml']).toBe(LIB.replace("<'C1'> Cover", "<'C1'> Kapak").replace('part cover : Cover', 'part cover : Kapak'));
    expect(out['Top.sysml']).toBe(TOP.replace('import Lib::Cover;', 'import Lib::Kapak;').replace('Lid :> Cover', 'Lid :> Kapak')
      .replace('part c : Cover', 'part c : Kapak').replace('subject s : Lib::Cover', 'subject s : Lib::Kapak'));
    expect(out['Lib.sysml']).toContain('partNumber = "PYD-100001"; revision = "A"');
    expect(plan.summary[0]).toContain('5 references to it in 2 files');
  });

  it('follows a feature through redefinitions and paths, and a package through qualified names', async () => {
    project(['Lib.sysml', LIB], ['Top.sysml', TOP]);
    const mass = (await apply(await planRenameElement('p1', { element: 'Cover::mass', newName: 'kutle' })));
    expect(mass['Lib.sysml']).toContain('attribute kutle : ScalarValues::Real;');
    expect(mass['Top.sysml']).toBe(TOP.replace(':>> mass', ':>> kutle').replace('c.mass + k.mass', 'c.kutle + k.kutle').replace('s.mass', 's.kutle'));
    const pkg = await apply(await planRenameElement('p1', { element: 'Lib', newName: 'Parcalar' }));
    expect(pkg['Lib.sysml']).toBe(LIB.replace('package Lib', 'package Parcalar'));
    expect(pkg['Top.sysml']).toBe(TOP.replaceAll('Lib::', 'Parcalar::'));
    const quoted = await apply(await planRenameElement('p1', { element: 'Big Box', newName: 'BigBox' }));
    expect(quoted['Top.sysml']).toBe(TOP.replace("Lib::'Big Box'", 'Lib::BigBox'));
  });

  it('says when Payanda knows the element by its name, in a linked project only', async () => {
    const summary = async (element: string) => (await planRenameElement('p1', { element, newName: 'yeniAd' })).summary[0];
    project(['P.sysml', TREE()]);
    expect(await summary('Taslak')).not.toContain('Payanda');
    vi.mocked(prisma.project.findUnique).mockResolvedValue({ payandaLinked: true } as never);
    try {
      expect(await summary('Taslak')).toContain('Payanda knows this element by its name only');
      expect(await summary('Govde::isle')).toContain('by its name only');
      expect(await summary('Govde::bos')).toContain('knows a BOM line by its usage name');
      expect(await summary('Bos')).not.toContain('Payanda knows');  // known by its part number
      expect(await summary('R-1')).not.toContain('Payanda knows');  // known by its short name
    } finally {
      vi.mocked(prisma.project.findUnique).mockResolvedValue(null);
    }
  });

  it('refuses a taken name, an unknown or ambiguous element and a name that is not plain', async () => {
    project(['Lib.sysml', LIB], ['Top.sysml', TOP]);
    await expect(planRenameElement('p1', { element: 'Cover', newName: 'Pt' })).rejects.toThrow(/"Pt" is already used next to 'Cover' \(PortDefinition, Lib.sysml line 8\)/);
    await expect(planRenameElement('p1', { element: 'Lib', newName: 'Top' })).rejects.toThrow(/already used next to 'Lib'/);
    await expect(planRenameElement('p1', { element: 'Covr', newName: 'X' })).rejects.toThrow(/No element named "Covr".*Similar names: .*Cover/);
    await expect(planRenameElement('p1', { element: 'Cover', newName: 'my cover' })).rejects.toThrow(/plain name/);
    await expect(planRenameElement('p1', { element: 'Cover', newName: 'Cover' })).rejects.toThrow(/already has that name/);
    project(['A.sysml', 'package A { part def X; }\npackage B { part def X; }']);
    await expect(planRenameElement('p1', { element: 'X', newName: 'Y' })).rejects.toThrow(/names 2 elements: A::X .*line 1; B::X .*line 2/);
  });

  it('refuses a name that would capture other references or clash with an inherited one', async () => {
    // `y` in Inner would hide the outer `y` that `z` refers to.
    project(['A.sysml', 'package A {\n  attribute y : ScalarValues::Real;\n  part def Inner { attribute x : ScalarValues::Real; attribute z = y; }\n}']);
    await expect(planRenameElement('p1', { element: 'Inner::x', newName: 'y' })).rejects.toThrow(/would change what the model means: A.sysml line 3 would refer to another element/);
    project(['A.sysml', 'package A {\n  part def Base { attribute mass : ScalarValues::Real; }\n  part def Sub :> Base { attribute own : ScalarValues::Real; }\n}']);
    await expect(planRenameElement('p1', { element: 'Sub::own', newName: 'mass' })).rejects.toThrow(/already used there/);
  });

  it('refuses without the pilot and while the model has errors', async () => {
    project(['A.sysml', 'package A { part def X; part x : Y; }']);
    await expect(planRenameElement('p1', { element: 'X', newName: 'Z' })).rejects.toThrow(/The model has errors in A.sysml.*Fix them first/);
    down = true;
    await expect(planRenameElement('p1', { element: 'X', newName: 'Z' })).rejects.toThrow(/needs the SysML Pilot.*nothing was changed/);
  });
});

const TREE = (lifecycle = 'draft', revision = 'A') => [
  'package P {',
  '  private import PayandaCore::*;',
  '  part def Vida {',
  `    ${item('PYD-100001', revision, lifecycle)}`,
  '    port p : Pt;',
  '  }',
  '  part def Bos {',
  `    ${item('PYD-100002', revision, lifecycle)}`,
  '  }',
  '  part def Taslak;',
  '  port def Pt;',
  '  requirement def R;',
  "  requirement <'R-1'> r : R;",
  '  action def Isle;',
  '  part def Govde {',
  `    ${item('PYD-100003')}`,
  '    part v : Vida;',
  '    part w : Vida;',
  '    part bos : Bos;',
  '    perform action isle : Isle;',
  '    allocate isle to v;',
  '    connect v.p to w.p;',
  '    satisfy r by v;',
  '  }',
  "  verification def <'V-1'> Olc { subject s : Vida; objective { verify r; } }",
  '}',
].join('\n');

describe('remove_part', () => {
  it('removes a draft part definition nothing refers to, and says what it was', async () => {
    project(['P.sysml', TREE()]);
    const usage = await apply(await planRemovePart('p1', { parent: 'Govde', usage: 'bos' }));
    expect(usage['P.sysml']).toBe(TREE().replace('    part bos : Bos;\n', ''));
    project(['P.sysml', usage['P.sysml']]);
    const plan = await planRemovePart('p1', { partDef: 'Bos' });
    expect((await apply(plan))['P.sysml']).toBe(usage['P.sysml'].replace(`  part def Bos {\n    ${item('PYD-100002')}\n  }\n`, ''));
    expect(plan.summary[0]).toMatch(/Bos: PYD-100002, revision A, draft\. The state was read from the model; Payanda's own record was not asked\./);
    project(['P.sysml', TREE()]);
    expect((await apply(await planRemovePart('p1', { partDef: 'Taslak' })))['P.sysml']).toBe(TREE().replace('  part def Taslak;\n', ''));
  });

  it('counts what is bound to it and refuses', async () => {
    project(['P.sysml', TREE()]);
    const def = await planRemovePart('p1', { partDef: 'Vida' }).catch(e => e.message as string) as string;
    expect(def).toContain("Cannot remove part def 'Vida'; nothing was changed. 4 places");
    expect(def).toContain('2 × part usage, 1 × connection, 1 × verification link');
    expect(def).toContain('- verification link: P.sysml line 25: "subject s : Vida"');
    const usage = await planRemovePart('p1', { parent: 'Govde', usage: 'v' }).catch(e => e.message as string) as string;
    expect(usage).toContain('3 places');
    expect(usage).toContain('1 × allocation, 1 × connection, 1 × satisfy link');
    // What it holds itself: a function, an allocation, a satisfied requirement.
    const holder = await planRemovePart('p1', { partDef: 'Govde' }).catch(e => e.message as string) as string;
    expect(holder).toContain('1 × performed function, 1 × allocation, 1 × satisfy link');
    expect(updateFilesContent).not.toHaveBeenCalled();
  });

  it('never removes a part that is not a draft of the first revision, nor takes it out of its parent', async () => {
    for (const [lifecycle, revision, why] of [['released', 'A', /not a draft/], ['inReview', 'A', /not a draft/], ['obsolete', 'B', /not a draft/], ['draft', 'B', /earlier one was released/]] as const) {
      project(['P.sysml', TREE(lifecycle, revision)]);
      await expect(planRemovePart('p1', { partDef: 'Bos' })).rejects.toThrow(why);
      await expect(planRemovePart('p1', { parent: 'Govde', usage: 'bos' })).rejects.toThrow(why);
    }
  });

  it('refuses when the state cannot be read, or the text and the view differ', async () => {
    const marked = (body: string) => `package P {\n  private import PayandaCore::*;\n  part def X {\n    ${body}\n  }\n}`;
    project(['P.sysml', marked('@PayandaItem { partNumber = "PYD-100001"; revision = "A"; }')]);
    await expect(planRemovePart('p1', { partDef: 'X' })).rejects.toThrow(/the lifecycle of the Payanda part 'X' cannot be read/);
    project(['P.sysml', marked('metadata PayandaItem { partNumber = "PYD-100001"; revision = "A"; lifecycle = LifecycleState::released; }')]);
    await expect(planRemovePart('p1', { partDef: 'X' })).rejects.toThrow(/cannot be read/);
    project(['P.sysml', marked('@PayandaItem { partNumber = "PYD-100001"; revision = "A"; lifecycle = LifecycleState::draft; }\n    part def Y { @PayandaItem { partNumber = "PYD-100002"; revision = "A"; lifecycle = LifecycleState::released; } }')]);
    await expect(planRemovePart('p1', { partDef: 'X' })).rejects.toThrow(/'Y' \(PYD-100002, revision A, released\) is not a draft/);
  });

  it('refuses a part with design or production records, wrong arguments and a missing pilot', async () => {
    project(['P.sysml', 'package P {\n  private import PayandaCore::*;\n  part def X { @ProductionRef { builtRevision = "A"; } }\n}']);
    await expect(planRemovePart('p1', { partDef: 'X' })).rejects.toThrow(/1 × record of another application/);
    await expect(planRemovePart('p1', { partDef: 'X', usage: 'x' })).rejects.toThrow(/Give either partDef/);
    await expect(planRemovePart('p1', { parent: 'X' })).rejects.toThrow(/Give either partDef/);
    await expect(planRemovePart('p1', { parent: 'X', usage: 'x' })).rejects.toThrow(/has no part usage 'x'/);
    down = true;
    await expect(planRemovePart('p1', { partDef: 'X' })).rejects.toThrow(/needs the SysML Pilot/);
  });
});

describe('set_level', () => {
  it('writes the level after the part number, changes it, and says when it is there', async () => {
    project(['P.sysml', TREE()]);
    const out = (await apply(await planSetLevel('p1', { partDef: 'Govde', level: 'altSistem' })))['P.sysml'];
    expect(out).toContain(`    ${item('PYD-100003')}\n    @Kademe { tur = KademeTuru::altSistem; }\n    part v : Vida;`);
    project(['P.sysml', out]);
    expect((await apply(await planSetLevel('p1', { partDef: 'Govde', level: 'sistem' })))['P.sysml']).toBe(out.replace('::altSistem', '::sistem'));
    expect(await planSetLevel('p1', { partDef: 'Govde', level: 'altSistem' })).toEqual({ already: expect.stringContaining('already has the level') });
    project(['A.sysml', 'package A {\n  part def X;\n}']);
    expect((await apply(await planSetLevel('p1', { partDef: 'X', level: 'bilesen' })))['A.sysml'])
      .toBe('package A {\n  private import PayandaCore::*;\n  part def X {\n    @Kademe { tur = KademeTuru::bilesen; }\n  }\n}');
  });

  it('keeps the comments of a body that has nothing else', async () => {
    project(['A.sysml', 'package A {\n  private import PayandaCore::*;\n  part def X {\n    // note\n    /* and\n       this */\n  }\n}']);
    expect((await apply(await planSetLevel('p1', { partDef: 'X', level: 'bilesen' })))['A.sysml'])
      .toBe('package A {\n  private import PayandaCore::*;\n  part def X {\n    @Kademe { tur = KademeTuru::bilesen; }\n    // note\n    /* and\n       this */\n  }\n}');
  });

  it('refuses an unknown level', async () => {
    project(['P.sysml', TREE()]);
    await expect(planSetLevel('p1', { partDef: 'Govde', level: 'parca' })).rejects.toThrow(/not one of sistemlerSistemi, sistem, altSistem, bilesen/);
  });
});

describe('add_verification_case', () => {
  it('writes the case after the subject with its usage, and the next one after that; no evidence', async () => {
    project(['P.sysml', TREE()]);
    const args = { name: 'KutleDogrulama', id: 'P-VC-001', partDef: 'Bos', requirements: ['R-1'] };
    const plan = await planAddVerificationCase('p1', args);
    const out = (await apply(plan))['P.sysml'];
    expect(out).toContain([
      "  verification def <'V-1'> Olc { subject s : Vida; objective { verify r; } }",
      '',
      "  verification def <'P-VC-001'> KutleDogrulama {",
      '      subject target : Bos;',
      '      objective {',
      '          verify r;',
      '      }',
      '  }',
      '  verification kutleDogrulama : KutleDogrulama;',
      '}',
    ].join('\n'));
    expect(out).not.toMatch(/Evidence/);
  });

  it('refers to a requirement of another package by its qualified name', async () => {
    project(['Q.sysml', 'package Q {\n  requirement def R;\n  requirement hiz : R;\n}'], ['P.sysml', 'package P {\n  part def X { attribute m : ScalarValues::Real; }\n}']);
    const out = await apply(await planAddVerificationCase('p1', {
      name: 'Hiz', id: 'VC-2', partDef: 'X', requirements: ['hiz'], doc: 'Pistte olculur', criteria: [{ feature: 'm', op: '<=', value: '5' }] }));
    expect(out['P.sysml']).toContain('verify Q::hiz;');
    expect(out['P.sysml']).toContain('verification hiz2 : Hiz;');
    expect(out['P.sysml']).toContain('require constraint { target.m <= 5 }');
    expect(out['P.sysml']).toContain('doc /* Pistte olculur */');
  });

  it('refuses a missing subject or requirement, a requirement def, and a taken name or id', async () => {
    project(['P.sysml', TREE()]);
    const args = { name: 'Yeni', id: 'VC-9', partDef: 'Bos', requirements: ['r'] };
    await expect(planAddVerificationCase('p1', { ...args, partDef: 'Yok' })).rejects.toThrow(/No part def named "Yok"/);
    await expect(planAddVerificationCase('p1', { ...args, requirements: ['R'] })).rejects.toThrow(/No requirement named "R"/);
    await expect(planAddVerificationCase('p1', { ...args, requirements: [] })).rejects.toThrow(/must name 1-/);
    await expect(planAddVerificationCase('p1', { ...args, id: 'V-1' })).rejects.toThrow(/"V-1" is already used/);
    await expect(planAddVerificationCase('p1', { ...args, name: 'Olc' })).rejects.toThrow(/"Olc" is already used/);
  });
});

describe('as MCP tools', () => {
  type Answer = { content: { text: string }[]; isError?: boolean };
  const tools = new Map<string, (args: Record<string, unknown>) => Promise<Answer>>();
  registerTools({ tool: (name: string, _d: string, _s: unknown, run: (args: Record<string, unknown>) => Promise<Answer>) => { tools.set(name, run); } } as never, 'u1');
  const calls: [string, Record<string, unknown>][] = [
    ['remove_part', { partDef: 'Taslak' }],
    ['rename_element', { element: 'Bos', newName: 'Dolu' }],
    ['set_level', { partDef: 'Bos', level: 'bilesen' }],
    ['add_verification_case', { id: 'P-VC-001', name: 'KutleDogrulama', partDef: 'Bos', requirements: ['R-1'] }],
  ];

  it('saves through the write gate; a refused write saves nothing and says why', async () => {
    for (const [name, args] of calls) {
      project(['P.sysml', TREE()]);
      vi.mocked(updateFilesContent).mockClear();
      const ok = await tools.get(name)!({ projectId: 'p1', ...args });
      expect(ok.content[0].text).toMatch(/^Saved\. /);
      expect(updateFilesContent).toHaveBeenCalledTimes(1);

      vi.mocked(updateFilesContent).mockClear();
      vi.mocked(checkWrites).mockResolvedValueOnce({ ok: false, checked: true, pilot: 'ok', introducedCount: 1, preexistingCount: 0,
        introduced: [{ severity: 'error', message: 'a new error', line: 1, column: 1, fileName: 'P.sysml', source: 'Payanda' }] } as never);
      const refused = await tools.get(name)!({ projectId: 'p1', ...args });
      expect(refused.isError).toBe(true);
      expect(refused.content[0].text).toContain('a new error');
      expect(updateFilesContent).not.toHaveBeenCalled();
    }
  });

  it('gives a refusal of the tool itself as an error with its reason', async () => {
    project(['P.sysml', TREE('released')]);
    const out = await tools.get('remove_part')!({ projectId: 'p1', partDef: 'Bos' });
    expect(out.isError).toBe(true);
    expect(out.content[0].text).toContain('not a draft');
    expect(updateFilesContent).not.toHaveBeenCalled();
  });
});
