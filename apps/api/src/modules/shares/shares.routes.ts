import { Router } from 'express';
import { shareIdParamsSchema, updateShareRequestSchema } from '@sfs/contracts';
import { prisma } from '../../lib/prisma.js';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../../middleware/require-auth.js';
import { requireJsonAcceptable, useMethodNotAllowed } from '../../middleware/content-negotiation.js';
import { SharesController } from './shares.controller.js';
import { SharesService } from './shares.service.js';

/**
 * `/users/me/shares/:shareId` — a link, as a thing its owner can change.
 *
 * Deliberately a different path from the anonymous `/shares/:token`. One is
 * addressed by an internal id and needs a session; the other is addressed by
 * the token itself and needs nothing. Sharing one path between two shapes of
 * identifier would be a lookup that could be confused, and that confusion
 * would be a way to reach a share by guessing at it.
 */
export function createSharesRouter(): Router {
  const router = Router();
  const controller = new SharesController(new SharesService(prisma));

  router.use(requireJsonAcceptable);
  router.use(requireAuth);

  router.patch(
    '/:shareId',
    validate({ params: shareIdParamsSchema, body: updateShareRequestSchema }),
    controller.update,
  );

  router.delete('/:shareId', validate({ params: shareIdParamsSchema }), controller.revoke);

  useMethodNotAllowed(router);

  return router;
}
