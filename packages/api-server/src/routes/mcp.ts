import express, { Router, type IRouter, type Request, type Response, type NextFunction } from 'express';
import { randomUUID } from 'crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { createMcpServer } from '../mcp/server.js';
import { authenticateBearer } from '../lib/request-auth.js';
import { oauthUrls } from '../services/oauth-ops.js';
import {
  MCP_MAX_BODY, MCP_MAX_SESSIONS_PER_USER, MCP_MAX_TOTAL_SESSIONS,
  MCP_SESSION_IDLE_TTL_MS, MCP_SESSION_MAX_AGE_MS, MCP_SESSION_SWEEP_INTERVAL_MS,
} from '../config/constants.js';

const router: IRouter = Router();

// ─── Session store ────────────────────────────────────────────────────────────
// Maps MCP session IDs to their transport + server instances.
// Each authenticated user gets their own sessions.

interface McpSession {
  transport: StreamableHTTPServerTransport;
  server: ReturnType<typeof createMcpServer>;
  userId: string;
  createdAt: number;
  /** Last request seen on this session (start or end). */
  lastUsedAt: number;
  /** POST/DELETE requests still being answered. A busy session is never closed. */
  inFlight: number;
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

function closeSession(sessionId: string, reason: string) {
  const session = sessions.get(sessionId);
  if (!session) return;
  untrackSession(sessionId);
  session.server.close().catch((err) => { console.error('[MCP] close error:', err); });
  const idleS = Math.round((Date.now() - session.lastUsedAt) / 1000);
  console.log(`[MCP] Session ${sessionId} closed (user ${session.userId}, ${reason}, idle ${idleS}s)`);
}

/** Marks a request on the session; it counts as in flight until the response is closed. */
function beginRequest(session: McpSession, res: Response, counted = true) {
  session.lastUsedAt = Date.now();
  if (!counted) return;
  session.inFlight++;
  res.once('close', () => {
    session.inFlight = Math.max(0, session.inFlight - 1);
    session.lastUsedAt = Date.now();
  });
}

/** Least recently used idle session of this user, or null when every one is busy. */
function lruIdleSession(userId: string): string | null {
  let best: string | null = null;
  let bestTime = Infinity;
  for (const [id, s] of sessions) {
    if (s.userId === userId && s.inFlight === 0 && s.lastUsedAt < bestTime) {
      best = id;
      bestTime = s.lastUsedAt;
    }
  }
  return best;
}

/** Closes idle sessions past their idle TTL or maximum age. Exported for tests. */
export function _sweepSessions(now = Date.now()): void {
  for (const [id, s] of sessions) {
    if (s.inFlight > 0 || id.startsWith('pending_')) continue;
    if (now - s.lastUsedAt > MCP_SESSION_IDLE_TTL_MS) closeSession(id, 'idle timeout');
    else if (now - s.createdAt > MCP_SESSION_MAX_AGE_MS) closeSession(id, 'max age');
  }
}
setInterval(() => _sweepSessions(), MCP_SESSION_SWEEP_INTERVAL_MS).unref();

/** Session ids already logged as served statelessly (bounded, log once per id). */
const loggedStatelessIds = new Set<string>();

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

/** Test helper: the session count of a user. */
export function _sessionCountForTests(userId: string): number {
  return userSessionCounts.get(userId) ?? 0;
}

// ─── Body parsing ─────────────────────────────────────────────────────────────
// The router parses JSON itself (index.ts skips its global parser for /mcp) so it
// can tell an initialize request from a tool call before choosing a transport.
// Bad JSON gets the JSON-RPC parse error the SDK would send.
const jsonBody = express.json({ limit: MCP_MAX_BODY });
function parseBody(req: Request, res: Response, next: NextFunction): void {
  jsonBody(req, res, (err?: unknown) => {
    if (!err) { next(); return; }
    const tooLarge = (err as { type?: string }).type === 'entity.too.large';
    res.status(tooLarge ? 413 : 400).json({
      jsonrpc: '2.0',
      error: { code: -32700, message: tooLarge ? `Request body larger than ${MCP_MAX_BODY}` : 'Parse error: Invalid JSON' },
      id: null,
    });
  });
}

/** The parsed body for the SDK, or undefined to let it read a non-JSON body itself (it then refuses it). */
function parsedBodyOf(req: Request): unknown {
  return req.is('application/json') ? req.body : undefined;
}

function hasInitialize(body: unknown): boolean {
  if (Array.isArray(body)) return body.some(m => isInitializeRequest(m));
  return body !== undefined && isInitializeRequest(body);
}

/**
 * A request on a session id this process does not know (lost in an api restart or
 * deploy, or closed by the idle sweep). It is answered by a one-shot stateless
 * transport, so the client's call works without a re-initialize: some clients
 * (Gemini web) do not re-initialize on 404 and showed the call as a dropped
 * connection. Tools run in the authenticated user's scope, exactly as on a session.
 */
async function serveStateless(req: Request, res: Response, userId: string, userRole: string | undefined, sessionId: string) {
  if (!loggedStatelessIds.has(sessionId)) {
    if (loggedStatelessIds.size > 1000) loggedStatelessIds.clear();
    loggedStatelessIds.add(sessionId);
    console.log(`[MCP] Unknown session ${sessionId} for user ${userId}: serving its requests statelessly`);
  }
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  const server = createMcpServer(userId, userRole);
  res.once('close', () => { server.close().catch((err) => { console.error('[MCP] close error:', err); }); });
  try {
    await server.connect(transport);
  } catch (err) {
    console.error('[MCP] Server connect error:', err);
    res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'MCP server initialization failed' }, id: null });
    return;
  }
  await transport.handleRequest(req, res, parsedBodyOf(req));
}

// ─── POST /mcp — handle MCP JSON-RPC requests ────────────────────────────────

router.post('/', parseBody, async (req: Request, res: Response) => {
  const auth = await extractUser(req);
  if (!auth) {
    unauthorized(req, res);
    return;
  }
  const { userId, userRole } = auth;
  const body = parsedBodyOf(req);
  const sessionId = req.headers['mcp-session-id'] as string | undefined;

  const existing = sessionId ? sessions.get(sessionId) : undefined;
  if (existing) {
    // Verify the session belongs to this user
    if (existing.userId !== userId) {
      res.status(403).json({ error: 'Forbidden', message: 'Session belongs to a different user' });
      return;
    }
    beginRequest(existing, res);
    await existing.transport.handleRequest(req, res, body);
    return;
  }

  // Unknown session id on a normal request: serve it without a session (see serveStateless).
  // An initialize request starts a new session even if it carries a stale id.
  if (sessionId && !hasInitialize(body)) {
    await serveStateless(req, res, userId, userRole, sessionId);
    return;
  }

  // Enforce session limits
  if (sessions.size >= MCP_MAX_TOTAL_SESSIONS) {
    res.status(503).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Server busy: too many active MCP sessions' }, id: null });
    return;
  }
  if ((userSessionCounts.get(userId) ?? 0) >= MCP_MAX_SESSIONS_PER_USER) {
    // Evict the least recently used idle session; never one that is answering a call.
    const victim = lruIdleSession(userId);
    if (!victim) {
      res.status(503).json({
        jsonrpc: '2.0',
        error: { code: -32000, message: `Too many busy MCP sessions for this user (max ${MCP_MAX_SESSIONS_PER_USER}); retry when a call has finished` },
        id: null,
      });
      return;
    }
    closeSession(victim, 'per-user limit');
  }

  // New session — create transport + server. The placeholder reserves the slot
  // while the initialize request runs; onsessioninitialized swaps in the real id.
  const placeholderId = `pending_${randomUUID()}`;
  const now = Date.now();
  let sessionData: McpSession;
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
    onsessioninitialized: (id) => {
      untrackSession(placeholderId);
      trackSession(id, sessionData);
      console.log(`[MCP] New session ${id} for user ${userId}`);
    },
  });
  const server = createMcpServer(userId, userRole);
  sessionData = { transport, server, userId, createdAt: now, lastUsedAt: now, inFlight: 0 };

  // Connect server to transport — must complete before handling requests
  try {
    await server.connect(transport);
  } catch (err) {
    console.error('[MCP] Server connect error:', err);
    res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'MCP server initialization failed' }, id: null });
    return;
  }

  trackSession(placeholderId, sessionData);
  try {
    await transport.handleRequest(req, res, body);
  } finally {
    untrackSession(placeholderId);
    // No session ID → not an initialize (e.g. 400 without a session id): the server is not needed.
    if (!transport.sessionId) server.close().catch((err) => { console.error('[MCP] close error:', err); });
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
  const session = sessionId ? sessions.get(sessionId) : undefined;
  if (!session) {
    if (sessionId) {
      // A session this process does not know is served statelessly on POST; it has
      // no notification stream. 405 = "no SSE stream here", so the client stops asking.
      res.setHeader('Allow', 'POST, DELETE');
      res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'No notification stream for this session' }, id: null });
    } else {
      sessionNotFound(res);
    }
    return;
  }

  if (session.userId !== userId) {
    res.status(403).json({ error: 'Forbidden', message: 'Session belongs to a different user' });
    return;
  }

  // The notification stream stays open; it does not keep the session busy.
  beginRequest(session, res, false);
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
  closeSession(sessionId, 'terminated by client');
});

export default router;
