import type { Request, Response } from 'express';
import type { AuthSessionResponse, PendingVerificationResponse } from '@sfs/contracts';
import {
  loginRequestSchema,
  registerRequestSchema,
  resendVerificationRequestSchema,
  verifyEmailRequestSchema,
} from '@sfs/contracts';
import { body } from '../../middleware/validate.js';
import { currentUser } from '../../middleware/require-auth.js';
import { UnauthorizedError } from '../../lib/errors.js';
import { ERROR_CODES } from '@sfs/contracts';
import { REFRESH_COOKIE_NAME, clearRefreshCookie, setRefreshCookie } from './cookies.js';
import { googleSignInIsConfigured } from './google.js';
import type { AuthService, DeviceContext, IssuedSession } from './auth.service.js';

/**
 * HTTP adapter for `AuthService`.
 *
 * Nothing here knows how a session is validated or rotated; it moves values
 * between the request, the service and the response. That is what makes the
 * service testable without an HTTP layer, and the controller trivial to review.
 */
export class AuthController {
  constructor(private readonly service: AuthService) {}

  /**
   * 202, not 201: the account exists but is not yet usable, and the work that
   * makes it usable is happening in someone's inbox.
   */
  register = async (req: Request, res: Response): Promise<void> => {
    const pending = await this.service.register(body(req, registerRequestSchema));
    const payload: PendingVerificationResponse = pending;
    res.status(202).json(payload);
  };

  verifyEmail = async (req: Request, res: Response): Promise<void> => {
    const issued = await this.service.verifyEmail(body(req, verifyEmailRequestSchema), deviceOf(req));
    this.respondWithSession(res, issued, 200);
  };

  resendVerification = async (req: Request, res: Response): Promise<void> => {
    const pending = await this.service.resendVerification(
      body(req, resendVerificationRequestSchema),
    );
    const payload: PendingVerificationResponse = pending;
    res.status(202).json(payload);
  };

  login = async (req: Request, res: Response): Promise<void> => {
    const input = body(req, loginRequestSchema);
    const issued = await this.service.login(input, deviceOf(req));
    this.respondWithSession(res, issued, 200);
  };

  refresh = async (req: Request, res: Response): Promise<void> => {
    const token = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    if (!token) {
      throw new UnauthorizedError(ERROR_CODES.TOKEN_INVALID, 'No refresh token was provided');
    }

    try {
      const issued = await this.service.refresh(token, deviceOf(req));
      this.respondWithSession(res, issued, 200);
    } catch (error) {
      // The cookie is dead either way; leaving it behind only guarantees the
      // client keeps retrying with a token that can never succeed.
      clearRefreshCookie(res);
      throw error;
    }
  };

  logout = async (req: Request, res: Response): Promise<void> => {
    await this.service.logout(req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined);
    clearRefreshCookie(res);
    res.status(204).send();
  };

  logoutAll = async (req: Request, res: Response): Promise<void> => {
    await this.service.logoutAll(currentUser(req).id);
    clearRefreshCookie(res);
    res.status(204).send();
  };

  me = async (req: Request, res: Response): Promise<void> => {
    res.status(200).json(await this.service.getCurrentUser(currentUser(req).id));
  };

  /**
   * What ways in this deployment offers.
   *
   * The web app asks rather than being told at build time: whether Google is
   * configured is a property of the server it is talking to, and a button that
   * leads to a 404 is worse than no button.
   */
  providers = (_req: Request, res: Response): void => {
    res.status(200).json({ google: googleSignInIsConfigured() });
  };

  private respondWithSession(res: Response, issued: IssuedSession, statusCode: number): void {
    setRefreshCookie(res, issued.refreshToken, issued.refreshTokenExpiresAt);
    const payload: AuthSessionResponse = issued.auth;
    res.status(statusCode).json(payload);
  }
}

function deviceOf(req: Request): DeviceContext {
  return {
    userAgent: req.header('user-agent'),
    ipAddress: req.ip,
  };
}