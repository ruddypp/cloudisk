import { afterEach, describe, expect, it, vi } from 'vitest';
import { ERROR_CODES } from '@sfs/contracts';
import { AppError } from '../../src/lib/errors.js';
import { ResendMailer } from '../../src/lib/mail/resend.mailer.js';

/**
 * What the mailer does when the provider will not take the message.
 *
 * This is the difference between a sign-up that says "try again" and one that
 * says "something is broken here": a rejected sender address, an expired key or
 * a rate limit are all conditions of our account with Resend, not faults in the
 * request, and answering 500 tells the caller to give up when retrying is right.
 */

const message = { to: 'a@b.co', subject: 's', html: '<p>h</p>', text: 't' };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Resend mailer failures', () => {
  it('raises a 503 when the provider rejects the message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('{"message":"Invalid `to` field"}', { status: 422 }),
      ),
    );

    const error = await new ResendMailer('key', 'from@b.co')
      .send(message)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).statusCode).toBe(503);
    expect((error as AppError).code).toBe(ERROR_CODES.MAIL_UNAVAILABLE);
  });

  it('raises the same 503 when the provider cannot be reached at all', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ENOTFOUND')));

    const error = await new ResendMailer('key', 'from@b.co')
      .send(message)
      .catch((caught: unknown) => caught);

    expect((error as AppError).statusCode).toBe(503);
  });

  it('never puts the provider reason in the message the caller sees', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('{"message":"suppressed@example.com bounced"}', { status: 422 })),
    );

    const error = await new ResendMailer('key', 'from@b.co')
      .send(message)
      .catch((caught: unknown) => caught);

    // The reason is about our account and can name other people's addresses.
    expect((error as AppError).message).not.toContain('suppressed@example.com');
  });
});
