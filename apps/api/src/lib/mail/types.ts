/**
 * Sending mail, behind an interface.
 *
 * The service that sends a verification code should not know which vendor
 * carries it, for the same reason the files service does not know it is talking
 * to MinIO rather than to S3. Two implementations exist: Resend for real
 * delivery, and a console transport so the project runs end to end with no
 * account and no API key.
 */

export interface MailMessage {
  to: string;
  subject: string;
  /** Both parts are always supplied. A text-only client still gets the code. */
  html: string;
  text: string;
}

export interface Mailer {
  /** Named in logs and in the health payload, so it is obvious what is live. */
  readonly transport: 'resend' | 'console';
  send(message: MailMessage): Promise<void>;
}
