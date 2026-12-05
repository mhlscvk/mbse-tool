/**
 * MCP Streamable HTTP session handling (routes/mcp.ts) over real HTTP with the
 * real SDK transport and MCP server. An api restart/deploy loses the in-memory
 * sessions; a request carrying such an unknown Mcp-Session-Id must get 404
 * (MCP spec), so the client (claude.ai) re-initializes on its own instead of
 * staying disconnected with 400 "Server not initialized".
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';

vi.mock('../db.js', () => ({ prisma: {} }));
vi.mock('../lib/request-auth.js', () => ({
  authenticateBearer: vi.fn(async (req: { headers: Record<string, string | undefined> }) =>
    (req.headers.authorization === 'Bearer test' ? { userId: 'u1', userRole: 'EDITOR' } : null)),
}));

import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import mcpRoutes, { _resetSessionsForTests } from './mcp.js';

let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use('/mcp', mcpRoutes);
  server = await new Promise<Server>(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));
beforeEach(() => _resetSessionsForTests());

const INIT = {
  jsonrpc: '2.0', id: 1, method: 'initialize',
  params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
};
const LIST = { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} };

function post(body: unknown, sessionId?: string) {
  return fetch(base, {
    method: 'POST',
    headers: {
      authorization: 'Bearer test',
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
    },
    body: JSON.stringify(body),
  });
}

async function initialize(): Promise<string> {
  const res = await post(INIT);
  expect(res.status).toBe(200);
  await res.text();
  const id = res.headers.get('mcp-session-id');
  expect(id).toBeTruthy();
  const ack = await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, id!);
  expect(ack.status).toBe(202);
  return id!;
}

const NOT_FOUND = { jsonrpc: '2.0', error: { code: -32001, message: 'Session not found' }, id: null };

describe('MCP sessions', () => {
  it('serves requests on a live session', async () => {
    const id = await initialize();
    const res = await post(LIST, id);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('get_diagnostics');
  });

  it('answers 404 (not 400) for a session lost in a restart, and a new initialize recovers', async () => {
    const old = await initialize();
    _resetSessionsForTests(); // what pm2 reload does to in-memory sessions

    const lost = await post(LIST, old);
    expect(lost.status).toBe(404);
    expect(await lost.json()).toEqual(NOT_FOUND);

    // The client's reaction to 404: initialize again, then retry the call.
    const fresh = await initialize();
    expect(fresh).not.toBe(old);
    const retry = await post(LIST, fresh);
    expect(retry.status).toBe(200);
    expect(await retry.text()).toContain('get_diagnostics');
  });

  it('answers 404 for an unknown session on GET and DELETE too', async () => {
    for (const method of ['GET', 'DELETE']) {
      const res = await fetch(base, {
        method,
        headers: { authorization: 'Bearer test', accept: 'text/event-stream', 'mcp-session-id': 'gone' },
      });
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual(NOT_FOUND);
    }
  });

  it('still rejects a non-initialize request without a session id (400, per spec)', async () => {
    const res = await post(LIST);
    expect(res.status).toBe(400);
    await res.text();
  });

  it('still answers 401 before looking at the session', async () => {
    const res = await fetch(base, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-session-id': 'gone' },
      body: JSON.stringify(LIST),
    });
    expect(res.status).toBe(401);
  });
});
