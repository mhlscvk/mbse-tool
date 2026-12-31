/** A signed token is good only for what it was issued for: a session, or the one purpose it names. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import jwt from 'jsonwebtoken';

vi.mock('../db.js', () => ({ prisma: { sysMLFile: { findFirst: vi.fn(async () => ({ id: 'f1' })) } } }));
vi.mock('./auth-helpers.js', () => ({ assertProjectAccess: vi.fn(async () => ({ allowed: true })), assertWriteAccess: vi.fn() }));
vi.mock('../services/file-ops.js', () => ({ listFiles: vi.fn(async () => []) }));

import { authenticateBearer } from './request-auth.js';
import { requireAuth, type AuthRequest } from '../middleware/auth.js';
import filesRouter from '../routes/files.js';

const SECRET = 'test-secret';
const sign = (claims: object, options: jwt.SignOptions = {}) => jwt.sign({ userId: 'u1', role: 'editor', ...claims }, SECRET, { algorithm: 'HS256', expiresIn: '60s', ...options });
const session = () => sign({});
const PURPOSES = ['sse', 'baska', '', null];

let server: Server; let files: string;
beforeAll(async () => {
  vi.stubEnv('JWT_SECRET', SECRET);
  server = express().use('/projects/:projectId/files', filesRouter).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  files = `http://127.0.0.1:${(server.address() as AddressInfo).port}/projects/p1/files`;
});
afterAll(async () => { vi.unstubAllEnvs(); server.closeAllConnections(); await new Promise((r) => server.close(r)); });

const events = async (query: string) => {
  const abort = new AbortController();
  const res = await fetch(`${files}/f1/events${query}`, { signal: abort.signal });
  const answer = { status: res.status, body: res.status === 200 ? null : await res.json() };
  abort.abort();
  return answer;
};
const throughRequireAuth = (token: string) => {
  const req = { headers: { authorization: `Bearer ${token}` } } as AuthRequest;
  const next = vi.fn(); const json = vi.fn(); const status = vi.fn(() => ({ json }));
  requireAuth(req, { status } as never, next);
  return { passed: next.mock.calls.length === 1, req, status, json };
};
const bearer = (token: string) => authenticateBearer({ headers: { authorization: `Bearer ${token}` } } as never, { allowOAuth: true, acceptScope: 'sysml-api:read' });

describe('a session token', () => {
  it('signs in as before', async () => {
    const { passed, req } = throughRequireAuth(session());
    expect(passed).toBe(true);
    expect(req).toMatchObject({ userId: 'u1', userRole: 'editor' });
    expect(await bearer(session())).toEqual({ userId: 'u1', userRole: 'editor' });
  });
  it('does not open the event stream', async () => {
    expect(await events(`?token=${session()}`)).toEqual({ status: 401, body: { error: 'Invalid token' } });
  });
});

describe('a token issued for one purpose', () => {
  it.each(PURPOSES)('is not a session (%j)', async (purpose) => {
    const { passed, status, json } = throughRequireAuth(sign({ purpose }));
    expect(passed).toBe(false);
    expect(status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith({ error: 'Unauthorized', message: 'Invalid or expired token' });
    expect(await bearer(sign({ purpose }))).toBeNull();
  });

  it('the event token the server gives opens the stream, and nothing else', async () => {
    const res = await fetch(`${files}/f1/sse-token`, { method: 'POST', headers: { Authorization: `Bearer ${session()}` } });
    const { token } = await res.json() as { token: string };
    expect((await events(`?token=${token}`)).status).toBe(200);
    expect((await fetch(files, { headers: { Authorization: `Bearer ${session()}` } })).status).toBe(200);
    expect((await fetch(files, { headers: { Authorization: `Bearer ${token}` } })).status).toBe(401);
  });

  it('the stream refuses another purpose, an expired token and no token', async () => {
    expect((await events(`?token=${sign({ purpose: 'baska' })}`)).status).toBe(401);
    expect((await events(`?token=${sign({ purpose: 'sse' }, { expiresIn: '-1s' })}`)).status).toBe(401);
    expect(await events('')).toEqual({ status: 401, body: { error: 'Unauthorized' } });
  });
});
