/** MCP and the AI chat change files other people change too: a write based on an older text is refused. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ row: { id: 'f1', projectId: 'p1', name: 'M.sysml', content: '', size: 0, project: { ownerId: 'u1' } }, duringCheck: null as null | (() => void) }));
vi.mock('../db.js', () => {
  const read = async () => ({ ...db.row });
  const write = async ({ data }: { data: object }) => { Object.assign(db.row, data); return { ...db.row }; };
  const sysMLFile = {
    findUnique: read,
    findFirst: read,
    update: write,
    updateMany: async ({ where, data }: { where: { content: string }; data: object }) => {
      if (where.content !== db.row.content) return { count: 0 };
      await write({ data }); return { count: 1 };
    },
  };
  const project = { findUnique: async () => ({ id: 'p1', ownerId: 'u1', isSystem: false, projectType: 'USER' }) };
  return { prisma: { sysMLFile, project, $transaction: (run: (tx: unknown) => unknown) => run({ sysMLFile }) } };
});
vi.mock('../lib/auth-helpers.js', () => ({ assertProjectAccess: vi.fn(async () => ({ allowed: true })), assertWriteAccess: vi.fn() }));
vi.mock('../services/project-change.js', () => ({ projectChanged: vi.fn(async () => null) }));
vi.mock('../services/write-gate.js', () => ({ checkWrite: vi.fn(async () => { db.duringCheck?.(); return { ok: true }; }), gateNote: () => '', gateRefusal: () => '' }));
vi.mock('../services/diagnostics-ops.js', () => ({ writeDiagnosticsSummary: vi.fn(async () => ({})) }));

import { registerTools } from './tools.js';
import { executeToolCall, type SeenVersions } from '../ai/tools.js';
import { checkWrite } from '../services/write-gate.js';
import { contentVersion } from '../lib/content-version.js';

type Handler = (args: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>;
const tools = new Map<string, { description: string; schema: Record<string, { isOptional(): boolean }>; handler: Handler }>();
registerTools({ tool: (name: string, description: string, schema: never, handler: Handler) => { tools.set(name, { description, schema, handler }); } } as never, 'u1');
const mcp = async (name: string, args: object) => { const r = await tools.get(name)!.handler({ fileId: 'f1', ...args }); return { text: r.content[0].text, isError: r.isError ?? false }; };
const someoneSaves = (content: string) => { db.row.content = content; };

beforeEach(() => { db.row.content = 'package M {\n}\n'; db.duringCheck = null; vi.mocked(checkWrite).mockClear(); });

describe('MCP', () => {
  const versionOf = async () => /^Version: ([0-9a-f]{64})$/m.exec((await mcp('read_file', {})).text)![1];

  it('read_file gives the version that update_file takes, and says so', async () => {
    expect(tools.get('update_file')!.description).toContain('baseVersion');
    expect(tools.get('update_file')!.schema.baseVersion.isOptional()).toBe(true);
    const saved = await mcp('update_file', { content: 'bir', baseVersion: await versionOf() });
    expect(saved.isError).toBe(false);
    expect(saved.text).toContain(contentVersion('bir'));
    expect(db.row.content).toBe('bir');
  });

  it('a file changed since is not replaced, and the slow check is not run for it', async () => {
    const baseVersion = await versionOf();
    someoneSaves('onların');
    const refused = await mcp('update_file', { content: 'ajanın', baseVersion });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('has changed');
    expect(db.row.content).toBe('onların');
    expect(checkWrite).not.toHaveBeenCalled();
  });

  it('nor is one that changes while the write is being checked', async () => {
    const baseVersion = await versionOf();
    db.duringCheck = () => someoneSaves('onların');
    expect((await mcp('update_file', { content: 'ajanın', baseVersion })).isError).toBe(true);
    expect(db.row.content).toBe('onların');
  });

  it('without a base version it replaces the file as before', async () => {
    someoneSaves('onların');
    expect((await mcp('update_file', { content: 'ajanın' })).isError).toBe(false);
    expect(db.row.content).toBe('ajanın');
  });
});

describe('AI chat', () => {
  const edit = { startLine: 1, startColumn: 9, endLine: 1, endColumn: 10, newText: 'N' };
  const chat = (seen: SeenVersions) => (name: string, args: object = {}) => executeToolCall('u1', name, { fileId: 'f1', ...args }, undefined, seen);

  it('a file changed since the model saw it is neither edited nor replaced until it is read again', async () => {
    const call = chat(new Map([['f1', contentVersion(db.row.content)]])); // the text in the chat's context
    someoneSaves('// yeni satır\npackage M {\n}\n');
    for (const refused of [await call('apply_edit', edit), await call('update_file', { content: 'x' }), await call('apply_edit', edit)]) {
      expect(refused.isError).toBe(true);
      expect(refused.result).toContain('read_file');
    }
    expect(db.row.content).toBe('// yeni satır\npackage M {\n}\n');
    await call('read_file');
    expect((await call('apply_edit', { ...edit, startLine: 2, endLine: 2 })).isError).toBe(false);
    expect(db.row.content).toBe('// yeni satır\npackage N {\n}\n');
  });

  it('its own changes in the same request are not a conflict', async () => {
    const call = chat(new Map());
    await call('read_file');
    expect((await call('apply_edit', edit)).isError).toBe(false);
    expect((await call('update_file', { content: 'package A {}' })).isError).toBe(false);
    expect((await call('apply_edit', edit)).isError).toBe(false);
    expect(db.row.content).toBe('package N {}');
  });

  it('a file it has not read is written as before', async () => {
    expect((await chat(new Map())('update_file', { content: 'x' })).isError).toBe(false);
    expect(db.row.content).toBe('x');
  });
});
