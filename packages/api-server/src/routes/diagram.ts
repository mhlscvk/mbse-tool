import { Router, type IRouter } from 'express';
import { asyncHandler } from '../lib/errors.js';
import { forwardDiagramRender } from '../services/diagram-render-ops.js';

const router: IRouter = Router();

// POST /api/diagram/render — HTTPS fallback of the /diagram WebSocket.
// Unauthenticated like the WebSocket (the training page uses it too); rate
// limited per IP in index.ts.
router.post('/render', asyncHandler(async (req, res) => {
  const { status, body } = await forwardDiagramRender(req.body);
  res.status(status).json(body);
}));

export default router;
