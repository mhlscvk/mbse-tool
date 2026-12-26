import { describe, it, expect, vi } from 'vitest';

vi.mock('../db.js', () => ({ prisma: {} }));

import { registerTools } from './tools.js';
import { PAYANDA_GUIDE } from '../extensions/payanda/guide.js';
import { SYSML_REFERENCE } from './resources.js';

type Handler = (args: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>;

/** Collects what registerTools registers, without an MCP transport. */
function collect() {
  const tools = new Map<string, { description: string; handler: Handler }>();
  const server = {
    tool: (name: string, description: string, _schema: unknown, handler: Handler) => {
      tools.set(name, { description, handler });
    },
  };
  registerTools(server as never, 'user1');
  return tools;
}

describe('get_reference tool', () => {
  it('serves the same texts as the resources, for clients that cannot read resources', async () => {
    const tool = collect().get('get_reference');
    expect(tool).toBeDefined();
    expect((await tool!.handler({ topic: 'payanda' })).content[0].text).toBe(PAYANDA_GUIDE);
    expect((await tool!.handler({ topic: 'syntax' })).content[0].text).toBe(SYSML_REFERENCE);
  });

  it('is mentioned where the resource is, so such clients find it', () => {
    const tools = collect();
    expect(tools.get('list_projects')!.description).toContain('get_reference');
    expect(tools.get('get_reference')!.description).toContain('sysml://reference/payanda');
  });
});
