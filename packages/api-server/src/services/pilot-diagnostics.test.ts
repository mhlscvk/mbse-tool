import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { pilotIssues, toDiagnostic } from './pilot-diagnostics.js';

const fetchMock = vi.fn();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', fetchMock);
  delete process.env.INTERNAL_API_TOKEN;
  delete process.env.SYSML_PILOT_URL;
});
afterEach(() => vi.unstubAllGlobals());

describe('toDiagnostic', () => {
  it('keeps 1-based positions and the exclusive end column', () => {
    expect(toDiagnostic({ file: 'a', severity: 'error', line: 2, column: 3, endLine: 2, endColumn: 9, message: 'm' }))
      .toEqual({ severity: 'error', message: 'm', line: 2, column: 3, endLine: 2, endColumn: 9 });
  });
  it('maps file-level issues (line 0) to line 1 and fills a missing end', () => {
    expect(toDiagnostic({ file: 'a', severity: 'error', line: 0, column: 0, message: 'Parse failed' }))
      .toEqual({ severity: 'error', message: 'Parse failed', line: 1, column: 1, endLine: 1, endColumn: 2 });
  });
  it('treats unknown severities as info', () => {
    expect(toDiagnostic({ file: 'a', severity: 'ignore' as any, line: 1, column: 1, message: 'x' }).severity).toBe('info');
  });
});

describe('pilotIssues', () => {
  const files = [{ name: 'f1', content: 'A' }, { name: 'f2', content: 'B' }];

  it('asks for issues only, with the internal token, and groups by file', async () => {
    process.env.INTERNAL_API_TOKEN = 'secret';
    process.env.SYSML_PILOT_URL = 'http://127.0.0.1:9998/';
    fetchMock.mockResolvedValue(json({
      pilotVersion: '0.63.1', status: 'partial',
      issues: [
        { file: 'f2', severity: 'error', line: 4, column: 14, endLine: 4, endColumn: 19, message: "Couldn't resolve reference to Type 'Wheel'." },
        { file: 'other', severity: 'error', line: 1, column: 1, message: 'ignored: not sent' },
      ],
    }));
    const r = await pilotIssues(files);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:9998/parse');
    expect(init.headers['x-internal-token']).toBe('secret');
    expect(JSON.parse(init.body)).toMatchObject({ issuesOnly: true, files });
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.pilotVersion).toBe('0.63.1');
    expect(r.byFile.get('f1')).toEqual([]);
    expect(r.byFile.get('f2')).toEqual([{ severity: 'error', message: "Couldn't resolve reference to Type 'Wheel'.", line: 4, column: 14, endLine: 4, endColumn: 19 }]);
    expect(r.byFile.has('other')).toBe(false);
  });

  it.each([
    ['network failure', () => fetchMock.mockRejectedValue(new TypeError('fetch failed')), 'SysML pilot unavailable'],
    ['timeout', () => fetchMock.mockRejectedValue(Object.assign(new Error('t'), { name: 'TimeoutError' })), 'SysML pilot timed out after 20s'],
    ['loading (503)', () => fetchMock.mockResolvedValue(json({ error: 'Pilot is loading' }, 503)), 'SysML pilot is loading'],
    ['HTTP error', () => fetchMock.mockResolvedValue(json({ error: 'x' }, 401)), 'SysML pilot returned HTTP 401'],
    ['truncated body', () => fetchMock.mockResolvedValue(new Response('{"issues": [', { status: 200 })), 'SysML pilot returned an incomplete response'],
    ['no issues list', () => fetchMock.mockResolvedValue(json({ status: 'ok' })), 'SysML pilot returned no issues list'],
  ])('never throws: %s → unavailable', async (_name, arrange, message) => {
    arrange();
    await expect(pilotIssues(files)).resolves.toEqual({ status: 'unavailable', message });
  });
});

describe('pilotIssues with view', () => {
  it('asks for the view instead of issuesOnly and returns what the view cannot read', async () => {
    process.env.SYSML_PILOT_URL = 'http://127.0.0.1:9998/';
    const entry = { id: 'a', kind: 'PortDefinition', reason: 'unsupported-kind', loc: { file: 'f1', line: 2 } };
    fetchMock.mockResolvedValue(json({ pilotVersion: '0.63.1', issues: [], unmapped: [entry] }));
    const r = await pilotIssues([{ name: 'f1', content: 'A' }], { view: true });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.view).toBe(true);
    expect(body.issuesOnly).toBeUndefined();
    expect(r.status === 'ok' && r.unmapped).toEqual([entry]);
  });
});

