import { randomInt } from 'node:crypto';
import type { PrismaClient, User } from '@prisma/client';
import {
  ERROR_CODES,
  VERIFICATION_CODE_LENGTH,
  VERIFICATION_CODE_TTL_SECONDS,
  VERIFICATION_MAX_ATTEMPTS,
  VERIFICATION_RESEND_COOLDOWN_SECONDS,
} from '@sfs/contracts';
import { BadRequestError, RateLimitError } from '../../lib/errors.js';
import { hashToken, safeCompare } from '../../lib/crypto.js';
import { logger } from '../../lib/logger.js';
import { mailer, verificationEmail, type Mailer } from '../../lib/mail/index.js';

/**
 * Issuing and checking the code that proves someone can read their own inbox.
 *
 * Three properties shape this file:
 *
 *   1. The code is stored as a SHA-256 digest, never in plaintext. It is a live
 *      credential for as long as it lasts, and a database dump should not be a
 *      set of working ones.
 *   2. A wrong guess is counted on the row, so the budget survives a restart and
 *      cannot be reset by reconnecting. Exhausting it burns the code rather than
 *      locking the account: the person can ask for a new one, an attacker has to
 *      start over against a fresh six digits.
 *   3. Issuing a new code consumes every earlier one for that account. Two live
 *      codes would double an attacker's chances for no benefit to anyone.
 */
export class VerificationService {
  constructor(
    private readonly db: PrismaClient,
    private readonly mail: Mailer = mailer,
  ) {}

  /**
   * Mints a code, invalidates any predecessor, and sends it.
   *
   * The plaintext code is returned to the caller so that a development server
   * with no mail provider can hand it back in the response. It is never
   * returned to a client in production — the route decides that, not this
   * method.
   */
  async issue(user: User): Promise<{ code: string; expiresAt: Date }> {
    await this.assertCooldownElapsed(user.id);

    // `randomInt` rather than `Math.random`: this is a credential, and a
    // predictable one is worth nothing. Padded so every code is six digits and
    // leading zeros are not silently dropped.
    const code = String(randomInt(0, 10 ** VERIFICATION_CODE_LENGTH)).padStart(
      VERIFICATION_CODE_LENGTH,
      '0',
    );
    const expiresAt = new Date(Date.now() + VERIFICATION_CODE_TTL_SECONDS * 1000);

    const issued = await this.db.$transaction(async (tx) => {
      await tx.emailVerification.updateMany({
        where: { userId: user.id, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      return tx.emailVerification.create({
        data: { userId: user.id, codeHash: hashToken(code), expiresAt },
      });
    });

    /*
      The row has to exist before the send — a code that reached an inbox but
      was never stored could not be redeemed. If the send then fails, the row
      is removed again: the cooldown is measured from the last issue, and
      leaving it would make the provider's outage cost the caller a minute of
      waiting for an email nobody ever sent.
    */
    try {
      await this.mail.send(
        verificationEmail({ to: user.email, code, displayName: user.displayName }),
      );
    } catch (error) {
      await this.db.emailVerification
        .delete({ where: { id: issued.id } })
        .catch(() => undefined);
      throw error;
    }

    logger.info({ userId: user.id, transport: this.mail.transport }, 'Verification code issued');
    return { code, expiresAt };
  }

  /**
   * Checks a submitted code and, if it is the right one, marks it used.
   *
   * Returns nothing: the caller already holds the user, and a boolean here
   * would invite a call site that forgets to check it.
   */
  async consume(user: User, submittedCode: string): Promise<void> {
    const verification = await this.db.emailVerification.findFirst({
      where: { userId: user.id, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });

    if (!verification) {
      throw new BadRequestError(
        ERROR_CODES.VERIFICATION_EXPIRED,
        'That code is no longer valid. Ask for a new one.',
      );
    }

    if (verification.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestError(
        ERROR_CODES.VERIFICATION_EXPIRED,
        'That code has expired. Ask for a new one.',
      );
    }

    if (verification.attempts >= VERIFICATION_MAX_ATTEMPTS) {
      await this.burn(verification.id);
      throw new RateLimitError('Too many incorrect codes. Ask for a new one.');
    }

    if (!safeCompare(hashToken(submittedCode), verification.codeHash)) {
      const { attempts } = await this.db.emailVerification.update({
        where: { id: verification.id },
        data: { attempts: { increment: 1 } },
        select: { attempts: true },
      });

      const remaining = Math.max(0, VERIFICATION_MAX_ATTEMPTS - attempts);
      throw new BadRequestError(
        ERROR_CODES.INVALID_VERIFICATION_CODE,
        remaining > 0
          ? `That code is not right. ${remaining} ${remaining === 1 ? 'try' : 'tries'} left.`
          : 'That code is not right, and this one has now expired. Ask for a new one.',
      );
    }

    await this.db.emailVerification.update({
      where: { id: verification.id },
      data: { consumedAt: new Date() },
    });
  }

  /** Seconds until another code may be requested, or 0 if one may be now. */
  async resendAfter(userId: string): Promise<number> {
    const last = await this.db.emailVerification.findFirst({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    if (!last) return 0;

    const elapsed = (Date.now() - last.createdAt.getTime()) / 1000;
    return Math.max(0, Math.ceil(VERIFICATION_RESEND_COOLDOWN_SECONDS - elapsed));
  }

  /**
   * Throws unless a new code may be sent right now.
   *
   * Exposed so a caller that is about to write something first can find out
   * before it does, rather than discovering it half way through.
   */
  async assertMayIssue(userId: string): Promise<void> {
    return this.assertCooldownElapsed(userId);
  }

  // -- internals ----------------------------------------------------------

  /**
   * Stops a request loop from turning the mail provider into an amplifier
   * pointed at somebody else's inbox.
   */
  private async assertCooldownElapsed(userId: string): Promise<void> {
    const wait = await this.resendAfter(userId);
    if (wait > 0) {
      throw new RateLimitError(`Wait ${wait} seconds before asking for another code.`);
    }
  }

  private async burn(verificationId: string): Promise<void> {
    await this.db.emailVerification.update({
      where: { id: verificationId },
      data: { consumedAt: new Date() },
    });
  }
}
