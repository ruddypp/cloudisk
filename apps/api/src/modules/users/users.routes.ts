import express, { Router } from 'express';
import {
  AVATAR_MIME_TYPES,
  ERROR_CODES,
  MAX_AVATAR_BYTES,
  changePasswordRequestSchema,
  updateProfileRequestSchema,
} from '@sfs/contracts';
import { prisma } from '../../lib/prisma.js';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../../middleware/require-auth.js';
import { authRateLimit, uploadRateLimit } from '../../middleware/rate-limit.js';
import {
  requireJsonAcceptable,
  requireJsonBody,
  useMethodNotAllowed,
} from '../../middleware/content-negotiation.js';
import { UnsupportedMediaTypeError } from '../../lib/errors.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

/**
 * `/users/me` — the account, as its own resource.
 *
 * Named `me` rather than by id because this API deliberately has no way to
 * address another account. A route that cannot name a second user cannot leak
 * one.
 */
export function createUsersRouter(): Router {
  const router = Router();
  const controller = new UsersController(new UsersService(prisma));

  router.use(requireJsonAcceptable);
  router.use(requireAuth);

  router.patch(
    '/me',
    requireJsonBody,
    validate({ body: updateProfileRequestSchema }),
    controller.updateProfile,
  );

  /*
    The body parser is mounted per route with its own ceiling. The global JSON
    parser is capped at 64 kB because bodies elsewhere are metadata; this one
    accepts up to two megabytes, and only of three image types. Express rejects
    anything larger before a byte reaches the handler.
  */
  router.put(
    '/me/avatar',
    uploadRateLimit,
    express.raw({ type: [...AVATAR_MIME_TYPES], limit: MAX_AVATAR_BYTES }),
    (req, _res, next) => {
      // `express.raw` leaves the body as an empty object when the content type
      // did not match, rather than failing. Saying so plainly here beats an
      // obscure error deeper in the inspector.
      if (!Buffer.isBuffer(req.body)) {
        next(
          new UnsupportedMediaTypeError(
            ERROR_CODES.UNSUPPORTED_MEDIA_TYPE,
            'Send the image bytes with a Content-Type of image/jpeg, image/png or image/webp',
          ),
        );
        return;
      }
      next();
    },
    controller.setAvatar,
  );

  router.delete('/me/avatar', controller.removeAvatar);

  // Rate limited like a credential endpoint: it takes one.
  router.post(
    '/me/password',
    authRateLimit,
    requireJsonBody,
    validate({ body: changePasswordRequestSchema }),
    controller.changePassword,
  );

  useMethodNotAllowed(router);

  return router;
}
