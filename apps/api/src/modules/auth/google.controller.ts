import type { Request, Response } from 'express';
import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import {
  clearOAuthCookies,
  OAUTH_STATE_COOKIE,
  OAUTH_VERIFIER_COOKIE,
  setOAuthCookies,
  setRefreshCookie,
} from './cookies.js';
import { createAuthorizationRequest, exchangeCode } from './google.js';
import type { AuthService } from './auth.service.js';

/**
 * The two ends of the Google round trip.
 *
 * Neither route answers with JSON: they are top-level navigations, so both
 * finish with a redirect. That is also why every failure lands back on the
 * sign-in page with a code in the query string rather than as an API error —
 * the person is in a browser, not in a client library.
 */
export class GoogleAuthController {
  constructor(private readonly service: AuthService) {}

  start = (_req: Request, res: Response): void => {
    const { url, state, codeVerifier } = createAuthorizationRequest();
    setOAuthCookies(res, state, codeVerifier);
    res.redirect(302, url);
  };

  callback = async (req: Request, res: Response): Promise<void> => {
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : null;
    const returnedState = typeof req.query['state'] === 'string' ? req.query['state'] : null;
    const expectedState = req.cookies?.[OAUTH_STATE_COOKIE] as string | undefined;
    const codeVerifier = req.cookies?.[OAUTH_VERIFIER_COOKIE] as string | undefined;

    clearOAuthCookies(res);

    /*
      The state check is the one that matters. Without it, anyone can hand a
      person a link that completes the attacker's Google login inside the
      victim's browser, and the victim then files everything into an account
      somebody else holds.
    */
    if (!code || !returnedState || !expectedState || returnedState !== expectedState || !codeVerifier) {
      logger.warn('Google callback rejected: state or code missing');
      this.failTo(res, 'google-failed');
      return;
    }

    const identity = await exchangeCode(code, codeVerifier);
    if (!identity) {
      // One answer for every reason Google refused, so a callback cannot be
      // used to learn which codes or clients are real.
      this.failTo(res, 'google-failed');
      return;
    }

    try {
      const issued = await this.service.signInWithGoogle(identity, {
        userAgent: req.header('user-agent'),
        ipAddress: req.ip,
      });

      setRefreshCookie(res, issued.refreshToken, issued.refreshTokenExpiresAt);
      // The access token is never put in the URL: it would land in history, in
      // the referrer, and in any log along the way. The web app exchanges the
      // refresh cookie for one the moment it loads.
      res.redirect(302, `${webAppUrl()}/dashboard`);
    } catch (error) {
      logger.warn({ err: error }, 'Google sign-in refused');
      this.failTo(res, 'google-unverified');
    }
  };

  private failTo(res: Response, reason: string): void {
    res.redirect(302, `${webAppUrl()}/login?reason=${reason}`);
  }
}

function webAppUrl(): string {
  return env.WEB_APP_URL.replace(/\/+$/, '');
}
