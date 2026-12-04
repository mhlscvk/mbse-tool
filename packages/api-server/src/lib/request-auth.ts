/**
 * Bearer authentication shared by MCP and the SysML v2 API:
 * a long-lived MCP token (`mcp_…`, stored in the DB) or a session JWT.
 */
import type { Request } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../db.js';

export interface BearerUser { userId: string; userRole?: string }

export async function authenticateBearer(req: Request): Promise<BearerUser | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) return null;

  const token = authHeader.slice(7);

  // MCP access token (long-lived, stored in DB)
  if (token.startsWith('mcp_')) {
    const record = await prisma.mcpToken.findUnique({
      where: { token },
      include: { user: { select: { role: true } } },
    });
    if (!record || record.revoked) return null;
    if (record.expiresAt && record.expiresAt < new Date()) return null;

    // Update lastUsed (fire-and-forget)
    prisma.mcpToken.update({
      where: { id: record.id },
      data: { lastUsed: new Date() },
    }).catch((err) => { console.error('[auth] mcp token lastUsed update failed:', err); });

    return { userId: record.userId, userRole: record.user.role };
  }

  // JWT (short-lived session token)
  const secret = process.env.JWT_SECRET;
  if (!secret) return null;

  try {
    const payload = jwt.verify(token, secret, { algorithms: ['HS256'] }) as { userId: string; role?: string };
    return { userId: payload.userId, userRole: payload.role };
  } catch {
    return null;
  }
}
