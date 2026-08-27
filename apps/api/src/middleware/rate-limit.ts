import rateLimit, { type Options } from 'express-rate-limit';
import type { Request, Response } from 'express';
import { ERROR_CODES, type ApiErrorBody } from '@sfs/contracts';
import { isTest } from '../config/env.js';
import { requestId } from './request-context.js';

/**
 * Rate limits are per-route rather than global.
 *
 * Login and registration are the endpoints an attacker actually hammers, and
 * they need far tighter budgets than a dashboard listing that a legitimate user
 * may refresh constantly. One global limit would have to be loose enough for the
 * latter, which makes it useless for the former.
 */
function build(options: Partial<Options>) {
  return rateLimit({
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    /**
     * Off during tests, because a limiter shared across a whole suite makes
     * unrelated cases fail depending on what ran before them.
     *
     * One test file turns it back on to prove the limits genuinely engage. The
     * check is a function, so it is read per request rather than at import, and
     * that file can flip it for its own duration.
     */
    skip: () => isTest && process.env['SFS_EXERCISE_RATE_LIMITS'] !== 'true',
    handler: (req: Request, res: Response) => {
      const body: ApiErrorBody = {
        error: {
          code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
          message: 'Too many requests. Please wait before trying again.',
          requestId: requestId(req),
        },
      };
      res.status(429).json(body);
    },
    ...options,
  });
}

/** Broad backstop against a single client saturating the API. */
export const globalRateLimit = build({
  windowMs: 60_000,
  limit: 300,
});

/**
 * Credential endpoints. Keyed by IP *and* the submitted email so that one
 * attacker cannot lock every user out by spraying a shared address, and one
 * account cannot be brute-forced from a rotating pool of addresses.
 */
/**
 * Keys a credential attempt by address *and* by the account it named.
 *
 * Exported so the rule can be asserted directly: by address alone, one attacker
 * could lock every user out from a shared address; by account alone, a rotating
 * pool of addresses could grind one account down.
 */
export function credentialAttemptKey(req: Request): string {
  const body: unknown = req.body;
  const submitted =
    typeof body === 'object' && body !== null ? (body as { email?: unknown }).email : undefined;
  const email = typeof submitted === 'string' ? submitted.toLowerCase() : 'anonymous';
  return `${req.ip ?? 'unknown'}:${email}`;
}

export const authRateLimit = build({
  windowMs: 15 * 60_000,
  limit: 10,
  keyGenerator: credentialAttemptKey,
});

/** Issuing upload tickets is cheap but reserves quota, so it is bounded too. */
export const uploadRateLimit = build({
  windowMs: 60_000,
  limit: 60,
});

/**
 * Downloads.
 *
 * The OWASP cheat sheet asks for request limits on the download service as well
 * as the upload one: responses are far larger than the requests that ask for
 * them, which makes an unbounded download endpoint an amplifier.
 */
export const downloadRateLimit = build({
  windowMs: 60_000,
  limit: 120,
});

/** Filing a report costs a write, and nobody needs to file them in bulk. */
export const abuseReportRateLimit = build({
  windowMs: 60 * 60_000,
  limit: 10,
});

/** Share links are public, so their endpoints are the ones exposed to the world. */
export const publicShareRateLimit = build({
  windowMs: 60_000,
  limit: 120,
});
