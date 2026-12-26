/**
 * Token scopes: an mcp_ token with scope `sysml-api:read` (e.g. the Payanda
 * live-sync service) reads the SysML v2 API and nothing else. /mcp calls
 * authenticateBearer without `acceptScope`, so such a token is refused there.
 * Likewise `payanda:metadata-write` (Payanda plm write-back) is accepted only by
 * POST /api/payanda/v1/projects/:id/metadata, which accepts no other token.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';

const tokens = new Map<string, Record<string, unknown>>();
vi.mock('../db.js', () => ({
  prisma: {
    mcpToken: {
      findUnique: vi.fn(async ({ where }: { where: { token: string } }) => tokens.get(where.token) ?? null),
      update: vi.fn(async () => ({})),
    },
  },
}));
vi.mock('../services/oauth-ops.js', () => ({ ACCESS_PREFIX: 'smo_at_', verifyAccessToken: vi.fn(async () => null) }));
vi.mock('../extensions/payanda/writeback.js', () => ({
  WritebackError: class extends Error { status = 422; },
  writeMetadata: vi.fn(async () => ({ commitId: null, changed: [] })),
}));
vi.mock('../services/sysml-api.js', () => ({
  ApiError: class extends Error { status = 400; },
  dispatchGet: vi.fn(async () => ({ body: [{ '@type': 'Project' }] })),
}));

import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { authenticateBearer } from './request-auth.js';
import sysmlRoutes from '../routes/sysml-api.js';
import payandaRoutes from '../extensions/payanda/routes.js';
import { TOKEN_SCOPE_SYSML_API_READ, TOKEN_SCOPE_PAYANDA_METADATA_WRITE } from '../config/constants.js';

const READ = 'mcp_read-only-test-token';   // secret-scan:allow (fake token fixture)
const FULL = 'mcp_full-access-test-token'; // secret-scan:allow (fake token fixture)
const OTHER = 'mcp_other-scope-test-token'; // secret-scan:allow (fake token fixture)
const WRITE = 'mcp_payanda-write-test-token'; // secret-scan:allow (fake token fixture)
const req = (token: string) => ({ headers: { authorization: `Bearer ${token}` } }) as never;

beforeEach(() => {
  tokens.clear();
  const base = { userId: 'u1', revoked: false, expiresAt: null, user: { role: 'ADMIN' } };
  tokens.set(READ, { ...base, id: 'r', token: READ, scope: TOKEN_SCOPE_SYSML_API_READ });
  tokens.set(FULL, { ...base, id: 'f', token: FULL, scope: null });
  tokens.set(OTHER, { ...base, id: 'o', token: OTHER, scope: 'something:else' });
  tokens.set(WRITE, { ...base, id: 'w', token: WRITE, scope: TOKEN_SCOPE_PAYANDA_METADATA_WRITE });
});

describe('authenticateBearer: token scopes', () => {
  it('refuses a scoped token where its scope is not accepted (e.g. /mcp)', async () => {
    expect(await authenticateBearer(req(READ))).toBeNull();
    expect(await authenticateBearer(req(READ), { allowOAuth: true })).toBeNull();
  });

  it('accepts a scoped token where its scope is accepted and reports the scope', async () => {
    expect(await authenticateBearer(req(READ), { acceptScope: TOKEN_SCOPE_SYSML_API_READ }))
      .toEqual({ userId: 'u1', userRole: 'ADMIN', scope: TOKEN_SCOPE_SYSML_API_READ });
  });

  it('refuses a token of another scope', async () => {
    expect(await authenticateBearer(req(OTHER), { acceptScope: TOKEN_SCOPE_SYSML_API_READ })).toBeNull();
  });

  it('accepts an unscoped token everywhere, as before', async () => {
    expect(await authenticateBearer(req(FULL))).toEqual({ userId: 'u1', userRole: 'ADMIN' });
    expect(await authenticateBearer(req(FULL), { acceptScope: TOKEN_SCOPE_SYSML_API_READ }))
      .toEqual({ userId: 'u1', userRole: 'ADMIN' });
  });

  it('still refuses a revoked or expired scoped token', async () => {
    tokens.set(READ, { ...tokens.get(READ)!, revoked: true });
    expect(await authenticateBearer(req(READ), { acceptScope: TOKEN_SCOPE_SYSML_API_READ })).toBeNull();
    tokens.set(READ, { ...tokens.get(READ)!, revoked: false, expiresAt: new Date(Date.now() - 1000) });
    expect(await authenticateBearer(req(READ), { acceptScope: TOKEN_SCOPE_SYSML_API_READ })).toBeNull();
  });
});

describe('SysML v2 API route with a read-only token', () => {
  let server: Server;
  let base: string;
  beforeAll(async () => {
    const app = express();
    app.use('/api/sysml/v2', sysmlRoutes);
    server = await new Promise<Server>(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/sysml/v2`;
  });
  afterAll(() => new Promise<void>(r => server.close(() => r())));

  const call = (token: string, method = 'GET') =>
    fetch(`${base}/projects`, { method, headers: { authorization: `Bearer ${token}` } });

  it('reads with GET', async () => {
    expect((await call(READ)).status).toBe(200);
  });

  it('cannot write: every other method is 405', async () => {
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) expect((await call(READ, m)).status).toBe(405);
  });

  it('refuses a token of another scope', async () => {
    expect((await call(OTHER)).status).toBe(401);
  });

  it('refuses the payanda:metadata-write token', async () => {
    expect((await call(WRITE)).status).toBe(401);
  });
});

describe('payanda:metadata-write token', () => {
  it('is refused by /mcp (no acceptScope, with or without OAuth)', async () => {
    expect(await authenticateBearer(req(WRITE))).toBeNull();
    expect(await authenticateBearer(req(WRITE), { allowOAuth: true })).toBeNull();
  });

  it('is refused by the SysML v2 API scope', async () => {
    expect(await authenticateBearer(req(WRITE), { acceptScope: TOKEN_SCOPE_SYSML_API_READ })).toBeNull();
  });
});

describe('Payanda write-back route', () => {
  let server: Server;
  let base: string;
  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/payanda/v1', payandaRoutes);
    server = await new Promise<Server>(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/payanda/v1`;
  });
  afterAll(() => new Promise<void>(r => server.close(() => r())));

  const post = (token?: string) => fetch(`${base}/projects/p1/metadata`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ baseCommit: null, message: 'm', edits: [] }),
  });

  it('accepts the payanda:metadata-write token', async () => {
    const res = await post(WRITE);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ commitId: null, changed: [] });
  });

  it('401 without a token, or with a token of another scope', async () => {
    expect((await post()).status).toBe(401);
    expect((await post(READ)).status).toBe(401);
    expect((await post(OTHER)).status).toBe(401);
  });

  it('403 for a full (unscoped) token: write-back needs its own scope', async () => {
    expect((await post(FULL)).status).toBe(403);
  });
});
