import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../db.js', () => ({
  prisma: {
    sysMLFile: { findMany: vi.fn(), findUnique: vi.fn() },
    project: { findUnique: vi.fn() },
  },
}));
vi.mock('../mcp/events.js', () => ({ mcpEvents: { emitFileChange: vi.fn() } }));
vi.mock('./engineering-view.js', () => ({ storedUnmappedFor: vi.fn() }));
vi.mock('./pilot-diagnostics.js', () => ({ PILOT_SOURCE: 'SysML Pilot', pilotIssues: vi.fn() }));

import { prisma } from '../db.js';
import { pilotIssues } from './pilot-diagnostics.js';
import { storedUnmappedFor } from './engineering-view.js';
import { checkWrite, checkWrites, gateNote, gateRefusal, NEW_FILE_KEY } from './write-gate.js';

const mock = prisma as any;
const mockPilot = pilotIssues as ReturnType<typeof vi.fn>;
const mockStored = storedUnmappedFor as ReturnType<typeof vi.fn>;
const fetchMock = vi.fn();

const err = (line: number, message: string) => ({ severity: 'error', message, line, column: 3, endLine: line, endColumn: 9 });
const ACCESSIBLE = 'Must be an accessible feature (use dot notation for nesting)';

/** diagram-service: errors by (file key, content predicate). */
function serviceErrors(fn: (name: string, content: string) => any[]) {
  fetchMock.mockImplementation(async (_url: string, init: any) => {
    const body = JSON.parse(init.body);
    return new Response(JSON.stringify({
      files: body.files.map((f: any) => ({ name: f.name, diagnostics: fn(f.name, f.content) })),
    }), { status: 200 });
  });
}
function pilotErrors(fn: (name: string, content: string) => any[]) {
  mockPilot.mockImplementation(async (files: { name: string; content: string }[]) => ({
    status: 'ok', pilotVersion: '0.63.1', byFile: new Map(files.map(f => [f.name, fn(f.name, f.content)])),
  }));
}

const STORED = [
  { id: 'f1', name: 'Device.sysml', content: 'package Device {\n  part def ControlUnit {\n    perform action manageQueue;\n  }\n}' },
  { id: 'f2', name: 'Other.sysml', content: 'package Other {}' },
];

beforeEach(() => {
  vi.clearAllMocks();
  mockStored.mockResolvedValue(null);
  vi.stubGlobal('fetch', fetchMock);
  mock.sysMLFile.findMany.mockResolvedValue(STORED);
  serviceErrors(() => []);
  pilotErrors(() => []);
});
afterEach(() => vi.unstubAllGlobals());

describe('checkWrite', () => {
  it('a clean write passes, checked by both engines', async () => {
    const g = await checkWrite('p1', { fileId: 'f1', fileName: 'Device.sysml', content: STORED[0].content + '\n' });
    expect(g).toMatchObject({ ok: true, checked: true, pilot: 'ok', introducedCount: 0 });
    expect(gateNote(g)).toBe('Checked before saving (Systemodel parser and SysML Pilot): no new errors.');
  });

  it('refuses a write that adds a pilot error, with the hint, and saves nothing', async () => {
    const bad = STORED[0].content.replace('perform action', 'action') + '\npackage X { allocate a to cu.manageQueue; }';
    pilotErrors((name, content) => (name === 'f1' && content === bad ? [{ ...err(6, ACCESSIBLE), column: 27 }] : []));
    const g = await checkWrite('p1', { fileId: 'f1', fileName: 'Device.sysml', content: bad });
    expect(g.ok).toBe(false);
    expect(g.introducedCount).toBe(1);
    expect(g.introduced[0]).toMatchObject({ fileName: 'Device.sysml', source: 'SysML Pilot', severity: 'error' });
    expect(g.introduced[0].hint).toContain('perform action manageQueue');
    expect(g.introduced[0].fixes?.[0].range).toEqual({ startLine: 3, startColumn: 5, endLine: 3, endColumn: 11 });
    const text = gateRefusal(g);
    expect(text).toMatch(/^Not saved: this write would add 1 error\(s\)/);
    expect(JSON.parse(text.slice(text.indexOf('{'))).introducedErrors).toHaveLength(1);
    expect(mock.sysMLFile.findUnique).not.toHaveBeenCalled();
  });

  it('errors the project already had do not block, even when the line moves', async () => {
    serviceErrors((name, content) => (name === 'f1'
      ? [err(content.startsWith('\n') ? 4 : 3, "Unknown keyword 'foo'")] : []));
    const g = await checkWrite('p1', { fileId: 'f1', fileName: 'Device.sysml', content: '\n' + STORED[0].content });
    expect(g).toMatchObject({ ok: true, introducedCount: 0, preexistingCount: 1 });
    expect(gateNote(g)).toContain('1 error(s) the project already had remain');
  });

  it('a second copy of an existing error is new', async () => {
    serviceErrors((name, content) => (name === 'f1'
      ? (content.includes('again') ? [err(3, 'E'), err(7, 'E')] : [err(3, 'E')]) : []));
    const g = await checkWrite('p1', { fileId: 'f1', fileName: 'Device.sysml', content: STORED[0].content + '\nagain' });
    expect(g).toMatchObject({ ok: false, introducedCount: 1, preexistingCount: 1 });
  });

  it('pilot unavailable: decides with the Systemodel parser alone and says so', async () => {
    mockPilot.mockResolvedValue({ status: 'unavailable', message: 'SysML pilot unavailable' });
    const g = await checkWrite('p1', { fileId: 'f1', fileName: 'Device.sysml', content: 'x' });
    expect(g).toMatchObject({ ok: true, pilot: { unavailable: 'SysML pilot unavailable' } });
    expect(gateNote(g)).toContain('Systemodel parser only');
  });

  it('pilot answers for the change but not for the baseline: its errors are left out', async () => {
    let call = 0;
    mockPilot.mockImplementation(async (files: { name: string; content: string }[]) => (++call === 1
      ? { status: 'ok', pilotVersion: '0.63.1', byFile: new Map(files.map(f => [f.name, f.name === 'f1' ? [err(1, 'P')] : []])) }
      : { status: 'unavailable', message: 'timeout' }));
    const g = await checkWrite('p1', { fileId: 'f1', fileName: 'Device.sysml', content: 'y' });
    expect(g).toMatchObject({ ok: true, pilot: { unavailable: 'timeout' } });
  });

  it('diagram-service down: the write goes ahead unchecked', async () => {
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));
    const g = await checkWrite('p1', { fileId: 'f1', fileName: 'Device.sysml', content: 'z' });
    expect(g).toMatchObject({ ok: true, checked: false });
    expect(gateNote(g)).toMatch(/^Not checked before saving/);
  });

  it('create_file: the new file is checked next to the stored ones', async () => {
    serviceErrors(name => (name === NEW_FILE_KEY ? [err(2, 'Syntax error')] : []));
    const g = await checkWrite('p1', { fileId: null, fileName: 'New.sysml', content: 'package New { part }' });
    expect(g.ok).toBe(false);
    expect(g.introduced[0].fileName).toBe('New.sysml');
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body).files.map((f: any) => f.name);
    expect(sent).toEqual(['f1', 'f2', NEW_FILE_KEY]);
  });

  it('a change that breaks a sibling file is refused, the changed file listed first', async () => {
    serviceErrors((name, content) => {
      if (name === 'f1' && content === 'renamed') return [err(1, 'E1')];
      if (name === 'f2' && fetchMock.mock.calls.length === 1) return [err(1, "Unknown type 'ControlUnit'")];
      return [];
    });
    const g = await checkWrite('p1', { fileId: 'f1', fileName: 'Device.sysml', content: 'renamed' });
    expect(g.introducedCount).toBe(2);
    expect(g.introduced.map(d => d.fileName)).toEqual(['Device.sysml', 'Other.sysml']);
  });

  it('checkWrites: two changed files are checked together, the first one leading', async () => {
    serviceErrors((name, content) => (content.startsWith('bad') ? [err(1, `E ${name}`)] : []));
    const g = await checkWrites('p1', [
      { fileId: 'f2', fileName: 'Other.sysml', content: 'bad 2' },
      { fileId: 'f1', fileName: 'Device.sysml', content: 'bad 1' },
    ]);
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body).files;
    expect(sent.map((f: any) => f.content).sort()).toEqual(['bad 1', 'bad 2']);
    expect(g.introduced.map(d => d.fileName)).toEqual(['Other.sysml', 'Device.sysml']);
    const ok = await checkWrites('p1', [{ fileId: 'f1', fileName: 'Device.sysml', content: 'fine' }, { fileId: 'f2', fileName: 'Other.sysml', content: 'fine too' }]);
    expect(ok.ok).toBe(true);
  });

  it('edit refusals say positions are after the edit', async () => {
    serviceErrors(name => (name === 'f1' ? [err(1, 'E')] : []));
    const g = await checkWrite('p1', { fileId: 'f1', fileName: 'Device.sysml', content: 'bad' });
    expect(gateRefusal(g, 'edit')).toContain('as it would be after your edit');
  });

  it('warnings never block', async () => {
    serviceErrors(name => (name === 'f1' ? [{ ...err(1, "Unknown type: 'X'"), severity: 'warning' }] : []));
    const g = await checkWrite('p1', { fileId: 'f1', fileName: 'Device.sysml', content: 'w' });
    expect(g.ok).toBe(true);
  });
});

describe('checkWrite in a project linked to Payanda', () => {
  const ITEM = (pn: string, rev = 'A') => `@PayandaItem { partNumber = "${pn}"; revision = "${rev}"; lifecycle = LifecycleState::draft; }`;
  const LINKED = [{ id: 'f1', name: 'Device.sysml', content: `package Device {\n  part def Kapak {\n    ${ITEM('PYD-QUE-0001')}\n  }\n}` }];
  let payandaAnswer: ((numbers: string[]) => Response) | null;

  beforeEach(() => {
    mock.project.findUnique.mockResolvedValue({ payandaLinked: true });
    mock.sysMLFile.findMany.mockResolvedValue(LINKED);
    payandaAnswer = numbers => new Response(JSON.stringify({ results: Object.fromEntries(numbers.map(n => [n, 'ok'])) }));
    fetchMock.mockImplementation(async (url: string, init: any) => {
      const body = JSON.parse(init.body);
      if (String(url).endsWith('/internal/part-numbers/check')) {
        if (!payandaAnswer) throw new Error('ECONNREFUSED');
        return payandaAnswer(body.numbers);
      }
      return new Response(JSON.stringify({ files: body.files.map((f: any) => ({ name: f.name, diagnostics: [] })) }));
    });
  });

  const write = (content: string) => checkWrite('p1', { fileId: 'f1', fileName: 'Device.sysml', content });
  const withPart = (pn: string) => LINKED[0].content.replace(/\n}$/, `\n  part def Yeni {\n    ${ITEM(pn)}\n  }\n}`);

  it('a new part with a number Payanda gave out is saved; the number was asked about', async () => {
    const g = await write(withPart('PYD-482913'));
    expect(g).toMatchObject({ ok: true, payandaNumbers: 'ok' });
    const call = fetchMock.mock.calls.find(c => String(c[0]).endsWith('/internal/part-numbers/check'))!;
    expect(String(call[0])).toBe('http://127.0.0.1:8090/internal/part-numbers/check');
    expect(JSON.parse(call[1].body)).toMatchObject({ numbers: ['PYD-482913'] });
    expect(gateNote(g)).toContain('Payanda rules');
  });

  it('refuses an invented number and one of another project', async () => {
    payandaAnswer = () => new Response(JSON.stringify({ results: { 'PYD-482913': 'not_issued' } }));
    let g = await write(withPart('PYD-482913'));
    expect(g.ok).toBe(false);
    expect(g.introduced[0]).toMatchObject({ source: 'Payanda', severity: 'error', line: 6 });
    expect(g.introduced[0].message).toMatch(/was not given out by Payanda.*next_part_number/);
    payandaAnswer = () => new Response(JSON.stringify({ results: { 'PYD-482913': 'used_elsewhere' } }));
    g = await write(withPart('PYD-482913'));
    expect(g.introduced[0].message).toMatch(/another Payanda project/);
  });

  it('Payanda unreachable: the write is saved and the response says the numbers were not checked', async () => {
    payandaAnswer = null;
    const g = await write(withPart('PYD-482913'));
    expect(g).toMatchObject({ ok: true, payandaNumbers: { unavailable: 'Payanda unavailable' } });
    expect(gateNote(g)).toMatch(/New part numbers were not checked with Payanda/);
  });

  it('Payanda refuses our token (401): a new part number is not saved, and the refusal says why and what to do', async () => {
    payandaAnswer = () => new Response('unauthorized', { status: 401 });
    const g = await write(withPart('PYD-482913'));
    expect(g.ok).toBe(false);
    expect(g.introduced[0]).toMatchObject({ source: 'Payanda', severity: 'error', line: 6 });
    expect(g.introduced[0].message).toMatch(/refused Systemodel's service token \(401\).*PAYANDA_INTERNAL_SECRET.*administrator/s);
  });

  it('Payanda refuses our token: a write without a new part number is still saved', async () => {
    payandaAnswer = () => new Response('unauthorized', { status: 401 });
    const g = await write('// yorum\n' + LINKED[0].content);
    expect(g.ok).toBe(true);
    expect(fetchMock.mock.calls.some(c => String(c[0]).endsWith('/internal/part-numbers/check'))).toBe(false);
  });

  it('refuses a changed part number or revision of an existing part, with the value to keep', async () => {
    const g = await write(LINKED[0].content.replace('"PYD-QUE-0001"', '"PYD-482913"').replace('revision = "A"', 'revision = "B"'));
    expect(g.ok).toBe(false);
    const msgs = g.introduced.map(d => d.message).join('\n');
    expect(msgs).toMatch(/partNumber = "PYD-QUE-0001"/);
    expect(msgs).toMatch(/revision .* changed from A to B/);
  });

  it('a Payanda error the project already had does not block', async () => {
    const dup = `package Device {\n  part def Kapak {\n    ${ITEM('PYD-QUE-0001')}\n  }\n  part def Ikiz {\n    ${ITEM('PYD-QUE-0001')}\n  }\n}`;
    mock.sysMLFile.findMany.mockResolvedValue([{ ...LINKED[0], content: dup }]);
    const g = await write('// yorum\n' + dup);
    expect(g).toMatchObject({ ok: true, preexistingCount: 2 });
  });

  it('unlinked project: Payanda findings never block', async () => {
    mock.project.findUnique.mockResolvedValue({ payandaLinked: false });
    const g = await write(LINKED[0].content.replace('"PYD-QUE-0001"', '"PYD-482913"'));
    expect(g.ok).toBe(true);
    expect(g.payandaNumbers).toBeUndefined();
  });
});

describe('view warnings (engineering view, step 4)', () => {
  const unmapped = (name: string, file: string) => ({ id: 'x', kind: 'PortDefinition', reason: 'unsupported-kind', owner: 'Device', name, loc: { file, line: 4, column: 3 } });
  /** Pilot answers with `entries` when asked for the view (candidate: content contains PORT; saved project: none unless `saved`). */
  function viewPilot(saved: ReturnType<typeof unmapped>[]) {
    mockPilot.mockImplementation(async (files: { name: string; content: string }[], opts?: { view?: boolean }) => ({
      status: 'ok', pilotVersion: '0.63.1', byFile: new Map(files.map(f => [f.name, []])),
      ...(opts?.view ? { unmapped: files.some(f => f.content.includes('PORT'))
        ? (saved.length ? saved : [unmapped('p1', 'f1')]) : saved } : {}),
    }));
  }
  const withPort = STORED[0].content + '\n// PORT';

  it('a write that adds an unreadable construct is saved, with a warning in the note', async () => {
    viewPilot([]);
    const g = await checkWrite('p1', { fileId: 'f1', fileName: 'Device.sysml', content: withPort });
    expect(g.ok).toBe(true);
    expect(g.viewWarnings?.get('f1')?.[0]).toMatchObject({ severity: 'warning', source: 'Görünüm', line: 4 });
    expect(gateNote(g)).toContain('Warning (source "Görünüm"): 1 new construct');
    expect(gateNote(g)).toContain('PortDefinition "p1" in Device');
    // candidate asked with view, then the saved project to tell what is new
    expect(mockPilot.mock.calls.map(c => c[1])).toEqual([{ view: true }, { view: true }]); // no stored view: the pilot is the fallback
  });

  it('constructs the project already had are not new', async () => {
    viewPilot([unmapped('p1', 'f1')]);
    const g = await checkWrite('p1', { fileId: 'f1', fileName: 'Device.sysml', content: withPort });
    expect(g.viewWarnings).toBeUndefined();
    expect(gateNote(g)).not.toContain('Görünüm');
  });

  it('a clean write asks the pilot once and adds no warning', async () => {
    viewPilot([]);
    const g = await checkWrite('p1', { fileId: 'f1', fileName: 'Device.sysml', content: STORED[0].content + '\n' });
    expect(g.viewWarnings).toBeUndefined();
    expect(mockPilot).toHaveBeenCalledTimes(1);
  });

  it('compares with the stored view of the newest commit and asks the pilot only once', async () => {
    viewPilot([]);
    mockStored.mockResolvedValue([]);
    const g = await checkWrite('p1', { fileId: 'f1', fileName: 'Device.sysml', content: withPort });
    expect(g.viewWarnings?.get('f1')).toHaveLength(1);
    expect(mockPilot).toHaveBeenCalledTimes(1);
    expect(mockStored).toHaveBeenCalledWith('p1', expect.arrayContaining([expect.objectContaining({ name: 'f1' })]));
  });

  it('a stored view that already has the construct leaves no warning', async () => {
    viewPilot([]);
    mockStored.mockResolvedValue([unmapped('p1', 'f1')]);
    const g = await checkWrite('p1', { fileId: 'f1', fileName: 'Device.sysml', content: withPort });
    expect(g.viewWarnings).toBeUndefined();
    expect(g.viewCompare).toBeUndefined();
  });

  it('no stored view and no pilot: the response says the comparison could not be made, never silence', async () => {
    let call = 0;
    mockPilot.mockImplementation(async (files: { name: string; content: string }[]) => (++call === 1
      ? { status: 'ok', pilotVersion: '0.63.1', byFile: new Map(files.map(f => [f.name, []])), unmapped: [unmapped('p1', 'f1')] }
      : { status: 'unavailable', message: 'busy' }));
    const g = await checkWrite('p1', { fileId: 'f1', fileName: 'Device.sysml', content: withPort });
    expect(g.ok).toBe(true);
    expect(g.viewWarnings).toBeUndefined();
    expect(g.viewCompare).toEqual({ unavailable: 'busy' });
    expect(gateNote(g)).toContain('could not be told (busy)');
  });
});
