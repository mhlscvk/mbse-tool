import { createHash, createHmac } from 'crypto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Request } from 'express';

const db = vi.hoisted(() => ({
  oAuthClient: { findUnique: vi.fn(), update: vi.fn() },
  oAuthToken: { create: vi.fn(), findUnique: vi.fn() },
  user: { findUnique: vi.fn() },
  mcpToken: { findUnique: vi.fn(), update: vi.fn() },
}));
vi.mock('../db.js', () => ({ prisma: db }));

const { issueServiceToken, isPayandaService } = await import('./service-identity.js');
const { authenticateBearer } = await import('../lib/request-auth.js');
const { internalHeaders } = await import('../extensions/payanda/numbers.js');

const SECRET = 's'.repeat(40);
const client = {
  kind: 'service', secretHash: createHash('sha256').update(SECRET).digest('hex'),
  metadata: { scope: 'sysml-api:read payanda:metadata-write' },
};
const bearer = (t: string) => ({ headers: { authorization: `Bearer ${t}` } }) as Request;

async function issue(scope = 'sysml-api:read') {
  const r = await issueServiceToken('payanda-sync', SECRET, scope);
  if (!r.ok) throw new Error(r.error);
  const row = db.oAuthToken.create.mock.calls.at(-1)![0].data;
  db.oAuthToken.findUnique.mockResolvedValue(row);
  return { ...r, row };
}

beforeEach(() => {
  vi.clearAllMocks();
  db.oAuthClient.findUnique.mockResolvedValue(client);
  db.user.findUnique.mockResolvedValue({ id: 'svc', email: 'payanda@servis.invalid', passwordHash: null });
});
afterEach(() => { delete process.env.PAYANDA_INTERNAL_SECRET; });

describe('service token', () => {
  it('is short-lived, stored as a hash and accepted only where its scope is named', async () => {
    const t = await issue();
    expect(t.expiresIn).toBeLessThanOrEqual(3600);
    expect(t.row.tokenHash).not.toContain(t.accessToken);
    expect(await authenticateBearer(bearer(t.accessToken), { acceptScope: 'sysml-api:read' }))
      .toEqual({ userId: 'svc', userRole: 'VIEWER', scope: 'sysml-api:read' });
    expect(await authenticateBearer(bearer(t.accessToken), { acceptScope: 'payanda:metadata-write' })).toBeNull();
    expect(await authenticateBearer(bearer(t.accessToken), { allowOAuth: true })).toBeNull();   // MCP route
    expect(await authenticateBearer(bearer(t.accessToken))).toBeNull();
  });

  it('is refused after it expires or is revoked', async () => {
    const t = await issue();
    for (const patch of [{ expiresAt: new Date(Date.now() - 1000) }, { revokedAt: new Date() }]) {
      db.oAuthToken.findUnique.mockResolvedValue({ ...t.row, ...patch });
      expect(await authenticateBearer(bearer(t.accessToken), { acceptScope: 'sysml-api:read' })).toBeNull();
    }
  });

  it('needs the right secret, a service client and one of its scopes', async () => {
    expect(await issueServiceToken('payanda-sync', 'wrong', 'sysml-api:read')).toMatchObject({ error: 'invalid_client' });
    expect(await issueServiceToken('payanda-sync', SECRET, 'mcp')).toMatchObject({ error: 'invalid_scope' });
    expect(await issueServiceToken('payanda-sync', SECRET, 'sysml-api:read payanda:metadata-write'))
      .toMatchObject({ error: 'invalid_scope' });
    db.oAuthClient.findUnique.mockResolvedValue({ ...client, kind: 'signin' });
    expect(await issueServiceToken('payanda-plm', SECRET, 'sysml-api:read')).toMatchObject({ error: 'invalid_client' });
    expect(db.oAuthToken.create).not.toHaveBeenCalled();
  });

  it('is not an account that has a password', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'u', email: 'payanda@servis.invalid', passwordHash: 'x' });
    expect(await isPayandaService('u')).toBe(false);
    expect(await issueServiceToken('payanda-sync', SECRET, 'sysml-api:read')).toMatchObject({ error: 'invalid_client' });
  });
});

describe('internal token for Payanda', () => {
  it('signs a one-minute token when the shared secret is set', () => {
    expect(internalHeaders().authorization).toBeUndefined();
    process.env.PAYANDA_INTERNAL_SECRET = SECRET;
    const mac = createHmac('sha256', SECRET).update('payanda-internal.1060').digest('base64url');
    expect(internalHeaders(1_000_000).authorization).toBe(`Bearer 1060.${mac}`);
  });
});
