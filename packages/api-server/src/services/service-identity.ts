/**
 * Payanda's own identity (H8). Payanda authenticates with a pre-registered confidential
 * client (`kind = 'service'`, prisma/oauth-client.ts) and the OAuth client_credentials
 * grant, and gets a short-lived token for one scope. No person's mcp_ token is involved.
 *
 * The identity is a user row without a password (PAYANDA_SERVICE_EMAIL): it cannot sign
 * in, reads only projects linked to Payanda (read-only) and writes only what the
 * write-back allows in them. A service token is accepted only where the caller names one
 * of its scopes (lib/request-auth.ts `acceptScope`); MCP and session routes refuse it.
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import { prisma } from '../db.js';
import {
  PAYANDA_SERVICE_EMAIL, SERVICE_TOKEN_PREFIX, SERVICE_TOKEN_TTL_S, SERVICE_RESOURCE,
} from '../config/constants.js';

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

export type ServiceTokenResult =
  | { ok: true; accessToken: string; expiresIn: number; scope: string }
  | { ok: false; status: 400 | 401; error: 'invalid_client' | 'invalid_scope'; description: string };

export async function issueServiceToken(clientId: unknown, clientSecret: unknown, scope: unknown): Promise<ServiceTokenResult> {
  const invalid: ServiceTokenResult = { ok: false, status: 401, error: 'invalid_client', description: 'Invalid client credentials' };
  if (typeof clientId !== 'string' || clientId.length > 100 || typeof clientSecret !== 'string' || !clientSecret) return invalid;
  const client = await prisma.oAuthClient.findUnique({
    where: { id: clientId }, select: { kind: true, secretHash: true, metadata: true },
  });
  if (!client || client.kind !== 'service' || !client.secretHash) return invalid;
  const a = Buffer.from(sha256(clientSecret), 'hex');
  const b = Buffer.from(client.secretHash, 'hex');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return invalid;

  const allowed = String((client.metadata as { scope?: unknown })?.scope ?? '').split(' ');
  if (typeof scope !== 'string' || !scope || scope.includes(' ') || !allowed.includes(scope)) {
    return { ok: false, status: 400, error: 'invalid_scope', description: 'Ask for exactly one of the client\'s scopes' };
  }
  const user = await prisma.user.findUnique({
    where: { email: PAYANDA_SERVICE_EMAIL }, select: { id: true, passwordHash: true },
  });
  if (!user || user.passwordHash) return invalid;

  const token = SERVICE_TOKEN_PREFIX + randomBytes(32).toString('base64url');
  const now = Date.now();
  await prisma.oAuthToken.create({
    data: {
      kind: 'service', tokenHash: sha256(token), familyId: randomUUID(), clientId, userId: user.id,
      scopes: [scope], resource: SERVICE_RESOURCE, expiresAt: new Date(now + SERVICE_TOKEN_TTL_S * 1000),
    },
  });
  await prisma.oAuthClient.update({ where: { id: clientId }, data: { lastUsedAt: new Date(now) } });
  return { ok: true, accessToken: token, expiresIn: SERVICE_TOKEN_TTL_S, scope };
}

export async function verifyServiceToken(token: string): Promise<{ userId: string; scopes: string[] } | null> {
  const row = await prisma.oAuthToken.findUnique({ where: { tokenHash: sha256(token) } });
  if (!row || row.kind !== 'service' || row.revokedAt || row.expiresAt < new Date()) return null;
  return { userId: row.userId, scopes: row.scopes };
}

/** Is this user the Payanda service identity? (the fixed email, and no password) */
export async function isPayandaService(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, passwordHash: true } });
  return !!user && user.email === PAYANDA_SERVICE_EMAIL && !user.passwordHash;
}
