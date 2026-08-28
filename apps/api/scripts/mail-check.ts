import { mailer } from '../src/lib/mail/index.js';
import { verificationEmail } from '../src/lib/mail/templates.js';

/**
 * Proves the mail configuration works, without registering an account.
 *
 * `pnpm --filter @sfs/api mail:check you@example.com`
 *
 * Exists because every failure mode here is silent from the outside: a wrong
 * key, an unverified sending domain, or a Resend account still in test mode all
 * look identical to "the email has not arrived yet". This says which one it is,
 * in one command, before anyone blames the sign-up flow.
 */

async function main(): Promise<void> {
  const recipient = process.argv[2];

  if (!recipient) {
    process.stderr.write('Usage: pnpm --filter @sfs/api mail:check <address>\n');
    process.exitCode = 1;
    return;
  }

  process.stdout.write(`Transport: ${mailer.transport}\n`);

  if (mailer.transport === 'console') {
    process.stdout.write(
      'RESEND_API_KEY is empty, so nothing will be sent — the message is printed below.\n' +
        'Set RESEND_API_KEY in apps/api/.env to send for real.\n\n',
    );
  }

  await mailer.send(
    verificationEmail({ to: recipient, code: '123456', displayName: 'Test Recipient' }),
  );

  process.stdout.write(`\nAccepted for delivery to ${recipient}.\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(
    `\nSend failed: ${error instanceof Error ? error.message : String(error)}\n\n` +
      'Common causes:\n' +
      '  401  the API key is wrong or has been revoked\n' +
      '  403  MAIL_FROM is not on a domain verified in the Resend dashboard\n' +
      '  422  with onboarding@resend.dev, Resend only delivers to the address that owns the account\n',
  );
  process.exitCode = 1;
});
