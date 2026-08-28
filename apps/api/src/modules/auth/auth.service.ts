import { randomUUID } from 'node:crypto';
import type { PrismaClient, Session, User } from '@prisma/client';
import {
  ERROR_CODES,
  type AuthSessionResponse,
  type CurrentUserResponse,
  type LoginRequest,
  type RegisterRequest,
} from '@sfs/contracts';
import { env } from '../../config/env.js';
import { ConflictError, UnauthorizedError } from '../../lib/errors.js';
import { generateRefreshToken, hashToken } from '../../lib/crypto.js';
import { logger } from '../../lib/logger.js';
import { toPublicUser } from './auth.mapper.js';
import { equaliseTiming, hashPassword, verifyPassword } from './password.js';
import { signAccessToken } from './tokens.js';

export interface DeviceContext {
  userAgent?: string | undefined;
  ipAddress?: string | undefined;
}

export interface IssuedSession {
  auth: AuthSessionResponse;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
}

/**
 * All authentication state transitions live here.
 *
 * Controllers below deal only with HTTP: reading cookies, setting cookies,
 * choosing a status code. Every rule about what a valid session is stays in one
 * file, which is why the refresh-token reuse logic is possible to reason about
 * at all.
 */
export class AuthService {
  constructor(private readonly db: PrismaClient) {}

  async register(input: RegisterRequest, device: DeviceContext): Promise<IssuedSession> {
    const existing = await this.db.user.findUnique({
      where: { email: input.email },
      select: { id: true },
    });

    // Registration cannot avoid disclosing that an address is taken, so it is
    // stated plainly rather than pretended away. Login, which can avoid it,
    // does. Rate limiting is what keeps this from becoming a bulk oracle.
    if (existing) {
      throw new ConflictError(
        ERROR_CODES.EMAIL_ALREADY_REGISTERED,
        'An account with this email already exists',
      );
    }

    const user = await this.db.user.create({
      data: {
        email: input.email,
        passwordHash: await hashPassword(input.password),
        displayName: input.displayName ?? null,
        quotaBytes: BigInt(env.DEFAULT_USER_QUOTA_BYTES),
      },
    });

    logger.info({ userId: user.id }, 'User registered');
    return this.issueSession(user, randomUUID(), device);
  }

  async login(input: LoginRequest, device: DeviceContext): Promise<IssuedSession> {
    const user = await this.db.user.findUnique({ where: { email: input.email } });

    if (!user) {
      // Spend the same work as a real verification before answering, so the
      // response time does not separate known from unknown addresses.
      await equaliseTiming(input.password);
      throw new UnauthorizedError(ERROR_CODES.INVALID_CREDENTIALS, 'Invalid email or password');
    }

    const passwordMatches = await verifyPassword(input.password, user.passwordHash);
    if (!passwordMatches) {
      throw new UnauthorizedError(ERROR_CODES.INVALID_CREDENTIALS, 'Invalid email or password');
    }

    return this.issueSession(user, randomUUID(), device);
  }

  /**
   * Rotates a refresh token, and treats a replay as a compromise.
   *
   * Every refresh mints a new token and revokes the one presented. If a token
   * that has already been revoked comes back, two parties hold it — the
   * legitimate client and whoever copied it — and there is no way to tell them
   * apart. The safe response is to kill the entire token family and force a
   * fresh login.
   */
  async refresh(presentedToken: string, device: DeviceContext): Promise<IssuedSession> {
    const tokenHash = hashToken(presentedToken);

    const session = await this.db.session.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!session) {
      throw new UnauthorizedError(ERROR_CODES.TOKEN_INVALID, 'Invalid refresh token');
    }

    if (session.revokedAt) {
      await this.revokeFamily(session.familyId);
      logger.warn(
        { userId: session.userId, familyId: session.familyId },
        'Refresh token replay detected; revoked entire session family',
      );
      throw new UnauthorizedError(
        ERROR_CODES.SESSION_REVOKED,
        'This session has been revoked. Please sign in again.',
      );
    }

    if (session.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedError(ERROR_CODES.TOKEN_EXPIRED, 'Refresh token has expired');
    }

    return this.issueSession(session.user, session.familyId, device, session.id);
  }

  /** Revokes the presented session only. Other devices stay signed in. */
  async logout(presentedToken: string | undefined): Promise<void> {
    if (!presentedToken) return;

    await this.db.session.updateMany({
      where: { tokenHash: hashToken(presentedToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Revokes every session for a user, e.g. after a password change. */
  async logoutAll(userId: string): Promise<void> {
    await this.db.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async getCurrentUser(userId: string): Promise<CurrentUserResponse> {
    const [user, usage] = await Promise.all([
      this.db.user.findUnique({ where: { id: userId } }),
      this.db.file.aggregate({
        where: { ownerId: userId, deletedAt: null, status: 'READY' },
        _sum: { size: true },
        _count: { _all: true },
      }),
    ]);

    if (!user) {
      // The access token verified, but the account is gone — a deleted user
      // whose token has not expired yet.
      throw new UnauthorizedError(ERROR_CODES.UNAUTHENTICATED, 'Account no longer exists');
    }

    return {
      user: await toPublicUser(user),
      storage: {
        usedBytes: Number(usage._sum.size ?? 0n),
        quotaBytes: Number(user.quotaBytes),
        fileCount: usage._count._all,
      },
    };
  }

  // -- internals ----------------------------------------------------------

  /**
   * Creates the new token and revokes the previous one atomically.
   *
   * Without the transaction a crash between the two writes would leave both
   * tokens valid, quietly defeating rotation.
   */
  private async issueSession(
    user: User,
    familyId: string,
    device: DeviceContext,
    replacesSessionId?: string,
  ): Promise<IssuedSession> {
    const refreshToken = generateRefreshToken();
    const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

    const session = await this.db.$transaction(async (tx): Promise<Session> => {
      if (replacesSessionId) {
        await tx.session.update({
          where: { id: replacesSessionId },
          data: { revokedAt: new Date() },
        });
      }

      return tx.session.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(refreshToken),
          familyId,
          expiresAt,
          userAgent: device.userAgent?.slice(0, 255) ?? null,
          ipAddress: device.ipAddress?.slice(0, 45) ?? null,
        },
      });
    });

    const { token, expiresIn } = await signAccessToken({
      userId: user.id,
      email: user.email,
      sessionId: session.id,
    });

    return {
      auth: { user: await toPublicUser(user), accessToken: token, expiresIn },
      refreshToken,
      refreshTokenExpiresAt: expiresAt,
    };
  }

  private async revokeFamily(familyId: string): Promise<void> {
    await this.db.session.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
