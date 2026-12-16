import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import http from 'http';
import { readFileSync } from 'fs';
import { join } from 'path';
import { createDiagramWebSocketServer } from './websocket-server.js';
import { ContextCache, renderHttpRequest } from './diagram-request.js';
import { parseSysMLText } from './parser/sysml-text-parser.js';
import { rendererStats } from './rendering/renderer-stats.js';
import { diagnoseProject, type ProjectFileInput } from './diagnostics/project-diagnostics.js';
import { viewRegistry } from './rendering/view-registry.js';

// Phase 1 — register the state-machine renderer. The loader is lazy so the
// transformer/renderer code only loads when the first state-transition view
// is requested with the flag enabled; until then this is a single Map.set.
viewRegistry.register('state-machine', () =>
  import('./rendering/state-machine/index.js').then(m => m.stateMachineRenderer),
);

// Phase 2 Slice 6a — register the interconnection renderer (same lazy-loader
// pattern; loads only when the first interconnection view is requested with the
// flag enabled).
viewRegistry.register('interconnection', () =>
  import('./rendering/interconnection/index.js').then(m => m.interconnectionRenderer),
);

const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf-8'));

const PORT = parseInt(process.env.PORT ?? '3002', 10);
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? 'http://localhost:5173')
  .split(',')
  .map(o => o.trim())
  .filter(o => /^https?:\/\//.test(o));

// Startup validation: catch misconfigured dotenv (wrong cwd, missing .env)
if (process.env.NODE_ENV === 'production' && ALLOWED_ORIGINS.every(o => o.includes('localhost'))) {
  console.error('[Diagram] FATAL: ALLOWED_ORIGINS contains only localhost in production.');
  console.error('[Diagram] This usually means .env was not loaded — check PM2 cwd or dotenv path.');
  console.error('[Diagram] Expected: ALLOWED_ORIGINS=https://yourdomain.com');
  process.exit(1);
}

console.log(`[Diagram] ALLOWED_ORIGINS: ${ALLOWED_ORIGINS.join(', ')}`);

const app = express();
if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}
app.use(cors({ origin: ALLOWED_ORIGINS }));

const startTime = Date.now();

app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'diagram-service',
    version: pkg.version,
    uptime_seconds: Math.floor((Date.now() - startTime) / 1000),
  });
});

// Phase 0 renderer-refactor observability — proxied by api-server's
// /api/admin/renderer-stats so the public surface has an admin-auth check.
// Optional shared-secret check: if INTERNAL_API_TOKEN is set, the caller
// must echo it back in `x-internal-token`; if unset, the endpoint is open
// (relies on the port not being exposed publicly).
app.get('/internal/renderer-stats', (req, res) => {
  const expected = process.env.INTERNAL_API_TOKEN;
  if (expected && req.header('x-internal-token') !== expected) {
    res.status(403).json({ error: 'forbidden' });
    return;
  }
  res.json(rendererStats.snapshot());
});

// MCP/AI diagnostics — called only by api-server (`services/diagnostics-ops.ts`).
// Defense in depth: loopback callers only, never a request that came through a
// reverse proxy, and the shared INTERNAL_API_TOKEN when it is configured.
function isInternalCaller(req: express.Request): boolean {
  const remote = req.socket.remoteAddress ?? '';
  const isLoopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  const proxied = req.header('x-forwarded-for') !== undefined || req.header('x-real-ip') !== undefined;
  const expected = process.env.INTERNAL_API_TOKEN;
  return isLoopback && !proxied && !(expected && req.header('x-internal-token') !== expected);
}

const DIAG_MAX_FILES = 200;
const DIAG_MAX_BODY = '25mb';
const RENDER_MAX_BODY = '10mb'; // same as the WebSocket's maxPayload
app.post('/internal/diagnostics', express.json({ limit: DIAG_MAX_BODY }), (req, res) => {
  if (!isInternalCaller(req)) {
    res.status(403).json({ error: 'forbidden' });
    return;
  }

  const body = req.body as { files?: unknown; targets?: unknown };
  if (!Array.isArray(body?.files) || body.files.length > DIAG_MAX_FILES
      || !body.files.every((f: unknown) => typeof (f as ProjectFileInput)?.name === 'string'
        && typeof (f as ProjectFileInput)?.content === 'string')) {
    res.status(400).json({ error: 'files must be an array of { name, content } strings' });
    return;
  }
  if (body.targets !== undefined && !(Array.isArray(body.targets) && body.targets.every(t => typeof t === 'string'))) {
    res.status(400).json({ error: 'targets must be an array of strings' });
    return;
  }

  try {
    const targets = body.targets ? new Set(body.targets as string[]) : undefined;
    res.json({ files: diagnoseProject(body.files as ProjectFileInput[], targets) });
  } catch (err) {
    console.error('[Diagram] /internal/diagnostics failed:', err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: 'diagnostics failed' });
  }
});

// HTTPS fallback of the `/diagram` WebSocket for networks that block
// WebSocket upgrades. The browser posts to api-server's /api/diagram/render,
// which forwards here (same loopback-only rule as /internal/diagnostics).
const renderContexts = new ContextCache();
app.post('/internal/render', express.json({ limit: RENDER_MAX_BODY }), async (req, res) => {
  if (!isInternalCaller(req)) {
    res.status(403).json({ error: 'forbidden' });
    return;
  }
  const { status, body } = await renderHttpRequest(req.body, renderContexts);
  res.status(status).json(body);
});

app.get('/ready', (_req, res) => {
  const checks: Record<string, 'ok' | 'fail'> = {};

  // Parser self-test: can we parse a minimal SysML snippet?
  try {
    const result = parseSysMLText('healthcheck.sysml', 'package HealthCheck {}');
    checks.parser = result && result.model ? 'ok' : 'fail';
  } catch {
    checks.parser = 'fail';
    console.error('[Health] Parser self-test failed');
  }

  const allOk = Object.values(checks).every(v => v === 'ok');
  res.status(allOk ? 200 : 503).json({
    status: allOk ? 'ok' : 'degraded',
    checks,
  });
});

const server = http.createServer(app);
createDiagramWebSocketServer(server, ALLOWED_ORIGINS);

server.listen(PORT, () => {
  console.log(`[Diagram] Service running on http://localhost:${PORT} (WS: ws://localhost:${PORT}/diagram)`);
});
