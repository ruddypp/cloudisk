import { env, isProduction, isTest } from '../../config/env.js';
import { logger } from '../logger.js';
import { ConsoleMailer } from './console.mailer.js';
import { ResendMailer } from './resend.mailer.js';
import type { Mailer } from './types.js';

export type { Mailer, MailMessage } from './types.js';
export { verificationEmail } from './templates.js';

/**
 * One mailer for the process, chosen by whether a key is configured.
 *
 * The choice is logged at boot. "Which transport is this environment using" is
 * the first question anyone asks when an email does not arrive, and it should
 * be answerable from the startup output rather than by reading the code.
 */
function createMailer(): Mailer {
  /*
    Tests never send mail, whatever the environment holds.

    Without this, a developer who pastes a real key into `.env` — which is
    exactly what configuring the feature asks them to do — turns the next test
    run into a few hundred emails addressed to `user1@example.com` and friends,
    charged to their account and bounced back at their sending domain. The
    suite also reads the code out of the response, which a real transport does
    not return, so it would fail as loudly as it misbehaved.
  */
  if (isTest) return new ConsoleMailer();

  if (env.RESEND_API_KEY) {
    logger.info({ from: env.MAIL_FROM }, 'Mail transport: Resend');
    return new ResendMailer(env.RESEND_API_KEY, env.MAIL_FROM);
  }

  // Guarded again here as well as in the environment schema: this is the line
  // that would silently stop people receiving their codes.
  if (isProduction) throw new Error('RESEND_API_KEY is required in production');

  logger.warn('Mail transport: console. Verification codes are printed to this log.');
  return new ConsoleMailer();
}

export const mailer: Mailer = createMailer();

/** True when codes are only being logged, which the API may then disclose. */
export const mailIsSimulated = mailer.transport === 'console';
