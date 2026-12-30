import { describe, it, expect, vi } from 'vitest';

// Mock Prisma to avoid initialization error
vi.mock('../db.js', () => ({ prisma: {} }));
vi.mock('../mcp/events.js', () => ({ mcpEvents: { emitFileChange: vi.fn() } }));

import { AI_TOOLS } from './tools.js';

describe('AI tool schema definitions', () => {
  // Least-privilege: only read + update tools exposed (no create_file, delete_file)
  const EXPECTED_TOOLS = [
    'list_projects', 'list_files', 'read_file',
    'update_file', 'apply_edit', 'search_files',
  ];

  it('exports all expected tools', () => {
    const names = AI_TOOLS.map(t => t.name);
    for (const expected of EXPECTED_TOOLS) {
      expect(names).toContain(expected);
    }
  });

  it('no tool has duplicate parameter names', () => {
    for (const tool of AI_TOOLS) {
      const propKeys = Object.keys(tool.parameters.properties);
      expect(new Set(propKeys).size).toBe(propKeys.length);
    }
  });

  it('all parameter properties have type and description', () => {
    for (const tool of AI_TOOLS) {
      for (const [key, prop] of Object.entries(tool.parameters.properties)) {
        const p = prop as { type?: string; description?: string };
        expect(p.type, `${tool.name}.${key} missing type`).toBeTruthy();
        expect(p.description, `${tool.name}.${key} missing description`).toBeTruthy();
      }
    }
  });

  it('apply_edit requires all necessary position parameters', () => {
    const applyEdit = AI_TOOLS.find(t => t.name === 'apply_edit')!;
    expect(applyEdit.parameters.required).toContain('fileId');
    expect(applyEdit.parameters.required).toContain('startLine');
    expect(applyEdit.parameters.required).toContain('startColumn');
    expect(applyEdit.parameters.required).toContain('endLine');
    expect(applyEdit.parameters.required).toContain('endColumn');
    expect(applyEdit.parameters.required).toContain('newText');
  });

  it('does not expose create_file or delete_file (least-privilege)', () => {
    const names = AI_TOOLS.map(t => t.name);
    expect(names).not.toContain('create_file');
    expect(names).not.toContain('delete_file');
  });

  it('does not expose the structural MCP tools (MCP only)', () => {
    const names = AI_TOOLS.map(t => t.name);
    for (const t of ['add_part', 'move_part', 'allocate_function', 'mark_payanda_item',
      'remove_part', 'rename_element', 'set_level', 'add_verification_case']) expect(names).not.toContain(t);
  });
});
