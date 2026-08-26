import { Router } from 'express';
import { createAbuseReportSchema, shareTokenParamsSchema } from '@sfs/contracts';
import { prisma } from '../../lib/prisma.js';
import { validate } from '../../middleware/validate.js';
import { abuseReportRateLimit, publicShareRateLimit } from '../../middleware/rate-limit.js';
import { requireJsonAcceptable, useMethodNotAllowed } from '../../middleware/content-negotiation.js';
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

  /*
    The two redirect routes come first and stay outside the Accept check. They
    are reached by an <img> tag and by a navigation, whose Accept headers
    describe the image or the file the browser wants — not the redirect it will
    be handed on the way there.
  */
  router.get('/:token/preview', validate({ params: shareTokenParamsSchema }), controller.preview);
  router.get('/:token/download', validate({ params: shareTokenParamsSchema }), controller.download);

  // Everything below answers with JSON.
  router.use(requireJsonAcceptable);

  router.get('/:token', validate({ params: shareTokenParamsSchema }), controller.getSharedFile);

  // Tighter than the rest of this router: a report costs a database write and
  // there is no legitimate reason to file them in bulk.
  router.post(
    '/:token/reports',
    abuseReportRateLimit,
    validate({ params: shareTokenParamsSchema, body: createAbuseReportSchema }),
    controller.report,
  );

  // Registered last, so it sees this router's finished route table and can
  // answer 405 instead of 404 for a path addressed with the wrong method.
  useMethodNotAllowed(router);

  return router;
}
