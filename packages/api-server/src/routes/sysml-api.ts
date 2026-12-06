/**
 * Standard SysML v2 API (OMG Systems Modeling API and Services 1.0),
 * read-only, mounted at /api/sysml/v2. Bearer auth: session JWT or mcp_ token.
 * Errors use the standard Error schema: {"@type": "Error", "description"}.
 * Paged lists set a `Link` header (rel="next" / rel="prev").
 */
import { Router, type IRouter, type Request, type Response, type NextFunction } from 'express';
import { authenticateBearer, type BearerUser } from '../lib/request-auth.js';
import * as api from '../services/sysml-api.js';
import { TOKEN_SCOPE_SYSML_API_READ } from '../config/constants.js';

const router: IRouter = Router();

type Authed = Request & { sysmlUser?: BearerUser };

function sendError(res: Response, status: number, description: string): void {
  res.status(status).json({ '@type': 'Error', description });
}

router.use(async (req: Authed, res: Response, next: NextFunction) => {
  try {
    // Only GET routes exist below, so a read-only token cannot do more here.
    const user = await authenticateBearer(req, { acceptScope: TOKEN_SCOPE_SYSML_API_READ });
    if (!user) { sendError(res, 401, 'Valid Bearer token required (session JWT or mcp_ token)'); return; }
    req.sysmlUser = user;
    next();
  } catch (err) {
    next(err);
  }
});

function linkHeader(req: Request, page: { next?: string; prev?: string; size: number }): string | undefined {
  const base = req.originalUrl.split('?')[0];
  const keep = new URLSearchParams();
  for (const [k, v] of Object.entries(req.query)) {
    if (k === 'page' || k.startsWith('page[')) continue;
    if (typeof v === 'string') keep.append(k, v);
  }
  const url = (cursorKey: string, cursor: string) => {
    const q = new URLSearchParams(keep);
    q.set(cursorKey, cursor);
    q.set('page[size]', String(page.size));
    return `<${base}?${q.toString().replace(/%5B/g, '[').replace(/%5D/g, ']')}>`;
  };
  const parts: string[] = [];
  if (page.next) parts.push(`${url('page[after]', page.next)}; rel="next"`);
  if (page.prev) parts.push(`${url('page[before]', page.prev)}; rel="prev"`);
  return parts.length ? parts.join(', ') : undefined;
}

// Every path is resolved by api.dispatchGet, which the MCP sysml_api_get tool uses too.
router.get('*', async (req: Authed, res: Response) => {
  try {
    const user = req.sysmlUser!;
    const out = await api.dispatchGet(req.path, req.query as Record<string, unknown>, user.userId, user.userRole);
    if (out.page) {
      const link = linkHeader(req, out.page);
      if (link) res.setHeader('Link', link);
    }
    res.json(out.body);
  } catch (err) {
    if (err instanceof api.ApiError) { sendError(res, err.status, err.message); return; }
    console.error('[sysml-api]', err instanceof Error ? err.message : err);
    sendError(res, 500, 'Internal error');
  }
});

router.all('*', (_req, res) => {
  sendError(res, 405, 'The SysML v2 API is read-only in Systemodel');
});

export default router;
