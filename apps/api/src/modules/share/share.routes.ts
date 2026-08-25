import { Router } from 'express';
import { shareTokenParamsSchema } from '@sfs/contracts';
import { prisma } from '../../lib/prisma.js';
import { validate } from '../../middleware/validate.js';
import { publicShareRateLimit } from '../../middleware/rate-limit.js';
import { ShareController } from './share.controller.js';
import { ShareService } from './share.service.js';

/**
 * Unauthenticated routes. `requireAuth` is deliberately absent, which is exactly
 * why this router is kept in its own file: the public surface of the API is one
 * short, reviewable list rather than a property to be inferred from middleware
 * ordering elsewhere.
 */
export function createShareRouter(): Router {
  const router = Router();
  const controller = new ShareController(new ShareService(prisma));

  router.use(publicShareRateLimit);

  router.get('/:token', validate({ params: shareTokenParamsSchema }), controller.getSharedFile);
  router.get('/:token/download', validate({ params: shareTokenParamsSchema }), controller.download);

  return router;
}
