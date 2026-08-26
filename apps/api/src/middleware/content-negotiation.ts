import type { NextFunction, Request, Response, Router } from 'express';
import { ERROR_CODES } from '@sfs/contracts';
import { AppError, UnsupportedMediaTypeError } from '../lib/errors.js';

/**
 * Content negotiation, as the HTTP status tables in Microsoft's REST API design
 * guide describe it.
 *
 * Both checks answer questions a client is entitled to have answered precisely.
 * Without them, sending XML to a JSON endpoint produces a validation error about
 * a missing field, which points the client at the wrong problem entirely.
 */

const JSON_MEDIA_TYPE = 'application/json';

/**
 * 415 when a request body arrives in a format this API does not read.
 *
 * Must run before the JSON body parser: that parser silently ignores a body
 * whose type it does not recognise, leaving the handler to report "email is
 * required" for a request whose real fault was its `Content-Type`.
 */
export function requireJsonBody(req: Request, _res: Response, next: NextFunction): void {
  const hasBody =
    req.headers['content-length'] !== undefined && req.headers['content-length'] !== '0';
  const isChunked = req.headers['transfer-encoding'] !== undefined;

  if (!hasBody && !isChunked) {
    next();
    return;
  }

  const contentType = req.headers['content-type'];
  if (contentType === undefined) {
    next(
      new UnsupportedMediaTypeError(
        ERROR_CODES.UNSUPPORTED_MEDIA_TYPE,
        'A request with a body must declare Content-Type: application/json',
      ),
    );
    return;
  }

  // `application/json; charset=utf-8` and the `+json` structured suffix both count.
  const mediaType = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (mediaType === JSON_MEDIA_TYPE || mediaType.endsWith('+json')) {
    next();
    return;
  }

  next(
    new UnsupportedMediaTypeError(
      ERROR_CODES.UNSUPPORTED_MEDIA_TYPE,
      `This endpoint accepts ${JSON_MEDIA_TYPE}, not ${mediaType}`,
    ),
  );
}

/**
 * 406 when the caller will not accept the only format this endpoint produces.
 *
 * Applied to the JSON routes and deliberately not to the ones that answer with
 * a redirect: those are reached by an `<img>` tag or a navigation, whose `Accept`
 * headers describe the image or document the browser wants, not the redirect it
 * will receive first.
 */
export function requireJsonAcceptable(req: Request, _res: Response, next: NextFunction): void {
  const accept = req.headers.accept;

  // No preference stated means no preference to violate.
  if (!accept || accept.trim() === '') {
    next();
    return;
  }

  const acceptable = accept.split(',').some((entry) => {
    const mediaType = entry.split(';')[0]?.trim().toLowerCase() ?? '';
    return (
      mediaType === '*/*' ||
      mediaType === 'application/*' ||
      mediaType === JSON_MEDIA_TYPE ||
      mediaType.endsWith('+json')
    );
  });

  if (acceptable) {
    next();
    return;
  }

  next(
    new AppError({
      statusCode: 406,
      code: ERROR_CODES.NOT_ACCEPTABLE,
      message: `This endpoint can only produce ${JSON_MEDIA_TYPE}`,
    }),
  );
}

/**
 * 405 with an `Allow` header when a path exists but not for this method.
 *
 * Express answers an unmatched method with 404, which tells a client the
 * resource does not exist when in fact it does and was simply addressed the
 * wrong way. Microsoft's guide lists 405 for exactly this case.
 *
 * Call it once per router, after its routes are registered. It reads that
 * router's own route table rather than a list maintained by hand, so a route
 * added later cannot be forgotten here — and it stays inside one router, so
 * there is no mount path to reconstruct from framework internals.
 */
export function useMethodNotAllowed(router: Router): void {
  const known = readRoutes(router);

  router.use((req: Request, res: Response, next: NextFunction) => {
    const allowed = new Set<string>();

    for (const route of known) {
      if (route.patterns.some((pattern) => matches(pattern, req.path))) {
        for (const method of route.methods) allowed.add(method);
      }
    }

    if (allowed.size === 0) {
      // No route here owns this path. It is a genuine 404.
      next();
      return;
    }

    allowed.add('OPTIONS');
    const allow = [...allowed].sort().join(', ');
    res.setHeader('Allow', allow);

    next(
      new AppError({
        statusCode: 405,
        code: ERROR_CODES.METHOD_NOT_ALLOWED,
        message: `${req.method} is not supported here. Allowed: ${allow}`,
      }),
    );
  });
}

interface KnownRoute {
  patterns: string[];
  methods: string[];
}

/** Reads the routes a router has registered, tolerating an unfamiliar shape. */
function readRoutes(router: Router): KnownRoute[] {
  const stack = (router as unknown as { stack?: unknown[] }).stack ?? [];

  return stack.flatMap((layer): KnownRoute[] => {
    const route = (layer as { route?: { path: string | string[]; methods: Record<string, boolean> } })
      .route;
    if (!route) return [];

    const patterns = Array.isArray(route.path) ? route.path : [route.path];
    const methods = Object.entries(route.methods)
      .filter(([method, enabled]) => enabled && method !== '_all')
      .map(([method]) => method.toUpperCase());

    return methods.length > 0 ? [{ patterns, methods }] : [];
  });
}

/** Compares a route pattern containing `:params` with a concrete path. */
function matches(pattern: string, path: string): boolean {
  const patternParts = pattern.split('/').filter(Boolean);
  const pathParts = path.split('/').filter(Boolean);
  if (patternParts.length !== pathParts.length) return false;

  return patternParts.every((part, index) => part.startsWith(':') || part === pathParts[index]);
}
