import { VERIFICATION_CODE_TTL_SECONDS } from '@sfs/contracts';
import type { MailMessage } from './types.js';

/**
 * The one email this product sends.
 *
 * Written as a self-contained document with inline styles, because email
 * clients strip stylesheets, and with the code repeated in the plain-text part
 * for the clients that show only that.
 *
 * The digits are spaced with `letter-spacing`, never with space characters
 * between them. They look identical and behave completely differently: real
 * spaces are part of the text, so selecting the code copies `6 7 4 4 1 6` and
 * pasting it into a six-character field silently loses half of it. The
 * `text-indent` compensates for the trailing letter-space, which would
 * otherwise push the block visually off-centre.
 *
 * Every interpolated value is escaped. A display name is user input, and user
 * input reaching an HTML document is the same problem in an inbox as it is in a
 * browser.
 */

export function verificationEmail(params: {
  to: string;
  code: string;
  displayName: string | null;
}): MailMessage {
  const minutes = Math.round(VERIFICATION_CODE_TTL_SECONDS / 60);
  const greeting = params.displayName ? `Hi ${escapeHtml(params.displayName)},` : 'Hi,';

  const text = [
    params.displayName ? `Hi ${params.displayName},` : 'Hi,',
    '',
    `Your Cloudisk verification code is ${params.code}.`,
    `It expires in ${minutes} minutes.`,
    '',
    'If you did not create a Cloudisk account, you can ignore this email — the',
    'address will not be used for anything else.',
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:32px 16px;background:#fbf9f2;font-family:ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif;color:#17160f;">
    <table role="presentation" cellpadding="0" cellspacing="0" style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #eae6da;border-radius:12px;">
      <tr>
        <td style="padding:28px 28px 24px;">
          <p style="margin:0 0 20px;font-size:15px;font-weight:700;letter-spacing:-0.01em;">Cloudisk</p>
          <p style="margin:0 0 8px;font-size:14px;">${greeting}</p>
          <p style="margin:0 0 20px;font-size:14px;color:#6c6a5c;">Here is the code to finish setting up your account.</p>
          <p style="margin:0 0 20px;padding:16px;background:#fdf4dc;border-radius:8px;text-align:center;font-family:ui-monospace,'SF Mono',monospace;font-size:26px;font-weight:700;letter-spacing:0.28em;text-indent:0.28em;">${escapeHtml(params.code)}</p>
          <p style="margin:0 0 20px;font-size:13px;color:#6c6a5c;">It expires in ${minutes} minutes.</p>
          <p style="margin:0;padding-top:16px;border-top:1px solid #eae6da;font-size:12px;color:#9b978a;">If you did not create a Cloudisk account, ignore this email. The address will not be used for anything else.</p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { to: params.to, subject: `${params.code} is your Cloudisk verification code`, html, text };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
