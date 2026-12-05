import { Router, type IRouter, type Request, type Response } from 'express';
import { randomUUID } from 'crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createMcpServer } from '../mcp/server.js';
import { authenticateBearer } from '../lib/request-auth.js';
import { oauthUrls } from '../services/oauth-ops.js';

const router: IRouter = Router();

// ─── Session store ────────────────────────────────────────────────────────────
// Maps MCP session IDs to their transport + server instances.
// Each authenticated user gets their own session.

interface McpSession {
  transport: StreamableHTTPServerTransport;
  server: ReturnType<typeof createMcpServer>;
  userId: string;
  createdAt: number;
}

const sessions = new Map<string, McpSession>();
/** Per-user session count — avoids O(n) scan on every POST. */
const userSessionCounts = new Map<string, number>();

function trackSession(sessionId: string, session: McpSession) {
  sessions.set(sessionId, session);
  userSessionCounts.set(session.userId, (userSessionCounts.get(session.userId) ?? 0) + 1);
}

function untrackSession(sessionId: string) {
  const session = sessions.get(sessionId);
  if (!session) return;
  sessions.delete(sessionId);
  const count = (userSessionCounts.get(session.userId) ?? 1) - 1;
  if (count <= 0) userSessionCounts.delete(session.userId);
  else userSessionCounts.set(session.userId, count);
}

// Clean up stale sessions every 30 minutes (sessions older than 24h)
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
setInterval(() => {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.createdAt > SESSION_TTL_MS) {
      session.server.close().catch((err) => { console.error('[MCP] close error:', err); });
      untrackSession(id);
    }
  }
}, 30 * 60 * 1000);

// ─── Auth helper ──────────────────────────────────────────────────────────────
// Supports JWT, MCP tokens (mcp_...) and OAuth access tokens (smo_at_...).
const extractUser = (req: Request) => authenticateBearer(req, { allowOAuth: true });

/**
 * 401 with the RFC 9728 pointer, so OAuth clients (claude.ai connector) can
 * discover the authorization server. Must be a transport-level 401: a 200 with
 * an error never triggers sign-in.
 */
function unauthorized(req: Request, res: Response): void {
  const hadToken = req.headers.authorization?.startsWith('Bearer ');
  res.setHeader('WWW-Authenticate', `Bearer resource_metadata="${oauthUrls().resourceMetadata}"`
    + (hadToken ? ', error="invalid_token"' : ''));
  res.status(401).json({ error: 'Unauthorized', message: 'Valid Bearer token required' });
}

/** 404 for an unknown Mcp-Session-Id, with the JSON-RPC error body the MCP SDK uses. */
function sessionNotFound(res: Response): void {
  res.status(404).json({ jsonrpc: '2.0', error: { code: -32001, message: 'Session not found' }, id: null });
}

/** Test hook: drop every session, as an api restart does. */
export function _resetSessionsForTests(): void {
  for (const [id, s] of sessions) {
    s.server.close().catch(() => undefined);
    untrackSession(id);
  }
}

// ─── POST /mcp — handle MCP JSON-RPC requests ────────────────────────────────

router.post('/', async (req: Request, res: Response) => {
  const auth = await extractUser(req);
  if (!auth) {
    unauthorized(req, res);
    return;
  }
  const { userId, userRole } = auth;

  // Check for existing session
  const sessionId = req.headers['mcp-session-id'] as string | undefined;

  // Unknown or expired session (api restart/deploy, TTL, eviction): 404 per the
  // MCP Streamable HTTP spec, so the client re-initializes by itself. Falling
  // through to a new transport would answer 400 "Server not initialized" and
  // claude.ai would stay disconnected.
  if (sessionId && !sessions.has(sessionId)) {
    sessionNotFound(res);
    return;
  }

  if (sessionId && sessions.has(sessionId)) {
    const session = sessions.get(sessionId)!;
    // Verify the session belongs to this user
    if (session.userId !== userId) {
      res.status(403).json({ error: 'Forbidden', message: 'Session belongs to a different user' });
      return;
    }
    await session.transport.handleRequest(req, res);
    return;
  }

  // Enforce session limits
  const MAX_SESSIONS_PER_USER = 5;
  const MAX_TOTAL_SESSIONS = 500;

  if (sessions.size >= MAX_TOTAL_SESSIONS) {
    res.status(503).json({ error: 'Server busy', message: 'Too many active MCP sessions' });
    return;
  }

  const userSessionCount = userSessionCounts.get(userId) ?? 0;
  if (userSessionCount >= MAX_SESSIONS_PER_USER) {
    // Evict oldest session for this user
    let oldestId: string | null = null;
    let oldestTime = Infinity;
    for (const [id, s] of sessions) {
      if (s.userId === userId && s.createdAt < oldestTime) {
        oldestId = id;
        oldestTime = s.createdAt;
      }
    }
    if (oldestId) {
      sessions.get(oldestId)!.server.close().catch((err) => { console.error('[MCP] close error:', err); });
      untrackSession(oldestId);
    }
  }

  // New session — create transport + server
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
  });

  const server = createMcpServer(userId, userRole);

  // Connect server to transport — must complete before handling requests
  try {
    await server.connect(transport);
  } catch (err) {
    console.error('[MCP] Server connect error:', err);
    res.status(500).json({ error: 'MCP server initialization failed' });
    return;
  }

  // Pre-reserve a slot to prevent race conditions: store session before async handling.
  // Use a placeholder session ID until the transport assigns one.
  const placeholderId = `pending_${randomUUID()}`;
  const sessionData = { transport, server, userId, createdAt: Date.now() };
  trackSession(placeholderId, sessionData);

  await transport.handleRequest(req, res);

  // Replace placeholder with real session ID
  untrackSession(placeholderId);
  if (transport.sessionId) {
    trackSession(transport.sessionId, sessionData);
    console.log(`[MCP] New session ${transport.sessionId} for user ${userId}`);
  } else {
    // No session ID → server not needed, clean up
    server.close().catch((err) => { console.error('[MCP] close error:', err); });
  }
});

// ─── GET /mcp — SSE endpoint for server-to-client notifications ───────────────

router.get('/', async (req: Request, res: Response) => {
  const auth = await extractUser(req); const userId = auth?.userId;
  if (!userId) {
    unauthorized(req, res);
    return;
  }

  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  if (!sessionId || !sessions.has(sessionId)) {
    sessionNotFound(res);
    return;
  }

  const session = sessions.get(sessionId)!;
  if (session.userId !== userId) {
    res.status(403).json({ error: 'Forbidden', message: 'Session belongs to a different user' });
    return;
  }

  await session.transport.handleRequest(req, res);
});

// ─── DELETE /mcp — terminate a session ────────────────────────────────────────

router.delete('/', async (req: Request, res: Response) => {
  const auth = await extractUser(req); const userId = auth?.userId;
  if (!userId) {
    unauthorized(req, res);
    return;
  }

  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  if (!sessionId || !sessions.has(sessionId)) {
    sessionNotFound(res);
    return;
  }

  const session = sessions.get(sessionId)!;
  if (session.userId !== userId) {
    res.status(403).json({ error: 'Forbidden', message: 'Session belongs to a different user' });
    return;
  }

  await session.transport.handleRequest(req, res);
  session.server.close().catch((err) => { console.error('[MCP] close error:', err); });
  untrackSession(sessionId);
  console.log(`[MCP] Session ${sessionId} terminated`);
});

export default router;
