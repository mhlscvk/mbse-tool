import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { RATE_LIMIT, OAUTH_CLEANUP_INTERVAL_MS, DIAGRAM_RENDER_MAX_BODY, SYSML_COMMIT_FLUSH_TIMEOUT_MS, EVENTS_CLEANUP_INTERVAL_MS } from './config/constants.js';
import authRoutes from './routes/auth.js';
import userRoutes from './routes/users.js';
import projectRoutes from './routes/projects.js';
import fileRoutes from './routes/files.js';
import mcpRoutes from './routes/mcp.js';
import { oauthProtocolRouter, oauthAccountRouter } from './routes/oauth.js';
import { cleanupExpired as cleanupOAuth } from './services/oauth-ops.js';
import mcpTokenRoutes from './routes/mcp-tokens.js';
import aiChatRoutes from './routes/ai-chat.js';
import aiKeysRoutes from './routes/ai-keys.js';
import adminRoutes from './routes/admin.js';
import bugReportRoutes from './routes/bug-reports.js';
import startupRoutes from './routes/startups.js';
import projectShareRoutes from './routes/project-shares.js';
import elementLockRoutes from './routes/element-locks.js';
import notificationRoutes from './routes/notifications.js';
import healthRoutes from './routes/health.js';
import platformRoutes from './routes/platform.js';
import eventRoutes from './routes/events.js';
import { deleteExpiredEvents } from './services/events.js';
import sysmlApiRoutes from './routes/sysml-api.js';
import gorunumRoutes from './routes/gorunum.js';
import { payandaRoutes } from './extensions/routes.js';
import { startExtensionRefresh } from './extensions/mcp.js';
import diagramRoutes from './routes/diagram.js';
import { setProjectChangeHandler } from './services/project-change.js';
import {
  recordProjectChange, resumePendingCommits, requeueUnavailableCommits, startPilotRecoveryWatch,
  startCommitSweep, flushPendingCommits,
} from './services/sysml-commits.js';
import { errorHandler } from './middleware/error.js';
import { requireHttps } from './middleware/https.js';
import { platformLimiter as createPlatformLimiter, screenLimiter } from './middleware/rate-limit.js';

const PORT = parseInt(process.env.PORT ?? '3003', 10);
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? 'http://localhost:5173')
  .split(',')
  .map(o => o.trim())
  .filter(o => /^https?:\/\//.test(o));

// Startup validation: catch misconfigured dotenv (wrong cwd, missing .env)
if (process.env.NODE_ENV === 'production' && ALLOWED_ORIGINS.every(o => o.includes('localhost'))) {
  console.error('[API] FATAL: ALLOWED_ORIGINS contains only localhost in production.');
  console.error('[API] This usually means .env was not loaded — check PM2 cwd or dotenv path.');
  process.exit(1);
}
if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
  console.error('[API] FATAL: JWT_SECRET is not set in production.');
  process.exit(1);
}
if (process.env.AI_ENCRYPTION_KEY && process.env.AI_ENCRYPTION_KEY.length !== 64) {
  console.error('[API] FATAL: AI_ENCRYPTION_KEY must be a 64-char hex string (32 bytes). Generate with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
  process.exit(1);
}

console.log(`[API] ALLOWED_ORIGINS: ${ALLOWED_ORIGINS.join(', ')}`);

const app = express();

// Trust proxy: required behind Nginx reverse proxy so that:
// - req.ip reflects real client IP (not 127.0.0.1)
// - express-rate-limit keys on actual client IPs
// - x-forwarded-proto is trusted for HTTPS enforcement
if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

// Security headers
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://accounts.google.com'],
      connectSrc: ["'self'", ...ALLOWED_ORIGINS, ...ALLOWED_ORIGINS.map(o => o.replace(/^http/, 'ws'))],
      imgSrc: ["'self'", 'data:'],
      styleSrc: ["'self'", "'unsafe-inline'"],
      fontSrc: ["'self'"],
      frameSrc: ["'self'", 'https://accounts.google.com'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
    },
  },
  crossOriginEmbedderPolicy: false,
  hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
}));

// HTTPS enforcement in production
if (process.env.NODE_ENV === 'production') {
  app.use(requireHttps());
}

// OAuth 2.0 protocol endpoints for remote MCP clients (routes/oauth.ts).
// Before CORS, the JSON parser and the CSRF rule: called cross-origin by design,
// /token is form-encoded (RFC 6749), and no cookies are involved.
app.use(oauthProtocolRouter());

// CORS
app.use(cors({
  origin: ALLOWED_ORIGINS,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Mcp-Session-Id', 'X-AI-Api-Key'],
  exposedHeaders: ['Mcp-Session-Id'],
}));

// Rate limiters (values from config/constants.ts)
const limiterOpts = { standardHeaders: true, legacyHeaders: false } as const;

const authLimiter = rateLimit({
  ...RATE_LIMIT.auth, ...limiterOpts,
  message: { error: 'TooManyRequests', message: 'Too many attempts, try again later', statusCode: 429, messageCode: 'too_many_attempts' },
});

const registerLimiter = rateLimit({
  ...RATE_LIMIT.register, ...limiterOpts,
  message: { error: 'TooManyRequests', message: 'Too many registrations, try again later', statusCode: 429, messageCode: 'too_many_attempts' },
});

// Counted per user; the other platforms' endpoints have a quota of their own (middleware/rate-limit.ts)
const apiLimiter = screenLimiter(RATE_LIMIT.api, RATE_LIMIT.apiUser.max);
const platformLimiter = createPlatformLimiter(RATE_LIMIT.api, RATE_LIMIT.platform.max);

const aiChatLimiter = rateLimit({
  ...RATE_LIMIT.aiChat, ...limiterOpts,
  message: { error: 'TooManyRequests', message: 'AI chat rate limit — try again shortly', statusCode: 429, messageCode: 'ai_rate_limit' },
});

const mcpLimiter = rateLimit({ ...RATE_LIMIT.mcp, ...limiterOpts });

const diagramLimiter = rateLimit({ ...RATE_LIMIT.diagram, ...limiterOpts });

const DIAGRAM_RENDER_PATH = '/api/diagram/render';

// Default JSON body parser (skip /mcp — routes/mcp.ts parses its own body, with a larger limit)
app.use((req, res, next) => {
  if (req.path.startsWith('/mcp')) return next();
  // The diagram fallback carries a whole file (up to 10 MB); it has its own parser below.
  if (req.path === DIAGRAM_RENDER_PATH) return next();
  express.json({ limit: '100kb' })(req, res, next);
});

// CSRF protection: state-changing requests must include Content-Type: application/json.
// Browsers enforce CORS preflight for non-simple content types, preventing
// cross-origin form submissions (which use application/x-www-form-urlencoded).
// This is a standard CSRF mitigation for JSON APIs.
app.use((req, res, next) => {
  if (req.path.startsWith('/mcp')) return next(); // MCP has its own auth
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const ct = req.headers['content-type'] ?? '';
    // Allow requests with no body (DELETE) or JSON content type
    if (req.method === 'DELETE' && !ct) return next();
    if (!ct.includes('application/json') && !ct.includes('text/event-stream')) {
      res.status(415).json({ error: 'Unsupported Media Type', message: 'Content-Type must be application/json' });
      return;
    }
  }
  next();
});

// Health & readiness endpoints (no auth, no rate limit — for uptime probes)
app.use(healthRoutes);
app.use(platformRoutes);

// Auth routes with rate limiting
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', registerLimiter);
app.use('/api/auth/google', authLimiter);
app.use('/api/auth/forgot-password', authLimiter);
app.use('/api/auth/reset-password', authLimiter);
app.use('/api/auth', authRoutes);

// API routes with general rate limiting
app.use('/api/projects', apiLimiter);
// File routes BEFORE project routes — the SSE endpoint at /:fileId/events
// needs to run before projectRoutes' requireAuth middleware (EventSource
// can't send Authorization headers, so SSE auth uses a query param JWT).
app.use('/api/projects/:projectId/files', express.json({ limit: '10mb' }));
app.use('/api/projects/:projectId/files', fileRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/mcp-tokens', apiLimiter, mcpTokenRoutes);
app.use('/api/oauth', apiLimiter, oauthAccountRouter);
app.use('/api/ai', aiChatLimiter, express.json({ limit: '2mb' }), aiChatRoutes);
app.use('/api/ai/keys', apiLimiter, aiKeysRoutes);
app.use('/api/admin', apiLimiter, adminRoutes);
app.use('/api/bug-reports', apiLimiter, express.json({ limit: '8mb' }), bugReportRoutes);
app.use('/api/startups', apiLimiter, startupRoutes);
app.use('/api/project-shares', apiLimiter, projectShareRoutes);
app.use('/api/projects/:projectId/element-locks', elementLockRoutes); // counted by /api/projects above
app.use('/api/notifications', apiLimiter, notificationRoutes);
app.use('/api/users', apiLimiter, userRoutes);
// Standard SysML v2 API (read-only): OMG Systems Modeling API and Services 1.0
app.use('/api/sysml/v2', platformLimiter, sysmlApiRoutes);
// Event stream for the other platforms (protocol: /events/v<n>); EVENTS_API=off closes it.
if (process.env.EVENTS_API !== 'off') app.use('/events/v1', platformLimiter, eventRoutes);
// Engineering view of a commit (sozlesme/gorunum/v1), read by Payanda
app.use('/api/gorunum/v1', platformLimiter, gorunumRoutes);
// Payanda plm → model metadata write-back (payanda:metadata-write tokens only)
app.use('/api/payanda/v1', platformLimiter, payandaRoutes);

// Diagram HTTPS fallback (for networks that block the /diagram WebSocket)
app.use('/api/diagram', diagramLimiter, express.json({ limit: DIAGRAM_RENDER_MAX_BODY }), diagramRoutes);

// MCP endpoint — Streamable HTTP transport for AI client integrations
// MCP clients (Claude Desktop, Cursor, etc.) are desktop apps, not browsers.
// Still restrict CORS to known origins + allow non-browser clients (no Origin header).
app.use('/mcp', cors({
  origin: (origin, callback) => {
    // Desktop apps (Claude, Cursor) send no Origin header — allow those
    if (!origin) return callback(null, true);
    // In dev, allow any origin (MCP Inspector, etc.)
    if (process.env.NODE_ENV !== 'production') return callback(null, true);
    // Browser requests must come from allowed origins
    if (ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
    callback(new Error('CORS not allowed'));
  },
  credentials: true,
  allowedHeaders: ['Content-Type', 'Authorization', 'Mcp-Session-Id', 'Mcp-Protocol-Version', 'Last-Event-ID'],
  exposedHeaders: ['Mcp-Session-Id', 'WWW-Authenticate'],
}), mcpLimiter, mcpRoutes);

app.use(errorHandler);

// Every file write becomes a SysML v2 API commit (see services/sysml-commits.ts).
setProjectChangeHandler(recordProjectChange);

app.listen(PORT, () => {
  console.log(`[API] Server running on http://localhost:${PORT}`);
  resumePendingCommits()
    .then(n => { if (n > 0) console.log(`[sysml-api] resumed ${n} pending commit(s)`); })
    .catch(err => console.error('[sysml-api] resume failed:', err instanceof Error ? err.message : err));
  // Commits that failed while the pilot was down are parsed again once it is back.
  startPilotRecoveryWatch();
  startExtensionRefresh();
  // Saves that a restart left without a commit get one now.
  startCommitSweep();
  // Expired OAuth requests and tokens are deleted a day after expiry.
  setInterval(() => {
    cleanupOAuth().catch(err => console.error('[oauth] cleanup failed:', err instanceof Error ? err.message : err));
  }, OAUTH_CLEANUP_INTERVAL_MS).unref();
  void requeueUnavailableCommits();
  setInterval(() => {
    deleteExpiredEvents().catch(err => console.error('[events] cleanup failed:', err instanceof Error ? err.message : err));
  }, EVENTS_CLEANUP_INTERVAL_MS).unref();
});

// A restart must not lose a web save that is still waiting for its commit.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    const timeout = new Promise<void>(resolve => setTimeout(resolve, SYSML_COMMIT_FLUSH_TIMEOUT_MS).unref());
    void Promise.race([flushPendingCommits().then(() => undefined), timeout])
      .catch(err => console.error('[sysml-api] flush failed:', err instanceof Error ? err.message : err))
      .finally(() => process.exit(0));
  });
}
