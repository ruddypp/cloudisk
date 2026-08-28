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

/**
 * The short-lived cookies that carry an OAuth round trip.
 *
 * They exist for the seconds between sending someone to Google and Google
 * sending them back, and they are scoped to the callback path so they are not
 * attached to anything else. `state` is what makes the returning request
 * provably the one this server started; the PKCE verifier is the secret that
 * was never sent to Google at all.
 */
const OAUTH_COOKIE_PATH = '/api/v1/auth/google';
const OAUTH_COOKIE_MAX_AGE_MS = 10 * 60 * 1000;

export const OAUTH_STATE_COOKIE = 'sfs_oauth_state';
export const OAUTH_VERIFIER_COOKIE = 'sfs_oauth_verifier';

function oauthCookieOptions() {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    /*
      `lax` regardless of the configured value: the callback arrives as a
      top-level navigation from Google, which is cross-site, and `strict` would
      drop the cookie exactly when it is needed. It is never sent on a
      subresource request, which is what `none` would allow.
    */
    sameSite: 'lax' as const,
    path: OAUTH_COOKIE_PATH,
    maxAge: OAUTH_COOKIE_MAX_AGE_MS,
  };
}

export function setOAuthCookies(res: Response, state: string, codeVerifier: string): void {
  res.cookie(OAUTH_STATE_COOKIE, state, oauthCookieOptions());
  res.cookie(OAUTH_VERIFIER_COOKIE, codeVerifier, oauthCookieOptions());
}

export function clearOAuthCookies(res: Response): void {
  const { maxAge: _maxAge, ...options } = oauthCookieOptions();
  res.clearCookie(OAUTH_STATE_COOKIE, options);
  res.clearCookie(OAUTH_VERIFIER_COOKIE, options);
}
