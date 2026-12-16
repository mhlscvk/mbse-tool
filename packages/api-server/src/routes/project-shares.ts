import { Router, type IRouter } from 'express';
import { requireAuth, type AuthRequest } from '../middleware/auth.js';
import { asyncHandler } from '../lib/errors.js';
import * as shareOps from '../services/project-share-ops.js';

/** The invited person's side of project sharing (services/project-share-ops.ts). */
const router: IRouter = Router();
router.use(requireAuth);

// Pending invitations to the caller's verified address
router.get('/invitations', asyncHandler(async (req: AuthRequest, res) => {
  res.json({ data: await shareOps.listMyInvitations(req.userId!) });
}));

router.post('/:shareId/accept', asyncHandler(async (req: AuthRequest, res) => {
  res.json({ data: await shareOps.acceptInvitation(req.params.shareId, req.userId!) });
}));

router.post('/:shareId/decline', asyncHandler(async (req: AuthRequest, res) => {
  await shareOps.declineInvitation(req.params.shareId, req.userId!);
  res.status(204).send();
}));

// Leave a project that was shared with the caller
router.delete('/:shareId', asyncHandler(async (req: AuthRequest, res) => {
  await shareOps.leaveShare(req.params.shareId, req.userId!);
  res.status(204).send();
}));

export default router;
