import { Router } from 'express';
import {
  loginRequestSchema,
  registerRequestSchema,
  resendVerificationRequestSchema,
  verifyEmailRequestSchema,
} from '@sfs/contracts';
import { prisma } from '../../lib/prisma.js';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../../middleware/require-auth.js';
import { authRateLimit } from '../../middleware/rate-limit.js';
import { requireJsonAcceptable, useMethodNotAllowed } from '../../middleware/content-negotiation.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { GoogleAuthController } from './google.controller.js';
import { googleSignInIsConfigured } from './google.js';

export function createAuthRouter(): Router {
  const router = Router();
  const service = new AuthService(prisma);
  const controller = new AuthController(service);

  /*
    Google's two routes are registered before this check, because a browser
    navigating to them announces it wants HTML — which is true of the page it
    ends up on, and irrelevant to the redirect that takes it there.
  */
  if (googleSignInIsConfigured()) {
    const google = new GoogleAuthController(service);
    router.get('/google', authRateLimit, google.start);
    router.get('/google/callback', authRateLimit, google.callback);
  }

  // Every remaining route answers with JSON or with no body at all.
  router.use(requireJsonAcceptable);

  router.post(
    '/register',
    authRateLimit,
    validate({ body: registerRequestSchema }),
    controller.register,
  );

  // Both verification routes are credential endpoints: one guesses a code, the
  // other sends mail on request. They get the same budget as login.
  router.post(
    '/verify-email',
    authRateLimit,
    validate({ body: verifyEmailRequestSchema }),
    controller.verifyEmail,
  );

  router.post(
    '/verify-email/resend',
    authRateLimit,
    validate({ body: resendVerificationRequestSchema }),
    controller.resendVerification,
  );

  router.post('/login', authRateLimit, validate({ body: loginRequestSchema }), controller.login);

  // Not rate limited by email: the caller presents a cookie, not credentials,
  // and the global limiter already bounds it.
  router.post('/refresh', controller.refresh);

  router.post('/logout', controller.logout);
  router.post('/logout-all', requireAuth, controller.logoutAll);

  router.get('/me', requireAuth, controller.me);
  router.get('/providers', controller.providers);


  // Registered last, so it sees this router's finished route table and can
  // answer 405 instead of 404 for a path addressed with the wrong method.
  useMethodNotAllowed(router);

  return router;
}
