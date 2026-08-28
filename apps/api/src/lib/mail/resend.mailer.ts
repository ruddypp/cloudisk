import { MailUnavailableError } from '../errors.js';
import { logger } from '../logger.js';
import type { Mailer, MailMessage } from './types.js';

/**
 * Delivery through Resend's HTTP API.
 *
 * Called with `fetch` rather than through the vendor SDK: the whole API surface
 * used here is one POST with a JSON body, and a dependency that ships its own
 * HTTP client, retry policy and types is a poor trade for that.
 *
 * A failure to send is raised, not swallowed. The caller decides what it means
 * — for a verification code it means the sign-up could not be completed, and
 * saying so is better than leaving someone waiting for an email that is never
 * coming. It is raised as a 503: a provider that is down, rate limiting us, or
 * refusing the sender address is not a bug in the request, and a 500 would
 * tell the caller to stop trying when trying again is exactly right.
 */
export class ResendMailer implements Mailer {
  readonly transport = 'resend' as const;

  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly timeoutMs = 10_000,
  ) {}

  async send(message: MailMessage): Promise<void> {
    // Bounded, so a hanging provider cannot hold a request open indefinitely.
    const abort = AbortSignal.timeout(this.timeoutMs);

    let response: Response;
    try {
      response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: this.from,
          to: [message.to],
          subject: message.subject,
          html: message.html,
          text: message.text,
        }),
        signal: abort,
      });
    } catch (cause) {
      // DNS failure, refused connection, or the timeout above firing.
      logger.error({ err: cause }, 'Resend could not be reached');
      throw new MailUnavailableError(undefined, cause);
    }

    if (!response.ok) {
      // The body carries the provider's reason; it goes to the log and never to
      // the client, which has no use for it and should not see account details.
      const detail = await response.text().catch(() => '');
      logger.error(
        { status: response.status, detail: detail.slice(0, 500) },
        'Resend rejected an email',
      );
      throw new MailUnavailableError();
    }
  }
}
