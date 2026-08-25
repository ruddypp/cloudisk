import type { Response } from 'express';
import { env } from '../../config/env.js';

/**
 * The refresh token lives in a cookie, never in a JSON body.
 *
 * `httpOnly` puts it out of reach of any script on the page, which is the one
 * property `localStorage` can never provide: a single XSS anywhere in the app
 * would otherwise hand an attacker a 30-day session. The access token is the
 * opposite trade — it is held in memory by the client, where it dies with the
 * tab and is never persisted at all.
 */
export const REFRESH_COOKIE_NAME = 'sfs_refresh_token';

/** Scoped to the refresh and logout routes so it is not attached to every call. */
const REFRESH_COOKIE_PATH = '/api/v1/auth';

function baseOptions() {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    // `lax` by default: `strict` would drop the cookie on any cross-site
    // navigation back into the app — including following a share link — and log
    // the user out for no security gain here. Configurable because a deployment
    // that splits the API and the web app across unrelated domains needs `none`.
    sameSite: env.COOKIE_SAME_SITE,
    path: REFRESH_COOKIE_PATH,
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  };
}

export function setRefreshCookie(res: Response, token: string, expiresAt: Date): void {
  res.cookie(REFRESH_COOKIE_NAME, token, { ...baseOptions(), expires: expiresAt });
}

export function clearRefreshCookie(res: Response): void {
  // Attributes must match the ones used when setting, or the browser keeps it.
  res.clearCookie(REFRESH_COOKIE_NAME, baseOptions());
}
