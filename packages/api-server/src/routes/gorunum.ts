/**
 * Engineering view of a commit, read-only, mounted at /api/gorunum/v1 (contract sozlesme/gorunum/v1).
 *   GET /projects/:proje/commits/:commit   (commit = a commit id, or `head`)
 * Bearer auth as for the SysML v2 API: session JWT or an mcp_ token (also the read-only
 * `sysml-api:read` scope). Errors: {"@type": "Error", "description"}.
 */
import { Router, type IRouter, type Request, type Response, type NextFunction } from 'express';
import { authenticateBearer, type BearerUser } from '../lib/request-auth.js';
import { ApiError } from '../services/sysml-api.js';
import { getEngineeringView, ViewPending } from '../services/engineering-view.js';
import { TOKEN_SCOPE_SYSML_API_READ } from '../config/constants.js';

const router: IRouter = Router();

type Authed = Request & { viewUser?: BearerUser };

function sendError(res: Response, status: number, description: string): void {
  res.status(status).json({ '@type': 'Error', description });
}

router.use(async (req: Authed, res: Response, next: NextFunction) => {
  try {
    const user = await authenticateBearer(req, { acceptScope: TOKEN_SCOPE_SYSML_API_READ });
    if (!user) { sendError(res, 401, 'Valid Bearer token required (session JWT or mcp_ token)'); return; }
    req.viewUser = user;
    next();
  } catch (err) {
    next(err);
  }
});

router.get('/projects/:proje/commits/:commit', async (req: Authed, res: Response) => {
  try {
    const user = req.viewUser!;
    res.json(await getEngineeringView(req.params.proje, req.params.commit, user.userId, user.userRole));
  } catch (err) {
    if (err instanceof ViewPending) res.setHeader('Retry-After', String(err.retryAfter));
    else if (err instanceof ApiError && err.status === 503) res.setHeader('Retry-After', '10'); // pilot loading or down
    if (err instanceof ApiError) { sendError(res, err.status, err.message); return; }
    console.error('[gorunum]', err instanceof Error ? err.message : err);
    sendError(res, 500, 'Internal error');
  }
});

router.all('*', (_req, res) => {
  sendError(res, 405, 'Only GET /projects/{proje}/commits/{commit} exists');
});

export default router;
