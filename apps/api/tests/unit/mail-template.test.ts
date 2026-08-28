import { describe, expect, it } from 'vitest';
import { verificationEmail } from '../../src/lib/mail/templates.js';

/**
 * The verification email, checked for the two things that actually break it.
 */

describe('verification email', () => {
  it('spaces the digits with CSS, never with space characters', () => {
    const message = verificationEmail({ to: 'a@b.co', code: '674416', displayName: null });

    /*
      The digits look separated in every client, but selecting them copies
      `674416` rather than `6 7 4 4 1 6`. Real spaces would be part of the text,
      and pasting them into a six-character field silently drops half the code —
      which reads to the person as "the code does not work".
    */
    expect(message.html).toContain('>674416<');
    expect(message.html).toContain('letter-spacing');
    expect(message.text).toContain('674416');
  });

  it('escapes a display name rather than rendering it', () => {
    // A display name is user input, and user input reaching an HTML document is
    // the same problem in an inbox as it is in a browser.
    const message = verificationEmail({
      to: 'a@b.co',
      code: '123456',
      displayName: '<script>alert(1)</script>',
    });

    expect(message.html).not.toContain('<script>');
    expect(message.html).toContain('&lt;script&gt;');
  });

  it('puts the code in the subject, where a notification shows it', () => {
    const message = verificationEmail({ to: 'a@b.co', code: '246810', displayName: 'Rudy' });
    expect(message.subject).toContain('246810');
  });
});

describe('mail transport selection', () => {
  it('never sends real mail from the test environment', async () => {
    // A key in .env is what configuring this feature looks like, and it must
    // not turn the next test run into a few hundred emails addressed to
    // example.com — charged to the account and bounced at the sending domain.
    const { mailer } = await import('../../src/lib/mail/index.js');
    expect(mailer.transport).toBe('console');
  });
});
