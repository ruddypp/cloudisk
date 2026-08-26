import type { Request, Response } from 'express';
import type { AuthSessionResponse } from '@sfs/contracts';
import { loginRequestSchema, registerRequestSchema } from '@sfs/contracts';
import { body } from '../../middleware/validate.js';
import { currentUser } from '../../middleware/require-auth.js';
import { UnauthorizedError } from '../../lib/errors.js';
import { ERROR_CODES } from '@sfs/contracts';
import { REFRESH_COOKIE_NAME, clearRefreshCookie, setRefreshCookie } from './cookies.js';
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

  register = async (req: Request, res: Response): Promise<void> => {
    const input = body(req, registerRequestSchema);
    const issued = await this.service.register(input, deviceOf(req));
    this.respondWithSession(res, issued, 201);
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

  private respondWithSession(res: Response, issued: IssuedSession, statusCode: number): void {
    setRefreshCookie(res, issued.refreshToken, issued.refreshTokenExpiresAt);

    if (statusCode === 201) {
      // The account has no address of its own — this API exposes no /users
      // collection, deliberately — so the created principal is pointed at
      // through the only resource that represents it.
      res.setHeader('Location', '/api/v1/auth/me');
    }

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
