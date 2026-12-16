/**
 * MCP Streamable HTTP session handling (routes/mcp.ts) over real HTTP with the
 * real SDK transport and MCP server. An api restart/deploy loses the in-memory
 * sessions; a request carrying such an unknown Mcp-Session-Id is served by a
 * one-shot stateless transport, so the call works without a re-initialize
 * (Gemini web showed a 404 as a dropped connection). The per-user cap evicts the
 * least recently used idle session, never the one the client keeps using.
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
import mcpRoutes, { _resetSessionsForTests, _sweepSessions, _sessionCountForTests } from './mcp.js';
import { MCP_MAX_SESSIONS_PER_USER, MCP_SESSION_IDLE_TTL_MS } from '../config/constants.js';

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

  it('serves a call on a session lost in a restart without a re-initialize', async () => {
    const old = await initialize();
    _resetSessionsForTests(); // what pm2 reload does to in-memory sessions

    const lost = await post(LIST, old);
    expect(lost.status).toBe(200);
    expect(await lost.text()).toContain('get_diagnostics');
    // Stateless: no new session is created or announced.
    expect(lost.headers.get('mcp-session-id')).toBeNull();
    expect(_sessionCountForTests('u1')).toBe(0);
  });

  it('starts a new session for an initialize that carries a stale session id', async () => {
    const old = await initialize();
    _resetSessionsForTests();
    const res = await post(INIT, old);
    expect(res.status).toBe(200);
    await res.text();
    const fresh = res.headers.get('mcp-session-id');
    expect(fresh).toBeTruthy();
    expect(fresh).not.toBe(old);
    expect(_sessionCountForTests('u1')).toBe(1);
  });

  it('answers 405 on GET (no notification stream) and 404 on DELETE for an unknown session', async () => {
    const get = await fetch(base, {
      method: 'GET',
      headers: { authorization: 'Bearer test', accept: 'text/event-stream', 'mcp-session-id': 'gone' },
    });
    expect(get.status).toBe(405);
    await get.text();
    const del = await fetch(base, {
      method: 'DELETE',
      headers: { authorization: 'Bearer test', 'mcp-session-id': 'gone' },
    });
    expect(del.status).toBe(404);
    expect(await del.json()).toEqual(NOT_FOUND);
  });

  it('evicts the least recently used session at the per-user cap, not the one in use', async () => {
    const first = await initialize();
    const others: string[] = [];
    for (let i = 1; i < MCP_MAX_SESSIONS_PER_USER; i++) {
      others.push(await initialize());
      // The client keeps using its first session while it opens new ones.
      const use = await post(LIST, first);
      expect(use.status).toBe(200);
      await use.text();
    }
    expect(_sessionCountForTests('u1')).toBe(MCP_MAX_SESSIONS_PER_USER);

    await initialize(); // over the cap
    expect(_sessionCountForTests('u1')).toBe(MCP_MAX_SESSIONS_PER_USER);

    // The first session is still a live session (it would not need the stateless path).
    _sweepSessions(Date.now()); // nothing idle long enough: no change
    const res = await post(LIST, first);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('get_diagnostics');
    const del = await fetch(base, { method: 'DELETE', headers: { authorization: 'Bearer test', 'mcp-session-id': first } });
    expect(del.status).toBe(200); // DELETE answers 404 for a session the server does not have
    await del.text();
    // The least recently used one (the second, never used again) was the one evicted.
    const gone = await fetch(base, { method: 'DELETE', headers: { authorization: 'Bearer test', 'mcp-session-id': others[0] } });
    expect(gone.status).toBe(404);
    await gone.text();
  });

  it('closes sessions idle past the TTL, and their calls still work statelessly', async () => {
    const id = await initialize();
    _sweepSessions(Date.now() + MCP_SESSION_IDLE_TTL_MS + 1000);
    expect(_sessionCountForTests('u1')).toBe(0);
    const res = await post(LIST, id);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('get_diagnostics');
  });

  it('answers a JSON-RPC parse error for a malformed body', async () => {
    const res = await fetch(base, {
      method: 'POST',
      headers: { authorization: 'Bearer test', 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: '{not json',
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: number } }).error.code).toBe(-32700);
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
