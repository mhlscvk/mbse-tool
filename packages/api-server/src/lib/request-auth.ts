/**
 * Bearer authentication shared by MCP and the SysML v2 API:
 * a long-lived MCP token (`mcp_…`, stored in the DB) or a session JWT.
 * OAuth access tokens (`smo_at_…`, services/oauth-ops.ts) are bound to the MCP
 * resource, so they are accepted only when the caller passes `allowOAuth`.
 * An mcp_ token with a scope (e.g. `sysml-api:read`) is accepted only where the
 * caller names that scope in `acceptScope`; everywhere else it is refused.
 */
import type { Request } from 'express';
import { prisma } from '../db.js';
import { verifySignedToken } from './signed-token.js';
import { ACCESS_PREFIX, verifyAccessToken } from '../services/oauth-ops.js';
import { verifyServiceToken } from '../services/service-identity.js';
import { SERVICE_TOKEN_PREFIX } from '../config/constants.js';

export interface BearerUser { userId: string; userRole?: string; scope?: string }

/** Whose a token kept in the database is, if it is valid now; grants nothing (used to count requests). */
export async function storedTokenUser(token: string): Promise<string | null> {
  if (token.startsWith(SERVICE_TOKEN_PREFIX)) return (await verifyServiceToken(token))?.userId ?? null;
  if (!token.startsWith('mcp_')) return null;
  const record = await prisma.mcpToken.findUnique({ where: { token }, select: { userId: true, revoked: true, expiresAt: true } });
  if (!record || record.revoked || (record.expiresAt && record.expiresAt < new Date())) return null;
  return record.userId;
}

export async function authenticateBearer(
  req: Request, opts: { allowOAuth?: boolean; acceptScope?: string } = {},
): Promise<BearerUser | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) return null;

  const token = authHeader.slice(7);

  // OAuth access token (remote MCP connector): valid for /mcp only
  if (token.startsWith(ACCESS_PREFIX)) {
    if (!opts.allowOAuth) return null;
    const oauth = await verifyAccessToken(token);
    return oauth ? { userId: oauth.userId, userRole: oauth.userRole } : null;
  }

  // Payanda's short-lived service token: only where its one scope is named
  if (token.startsWith(SERVICE_TOKEN_PREFIX)) {
    if (!opts.acceptScope) return null;
    const service = await verifyServiceToken(token);
    return service && service.scopes.includes(opts.acceptScope)
      ? { userId: service.userId, userRole: 'VIEWER', scope: opts.acceptScope }
      : null;
  }

  // MCP access token (long-lived, stored in DB)
  if (token.startsWith('mcp_')) {
    const record = await prisma.mcpToken.findUnique({
      where: { token },
      include: { user: { select: { role: true } } },
    });
    if (!record || record.revoked) return null;
    if (record.expiresAt && record.expiresAt < new Date()) return null;
    if (record.scope && record.scope !== opts.acceptScope) return null;

    // Update lastUsed (fire-and-forget)
    prisma.mcpToken.update({
      where: { id: record.id },
      data: { lastUsed: new Date() },
    }).catch((err) => { console.error('[auth] mcp token lastUsed update failed:', err); });

    return record.scope
      ? { userId: record.userId, userRole: record.user.role, scope: record.scope }
      : { userId: record.userId, userRole: record.user.role };
  }

  // JWT (short-lived session token)
  const secret = process.env.JWT_SECRET;
  if (!secret) return null;

  try {
    const payload = verifySignedToken(token, secret);
    return { userId: payload.userId, userRole: payload.role };
  } catch {
    return null;
  }
}
