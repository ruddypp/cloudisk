import { Router } from 'express';
import { loginRequestSchema, registerRequestSchema } from '@sfs/contracts';
import { prisma } from '../../lib/prisma.js';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../../middleware/require-auth.js';
import { authRateLimit } from '../../middleware/rate-limit.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';

export function createAuthRouter(): Router {
  const router = Router();
  const controller = new AuthController(new AuthService(prisma));

  router.post(
    '/register',
    authRateLimit,
    validate({ body: registerRequestSchema }),
    controller.register,
  );

  router.post('/login', authRateLimit, validate({ body: loginRequestSchema }), controller.login);

  // Not rate limited by email: the caller presents a cookie, not credentials,
  // and the global limiter already bounds it.
  router.post('/refresh', controller.refresh);

  router.post('/logout', controller.logout);
  router.post('/logout-all', requireAuth, controller.logoutAll);

  router.get('/me', requireAuth, controller.me);

  return router;
}
