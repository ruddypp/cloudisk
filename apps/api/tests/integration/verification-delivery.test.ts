import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, resetDatabase } from '../helpers/harness.js';
import { prisma } from '../../src/lib/prisma.js';
import { VerificationService } from '../../src/modules/auth/verification.service.js';
import { MailUnavailableError } from '../../src/lib/errors.js';
import { ConsoleMailer } from '../../src/lib/mail/console.mailer.js';
import type { Mailer, MailMessage } from '../../src/lib/mail/index.js';

/**
 * What a failed delivery leaves behind.
 *
 * The code row has to be written before the send, or a code sitting in someone's
 * inbox would have nothing to match against. That ordering means a send failure
 * leaves a row for a code that reached nobody — and since the resend cooldown is
 * measured from the last row, leaving it would lock the person out for a minute
 * over an outage that was never theirs.
 */

class BrokenMailer implements Mailer {
  readonly transport = 'resend' as const;
  send(_message: MailMessage): Promise<void> {
    return Promise.reject(new MailUnavailableError());
  }
}

async function makeUser() {
  return prisma.user.create({
    data: {
      email: `delivery${Date.now()}@example.com`,
      passwordHash: 'x',
      displayName: null,
      quotaBytes: BigInt(1_000_000),
    },
  });
}

beforeEach(resetDatabase);
afterAll(closeDatabase);

describe('verification delivery failures', () => {
  it('surfaces the mail failure rather than reporting success', async () => {
    const user = await makeUser();
    const service = new VerificationService(prisma, new BrokenMailer());

    await expect(service.issue(user)).rejects.toBeInstanceOf(MailUnavailableError);
  });

  it('leaves no code row behind, so the next attempt is not on cooldown', async () => {
    const user = await makeUser();

    await new VerificationService(prisma, new BrokenMailer()).issue(user).catch(() => undefined);

    expect(await prisma.emailVerification.count({ where: { userId: user.id } })).toBe(0);
    expect(await new VerificationService(prisma).resendAfter(user.id)).toBe(0);

    // And the retry, once the provider is back, actually goes through.
    await expect(
      new VerificationService(prisma, new ConsoleMailer()).issue(user),
    ).resolves.toMatchObject({ code: expect.stringMatching(/^\d{6}$/) });
  });

  it('still consumes the previous code when delivery of the new one fails', async () => {
    const user = await makeUser();
    const service = new VerificationService(prisma, new ConsoleMailer());
    const { code: first } = await service.issue(user);

    // Past the resend cooldown, which is the only way to reach a second issue.
    await prisma.emailVerification.updateMany({
      where: { userId: user.id },
      data: { createdAt: new Date(Date.now() - 10 * 60 * 1000) },
    });

    await new VerificationService(prisma, new BrokenMailer()).issue(user).catch(() => undefined);

    /*
      The old code must not come back to life. Someone who asked for a second
      code may have done so because the first went to the wrong place, and a
      failed send is no reason to keep honouring it. Removing the new row must
      undo the cooldown, nothing more.
    */
    await expect(service.consume(user, first)).rejects.toThrow(
      /no longer valid|not right/,
    );
  });
});
