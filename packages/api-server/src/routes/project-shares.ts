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

// Owner: shares of the caller's projects accepted by the invited person, waiting for confirmation
router.get('/awaiting-confirmation', asyncHandler(async (req: AuthRequest, res) => {
  res.json({ data: await shareOps.listAwaitingMyConfirmation(req.userId!) });
}));

router.post('/:shareId/accept', asyncHandler(async (req: AuthRequest, res) => {
  res.json({ data: await shareOps.acceptInvitation(req.params.shareId, req.userId!) });
}));

router.post('/:shareId/decline', asyncHandler(async (req: AuthRequest, res) => {
  await shareOps.declineInvitation(req.params.shareId, req.userId!);
  res.status(204).send();
}));

// Leave a shared project, or withdraw an acceptance still waiting for the owner
router.delete('/:shareId', asyncHandler(async (req: AuthRequest, res) => {
  await shareOps.leaveShare(req.params.shareId, req.userId!);
  res.status(204).send();
}));

export default router;
