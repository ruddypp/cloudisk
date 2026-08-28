import { randomUUID } from 'node:crypto';
import type { PrismaClient, Session, User } from '@prisma/client';
import {
  ERROR_CODES,
  VERIFICATION_CODE_TTL_SECONDS,
  VERIFICATION_RESEND_COOLDOWN_SECONDS,
  type AuthSessionResponse,
  type CurrentUserResponse,
  type LoginRequest,
  type PendingVerificationResponse,
  type RegisterRequest,
  type ResendVerificationRequest,
  type VerifyEmailRequest,
} from '@sfs/contracts';
import { env, isProduction } from '../../config/env.js';
import { AppError, ConflictError, ForbiddenError, UnauthorizedError } from '../../lib/errors.js';
import { mailIsSimulated } from '../../lib/mail/index.js';
import { VerificationService } from './verification.service.js';
import type { GoogleIdentity } from './google.js';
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
  constructor(
    private readonly db: PrismaClient,
    private readonly verification = new VerificationService(db),
  ) {}

  /**
   * Creates an account and sends a code to it. No session is issued.
   *
   * Until the code comes back, all that has been demonstrated is that someone
   * typed an address — possibly somebody else's. Signing them in first and
   * verifying afterwards would mean the product hands out storage on an
   * unproven identity, which is exactly what makes a file host attractive to
   * abuse.
   */
  async register(input: RegisterRequest): Promise<PendingVerificationResponse> {
    const existing = await this.db.user.findUnique({ where: { email: input.email } });

    // Registration cannot avoid disclosing that an address is taken, so it is
    // stated plainly rather than pretended away. Login, which can avoid it,
    // does. Rate limiting is what keeps this from becoming a bulk oracle.
    if (existing?.emailVerifiedAt) {
      throw new ConflictError(
        ERROR_CODES.EMAIL_ALREADY_REGISTERED,
        'An account with this email already exists',
      );
    }

    /*
      An account that was created but never verified belongs to nobody: no one
      has yet proved they can read that inbox. Registering over it is therefore
      safe, and it is the only way someone who closed the tab mid-signup can
      start again. The new code still goes to the address itself, so this hands
      nothing to whoever typed it.

      The cooldown is checked before anything is written. Issuing the code is
      what would fail, and failing after having already replaced the stored
      password would leave the account in a state the caller was never told
      about.
    */
    if (existing) await this.verification.assertMayIssue(existing.id);

    const user = existing
      ? await this.db.user.update({
          where: { id: existing.id },
          data: {
            passwordHash: await hashPassword(input.password),
            displayName: input.displayName ?? existing.displayName,
          },
        })
      : await this.db.user.create({
          data: {
            email: input.email,
            passwordHash: await hashPassword(input.password),
            displayName: input.displayName ?? null,
            quotaBytes: BigInt(env.DEFAULT_USER_QUOTA_BYTES),
          },
        });

    logger.info({ userId: user.id, returning: Boolean(existing) }, 'Registration started');
    return this.sendVerification(user);
  }

  /**
   * Turns a correct code into a session.
   *
   * The response is the same shape a login returns, because from here on this
   * is a signed-in person and nothing downstream should have to care how they
   * arrived.
   */
  async verifyEmail(input: VerifyEmailRequest, device: DeviceContext): Promise<IssuedSession> {
    const user = await this.db.user.findUnique({ where: { email: input.email } });

    if (!user) {
      // Same answer as a wrong code, so this endpoint cannot be used to test
      // which addresses have accounts.
      throw new AppError({
        statusCode: 400,
        code: ERROR_CODES.INVALID_VERIFICATION_CODE,
        message: 'That code is not right.',
      });
    }

    if (user.emailVerifiedAt) {
      throw new ConflictError(
        ERROR_CODES.EMAIL_ALREADY_VERIFIED,
        'This email is already verified. Sign in instead.',
      );
    }

    await this.verification.consume(user, input.code);

    const verified = await this.db.user.update({
      where: { id: user.id },
      data: { emailVerifiedAt: new Date() },
    });

    logger.info({ userId: verified.id }, 'Email verified');
    return this.issueSession(verified, randomUUID(), device);
  }

  /**
   * Sends another code.
   *
   * Answers identically whether the address has an account, has already been
   * verified, or has never been seen. The cooldown lives on the verification
   * row, so the timing of a repeat request does not disclose anything either.
   */
  async resendVerification(
    input: ResendVerificationRequest,
  ): Promise<PendingVerificationResponse> {
    const user = await this.db.user.findUnique({ where: { email: input.email } });

    if (!user || user.emailVerifiedAt) {
      return {
        email: input.email,
        expiresIn: VERIFICATION_CODE_TTL_SECONDS,
        resendAfter: VERIFICATION_RESEND_COOLDOWN_SECONDS,
      };
    }

    return this.sendVerification(user);
  }

  /**
   * Signs in, or signs up, whoever Google says this is.
   *
   * Matching is by Google's subject id first and by address second. The order
   * matters: an address can be reassigned, and matching on one alone would hand
   * an account to whoever holds the address today. When an address does match
   * an existing local account, the two are linked — the person proved they can
   * read that inbox, which is the same thing the verification code proves.
   *
   * An unverified Google address is refused outright. It is the one claim in
   * the token that could otherwise be anything.
   */
  async signInWithGoogle(identity: GoogleIdentity, device: DeviceContext): Promise<IssuedSession> {
    if (!identity.emailVerified) {
      throw new ForbiddenError(
        'Google has not verified that address',
        ERROR_CODES.EMAIL_NOT_VERIFIED,
      );
    }

    const byGoogle = await this.db.user.findUnique({ where: { googleSub: identity.subject } });
    const existing = byGoogle ?? (await this.db.user.findUnique({ where: { email: identity.email } }));

    const user = existing
      ? await this.db.user.update({
          where: { id: existing.id },
          data: {
            googleSub: identity.subject,
            // Signing in with Google proves the address, which is exactly what
            // the emailed code proves — so an account half way through sign-up
            // is completed rather than left stuck.
            emailVerifiedAt: existing.emailVerifiedAt ?? new Date(),
            displayName: existing.displayName ?? identity.name,
          },
        })
      : await this.db.user.create({
          data: {
            email: identity.email,
            googleSub: identity.subject,
            // No password at all, rather than a random one nobody holds. Sign-in
            // then refuses this account a password instead of comparing against
            // a hash that can never match.
            passwordHash: null,
            displayName: identity.name,
            emailVerifiedAt: new Date(),
            quotaBytes: BigInt(env.DEFAULT_USER_QUOTA_BYTES),
          },
        });

    logger.info({ userId: user.id, returning: Boolean(existing) }, 'Signed in with Google');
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

    /*
      An account created through Google has no password to compare against.
      Answering the same way as a wrong password keeps this endpoint from
      disclosing how a given address signs in.
    */
    if (!user.passwordHash) {
      await equaliseTiming(input.password);
      throw new UnauthorizedError(ERROR_CODES.INVALID_CREDENTIALS, 'Invalid email or password');
    }

    const passwordMatches = await verifyPassword(input.password, user.passwordHash);
    if (!passwordMatches) {
      throw new UnauthorizedError(ERROR_CODES.INVALID_CREDENTIALS, 'Invalid email or password');
    }

    /*
      Checked after the password, never before: answering "unverified" to
      anyone who names an address would turn this endpoint into a register of
      which addresses have accounts. Only someone who already holds the
      password learns this.
    */
    if (!user.emailVerifiedAt) {
      throw new ForbiddenError(
        'Verify your email address before signing in',
        ERROR_CODES.EMAIL_NOT_VERIFIED,
      );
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
   * Issues a code and describes what the client should do next.
   *
   * `devCode` is populated only when the server has no mail provider and is
   * therefore only logging codes. Two independent conditions guard it — the
   * transport in use, and not being in production — because a single flag
   * flipped by accident here would email nobody and disclose every code.
   */
  private async sendVerification(user: User): Promise<PendingVerificationResponse> {
    const { code } = await this.verification.issue(user);

    return {
      email: user.email,
      expiresIn: VERIFICATION_CODE_TTL_SECONDS,
      resendAfter: VERIFICATION_RESEND_COOLDOWN_SECONDS,
      ...(mailIsSimulated && !isProduction ? { devCode: code } : {}),
    };
  }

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
