/**
 * Payanda endpoints, mounted at /api/payanda/v1.
 *
 *   GET  /projects                       linked projects and their readers
 *                                        (services/payanda-projects.ts)
 *   POST /projects/:projectId/metadata   plm → model write-back
 *                                        (services/payanda-writeback.ts)
 *
 * GET /projects is read-only: it takes the same tokens as the SysML v2 API
 * (a `sysml-api:read` token, a full MCP token or a session JWT).
 * The write-back takes only an mcp_ token with the `payanda:metadata-write`
 * scope; a session JWT or a full MCP token is refused (403), and that scope is
 * refused everywhere else (lib/request-auth.ts).
 * Errors: {"error": "…", "element"?: "…"}.
 */
import { Router, type IRouter, type Request, type Response } from 'express';
import { authenticateBearer } from '../lib/request-auth.js';
import { TOKEN_SCOPE_PAYANDA_METADATA_WRITE, TOKEN_SCOPE_SYSML_API_READ } from '../config/constants.js';
import { writeMetadata, WritebackError } from '../services/payanda-writeback.js';
import { listLinkedProjects } from '../services/payanda-projects.js';
import { AppError } from '../lib/errors.js';

const router: IRouter = Router();

router.get('/projects', async (req: Request, res: Response) => {
  try {
    const user = await authenticateBearer(req, { acceptScope: TOKEN_SCOPE_SYSML_API_READ });
    if (!user) { res.status(401).json({ error: 'Valid Bearer token required' }); return; }
    res.json({ data: await listLinkedProjects(user.userId, user.userRole) });
  } catch (err) {
    console.error('[payanda-projects]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Internal error' });
  }
});

router.post('/projects/:projectId/metadata', async (req: Request, res: Response) => {
  try {
    const user = await authenticateBearer(req, { acceptScope: TOKEN_SCOPE_PAYANDA_METADATA_WRITE });
    if (!user) { res.status(401).json({ error: 'Valid Bearer token required' }); return; }
    if (user.scope !== TOKEN_SCOPE_PAYANDA_METADATA_WRITE) {
      res.status(403).json({ error: `A token with the ${TOKEN_SCOPE_PAYANDA_METADATA_WRITE} scope is required` });
      return;
    }
    res.json(await writeMetadata(req.params.projectId, req.body, user.userId));
  } catch (err) {
    if (err instanceof WritebackError) {
      res.status(err.status).json(err.element ? { error: err.message, element: err.element } : { error: err.message });
      return;
    }
    if (err instanceof AppError && err.status < 500) { res.status(err.status).json({ error: err.message }); return; }
    console.error('[payanda-writeback]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Internal error' });
  }
});

router.all('*', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

export default router;
