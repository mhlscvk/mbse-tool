import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../db.js', () => ({
  prisma: {
    sysMLFile: { findMany: vi.fn(), findUnique: vi.fn() },
    project: { findUnique: vi.fn() },
  },
}));
vi.mock('../mcp/events.js', () => ({ mcpEvents: { emitFileChange: vi.fn() } }));
vi.mock('./pilot-diagnostics.js', () => ({ PILOT_SOURCE: 'SysML Pilot', pilotIssues: vi.fn() }));

import { prisma } from '../db.js';
import { pilotIssues } from './pilot-diagnostics.js';
import { checkWrite, gateNote, gateRefusal, NEW_FILE_KEY } from './write-gate.js';

const mock = prisma as any;
const mockPilot = pilotIssues as ReturnType<typeof vi.fn>;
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
