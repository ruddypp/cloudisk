import express, { type Express, type RequestHandler } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import { env, isProduction } from './config/env.js';
import { logger } from './lib/logger.js';
import { ForbiddenError } from './lib/errors.js';
import { requestContext } from './middleware/request-context.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { requireJsonBody } from './middleware/content-negotiation.js';
import { globalRateLimit } from './middleware/rate-limit.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { createFilesRouter } from './modules/files/files.routes.js';
import { createFoldersRouter } from './modules/folders/folders.routes.js';
import { createUsersRouter } from './modules/users/users.routes.js';
import { createSharesRouter } from './modules/shares/shares.routes.js';
import { createShareAccessRouter } from './modules/shares/share-access.routes.js';
import { createHealthRouter } from './modules/health/health.routes.js';
import { createDocsRouter } from './openapi/docs.routes.js';

/**
 * Builds the Express application.
 *
 * Kept separate from `server.ts` — which binds a port and installs signal
 * handlers — so the test-suite can drive the real application through Supertest
 * without listening on a socket or racing another test for a port.
 */
/** Paths whose bodies are not JSON, and are parsed by their own route. */
const BINARY_BODY_PATHS = ['/api/v1/users/me/avatar'];

function exceptBinaryBodyRoutes(middleware: RequestHandler): RequestHandler {
  return (req, res, next) => {
    if (BINARY_BODY_PATHS.includes(req.path)) {
      next();
      return;
    }
    middleware(req, res, next);
  };
}

export function createApp(): Express {
  const app = express();

  /**
   * Behind a load balancer, `req.ip` is the proxy's address unless Express is
   * told to read `X-Forwarded-For`. Rate limits keyed on the wrong address would
   * treat every user as one client. `1` — trust exactly one hop — rather than
   * `true`, which would let a client forge the header outright.
   */
  app.set('trust proxy', isProduction ? 1 : false);
  app.disable('x-powered-by');
  app.set('etag', false);

  app.use(requestContext);

  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as { id?: string }).id ?? '',
      // Health probes fire constantly and would drown out real traffic.
      autoLogging: { ignore: (req) => req.url === '/healthz' || req.url === '/readyz' },
      customLogLevel: (_req, res, err) => {
        if (err || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
    }),
  );

  app.use(
    helmet({
      // This service returns JSON and redirects; it renders no HTML of its own,
      // so a policy that forbids everything is both correct and free.
      contentSecurityPolicy: {
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      },
      crossOriginResourcePolicy: { policy: 'same-site' },
      referrerPolicy: { policy: 'no-referrer' },
      hsts: isProduction ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    }),
  );

  app.use(
    cors({
      /**
       * An explicit allowlist, never a reflected origin.
       *
       * `credentials: true` means the browser will attach the refresh cookie, and
       * reflecting whatever `Origin` arrives would let any site on the internet
       * make authenticated calls on a signed-in user's behalf.
       */
      origin(origin, callback) {
        // Same-origin and server-to-server callers send no Origin header.
        if (!origin) return callback(null, true);
        if (env.CORS_ORIGINS.includes(origin)) return callback(null, true);
        callback(new ForbiddenError(`Origin ${origin} is not permitted`));
      },
      credentials: true,
      // PUT is here for one route — the avatar, which is sent as raw image
      // bytes. Its omission was invisible to the test suite, which calls the
      // app directly and never issues a preflight, and showed up in a browser
      // as "could not reach the server".
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
      exposedHeaders: ['X-Request-Id'],
      maxAge: 600,
    }),
  );

  /**
   * A deliberately small body limit.
   *
   * No endpoint accepts file contents — uploads go straight to object storage —
   * so every request body here is a short piece of metadata. Leaving the default
   * 100 kB would accept payloads this API has no use for.
   */
  /*
    Runs before the parser: it ignores a body whose type it does not recognise,
    which would turn a Content-Type mistake into a confusing validation error.

    One route is exempt, and it is listed here rather than left implicit. The
    avatar endpoint takes image bytes directly, with its own parser, its own
    two-megabyte ceiling and its own three-type allowlist. Everything else in
    this API sends JSON, and anything that does not is a mistake.
  */
  app.use(exceptBinaryBodyRoutes(requireJsonBody));
  app.use(express.json({ limit: '64kb' }));
  app.use(cookieParser());
  app.use(globalRateLimit);

  app.use(createHealthRouter());

  const v1 = express.Router();
  v1.use('/auth', createAuthRouter());
  v1.use('/files', createFilesRouter());
  v1.use('/folders', createFoldersRouter());
  v1.use('/users/me/shares', createSharesRouter());
  v1.use('/users', createUsersRouter());
  // Plural, because it addresses a collection of shares and an item within it.
  v1.use('/shares', createShareAccessRouter());
  v1.use('/docs', createDocsRouter());
  app.use('/api/v1', v1);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
