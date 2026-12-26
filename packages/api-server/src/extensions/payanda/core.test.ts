import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  PAYANDA_CORE_SYSML, PAYANDA_CORE_FILE_NAME, declaresPayandaCore, needsPayandaCore, withPayandaCore,
} from '@systemodel/shared-types';
import { callPilot } from '../../services/sysml-commits.js';
import { pilotIssues } from '../../services/pilot-diagnostics.js';

const USES = 'package Q {\n  private import PayandaCore::*;\n  part def Kutu { @PayandaItem { partNumber = "Q-1"; } }\n}';

describe('shared PayandaCore library', () => {
  it('is the copy in shared-types/payanda (regenerate with scripts/generate-payanda-core.mjs)', () => {
    const copy = readFileSync(join(__dirname, '../../../../shared-types/payanda/PayandaCore.sysml'), 'utf8');
    expect(PAYANDA_CORE_SYSML).toBe(copy);
    expect(declaresPayandaCore(PAYANDA_CORE_SYSML)).toBe(true);
  });

  it('is added only when a file refers to PayandaCore and none declares it', () => {
    expect(needsPayandaCore([USES])).toBe(true);
    expect(needsPayandaCore(['package Q { part def A; }'])).toBe(false);
    expect(needsPayandaCore([USES, 'library package PayandaCore { }'])).toBe(false);
    expect(needsPayandaCore([USES, 'package PayandaCore;'])).toBe(false);
    expect(needsPayandaCore([USES, '// package PayandaCore is shared'])).toBe(true);

    const files = [{ name: 'Q.sysml', content: USES }];
    expect(withPayandaCore(files)).toEqual([...files, { name: PAYANDA_CORE_FILE_NAME, content: PAYANDA_CORE_SYSML }]);
    expect(withPayandaCore([{ name: 'A.sysml', content: 'package A;' }])).toEqual([{ name: 'A.sysml', content: 'package A;' }]);
  });
});

describe('pilot requests', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  const sentFiles = () => JSON.parse(fetchMock.mock.calls[0][1].body).files as { name: string }[];

  it('commit parses get the library and do not report it as a project file', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({
      pilotVersion: 'x', idScheme: 1, status: 'ok', warnings: [], roots: ['r1', 'r2'],
      files: [{ name: 'Q.sysml', status: 'ok' }, { name: PAYANDA_CORE_FILE_NAME, status: 'ok' }],
      issues: [{ file: PAYANDA_CORE_FILE_NAME, severity: 'warning', message: 'm', line: 1, column: 1 }],
      elements: [{ '@id': 'r2', '@type': 'LibraryPackage', declaredName: 'PayandaCore' }],
    }), { status: 200 }));
    const result = await callPilot('ns', [{ name: 'Q.sysml', content: USES }]);
    expect(sentFiles().map(f => f.name)).toEqual(['Q.sysml', PAYANDA_CORE_FILE_NAME]);
    expect(result.files).toEqual([{ name: 'Q.sysml', status: 'ok' }]);
    expect(result.issues).toEqual([]);
    expect(result.elements).toHaveLength(1); // the library's elements stay: models refer to them
  });

  it('a project with its own PayandaCore file is sent as it is', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ issues: [] }), { status: 200 }));
    await pilotIssues([{ name: 'Q.sysml', content: USES }, { name: 'PayandaCore.sysml', content: 'library package PayandaCore { }' }]);
    expect(sentFiles().map(f => f.name)).toEqual(['Q.sysml', 'PayandaCore.sysml']);
  });

  it('diagnostics get the library but report issues only for the project files', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({
      pilotVersion: 'x', issues: [{ file: PAYANDA_CORE_FILE_NAME, severity: 'error', message: 'm', line: 1, column: 1 }],
    }), { status: 200 }));
    const check = await pilotIssues([{ name: 'Q.sysml', content: USES }]);
    expect(sentFiles().map(f => f.name)).toEqual(['Q.sysml', PAYANDA_CORE_FILE_NAME]);
    expect(check.status).toBe('ok');
    if (check.status === 'ok') expect([...check.byFile.keys()]).toEqual(['Q.sysml']);
  });
});
