/**
 * Password reset service.
 *
 * Implements the full reset lifecycle:
 *   1. requestReset   — generate code, store hash, send email
 *   2. verifyCode     — check hash, enforce expiry + attempt limit
 *   3. resetPassword  — apply new password, invalidate code, kill sessions
 *
 * Security properties:
 *  - 6-digit code is generated with crypto.randomInt (cryptographically secure).
 *  - Only the Argon2id hash is persisted; the plaintext code is discarded after hashing.
 *  - Codes expire after RESET_CODE_TTL_SECONDS (10 min).
 *  - At most MAX_ATTEMPTS incorrect guesses before the code is permanently locked.
 *  - Previous active codes are invalidated when a new one is issued.
 *  - 60-second resend cooldown prevents enumeration via rapid re-request.
 *  - All responses to the caller are identical whether or not the email exists
 *    (the caller returns the same HTTP 200 regardless).
 *  - Sessions are destroyed after a successful password change.
 */

import crypto from 'node:crypto';
import argon2 from 'argon2';
import { query, getClient } from '../db/pool.js';
import { hashPassword } from '../auth/password.js';
import { sendPasswordResetCode } from './emailService.js';
import type { PasswordResetRequestResult, PasswordResetVerifyResult } from '@quedger/shared';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const RESET_CODE_TTL_SECONDS = 10 * 60; // 10 minutes
const MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_SECONDS = 60;

// Argon2id parameters for code hashing.
// Intentionally lightweight since the code is a 6-digit number and the
// real security comes from rate-limiting attempts, not hash cost.
const CODE_HASH_MEMORY = 4096;  // 4 MiB
const CODE_HASH_TIME = 2;
const CODE_HASH_PARALLELISM = 1;

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------
function generateCode(): string {
  // crypto.randomInt(0, 1_000_000) gives a uniform distribution 0–999999.
  // Zero-pad to 6 digits.
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

interface ResetCodeRow {
  id: string;
  user_id: string;
  code_hash: string;
  attempts: number;
  expires_at: Date;
  used_at: Date | null;
  created_at: Date;
}

interface UserRow {
  id: string;
  email: string;
}

// ---------------------------------------------------------------------------
// Exported service functions
// ---------------------------------------------------------------------------

/**
 * Request a password reset for the given email.
 *
 * Always returns a successful-looking result to the route handler so the HTTP
 * response is identical whether or not the email is registered. The caller
 * should return 200 either way.
 *
 * Returns:
 *  - { sent: true }   — code was generated and email dispatch was attempted
 *  - { sent: false, reason } — not sent (cooldown active, email unavailable etc.)
 *    The reason is for internal use; the route handler returns a generic 200.
 */
export async function requestPasswordReset(
  email: string,
): Promise<PasswordResetRequestResult> {
  const normalizedEmail = email.trim().toLowerCase();

  // Look up user — do NOT reveal whether the account exists to the caller.
  const userResult = await query<UserRow>(
    'SELECT id, email FROM users WHERE email = $1',
    [normalizedEmail],
  );

  if (userResult.rows.length === 0) {
    // No account — return success shape to prevent email enumeration.
    return { sent: true };
  }

  const user = userResult.rows[0]!;

  // Check cooldown — is there an active, unused code created within the last 60 s?
  const cooldownResult = await query<{ created_at: Date }>(
    `SELECT created_at FROM password_reset_codes
     WHERE user_id = $1
       AND used_at IS NULL
       AND expires_at > NOW()
       AND created_at > NOW() - INTERVAL '${RESEND_COOLDOWN_SECONDS} seconds'
     ORDER BY created_at DESC
     LIMIT 1`,
    [user.id],
  );

  if (cooldownResult.rows.length > 0) {
    const created = cooldownResult.rows[0]!.created_at;
    const secondsRemaining = Math.ceil(
      RESEND_COOLDOWN_SECONDS - (Date.now() - created.getTime()) / 1000,
    );
    return { sent: false, cooldownSeconds: Math.max(1, secondsRemaining) };
  }

  // Generate a cryptographically secure 6-digit code.
  const code = generateCode();
  const codeHash = await argon2.hash(code, {
    type: argon2.argon2id,
    memoryCost: CODE_HASH_MEMORY,
    timeCost: CODE_HASH_TIME,
    parallelism: CODE_HASH_PARALLELISM,
  });
  const expiresAt = new Date(Date.now() + RESET_CODE_TTL_SECONDS * 1000);

  // Invalidate all previous active codes for this user, then insert new one.
  const client = await getClient();
  try {
    await client.query('BEGIN');

    // Mark all prior active codes as used so they cannot be used after a fresh code is issued.
    await client.query(
      `UPDATE password_reset_codes
       SET used_at = NOW()
       WHERE user_id = $1 AND used_at IS NULL`,
      [user.id],
    );

    await client.query(
      `INSERT INTO password_reset_codes (user_id, code_hash, expires_at)
       VALUES ($1, $2, $3)`,
      [user.id, codeHash, expiresAt],
    );

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  // Send email — failure here is logged but does NOT throw; the row is already
  // committed so a retry within the cooldown window will just hit the cooldown.
  const emailResult = await sendPasswordResetCode({ to: user.email, code });

  if (!emailResult.ok) {
    // Email failed — still return sent:true so the response is identical to a
    // non-existent email (enumeration resistance). Logged server-side.
    console.error('[passwordReset] email dispatch failed for user', user.id.substring(0, 8));
  }

  return { sent: true };
}

/**
 * Verify a 6-digit reset code for the given email.
 *
 * On success returns { valid: true, resetToken } where resetToken is a short-lived
 * opaque token (a UUID stored in the DB row) that the client must present when
 * setting the new password. This prevents the client from skipping verification
 * and calling reset-password directly.
 *
 * On failure returns { valid: false, reason } — reason is returned to the
 * route handler but should not be surfaced verbatim to the user.
 */
export async function verifyResetCode(
  email: string,
  code: string,
): Promise<PasswordResetVerifyResult> {
  const normalizedEmail = email.trim().toLowerCase();

  const userResult = await query<UserRow>(
    'SELECT id FROM users WHERE email = $1',
    [normalizedEmail],
  );

  if (userResult.rows.length === 0) {
    return { valid: false, reason: 'not_found' };
  }

  const userId = userResult.rows[0]!.id;

  // Fetch the most recent active, unexpired, unused code for this user.
  const codeResult = await query<ResetCodeRow>(
    `SELECT id, user_id, code_hash, attempts, expires_at, used_at, created_at
     FROM password_reset_codes
     WHERE user_id = $1
       AND used_at IS NULL
       AND expires_at > NOW()
     ORDER BY created_at DESC
     LIMIT 1`,
    [userId],
  );

  if (codeResult.rows.length === 0) {
    return { valid: false, reason: 'expired' };
  }

  const row = codeResult.rows[0]!;

  // Enforce attempt limit before checking the hash — prevents brute force even
  // if the hash comparison takes time.
  if (row.attempts >= MAX_ATTEMPTS) {
    return { valid: false, reason: 'too_many_attempts' };
  }

  // Increment attempt counter atomically before verifying.
  await query(
    'UPDATE password_reset_codes SET attempts = attempts + 1 WHERE id = $1',
    [row.id],
  );

  // Verify the hash.
  let matches: boolean;
  try {
    matches = await argon2.verify(row.code_hash, code);
  } catch {
    return { valid: false, reason: 'invalid' };
  }

  if (!matches) {
    return { valid: false, reason: 'invalid' };
  }

  // Code is valid — generate a one-time reset token that the client must
  // present when calling reset-password. Store it in the row.
  const resetToken = crypto.randomUUID();
  await query(
    `UPDATE password_reset_codes
     SET reset_token = $2, reset_token_issued_at = NOW()
     WHERE id = $1`,
    [row.id, resetToken],
  );

  return { valid: true, resetToken };
}

/**
 * Complete the password reset.
 *
 * Validates the reset token, hashes the new password, updates the user record,
 * marks the code as used, and destroys all active sessions for the user.
 */
export async function resetPassword(
  email: string,
  resetToken: string,
  newPassword: string,
): Promise<{ ok: boolean; reason?: string }> {
  const normalizedEmail = email.trim().toLowerCase();

  // Validate that resetToken looks like a UUID before querying — prevents a
  // PostgreSQL "invalid input syntax for type uuid" error on garbage input.
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRe.test(resetToken)) {
    return { ok: false, reason: 'invalid_token' };
  }

  const userResult = await query<UserRow>(
    'SELECT id FROM users WHERE email = $1',
    [normalizedEmail],
  );

  if (userResult.rows.length === 0) {
    return { ok: false, reason: 'not_found' };
  }

  const userId = userResult.rows[0]!.id;

  // Find the matching code row by reset_token.
  const codeResult = await query<ResetCodeRow & { reset_token: string | null; reset_token_issued_at: Date | null }>(
    `SELECT id, user_id, code_hash, attempts, expires_at, used_at, created_at,
            reset_token, reset_token_issued_at
     FROM password_reset_codes
     WHERE user_id = $1
       AND reset_token = $2
       AND used_at IS NULL
       AND expires_at > NOW()
     LIMIT 1`,
    [userId, resetToken],
  );

  if (codeResult.rows.length === 0) {
    return { ok: false, reason: 'invalid_token' };
  }

  const row = codeResult.rows[0]!;

  // The reset token itself expires with the code — belt-and-suspenders.
  if (!row.reset_token_issued_at || Date.now() - row.reset_token_issued_at.getTime() > RESET_CODE_TTL_SECONDS * 1000) {
    return { ok: false, reason: 'expired' };
  }

  // Hash new password with the same Argon2id parameters used at registration.
  const passwordHash = await hashPassword(newPassword);

  const client = await getClient();
  try {
    await client.query('BEGIN');

    // Update password.
    await client.query(
      'UPDATE users SET password_hash = $2, updated_at = NOW() WHERE id = $1',
      [userId, passwordHash],
    );

    // Mark the reset code as used so it cannot be replayed.
    await client.query(
      'UPDATE password_reset_codes SET used_at = NOW() WHERE id = $1',
      [row.id],
    );

    // Invalidate all existing sessions for this user by deleting them from the
    // connect-pg-simple session table. This forces re-authentication.
    // The session table name is 'session' (connect-pg-simple default).
    await client.query(
      `DELETE FROM session WHERE sess::jsonb ->> 'userId' = $1`,
      [userId],
    );

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  return { ok: true };
}
