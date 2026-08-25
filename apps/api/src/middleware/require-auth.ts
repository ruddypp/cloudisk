import type { NextFunction, Request, Response } from 'express';
import { ERROR_CODES } from '@sfs/contracts';
import { UnauthorizedError } from '../lib/errors.js';
import { verifyAccessToken } from '../modules/auth/tokens.js';

const BEARER_PREFIX = 'Bearer ';

function extractBearerToken(req: Request): string | null {
  const header = req.header('authorization');
  if (!header || !header.startsWith(BEARER_PREFIX)) return null;
  const token = header.slice(BEARER_PREFIX.length).trim();
  return token.length > 0 ? token : null;
}

/**
 * Establishes *who* the caller is. It never decides what they may do.
 *
 * Authorisation is the responsibility of each service, expressed as an
 * ownership predicate in the query itself. Keeping the two separate is what
 * stops the classic mistake of treating "is logged in" as "may read this row".
 */
export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const token = extractBearerToken(req);
  if (!token) {
    next(new UnauthorizedError(ERROR_CODES.UNAUTHENTICATED, 'Authentication required'));
    return;
  }

  try {
    const claims = await verifyAccessToken(token);
    req.user = { id: claims.sub, email: claims.email };
    next();
  } catch (error) {
    next(error);
  }
}

/** Narrows `req.user` for handlers that run behind `requireAuth`. */
export function currentUser(req: Request): { id: string; email: string } {
  /* c8 ignore next 3 -- unreachable when routes are wired correctly */
  if (!req.user) {
    throw new UnauthorizedError(ERROR_CODES.UNAUTHENTICATED, 'Authentication required');
  }
  return req.user;
}
