/**
 * Token scopes: an mcp_ token with scope `sysml-api:read` (e.g. the Payanda
 * live-sync service) reads the SysML v2 API and nothing else. /mcp calls
 * authenticateBearer without `acceptScope`, so such a token is refused there.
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
vi.mock('../services/sysml-api.js', () => ({
  ApiError: class extends Error { status = 400; },
  dispatchGet: vi.fn(async () => ({ body: [{ '@type': 'Project' }] })),
}));

import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { authenticateBearer } from './request-auth.js';
import sysmlRoutes from '../routes/sysml-api.js';
import { TOKEN_SCOPE_SYSML_API_READ } from '../config/constants.js';

const READ = 'mcp_read-only-test-token';   // secret-scan:allow (fake token fixture)
const FULL = 'mcp_full-access-test-token'; // secret-scan:allow (fake token fixture)
const OTHER = 'mcp_other-scope-test-token'; // secret-scan:allow (fake token fixture)
const req = (token: string) => ({ headers: { authorization: `Bearer ${token}` } }) as never;

beforeEach(() => {
  tokens.clear();
  const base = { userId: 'u1', revoked: false, expiresAt: null, user: { role: 'ADMIN' } };
  tokens.set(READ, { ...base, id: 'r', token: READ, scope: TOKEN_SCOPE_SYSML_API_READ });
  tokens.set(FULL, { ...base, id: 'f', token: FULL, scope: null });
  tokens.set(OTHER, { ...base, id: 'o', token: OTHER, scope: 'something:else' });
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
});
