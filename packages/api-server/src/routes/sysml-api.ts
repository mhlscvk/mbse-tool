/**
 * Standard SysML v2 API (OMG Systems Modeling API and Services 1.0),
 * read-only, mounted at /api/sysml/v2. Bearer auth: session JWT or mcp_ token.
 * Errors use the standard Error schema: {"@type": "Error", "description"}.
 * Paged lists set a `Link` header (rel="next" / rel="prev").
 */
import { Router, type IRouter, type Request, type Response, type NextFunction } from 'express';
import { authenticateBearer, type BearerUser } from '../lib/request-auth.js';
import * as api from '../services/sysml-api.js';

const router: IRouter = Router();

type Authed = Request & { sysmlUser?: BearerUser };

function sendError(res: Response, status: number, description: string): void {
  res.status(status).json({ '@type': 'Error', description });
}

router.use(async (req: Authed, res: Response, next: NextFunction) => {
  try {
    const user = await authenticateBearer(req);
    if (!user) { sendError(res, 401, 'Valid Bearer token required (session JWT or mcp_ token)'); return; }
    req.sysmlUser = user;
    next();
  } catch (err) {
    next(err);
  }
});

function linkHeader(req: Request, result: { next?: string; prev?: string }, size: number): string | undefined {
  const base = req.originalUrl.split('?')[0];
  const keep = new URLSearchParams();
  for (const [k, v] of Object.entries(req.query)) {
    if (k === 'page' || k.startsWith('page[')) continue;
    if (typeof v === 'string') keep.append(k, v);
  }
  const url = (cursorKey: string, cursor: string) => {
    const q = new URLSearchParams(keep);
    q.set(cursorKey, cursor);
    q.set('page[size]', String(size));
    return `<${base}?${q.toString().replace(/%5B/g, '[').replace(/%5D/g, ']')}>`;
  };
  const parts: string[] = [];
  if (result.next) parts.push(`${url('page[after]', result.next)}; rel="next"`);
  if (result.prev) parts.push(`${url('page[before]', result.prev)}; rel="prev"`);
  return parts.length ? parts.join(', ') : undefined;
}

/** Wrap a handler: auth context, standard errors, paging headers. */
function handle(fn: (req: Authed, user: BearerUser, page: api.Page) => Promise<unknown>) {
  return async (req: Authed, res: Response) => {
    try {
      const page = api.parsePage(req.query as Record<string, unknown>);
      const out = await fn(req, req.sysmlUser!, page);
      if (out && typeof out === 'object' && 'items' in out && Array.isArray((out as api.PageResult<unknown>).items)) {
        const pr = out as api.PageResult<unknown>;
        const link = linkHeader(req, pr, page.size);
        if (link) res.setHeader('Link', link);
        res.json(pr.items);
        return;
      }
      res.json(out);
    } catch (err) {
      if (err instanceof api.ApiError) { sendError(res, err.status, err.message); return; }
      console.error('[sysml-api]', err instanceof Error ? err.message : err);
      sendError(res, 500, 'Internal error');
    }
  };
}

const method = (res: Response) => sendError(res, 405, 'The SysML v2 API is read-only in Systemodel');

router.get('/projects', handle((_req, u, page) => api.listProjects(u.userId, page)));
router.get('/projects/:projectId', handle((req, u) => api.getProject(req.params.projectId, u.userId, u.userRole)));
router.get('/projects/:projectId/branches', handle((req, u, page) =>
  api.listBranches(req.params.projectId, u.userId, u.userRole, page)));
router.get('/projects/:projectId/branches/:branchId', handle((req, u) =>
  api.getBranch(req.params.projectId, req.params.branchId, u.userId, u.userRole)));
router.get('/projects/:projectId/commits', handle((req, u, page) =>
  api.listCommits(req.params.projectId, u.userId, u.userRole, page)));
router.get('/projects/:projectId/commits/:commitId', handle((req, u) =>
  api.getCommit(req.params.projectId, req.params.commitId, u.userId, u.userRole)));
router.get('/projects/:projectId/commits/:commitId/elements', handle((req, u, page) =>
  api.listElements(req.params.projectId, req.params.commitId, u.userId, u.userRole, page)));
router.get('/projects/:projectId/commits/:commitId/elements/:elementId', handle((req, u) =>
  api.getElement(req.params.projectId, req.params.commitId, req.params.elementId, u.userId, u.userRole)));
router.get('/projects/:projectId/commits/:commitId/elements/:elementId/relationships', handle((req, u, page) =>
  api.listRelationships(req.params.projectId, req.params.commitId, req.params.elementId,
    api.parseDirection(req.query.direction), u.userId, u.userRole, page)));
router.get('/projects/:projectId/commits/:commitId/roots', handle((req, u, page) =>
  api.listRoots(req.params.projectId, req.params.commitId, u.userId, u.userRole, page)));

router.all('*', (req, res) => {
  if (req.method !== 'GET') { method(res); return; }
  sendError(res, 404, 'Not found');
});

export default router;
