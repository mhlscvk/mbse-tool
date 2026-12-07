/**
 * Payanda metadata write-back (services/payanda-writeback.ts).
 * The pilot is faked: it finds `@PayandaItem { … }` usages in the text it is sent
 * and reports their ranges the way the real `/parse` with `locate` does
 * (sysml-pilot smoke.mjs checks the real one against these same shapes).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../db.js', () => {
  const prisma: Record<string, any> = {
    project: { findUnique: vi.fn() },
    sysMLFile: { findMany: vi.fn(), updateMany: vi.fn() },
    sysmlCommit: { findFirst: vi.fn() },
    sysmlBlob: { findMany: vi.fn() },
  };
  prisma.$transaction = vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma));
  return { prisma };
});
vi.mock('./file-ops.js', () => ({
  assertOwnedPersonalProject: vi.fn(async () => ({})),
  assertContentSize: vi.fn(() => 1),
}));
vi.mock('./sysml-commits.js', async () => {
  const { createHash } = await import('crypto');
  return {
    createCommit: vi.fn(async () => 'c0ffee00-0000-4000-8000-000000000001'),
    pilotUrl: () => 'http://pilot.test',
    sha256: (t: string) => createHash('sha256').update(t, 'utf8').digest('hex'),
  };
});
vi.mock('./diagnostics-ops.js', () => ({ requestDiagnostics: vi.fn() }));
vi.mock('./pilot-diagnostics.js', () => ({ pilotIssues: vi.fn() }));
vi.mock('../mcp/events.js', () => ({ mcpEvents: { emitFileChange: vi.fn() } }));

import { prisma } from '../db.js';
import { assertOwnedPersonalProject } from './file-ops.js';
import { createCommit } from './sysml-commits.js';
import { requestDiagnostics } from './diagnostics-ops.js';
import { pilotIssues } from './pilot-diagnostics.js';
import { writeMetadata, checkRequest, WritebackError } from './payanda-writeback.js';

const p = prisma as any;
const PROJECT = '23e9761d-03ff-53b5-a604-cea0e738764a';
const BASE = 'b0000000-0000-4000-8000-000000000001';
const ID = {
  'PYD-SPD-0001': '11111111-1111-5111-8111-111111111111',
  'PYD-PSU-0042': '22222222-2222-5222-8222-222222222222',
  'PYD-HSG-0010': '33333333-3333-5333-8333-333333333333',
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

  it('pilot down → 503, nothing written', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expectError(writeMetadata(PROJECT, request([edit('PYD-SPD-0001', { revision: 'A' })]), 'u1'), 503);
    expect(p.sysMLFile.updateMany).not.toHaveBeenCalled();
  });
});
