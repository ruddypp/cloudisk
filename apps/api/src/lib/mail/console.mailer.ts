import { logger } from '../logger.js';
import type { Mailer, MailMessage } from './types.js';

/**
 * Writes the mail to the log instead of sending it.
 *
 * This is what makes the sign-up flow completable by a reviewer who has cloned
 * the repository and has no mail provider: the code appears in the API's own
 * output. The API refuses to boot in production without a real transport, so
 * this can never become the live one by accident.
 */
export class ConsoleMailer implements Mailer {
  readonly transport = 'console' as const;

  send(message: MailMessage): Promise<void> {
    logger.info(
      { to: message.to, subject: message.subject, body: message.text },
      'Mail (console transport — not actually sent)',
    );
    return Promise.resolve();
  }
}
