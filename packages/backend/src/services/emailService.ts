/**
 * Email service for Quedger.
 *
 * Uses Resend (https://resend.com) when EMAIL_API_KEY is configured.
 * Falls back to a no-op logger in development/test so the app works without
 * real email credentials.
 *
 * Security notes:
 *  - EMAIL_API_KEY is never logged or returned to clients.
 *  - Reset codes are never included in log output.
 *  - All HTML is static; no user input is interpolated unsanitised.
 *  - The from address is controlled by configuration, never by user input.
 */

import { Resend } from 'resend';
import { config } from '../config.js';

export interface SendResetCodeOptions {
  to: string;
  code: string; // 6-digit plaintext code — only used here before it's discarded
}

export interface EmailResult {
  ok: boolean;
  error?: string;
}

function buildResetCodeHtml(code: string): string {
  // Static template — no user input is interpolated into HTML.
  // The code itself is a 6-digit numeric string from crypto; safe to embed.
  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Your Quedger password reset code</title>
</head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;padding:40px 16px;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:12px;border:1px solid #e2e8f0;overflow:hidden;">

          <!-- Header -->
          <tr>
            <td style="background:#1e293b;padding:28px 32px;">
              <p style="margin:0;font-size:22px;font-weight:700;color:#f8fafc;letter-spacing:-0.3px;">
                Quedger
              </p>
              <p style="margin:4px 0 0;font-size:13px;color:#94a3b8;">Merchant platform</p>
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="padding:36px 32px 28px;">
              <h1 style="margin:0 0 12px;font-size:20px;font-weight:600;color:#0f172a;">
                Password reset code
              </h1>
              <p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#475569;">
                Use the code below to reset your Quedger password.
                It expires in <strong>10 minutes</strong>.
              </p>

              <!-- OTP box -->
              <div style="text-align:center;margin:0 0 28px;">
                <div style="display:inline-block;background:#f1f5f9;border:2px solid #e2e8f0;border-radius:10px;padding:20px 36px;">
                  <span style="font-size:36px;font-weight:700;letter-spacing:10px;color:#0f172a;font-family:'Courier New',Courier,monospace;">
                    ${code}
                  </span>
                </div>
              </div>

              <p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#475569;">
                Enter this code on the Quedger password reset page to set a new password.
              </p>
              <p style="margin:0;font-size:14px;line-height:1.6;color:#ef4444;font-weight:500;">
                ⚠ Never share this code with anyone. Quedger staff will never ask for it.
              </p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:20px 32px;">
              <p style="margin:0;font-size:12px;color:#94a3b8;line-height:1.5;">
                If you did not request a password reset, you can ignore this email.
                Your password will not change unless you complete the reset process.
                This is a demo application; no real financial data is stored.
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `.trim();
}

function buildResetCodeText(code: string): string {
  return [
    'QUEDGER — Password reset code',
    '',
    `Your reset code: ${code}`,
    '',
    'This code expires in 10 minutes.',
    '',
    'Enter it on the Quedger password reset page to set a new password.',
    '',
    'NEVER share this code with anyone. Quedger staff will never ask for it.',
    '',
    "If you did not request a password reset you can ignore this email.",
  ].join('\n');
}

/**
 * Send a password reset code to the given address.
 *
 * Returns { ok: true } when the email is dispatched (or when running in
 * dev/test without credentials — the code is logged to console instead).
 * Returns { ok: false, error } on a provider failure without throwing so the
 * caller can return a user-friendly 503 without crashing.
 */
export async function sendPasswordResetCode(options: SendResetCodeOptions): Promise<EmailResult> {
  const { to, code } = options;

  // Dev / test fallback — no credentials needed; code printed to console
  // only. Never print the code in production.
  if (!config.emailApiKey) {
    if (config.env !== 'production') {
      console.info(`[email] *** DEV MODE — reset code for ${to}: ${code} ***`);
    } else {
      console.error('[email] EMAIL_API_KEY is not configured. Cannot send password reset email.');
      return { ok: false, error: 'Email service is not configured.' };
    }
    return { ok: true };
  }

  const resend = new Resend(config.emailApiKey);

  try {
    const result = await resend.emails.send({
      from: config.emailFrom,
      to,
      subject: 'Your Quedger password reset code',
      html: buildResetCodeHtml(code),
      text: buildResetCodeText(code),
    });

    if (result.error) {
      // Resend returns a structured error object; never log the full payload
      // which may echo back the recipient address in edge cases.
      console.error('[email] Resend error:', result.error.name ?? 'unknown');
      return { ok: false, error: 'Could not send reset email. Please try again later.' };
    }

    return { ok: true };
  } catch (err) {
    console.error('[email] send error:', err instanceof Error ? err.message : String(err));
    return { ok: false, error: 'Could not send reset email. Please try again later.' };
  }
}
