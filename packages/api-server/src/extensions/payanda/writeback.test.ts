/**
 * Payanda metadata write-back (extensions/payanda/writeback.ts).
 * The pilot is faked: it finds `@PayandaItem { … }` usages and `part def X { … }` blocks in the
 * text it is sent and reports their ranges the way the real `/parse` with `locate` does
 * (sysml-pilot smoke.mjs checks the real one against these same shapes).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../db.js', () => {
  const prisma: Record<string, any> = {
    project: { findUnique: vi.fn() },
    sysMLFile: { findMany: vi.fn(), updateMany: vi.fn() },
    sysmlCommit: { findFirst: vi.fn() },
    sysmlBlob: { findMany: vi.fn() },
  };
  prisma.$transaction = vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma));
  return { prisma };
});
vi.mock('../../services/file-ops.js', () => ({
  assertOwnedPersonalProject: vi.fn(async () => ({})),
  assertContentSize: vi.fn(() => 1),
}));
vi.mock('../../services/sysml-commits.js', async () => {
  const { createHash } = await import('crypto');
  return {
    createCommit: vi.fn(async () => 'c0ffee00-0000-4000-8000-000000000001'),
    pilotUrl: () => 'http://pilot.test',
    sha256: (t: string) => createHash('sha256').update(t, 'utf8').digest('hex'),
  };
});
vi.mock('../../services/diagnostics-ops.js', () => ({ requestDiagnostics: vi.fn() }));
vi.mock('../../services/pilot-diagnostics.js', () => ({ pilotIssues: vi.fn() }));
vi.mock('../../mcp/events.js', () => ({ mcpEvents: { emitFileChange: vi.fn() } }));

import { prisma } from '../../db.js';
import { assertOwnedPersonalProject } from '../../services/file-ops.js';
import { createCommit } from '../../services/sysml-commits.js';
import { requestDiagnostics } from '../../services/diagnostics-ops.js';
import { pilotIssues } from '../../services/pilot-diagnostics.js';
import { writeMetadata, checkRequest, replacementsFor, WritebackError } from './writeback.js';

const p = prisma as any;
const PROJECT = '23e9761d-03ff-53b5-a604-cea0e738764a';
const BASE = 'b0000000-0000-4000-8000-000000000001';
const ID = {
  'PYD-SPD-0001': '11111111-1111-5111-8111-111111111111',
  'PYD-PSU-0042': '22222222-2222-5222-8222-222222222222',
  'PYD-HSG-0010': '33333333-3333-5333-8333-333333333333',
  'def:Housing': '44444444-4444-5444-8444-444444444444',
  'def:Bracket': '55555555-5555-5555-8555-555555555555',
  'def:SensorPod': '66666666-6666-5666-8666-666666666666',
} as Record<string, string>;

const SENSOR_POD = [
  '/* Sensör kapsülü: yorumlar, boşluklar ve satır sonları korunur. */\r',
  'package SensorPodModel {\r',
  '    part def SensorPod {\r',
  '        @PayandaItem { partNumber = "PYD-SPD-0001"; revision = "B"; lifecycle = LifecycleState::released; }\r',
  '        attribute massBudget : MassValue = 4.5 [kg]; // kütle\r',
  '    }\r',
  '    part def Housing {\r',
  '        @PayandaItem { partNumber = "PYD-HSG-0010"; revision = "A"; lifecycle = LifecycleState::released; }\r',
  '        attribute envelopeLength : LengthValue = 120 [mm];\r',
  '        attribute envelopeHeight : LengthValue = 60 [mm];   // zarf\r',
  '        attribute material : String = "Aluminum";\r',
  '    }\r',
  '    part def Bracket {\r',
  '        attribute envelopeHeight : LengthValue = 20 [mm];\r',
  '    }\r',
  '    part def PowerSupplyUnit {\r',
  '        @PayandaItem {\r',
  '            partNumber = "PYD-PSU-0042";\r',
  '            revision = "B";   // elle\r',
  '            lifecycle = PayandaCore::LifecycleState::draft;\r',
  '        }\r',
  '    }\r',
  '}\r',
  '',
].join('\n');
const CORE = 'package PayandaCore { metadata def PayandaItem; }\n';

let files: { id: string; name: string; content: string }[];

/** Fake pilot `/parse` with `locate`. */
function fakeLocate(body: { files: { name: string; content: string }[]; locate: string[] }) {
  const locations = [];
  for (const f of body.files) {
    for (const m of f.content.matchAll(/@PayandaItem\s*\{[^}]*\}/g)) {
      const text = m[0];
      const start = m.index!;
      const pn = /partNumber\s*=\s*"([^"]+)"/.exec(text)?.[1] ?? '';
      const id = ID[pn];
      if (!body.locate.includes(id)) continue;
      const features = [];
      for (const fm of text.matchAll(/(\w+)\s*=\s*([^;]+);/g)) {
        const valueStart = start + fm.index! + fm[0].indexOf(fm[2]);
        features.push({ name: fm[1], start: start + fm.index!, end: start + fm.index! + fm[0].length - 1,
          valueStart, valueEnd: valueStart + fm[2].trimEnd().length });
      }
      locations.push({ id, file: f.name, type: 'MetadataUsage', start, end: start + text.length,
        metadataDefinition: 'PayandaCore::PayandaItem', features });
    }
  }
  for (const f of body.files) {
    for (const m of f.content.matchAll(/part def (\w+) \{[\s\S]*?\n    \}/g)) {
      const id = ID[`def:${m[1]}`];
      if (!id || !body.locate.includes(id)) continue;
      const start = m.index!;
      const features = [];
      for (const fm of m[0].matchAll(/attribute (\w+)[^=;\n]*=\s*([^;]+);/g)) {
        const valueStart = start + fm.index! + fm[0].indexOf(fm[2], fm[0].indexOf('='));
        features.push({ name: fm[1], start: start + fm.index!, end: start + fm.index! + fm[0].length - 1,
          valueStart, valueEnd: valueStart + fm[2].trimEnd().length });
      }
      locations.push({ id, file: f.name, type: 'PartDefinition', start, end: start + m[0].length, features });
    }
  }
  return { pilotVersion: '0.63.1', idScheme: 1, status: 'ok', files: [], issues: [], locations };
}

let fetchMock: ReturnType<typeof vi.fn>;
let baseSnapshot: { name: string; content: string }[];

beforeEach(() => {
  vi.clearAllMocks();
  files = [
    { id: 'f1', name: 'PayandaCore.sysml', content: CORE },
    { id: 'f2', name: 'SensorPod.sysml', content: SENSOR_POD },
  ];
  baseSnapshot = files.map(f => ({ name: f.name, content: f.content }));
  p.project.findUnique.mockResolvedValue({ id: 'proj1' });
  p.sysMLFile.findMany.mockImplementation(async () => files.map(f => ({ ...f })));
  p.sysMLFile.updateMany.mockImplementation(async ({ where, data }: any) => {
    const f = files.find(x => x.id === where.id && x.content === where.content);
    if (!f) return { count: 0 };
    f.content = data.content;
    return { count: 1 };
  });
  p.sysmlCommit.findFirst.mockImplementation(async () => ({
    files: baseSnapshot.map(f => ({ name: f.name, sha256: `sha-${f.name}` })),
  }));
  p.sysmlBlob.findMany.mockImplementation(async () =>
    baseSnapshot.map(f => ({ sha256: `sha-${f.name}`, content: f.content })));
  (requestDiagnostics as any).mockImplementation(async (fs: { name: string }[]) =>
    new Map(fs.map(f => [f.name, []])));
  (pilotIssues as any).mockImplementation(async (fs: { name: string; content: string }[]) => ({
    status: 'ok', pilotVersion: '0.63.1',
    byFile: new Map(fs.map(f => [f.name, f.content.includes('"X9"')
      ? [{ severity: 'error', line: 4, column: 1, message: 'boom' }] : []])),
  }));
  fetchMock = vi.fn(async (_url: string, init: { body: string }) =>
    new Response(JSON.stringify(fakeLocate(JSON.parse(init.body))), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
});

const edit = (pn: string, values: Record<string, unknown>, metadata = 'PayandaItem') =>
  ({ element: ID[pn], metadata, values });
const request = (edits: unknown[], baseCommit: string | null = BASE) =>
  ({ baseCommit, message: 'payanda plm: test', edits });

async function expectError(promise: Promise<unknown>, status: number, element?: string) {
  const err = await promise.then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(WritebackError);
  expect((err as WritebackError).status).toBe(status);
  if (element) expect((err as WritebackError).element).toBe(element);
  return err as WritebackError;
}

describe('payanda write-back: request checks (422)', () => {
  it('refuses metadata outside the allowlist', () => {
    expect(() => checkRequest(request([edit('PYD-SPD-0001', { revision: 'A' }, 'DesignArtifact')])))
      .toThrow(/may not be edited/);
    expect(() => checkRequest(request([edit('PYD-SPD-0001', { revision: 'A' }, 'toString')])))
      .toThrow(/may not be edited/);
  });

  it('accepts the verification Evidence fields and refuses anything else about it', () => {
    const ok = { result: 'passed', producedBy: 'payanda-dogrulama', runRef: 'pyd:payanda:Run:01M9NZBYW416JRMMEPJRPE679V',
      producedAt: '2026-12-12T20:32:44Z' };
    const r = checkRequest(request([edit('PYD-SPD-0001', ok, 'Evidence')]));
    expect(r.edits[0].metadata).toBe('Evidence');
    expect([...r.edits[0].values.keys()]).toEqual(['result', 'producedBy', 'runRef', 'producedAt']);
    expect(() => checkRequest(request([edit('PYD-SPD-0001', { result: 'error' }, 'Evidence')]))).toThrow(/passed, failed, inconclusive/);
    expect(() => checkRequest(request([edit('PYD-SPD-0001', { runRef: 'x"; y = "' }, 'Evidence')]))).toThrow(/invalid runRef/);
    expect(() => checkRequest(request([edit('PYD-SPD-0001', { producedAt: 'yarin' }, 'Evidence')]))).toThrow(/invalid producedAt/);
    expect(() => checkRequest(request([edit('PYD-SPD-0001', { note: 'x' }, 'Evidence')]))).toThrow(/may not be edited/);
  });

  it('accepts the ProductionRef summary and refuses anything but whole numbers for the counts', () => {
    const ok = { builtRevision: 'B', unitsBuilt: '12', openWorkOrders: '0' };
    const r = checkRequest(request([edit('PYD-SPD-0001', ok, 'ProductionRef')]));
    expect(r.edits[0].metadata).toBe('ProductionRef');
    for (const bad of ['-1', '1.5', '007', '1; x = 2', '']) {
      expect(() => checkRequest(request([edit('PYD-SPD-0001', { unitsBuilt: bad }, 'ProductionRef')]))).toThrow(/whole number/);
    }
    expect(() => checkRequest(request([edit('PYD-SPD-0001', { note: 'x' }, 'ProductionRef')]))).toThrow(/may not be edited/);
  });

  it('replaces only the number of a ProductionRef count', () => {
    const content = '@ProductionRef { unitsBuilt = 3; openWorkOrders = 1; }';
    const at = (text: string) => ({ valueStart: content.indexOf(text), valueEnd: content.indexOf(text) + 1 });
    const loc = {
      id: 'x', file: 'a.sysml', type: 'MetadataUsage', start: 0, end: content.length,
      metadataDefinition: 'PayandaCore::ProductionRef',
      features: [{ name: 'unitsBuilt', start: 0, end: content.length, ...at('3') },
        { name: 'openWorkOrders', start: 0, end: content.length, ...at('1;') }],
    };
    const [checked] = checkRequest(request([edit('PYD-SPD-0001', { unitsBuilt: '4', openWorkOrders: '1' }, 'ProductionRef')])).edits;
    expect(replacementsFor(checked, loc, content)).toEqual([
      { file: 'a.sysml', ...{ start: at('3').valueStart, end: at('3').valueEnd }, text: '4', element: checked.element },
    ]);
  });

  it('refuses a field outside the allowlist', () => {
    expect(() => checkRequest(request([edit('PYD-SPD-0001', { partNumber: 'PYD-X' })]))).toThrow(/partNumber/);
  });

  it('refuses an invalid lifecycle', async () => {
    const err = await expectError(writeMetadata(PROJECT, request([edit('PYD-SPD-0001', { lifecycle: 'shipped' })]), 'u1'), 422);
    expect(err.message).toMatch(/draft, inReview, released, obsolete/);
    expect(p.sysMLFile.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a revision that could break out of the string literal', () => {
    expect(() => checkRequest(request([edit('PYD-SPD-0001', { revision: 'A"; x = "' })]))).toThrow(/invalid revision/);
  });

  it('refuses an empty or duplicated edit list and a bad baseCommit', () => {
    expect(() => checkRequest(request([]))).toThrow(/edits/);
    expect(() => checkRequest(request([edit('PYD-SPD-0001', { revision: 'A' }), edit('PYD-SPD-0001', { revision: 'C' })])))
      .toThrow(/twice/);
    expect(() => checkRequest(request([edit('PYD-SPD-0001', { revision: 'A' })], 'HEAD'))).toThrow(/baseCommit/);
  });
});

describe('payanda write-back: writes', () => {
  it('two edits → one commit; only those two values change, the rest is byte for byte the same', async () => {
    const out = await writeMetadata(PROJECT, request([
      edit('PYD-SPD-0001', { revision: 'A', lifecycle: 'released' }),
      edit('PYD-PSU-0042', { revision: 'A', lifecycle: 'released' }),
    ]), 'u1');

    expect(out).toEqual({ commitId: 'c0ffee00-0000-4000-8000-000000000001', changed: [ID['PYD-SPD-0001'], ID['PYD-PSU-0042']] });
    const expected = SENSOR_POD
      .replace('partNumber = "PYD-SPD-0001"; revision = "B";', 'partNumber = "PYD-SPD-0001"; revision = "A";')
      .replace('revision = "B";   // elle', 'revision = "A";   // elle')
      .replace('lifecycle = PayandaCore::LifecycleState::draft;', 'lifecycle = LifecycleState::released;');
    expect(files[1].content).toBe(expected);
    expect(files[0].content).toBe(CORE);
    expect(p.sysMLFile.updateMany).toHaveBeenCalledTimes(1);
    expect(createCommit).toHaveBeenCalledTimes(1);
    expect(createCommit).toHaveBeenCalledWith('proj1',
      { source: 'payanda-writeback', authorId: 'u1', description: 'payanda plm: test' });
  });

  it('values already in the model → no write, no commit', async () => {
    const out = await writeMetadata(PROJECT, request([edit('PYD-HSG-0010', { revision: 'A', lifecycle: 'released' })]), 'u1');
    expect(out).toEqual({ commitId: null, changed: [] });
    expect(p.sysMLFile.updateMany).not.toHaveBeenCalled();
    expect(createCommit).not.toHaveBeenCalled();
  });

  it('locates with the commit namespace and the real file names', async () => {
    await writeMetadata(PROJECT, request([edit('PYD-SPD-0001', { revision: 'A' })], null), 'u1');
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.files.map((f: { name: string }) => f.name)).toEqual(['PayandaCore.sysml', 'SensorPod.sysml']);
    expect(body.locate).toEqual([ID['PYD-SPD-0001']]);
    expect(body.namespace).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('payanda write-back: conflicts (409)', () => {
  it('the element changed since baseCommit', async () => {
    files[1].content = SENSOR_POD.replace('revision = "B";   // elle', 'revision = "C";   // elle');
    await expectError(writeMetadata(PROJECT, request([edit('PYD-PSU-0042', { revision: 'A' })]), 'u1'),
      409, ID['PYD-PSU-0042']);
    expect(p.sysMLFile.updateMany).not.toHaveBeenCalled();
  });

  it('other changes in the file are not a conflict', async () => {
    files[1].content = SENSOR_POD.replace('// kütle', '// kütle bütçesi');
    const out = await writeMetadata(PROJECT, request([edit('PYD-PSU-0042', { revision: 'A' })]), 'u1');
    expect(out.changed).toEqual([ID['PYD-PSU-0042']]);
    expect(files[1].content).toContain('// kütle bütçesi');
  });

  it('the element no longer exists', async () => {
    files[1].content = SENSOR_POD.replace(/ {4}part def Housing \{[\s\S]*?\n {4}\}\r\n/, '');
    await expectError(writeMetadata(PROJECT, request([edit('PYD-HSG-0010', { revision: 'B' })]), 'u1'),
      409, ID['PYD-HSG-0010']);
  });

  it('a file changed between reading and writing: nothing is written', async () => {
    p.sysMLFile.updateMany.mockResolvedValueOnce({ count: 0 });
    await expectError(writeMetadata(PROJECT, request([edit('PYD-SPD-0001', { revision: 'A' })]), 'u1'), 409);
    expect(createCommit).not.toHaveBeenCalled();
  });
});

describe('payanda write-back: validation and access', () => {
  it('a write that would add an error is refused (422) and nothing is written', async () => {
    const err = await expectError(writeMetadata(PROJECT, request([edit('PYD-SPD-0001', { revision: 'X9' })]), 'u1'), 422);
    expect(err.message).toMatch(/would add an error.*boom/);
    expect(p.sysMLFile.updateMany).not.toHaveBeenCalled();
    expect(createCommit).not.toHaveBeenCalled();
  });

  it('an existing error is not a reason to refuse', async () => {
    (pilotIssues as any).mockImplementation(async (fs: { name: string }[]) => ({
      status: 'ok', pilotVersion: '0.63.1',
      byFile: new Map(fs.map(f => [f.name, [{ severity: 'error', line: 1, column: 1, message: 'old' }]])),
    }));
    const out = await writeMetadata(PROJECT, request([edit('PYD-SPD-0001', { revision: 'A' })]), 'u1');
    expect(out.commitId).not.toBeNull();
  });

  it('an element that is not an allowlisted metadata usage is refused (422)', async () => {
    fetchMock.mockImplementation(async (_u: string, init: { body: string }) => {
      const r = fakeLocate(JSON.parse(init.body));
      r.locations.forEach(l => { l.metadataDefinition = 'Other::PayandaItem'; });
      return new Response(JSON.stringify(r), { status: 200 });
    });
    await expectError(writeMetadata(PROJECT, request([edit('PYD-SPD-0001', { revision: 'A' })]), 'u1'), 422);
  });

  it('a project the caller does not own is refused (403)', async () => {
    (assertOwnedPersonalProject as any).mockRejectedValueOnce(new Error('Forbidden'));
    await expectError(writeMetadata(PROJECT, request([edit('PYD-SPD-0001', { revision: 'A' })]), 'u2'), 403);
  });

  it('a project linked to Payanda is writable without owning it (decision 2026-12-16)', async () => {
    p.project.findUnique.mockResolvedValue({ id: 'proj1', payandaLinked: true, isSystem: false });
    await writeMetadata(PROJECT, request([edit('PYD-SPD-0001', { revision: 'B' })]), 'u2');
    expect(assertOwnedPersonalProject).not.toHaveBeenCalled();
  });

  it('a linked system project still needs ownership (403)', async () => {
    p.project.findUnique.mockResolvedValue({ id: 'proj1', payandaLinked: true, isSystem: true });
    (assertOwnedPersonalProject as any).mockRejectedValueOnce(new Error('Forbidden'));
    await expectError(writeMetadata(PROJECT, request([edit('PYD-SPD-0001', { revision: 'A' })]), 'u2'), 403);
  });

  it('pilot down → 503, nothing written', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expectError(writeMetadata(PROJECT, request([edit('PYD-SPD-0001', { revision: 'A' })]), 'u1'), 503);
    expect(p.sysMLFile.updateMany).not.toHaveBeenCalled();
  });
});

describe('payanda write-back: envelope attributes of @PayandaItem part defs', () => {
  const attr = (def: string, attributes: Record<string, unknown>) => ({ element: ID[`def:${def}`], attributes });

  it('writes only the value of the named attribute, as one commit; the rest is byte for byte the same', async () => {
    const before = files[1].content;
    const out = await writeMetadata(PROJECT, request([attr('Housing', { envelopeHeight: '66 [mm]' })]), 'u1');
    expect(out).toEqual({ commitId: 'c0ffee00-0000-4000-8000-000000000001', changed: [ID['def:Housing']] });
    expect(files[1].content).toBe(before.replace('envelopeHeight : LengthValue = 60 [mm];', 'envelopeHeight : LengthValue = 66 [mm];'));
    expect(files[1].content).toContain('66 [mm];   // zarf\r');
    expect(createCommit).toHaveBeenCalledTimes(1);
  });

  it('metadata and attribute edits go together in one commit', async () => {
    const out = await writeMetadata(PROJECT, request([
      edit('PYD-PSU-0042', { revision: 'A' }), attr('Housing', { envelopeLength: '12.5 [cm]' }),
    ]), 'u1');
    expect(out.changed.sort()).toEqual([ID['PYD-PSU-0042'], ID['def:Housing']].sort());
    expect(files[1].content).toContain('envelopeLength : LengthValue = 12.5 [cm];');
    expect(createCommit).toHaveBeenCalledTimes(1);
  });

  it('the same value (spaces aside) → no write, no commit', async () => {
    const out = await writeMetadata(PROJECT, request([attr('Housing', { envelopeHeight: '60 [mm]' })]), 'u1');
    expect(out).toEqual({ commitId: null, changed: [] });
    expect(createCommit).not.toHaveBeenCalled();
  });

  it('refuses attributes outside the allowlist and values that are not "number [mm|cm|m]"', () => {
    for (const a of [{ material: '"Steel"' }, { massBudget: '5 [kg]' }, { length: '25 [mm]' }]) {
      expect(() => checkRequest(request([attr('Housing', a)]))).toThrow(/may not be edited/);
    }
    for (const v of ['66 mm', '66[mm]', '66 [in]', '1e3 [mm]', '-5 [mm]', '66 [mm]; x = 1', 66, '0066 [mm]']) {
      expect(() => checkRequest(request([attr('Housing', { envelopeHeight: v })]))).toThrow(/invalid envelopeHeight/);
    }
    expect(() => checkRequest(request([{ ...attr('Housing', { envelopeHeight: '66 [mm]' }), metadata: 'PayandaItem', values: { revision: 'A' } }])))
      .toThrow(/either metadata values or attributes/);
    expect(() => checkRequest(request([attr('Housing', {})]))).toThrow(/at least one attribute/);
  });

  it('refuses a part def without @PayandaItem, a missing attribute and a non-part-def element (422)', async () => {
    await expectError(writeMetadata(PROJECT, request([attr('Bracket', { envelopeHeight: '30 [mm]' })]), 'u1'), 422);
    const err = await expectError(writeMetadata(PROJECT, request([attr('Housing', { envelopeWidth: '90 [mm]' })]), 'u1'), 422);
    expect(err.message).toMatch(/no 'envelopeWidth' value/);
    await expectError(writeMetadata(PROJECT, request([{ element: ID['PYD-HSG-0010'], attributes: { envelopeHeight: '66 [mm]' } }]), 'u1'), 422);
    expect(p.sysMLFile.updateMany).not.toHaveBeenCalled();
  });

  it('the part def changed since baseCommit → 409', async () => {
    files[1].content = files[1].content.replace('120 [mm]', '125 [mm]');
    await expectError(writeMetadata(PROJECT, request([attr('Housing', { envelopeHeight: '66 [mm]' })]), 'u1'),
      409, ID['def:Housing']);
  });
});


describe('payanda write-back: assembly additions (addPart)', () => {
  const add = (parent: string, addPart: Record<string, unknown>) => ({ element: ID[`def:${parent}`], addPart });
  const NEW = { name: 'MontajBraketi', partNumber: 'PYD-MON-0001',
    envelope: { envelopeLength: '40 [mm]', envelopeWidth: '22 [mm]', envelopeHeight: '8 [mm]' }, material: 'Aluminum' };

  it('adds a usage of a new part def: the usage before the closing brace, the part def after the parent; nothing else changes', async () => {
    const before = files[1].content;
    const out = await writeMetadata(PROJECT, request([add('SensorPod', { usage: 'braket', multiplicity: 2, type: { new: NEW } })]), 'u1');
    expect(out).toEqual({ commitId: 'c0ffee00-0000-4000-8000-000000000001', changed: [ID['def:SensorPod']] });
    const usage = '        part braket[2] : MontajBraketi;\r\n';
    const def = ['', '', '    part def MontajBraketi {',
      '        @PayandaItem { partNumber = "PYD-MON-0001"; revision = "A"; lifecycle = LifecycleState::draft; }',
      '        attribute envelopeLength : LengthValue = 40 [mm];',
      '        attribute envelopeWidth : LengthValue = 22 [mm];',
      '        attribute envelopeHeight : LengthValue = 8 [mm];',
      '        attribute material : String = "Aluminum";',
      '    }'].join('\r\n');
    const anchor = '        attribute massBudget : MassValue = 4.5 [kg]; // kütle\r\n';
    expect(files[1].content).toBe(before.replace(anchor + '    }', anchor + usage + '    }' + def));
    expect(createCommit).toHaveBeenCalledTimes(1);
  });

  it('adds a usage of an existing @PayandaItem part def by its @id; repeating it adds nothing', async () => {
    const before = files[1].content;
    const body = request([add('SensorPod', { usage: 'yedekKapak', type: { element: ID['def:Housing'] } })], null);
    await writeMetadata(PROJECT, body, 'u1');
    expect(files[1].content).toBe(before.replace('4.5 [kg]; // kütle\r\n    }', '4.5 [kg]; // kütle\r\n        part yedekKapak : Housing;\r\n    }'));
    expect(await writeMetadata(PROJECT, body, 'u1')).toEqual({ commitId: null, changed: [] });
    expect(createCommit).toHaveBeenCalledTimes(1);
  });

  it('a new type whose part def already exists with the same part number is reused; another part number is refused', async () => {
    const reuse = { name: 'Housing', partNumber: 'PYD-HSG-0010' };
    await writeMetadata(PROJECT, request([add('SensorPod', { usage: 'kapak', type: { new: reuse } })], null), 'u1');
    expect(files[1].content.match(/part def Housing/g)).toHaveLength(1);
    expect(files[1].content).toContain('part kapak : Housing;');
    const err = await expectError(writeMetadata(PROJECT, request([add('SensorPod', { usage: 'kapak2', type: { new: { ...reuse, partNumber: 'PYD-HSG-0099' } } })], null), 'u1'), 422);
    expect(err.message).toMatch(/already exists/);
  });

  it('refuses a parent or a type without @PayandaItem, a feature name in use with another type and a missing type (no write)', async () => {
    const before = files[1].content;
    await expectError(writeMetadata(PROJECT, request([add('Bracket', { usage: 'x', type: { new: NEW } })], null), 'u1'), 422);
    const t = await expectError(writeMetadata(PROJECT, request([add('SensorPod', { usage: 'x', type: { element: ID['def:Bracket'] } })], null), 'u1'), 422);
    expect(t.message).toMatch(/type is not a part def with @PayandaItem/);
    const f = await expectError(writeMetadata(PROJECT, request([add('SensorPod', { usage: 'massBudget', type: { element: ID['def:Housing'] } })], null), 'u1'), 422);
    expect(f.message).toMatch(/already has a feature named massBudget/);
    await expectError(writeMetadata(PROJECT, request([add('SensorPod', { usage: 'x', type: { element: '99999999-9999-5999-8999-999999999999' } })], null), 'u1'), 409);
    expect(files[1].content).toBe(before);
    expect(p.sysMLFile.updateMany).not.toHaveBeenCalled();
  });

  it('a new error from the addition refuses it (422)', async () => {
    (pilotIssues as any).mockImplementation(async (fs: { name: string; content: string }[]) => ({
      status: 'ok', pilotVersion: '0.63.1',
      byFile: new Map(fs.map(f => [f.name, f.content.includes('MontajBraketi')
        ? [{ severity: 'error', line: 7, column: 1, message: 'Couldn\'t resolve reference to Type String' }] : []])),
    }));
    const err = await expectError(writeMetadata(PROJECT, request([add('SensorPod', { usage: 'b', type: { new: NEW } })], null), 'u1'), 422);
    expect(err.message).toMatch(/would add an error/);
  });

  it('checks the request shape: names, multiplicity, part number, material, envelope keys, one kind of edit', () => {
    const bad: [Record<string, unknown>, RegExp][] = [
      [{ usage: '2x', type: { new: NEW } }, /usage must be a SysML name/],
      [{ usage: 'x', multiplicity: 0, type: { new: NEW } }, /multiplicity/],
      [{ usage: 'x', multiplicity: 101, type: { new: NEW } }, /multiplicity/],
      [{ usage: 'x' }, /type is required/],
      [{ usage: 'x', type: { new: NEW, element: ID['def:Housing'] } }, /either element or new/],
      [{ usage: 'x', type: { element: 'nope' } }, /type.element must be an element @id/],
      [{ usage: 'x', type: { element: ID['def:SensorPod'] } }, /cannot contain itself/],
      [{ usage: 'x', type: { new: { ...NEW, name: 'a b' } } }, /new.name must be a SysML name/],
      [{ usage: 'x', type: { new: { ...NEW, partNumber: 'pyd-1' } } }, /invalid partNumber/],
      [{ usage: 'x', type: { new: { ...NEW, material: 'Al"; x = "' } } }, /invalid material/],
      [{ usage: 'x', type: { new: { ...NEW, envelope: { massBudget: '1 [kg]' } } } }, /not allowed/],
      [{ usage: 'x', type: { new: { ...NEW, envelope: { envelopeLength: '40 mm' } } } }, /invalid envelopeLength/],
      [{ usage: 'x', type: { new: { ...NEW, lifecycle: 'shipped' } } }, /invalid lifecycle/],
    ];
    for (const [a, re] of bad) expect(() => checkRequest(request([add('SensorPod', a)]))).toThrow(re);
    expect(() => checkRequest(request([{ ...add('SensorPod', { usage: 'x', type: { new: NEW } }), attributes: { envelopeHeight: '1 [mm]' } }])))
      .toThrow(/carries nothing else/);
  });
});

describe('payanda write-back: computed values (C2)', () => {
  const PART = '77777777-7777-5777-8777-777777777777';
  const VS = '88888888-8888-5888-8888-888888888888';
  const RUN = 'pyd:payanda:Run:01M9NW63WBK71GN77390XDXDGC';
  const TEXT = [
    'part def PanUnit {',
    '    @PayandaItem { partNumber = "PYD-PAN-0001"; revision = "A"; lifecycle = LifecycleState::draft; }',
    '    attribute massComputed : MassValue = 1.4105 [kg] {',
    '        @ValueSource { source = ValueSourceKind::computed; sourceRef = "pyd:payanda:Run:01M9NW61BYJ9G6CJ94S660MMG4"; recordedAt = "2026-12-12T19:37:55Z"; }',
    '    }',
    '    attribute loadAngleMarginComputed : Real = 0.5923 {',
    '        @ValueSource { source = ValueSourceKind::budget; sourceRef = "x"; recordedAt = "2026-12-12T19:37:55Z"; }',
    '    }',
    '}',
  ].join('\n');
  const feature = (name: string, value: string, from = 0) => {
    const at = TEXT.indexOf(value, TEXT.indexOf(name, from));
    return { name, start: at, end: at + value.length, valueStart: at, valueEnd: at + value.length };
  };
  const partLoc = { id: PART, file: 'Pan.sysml', type: 'PartDefinition', start: 0, end: TEXT.length,
    features: [feature('massComputed', '1.4105 [kg]'), feature('loadAngleMarginComputed', '0.5923')] };
  const vsLoc = (line: number) => {
    const start = TEXT.indexOf('@ValueSource', line === 0 ? 0 : TEXT.indexOf('loadAngleMarginComputed'));
    const end = TEXT.indexOf('}', start) + 1;
    return { id: VS, file: 'Pan.sysml', type: 'MetadataUsage', start, end, metadataDefinition: 'PayandaCore::ValueSource',
      features: [feature('source', line === 0 ? 'ValueSourceKind::computed' : 'ValueSourceKind::budget', start),
        feature('sourceRef', line === 0 ? '"pyd:payanda:Run:01M9NW61BYJ9G6CJ94S660MMG4"' : '"x"', start),
        feature('recordedAt', '"2026-12-12T19:37:55Z"', start)] };
  };
  const checked = (e: unknown) => checkRequest(request([e])).edits[0];

  it('replaces only the number of a ...Computed attribute, keeping its unit; same number → nothing', () => {
    const reps = replacementsFor(checked({ element: PART, attributes: { massComputed: '1.5682 [kg]', loadAngleMarginComputed: '0.6' } }), partLoc, TEXT);
    expect(reps.map(r => r.text)).toEqual(['1.5682 [kg]', '0.6']);
    expect(TEXT.slice(reps[0].start, reps[0].end)).toBe('1.4105 [kg]');
    expect(replacementsFor(checked({ element: PART, attributes: { massComputed: '1.41050 [kg]' } }), partLoc, TEXT)).toEqual([]);
  });

  it('refuses a unit conversion or a unit where the model has none (422)', () => {
    expect(() => replacementsFor(checked({ element: PART, attributes: { massComputed: '1410 [g]' } }), partLoc, TEXT)).toThrow(/no unit conversion/);
    expect(() => replacementsFor(checked({ element: PART, attributes: { massComputed: '1.5' } }), partLoc, TEXT)).toThrow(/no unit conversion/);
    expect(() => replacementsFor(checked({ element: PART, attributes: { loadAngleMarginComputed: '0.6 [s]' } }), partLoc, TEXT)).toThrow(/no unit conversion/);
  });

  it('refuses names and values outside the rule', () => {
    for (const a of [{ massBudget: '1 [kg]' }, { Computed: '1' }, { massComputedX: '1' }]) {
      expect(() => checkRequest(request([{ element: PART, attributes: a }]))).toThrow(/may not be edited/);
    }
    for (const v of ['1e3', '1,5', '01.5', '1.5 kg', '1.5 [kg]; x = 2', 1.5, '']) {
      expect(() => checkRequest(request([{ element: PART, attributes: { massComputed: v } }]))).toThrow(/invalid massComputed/);
    }
  });

  it('writes sourceRef and recordedAt of a computed @ValueSource, never its source', () => {
    const reps = replacementsFor(checked({ element: VS, metadata: 'ValueSource', values: { sourceRef: RUN, recordedAt: '2026-12-13T10:00:00Z' } }), vsLoc(0), TEXT);
    expect(reps.map(r => r.text)).toEqual([`"${RUN}"`, '"2026-12-13T10:00:00Z"']);
    expect(() => checkRequest(request([{ element: VS, metadata: 'ValueSource', values: { source: 'measured' } }]))).toThrow(/may not be edited/);
    expect(() => checkRequest(request([{ element: VS, metadata: 'ValueSource', values: { sourceRef: 'cad://x' } }]))).toThrow(/invalid sourceRef/);
  });

  it('refuses a @ValueSource whose source is not computed (422)', () => {
    expect(() => replacementsFor(checked({ element: VS, metadata: 'ValueSource', values: { sourceRef: RUN } }), vsLoc(1), TEXT))
      .toThrow(/source is not computed/);
  });
});
