import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../db.js', () => ({
  prisma: {
    sysMLFile: { findMany: vi.fn(), findUnique: vi.fn() },
    project: { findUnique: vi.fn() },
  },
}));

vi.mock('../mcp/events.js', () => ({ mcpEvents: { emitFileChange: vi.fn() } }));

vi.mock('../lib/auth-helpers.js', () => ({ assertProjectAccess: vi.fn() }));

// The SysML Pilot is mocked separately (its transport has its own tests);
// by default it is unavailable, so these tests see Systemodel diagnostics only.
vi.mock('./pilot-diagnostics.js', () => ({
  PILOT_SOURCE: 'SysML Pilot',
  pilotIssues: vi.fn(),
}));

import { prisma } from '../db.js';
import { assertProjectAccess } from '../lib/auth-helpers.js';
import { pilotIssues } from './pilot-diagnostics.js';
import {
  formatDiagnostics,
  getFileDiagnostics,
  validateContent,
  writeDiagnosticsSummary,
  requestDiagnostics,
} from './diagnostics-ops.js';

const mock = prisma as any;
const mockAccess = assertProjectAccess as ReturnType<typeof vi.fn>;
const mockPilot = pilotIssues as ReturnType<typeof vi.fn>;

/** Pilot answers with `byKey[name]` for each file it receives. */
function pilotReturns(byKey: Record<string, any[]>) {
  mockPilot.mockImplementation(async (files: { name: string; content: string }[]) => ({
    status: 'ok',
    pilotVersion: '0.63.1',
    byFile: new Map(files.map(f => [f.name, byKey[f.name] ?? []])),
  }));
}
const pilotError = (line: number, message: string) => ({ severity: 'error', message, line, column: 3, endLine: line, endColumn: 9 });
const fetchMock = vi.fn();

/** Make diagram-service answer with `byKey[name]` for each file it receives. */
function serviceReturns(byKey: Record<string, any[]>) {
  fetchMock.mockImplementation(async (_url: string, init: any) => {
    const body = JSON.parse(init.body);
    const targets: string[] | undefined = body.targets;
    const files = body.files
      .filter((f: any) => !targets || targets.includes(f.name))
      .map((f: any) => ({ name: f.name, diagnostics: byKey[f.name] ?? [] }));
    return new Response(JSON.stringify({ files }), { status: 200 });
  });
}

const sentBody = () => JSON.parse(fetchMock.mock.calls[0][1].body);

const unknownType = (line: number, name: string) => ({
  severity: 'warning', message: `Unknown type: '${name}' is not defined`, line, column: 14, endLine: line, endColumn: 14 + name.length,
  fixes: [{ title: `Change to '${name.slice(0, -1)}'`, newText: name.slice(0, -1) }],
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', fetchMock);
  mockPilot.mockResolvedValue({ status: 'unavailable', message: 'SysML pilot unavailable' });
  delete process.env.INTERNAL_API_TOKEN;
  delete process.env.DIAGRAM_SERVICE_URL;
  mock.project.findUnique.mockResolvedValue({ payandaLinked: false });
});

afterEach(() => vi.unstubAllGlobals());

describe('formatDiagnostics', () => {
  it('counts by severity, sorts errors first, fills end positions, tags source', () => {
    const r = formatDiagnostics([
      { severity: 'info', message: 'i', line: 1, column: 1 },
      { severity: 'warning', message: 'w', line: 2, column: 3 },
      { severity: 'error', message: 'e', line: 5, column: 2 },
    ], 'f1', 'A.sysml');
    expect(r.summary).toEqual({ errors: 1, warnings: 1, infos: 1 });
    expect(r.diagnostics.map(d => d.severity)).toEqual(['error', 'warning', 'info']);
    expect(r.diagnostics[0]).toEqual({ severity: 'error', line: 5, column: 2, endLine: 5, endColumn: 3, message: 'e', source: 'Systemodel' });
    expect(r.truncated).toBe(false);
  });

  it('truncates beyond the limit but keeps full counts', () => {
    const raw = Array.from({ length: 205 }, (_, i) => ({ severity: 'warning' as const, message: `w${i}`, line: i + 1, column: 1 }));
    const r = formatDiagnostics(raw, 'f1', 'A.sysml');
    expect(r.diagnostics).toHaveLength(200);
    expect(r.summary.warnings).toBe(205);
    expect(r.truncated).toBe(true);
  });

  it('passes fix suggestions through', () => {
    const r = formatDiagnostics([unknownType(3, 'Foo1') as any], 'f1', 'A.sysml');
    expect(r.diagnostics[0].fixes).toEqual([{ title: "Change to 'Foo'", newText: 'Foo' }]);
  });
});

describe('requestDiagnostics', () => {
  it('posts to diagram-service with the internal token when configured', async () => {
    process.env.INTERNAL_API_TOKEN = 'secret';
    process.env.DIAGRAM_SERVICE_URL = 'http://127.0.0.1:9999/';
    serviceReturns({});
    await requestDiagnostics([{ name: 'a', content: 'x' }], ['a']);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:9999/internal/diagnostics');
    expect(init.headers['x-internal-token']).toBe('secret');
    expect(init.signal).toBeDefined();
  });

  it('maps network failure to 503', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(requestDiagnostics([], [])).rejects.toMatchObject({ status: 503, message: 'Diagnostics service unavailable' });
  });

  it('maps timeout to a 15s message', async () => {
    fetchMock.mockRejectedValue(Object.assign(new Error('t'), { name: 'TimeoutError' }));
    await expect(requestDiagnostics([], [])).rejects.toThrow('timed out after 15s');
  });

  it('maps non-2xx to 503', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 403 }));
    await expect(requestDiagnostics([], [])).rejects.toThrow('HTTP 403');
  });
});

describe('getFileDiagnostics', () => {
  const files = [
    { id: 'core', name: 'PayandaCore.sysml', content: 'package PayandaCore {}', projectId: 'p1' },
    { id: 'ornek', name: 'PayandaCore_Ornek.sysml', content: 'package O { private import PayandaCore::*; }', projectId: 'p1' },
  ];

  beforeEach(() => {
    mock.sysMLFile.findUnique.mockResolvedValue({ ...files[1], project: {} });
    mockAccess.mockResolvedValue({ allowed: true });
    mock.sysMLFile.findMany.mockResolvedValue(files.map(({ projectId: _p, ...f }) => f));
  });

  it('sends every project file (keyed by id) and returns the target diagnostics', async () => {
    serviceReturns({ ornek: [unknownType(3, 'PowerSupplyUnitt')] });
    const r = await getFileDiagnostics('ornek', 'u1');
    expect(sentBody()).toEqual({
      files: [{ name: 'core', content: files[0].content }, { name: 'ornek', content: files[1].content }],
      targets: ['ornek'],
    });
    expect(r.fileId).toBe('ornek');
    expect(r.fileName).toBe('PayandaCore_Ornek.sysml');
    expect(r.summary).toEqual({ errors: 0, warnings: 1, infos: 0 });
  });

  it('denies files the user cannot read', async () => {
    mockAccess.mockResolvedValue({ allowed: false });
    await expect(getFileDiagnostics('ornek', 'u1')).rejects.toThrow('not found');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockPilot).not.toHaveBeenCalled();
  });

  it('adds the SysML Pilot diagnostics with their own source; summary covers both', async () => {
    serviceReturns({ ornek: [unknownType(3, 'PowerSupplyUnitt')] });
    pilotReturns({ ornek: [pilotError(2, "mismatched input 'import' expecting '}'")], core: [pilotError(1, 'elsewhere')] });
    const r = await getFileDiagnostics('ornek', 'u1');
    expect(mockPilot).toHaveBeenCalledWith([{ name: 'core', content: files[0].content }, { name: 'ornek', content: files[1].content }], { view: true });
    expect(r.summary).toEqual({ errors: 1, warnings: 1, infos: 0 });
    expect(r.diagnostics[0]).toEqual({
      severity: 'error', line: 2, column: 3, endLine: 2, endColumn: 9,
      message: "mismatched input 'import' expecting '}'", source: 'SysML Pilot',
      // the shared error shape (platform-protokolu), next to the fields above
      kaynak: 'SysML Pilot', onem: 'hata', kod: 'sozdizimi', ileti: "mismatched input 'import' expecting '}'",
      ipucu: expect.any(String), arac: 'validate_content',
    });
    expect(r.diagnostics[1].source).toBe('Systemodel');
    expect(r.pilot).toEqual({ status: 'ok', pilotVersion: '0.63.1', errors: 1, warnings: 0, infos: 0 });
  });

  it('still answers when the pilot is unavailable, and says so', async () => {
    serviceReturns({ ornek: [unknownType(3, 'PowerSupplyUnitt')] });
    const r = await getFileDiagnostics('ornek', 'u1');
    expect(r.summary).toEqual({ errors: 0, warnings: 1, infos: 0 });
    expect(r.diagnostics.every(d => d.source === 'Systemodel')).toBe(true);
    expect(r.pilot).toEqual({ status: 'unavailable', message: 'SysML pilot unavailable' });
  });
});

describe('writeDiagnosticsSummary', () => {
  it('returns summary + first 20 diagnostics', async () => {
    mock.sysMLFile.findMany.mockResolvedValue([{ id: 'f1', name: 'A.sysml', content: '' }]);
    serviceReturns({ f1: Array.from({ length: 25 }, (_, i) => ({ severity: 'warning', message: `w${i}`, line: i + 1, column: 1 })) });
    const r = await writeDiagnosticsSummary('f1', 'A.sysml', 'p1') as any;
    expect(r.summary.warnings).toBe(25);
    expect(r.diagnostics).toHaveLength(20);
    expect(r.truncated).toBe(true);
  });

  it('does not ask the pilot (write responses stay fast)', async () => {
    mock.sysMLFile.findMany.mockResolvedValue([{ id: 'f1', name: 'A.sysml', content: '' }]);
    serviceReturns({});
    const r = await writeDiagnosticsSummary('f1', 'A.sysml', 'p1') as any;
    expect(mockPilot).not.toHaveBeenCalled();
    expect(r.pilot).toBeUndefined();
  });

  it('never throws — reports the error instead (the write already succeeded)', async () => {
    mock.sysMLFile.findMany.mockResolvedValue([{ id: 'f1', name: 'A.sysml', content: '' }]);
    fetchMock.mockRejectedValue(new TypeError('down'));
    await expect(writeDiagnosticsSummary('f1', 'A.sysml', 'p1')).resolves.toEqual({ diagnosticsError: 'Diagnostics service unavailable' });
  });

  const plain = 'part def Pcb { attribute partNumber : String = "PYD-PCB-0002"; }';

  it('adds Payanda errors in a project linked to Payanda', async () => {
    mock.project.findUnique.mockResolvedValue({ payandaLinked: true });
    mock.sysMLFile.findMany.mockResolvedValue([{ id: 'f1', name: 'A.sysml', content: plain }]);
    serviceReturns({});
    const r = await writeDiagnosticsSummary('f1', 'A.sysml', 'p1') as any;
    expect(r.summary.errors).toBe(1);
    expect(r.diagnostics[0]).toMatchObject({ source: 'Payanda', severity: 'error', line: 1 });
    expect(r.diagnostics[0].message).toMatch(/@PayandaItem/);
  });

  it('adds no Payanda warnings in an unlinked project without @PayandaItem', async () => {
    mock.sysMLFile.findMany.mockResolvedValue([{ id: 'f1', name: 'A.sysml', content: plain }]);
    serviceReturns({});
    const r = await writeDiagnosticsSummary('f1', 'A.sysml', 'p1') as any;
    expect(r.summary.warnings).toBe(0);
  });
});

describe('validateContent', () => {
  const stored = [
    { id: 'core', name: 'PayandaCore.sysml', content: 'CORE' },
    { id: 'ornek', name: 'PayandaCore_Ornek.sysml', content: 'ORNEK' },
  ];

  beforeEach(() => {
    mockAccess.mockResolvedValue({ allowed: true });
    mock.sysMLFile.findMany.mockResolvedValue(stored);
  });

  it('reports what the engineering view cannot read in the target file as warnings (source Görünüm)', async () => {
    serviceReturns({});
    mockPilot.mockImplementation(async (files: { name: string; content: string }[]) => ({
      status: 'ok', pilotVersion: '0.63.1', byFile: new Map(files.map(f => [f.name, []])),
      unmapped: [
        { id: 'a', kind: 'PortDefinition', reason: 'unsupported-kind', owner: 'P', name: 'Sig', loc: { file: 'ornek', line: 7, column: 3 } },
        { id: 'b', kind: 'PortDefinition', reason: 'unsupported-kind', owner: 'P', name: 'Other', loc: { file: 'core', line: 1 } },
      ],
    }));
    const r = await validateContent({ projectId: 'p1', fileName: 'PayandaCore_Ornek.sysml', content: 'NEW' }, 'u1');
    expect(r.diagnostics).toEqual([expect.objectContaining({ severity: 'warning', source: 'Görünüm', line: 7 })]);
    expect(r.summary).toMatchObject({ errors: 0, warnings: 1 });
  });

  it('substitutes the named file in memory and reports its diagnostics', async () => {
    serviceReturns({ ornek: [unknownType(79, 'PowerSupplyUnitt')] });
    const r = await validateContent({ projectId: 'p1', fileName: 'PayandaCore_Ornek.sysml', content: 'NEW' }, 'u1');
    expect(sentBody().files).toEqual([{ name: 'core', content: 'CORE' }, { name: 'ornek', content: 'NEW' }]);
    expect(r.fileId).toBe('ornek');
    expect(r.diagnostics[0]).toMatchObject({ line: 79, message: "Unknown type: 'PowerSupplyUnitt' is not defined" });
    expect(r.otherFiles).toEqual([]);
  });

  /**
   * Content-aware service mock: Ornek always has one pre-existing warning;
   * it gets an extra `Unknown type: 'LifecycleState'` only when core is RENAMED.
   */
  function serviceWithBaseline() {
    const preexisting = { severity: 'warning', message: 'pre-existing', line: 5, column: 1 };
    fetchMock.mockImplementation(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      const core = body.files.find((f: any) => f.name === 'core')?.content;
      const files = body.files
        .filter((f: any) => !body.targets || body.targets.includes(f.name))
        .map((f: any) => ({
          name: f.name,
          diagnostics: f.name === 'ornek'
            ? [preexisting, ...(core === 'RENAMED' ? [unknownType(12, 'LifecycleState')] : [])]
            : [],
        }));
      return new Response(JSON.stringify({ files }), { status: 200 });
    });
  }

  it('reports only diagnostics the change introduces in otherFiles (baseline diff)', async () => {
    serviceWithBaseline();
    const r = await validateContent({ projectId: 'p1', fileName: 'PayandaCore.sysml', content: 'RENAMED' }, 'u1');
    expect(r.summary).toEqual({ errors: 0, warnings: 0, infos: 0 });
    expect(r.otherFiles).toHaveLength(1);
    expect(r.otherFiles[0]).toMatchObject({ fileId: 'ornek', fileName: 'PayandaCore_Ornek.sysml', preexisting: 1 });
    expect(r.otherFiles[0].diagnostics.map(d => d.message)).toEqual(["Unknown type: 'LifecycleState' is not defined"]);
    expect(r.otherFiles[0].summary).toEqual({ errors: 0, warnings: 1, infos: 0 });
    // second call = baseline over the saved project, restricted to the sibling
    const baselineBody = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(baselineBody.files).toEqual([{ name: 'core', content: 'CORE' }, { name: 'ornek', content: 'ORNEK' }]);
    expect(baselineBody.targets).toEqual(['ornek']);
  });

  it('omits siblings whose problems all pre-exist', async () => {
    serviceWithBaseline();
    const r = await validateContent({ projectId: 'p1', fileName: 'PayandaCore.sysml', content: 'harmless edit' }, 'u1');
    expect(r.otherFiles).toEqual([]);
  });

  it('skips the baseline request when no sibling has problems', async () => {
    serviceReturns({});
    await validateContent({ projectId: 'p1', fileName: 'PayandaCore.sysml', content: 'X' }, 'u1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('applies overrides to sibling files', async () => {
    serviceReturns({ ornek: [unknownType(80, 'LifecycleState')] });
    const r = await validateContent({
      projectId: 'p1', fileName: 'PayandaCore_Ornek.sysml', content: 'ORNEK+attr',
      overrides: [{ fileName: 'PayandaCore.sysml', content: 'RENAMED' }],
    }, 'u1');
    expect(sentBody().files).toEqual([{ name: 'core', content: 'RENAMED' }, { name: 'ornek', content: 'ORNEK+attr' }]);
    expect(r.diagnostics[0].message).toContain('LifecycleState');
  });

  it('treats an unknown file name as a new file (normalized to .sysml)', async () => {
    serviceReturns({});
    const r = await validateContent({ projectId: 'p1', fileName: 'Draft', content: 'X' }, 'u1');
    const body = sentBody();
    expect(body.files).toHaveLength(3);
    expect(body.files[2]).toEqual({ name: '__validate_target__', content: 'X' });
    expect(r.fileId).toBeNull();
    expect(r.fileName).toBe('Draft.sysml');
  });

  it('adds the pilot diagnostics of the checked content', async () => {
    serviceReturns({});
    pilotReturns({ ornek: [pilotError(4, "Couldn't resolve reference to Type 'Wheel'.")] });
    const r = await validateContent({ projectId: 'p1', fileName: 'PayandaCore_Ornek.sysml', content: 'NEW' }, 'u1');
    expect(mockPilot.mock.calls[0][0]).toEqual([{ name: 'core', content: 'CORE' }, { name: 'ornek', content: 'NEW' }]);
    expect(r.summary.errors).toBe(1);
    expect(r.diagnostics[0]).toMatchObject({ source: 'SysML Pilot', line: 4 });
    expect(r.pilot).toMatchObject({ status: 'ok', errors: 1 });
  });

  /** Pilot mock: ornek always has a pre-existing pilot error; a new one appears only when core is RENAMED. */
  function pilotWithBaseline() {
    mockPilot.mockImplementation(async (files: { name: string; content: string }[]) => {
      const core = files.find(f => f.name === 'core')?.content;
      return {
        status: 'ok', pilotVersion: '0.63.1',
        byFile: new Map(files.map(f => [f.name, f.name === 'ornek'
          ? [pilotError(1, 'pre-existing pilot error'), ...(core === 'RENAMED' ? [pilotError(12, "Couldn't resolve reference to Type 'LifecycleState'.")] : [])]
          : []])),
      };
    });
  }

  it('diffs the pilot sibling diagnostics against a pilot baseline too', async () => {
    serviceReturns({});
    pilotWithBaseline();
    const r = await validateContent({ projectId: 'p1', fileName: 'PayandaCore.sysml', content: 'RENAMED' }, 'u1');
    expect(mockPilot).toHaveBeenCalledTimes(2);
    expect(mockPilot.mock.calls[1][0]).toEqual([{ name: 'core', content: 'CORE' }, { name: 'ornek', content: 'ORNEK' }]);
    expect(r.otherFiles).toHaveLength(1);
    expect(r.otherFiles[0].diagnostics.map(d => [d.source, d.message]))
      .toEqual([['SysML Pilot', "Couldn't resolve reference to Type 'LifecycleState'."]]);
    expect(r.otherFiles[0].preexisting).toBe(1);
  });

  it('leaves pilot sibling diagnostics out when the pilot baseline is unavailable', async () => {
    serviceReturns({});
    pilotWithBaseline();
    mockPilot.mockImplementationOnce(mockPilot.getMockImplementation()!)
      .mockResolvedValueOnce({ status: 'unavailable', message: 'SysML pilot timed out after 20s' });
    const r = await validateContent({ projectId: 'p1', fileName: 'PayandaCore.sysml', content: 'RENAMED' }, 'u1');
    expect(r.otherFiles).toEqual([]);
  });

  it('denies projects the user cannot read', async () => {
    mockAccess.mockResolvedValue({ allowed: false });
    await expect(validateContent({ projectId: 'p1', fileName: 'a.sysml', content: '' }, 'u1')).rejects.toThrow('not found');
  });

  it('enforces the content size limit', async () => {
    const big = 'x'.repeat(10 * 1024 * 1024 + 1);
    await expect(validateContent({ projectId: 'p1', fileName: 'a.sysml', content: big }, 'u1')).rejects.toThrow('exceeds');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('adds Payanda errors for the checked content in a linked project, duplicates against the saved siblings', async () => {
    mock.project.findUnique.mockResolvedValue({ payandaLinked: true });
    mock.sysMLFile.findMany.mockResolvedValue([
      { id: 'a', name: 'A.sysml', content: 'part def X { @PayandaItem { partNumber = "QC-BUT-0001"; } }' },
    ]);
    serviceReturns({});
    const r = await validateContent({
      projectId: 'p1', fileName: 'B.sysml', content: 'part def Y { @PayandaItem { partNumber = "QC-BUT-0001"; } }',
    }, 'u1');
    expect(r.diagnostics).toHaveLength(1);
    expect(r.diagnostics[0]).toMatchObject({ source: 'Payanda', severity: 'error' });
    expect(r.diagnostics[0].message).toMatch(/used 2 times .*also in A\.sysml/);
    expect(r.otherFiles).toEqual([]);
  });

  it('never writes', async () => {
    serviceReturns({});
    await validateContent({ projectId: 'p1', fileName: 'PayandaCore.sysml', content: 'X' }, 'u1');
    expect(Object.keys(mock.sysMLFile)).toEqual(['findMany', 'findUnique']); // no write methods exist on the mock
  });
});
