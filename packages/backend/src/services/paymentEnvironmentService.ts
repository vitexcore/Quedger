/**
 * Payment environment service.
 *
 * Manages the platform-wide payment environment (test | live).
 * The active environment is stored in platform_settings and cached in memory
 * with a short TTL so hot paths avoid a DB round-trip on every request.
 *
 * Security:
 *  - Only admin users can change the environment (enforced in the route layer).
 *  - Every change is written to payment_environment_audit before taking effect.
 *  - Secret keys are never returned to callers or logged.
 *  - The environment stored on each transaction is immutable.
 */

import { query, getClient } from '../db/pool.js';
import { config } from '../config.js';
import { isPaystackTestKey } from './paystackService.js';

export type PaymentEnvironment = 'test' | 'live';

// ---------------------------------------------------------------------------
// In-memory cache (TTL: 30 seconds)
// ---------------------------------------------------------------------------
let cachedEnv: PaymentEnvironment | null = null;
let cacheExpiresAt = 0;
const CACHE_TTL_MS = 30_000;

export function invalidateEnvironmentCache(): void {
  cachedEnv = null;
  cacheExpiresAt = 0;
}

// ---------------------------------------------------------------------------
// Read the active environment from DB (with cache)
// ---------------------------------------------------------------------------
export async function getActivePaymentEnvironment(): Promise<PaymentEnvironment> {
  if (cachedEnv && Date.now() < cacheExpiresAt) {
    return cachedEnv;
  }

  try {
    const result = await query<{ value: string }>(
      "SELECT value FROM platform_settings WHERE key = 'payment_environment'",
      [],
    );
    const value = result.rows[0]?.value;
    const env: PaymentEnvironment = value === 'live' ? 'live' : 'test';
    cachedEnv = env;
    cacheExpiresAt = Date.now() + CACHE_TTL_MS;
    return env;
  } catch {
    // If the table doesn't exist yet (migration pending), fall back to config default.
    return config.paymentEnvironmentDefault;
  }
}

// ---------------------------------------------------------------------------
// Switch the environment (admin only — caller must verify role before calling)
// ---------------------------------------------------------------------------
export interface SwitchEnvironmentInput {
  adminUserId: string;
  adminEmail: string;
  newEnvironment: PaymentEnvironment;
  reason?: string;
}

export interface SwitchEnvironmentResult {
  previous: PaymentEnvironment;
  current: PaymentEnvironment;
  switchedAt: string;
}

export async function switchPaymentEnvironment(
  input: SwitchEnvironmentInput,
): Promise<SwitchEnvironmentResult> {
  const { adminUserId, adminEmail, newEnvironment, reason } = input;

  // Validate the target environment has the required credentials.
  if (newEnvironment === 'live') {
    const liveKey = config.paystackLiveSecretKey;
    if (!liveKey || !liveKey.startsWith('sk_live_') || liveKey.length <= 10) {
      throw Object.assign(
        new Error('PAYSTACK_LIVE_SECRET_KEY is not configured. Set a valid sk_live_... key before enabling Live Mode.'),
        { code: 'LIVE_CREDENTIALS_MISSING', statusCode: 422 },
      );
    }
  } else {
    const testKey = config.paystackTestSecretKey;
    if (!isPaystackTestKey(testKey)) {
      // Test mode works without a key (orders can be created without Paystack init).
      // This is a warning, not a blocker.
    }
  }

  const client = await getClient();
  try {
    await client.query('BEGIN');

    // Read current environment under lock.
    const current = await client.query<{ value: string }>(
      "SELECT value FROM platform_settings WHERE key = 'payment_environment' FOR UPDATE",
      [],
    );
    const previousEnv: PaymentEnvironment =
      (current.rows[0]?.value === 'live' ? 'live' : 'test') as PaymentEnvironment;

    if (previousEnv === newEnvironment) {
      await client.query('ROLLBACK');
      const switchedAt = new Date().toISOString();
      invalidateEnvironmentCache();
      return { previous: previousEnv, current: newEnvironment, switchedAt };
    }

    // Write audit record first (before changing the setting).
    await client.query(
      `INSERT INTO payment_environment_audit
         (changed_by, changed_by_email, previous_env, new_env, reason)
       VALUES ($1, $2, $3, $4, $5)`,
      [adminUserId, adminEmail, previousEnv, newEnvironment, reason ?? null],
    );

    // Update the setting.
    await client.query(
      `UPDATE platform_settings
       SET value = $1, updated_at = NOW(), updated_by = $2
       WHERE key = 'payment_environment'`,
      [newEnvironment, adminUserId],
    );

    await client.query('COMMIT');

    const switchedAt = new Date().toISOString();
    invalidateEnvironmentCache();

    console.info('[payment-env] environment switched:', {
      admin: adminEmail,
      from: previousEnv,
      to: newEnvironment,
    });

    return { previous: previousEnv, current: newEnvironment, switchedAt };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------------
// Read-only audit log
// ---------------------------------------------------------------------------
export interface AuditEntry {
  id: string;
  changedByEmail: string;
  previousEnv: PaymentEnvironment;
  newEnv: PaymentEnvironment;
  reason: string | null;
  createdAt: string;
}

export async function getEnvironmentAuditLog(limit = 20): Promise<AuditEntry[]> {
  const result = await query<{
    id: string;
    changed_by_email: string;
    previous_env: string;
    new_env: string;
    reason: string | null;
    created_at: string;
  }>(
    `SELECT id, changed_by_email, previous_env, new_env, reason, created_at
     FROM payment_environment_audit
     ORDER BY created_at DESC
     LIMIT $1`,
    [limit],
  );
  return result.rows.map((r) => ({
    id: r.id,
    changedByEmail: r.changed_by_email,
    previousEnv: r.previous_env as PaymentEnvironment,
    newEnv: r.new_env as PaymentEnvironment,
    reason: r.reason,
    createdAt: r.created_at,
  }));
}

// ---------------------------------------------------------------------------
// Credential readiness check (never exposes keys)
// ---------------------------------------------------------------------------
export interface EnvironmentReadiness {
  testReady: boolean;
  liveReady: boolean;
  liveRequirements: string[];
}

export function checkEnvironmentReadiness(): EnvironmentReadiness {
  const testKey = config.paystackTestSecretKey;
  const liveKey = config.paystackLiveSecretKey;

  const liveRequirements: string[] = [];

  const liveKeyOk = typeof liveKey === 'string' &&
    liveKey.startsWith('sk_live_') &&
    liveKey.length > 10 &&
    !/placeholder|change.?me/i.test(liveKey);

  if (!liveKeyOk) {
    liveRequirements.push('PAYSTACK_LIVE_SECRET_KEY (sk_live_...) is not configured.');
  }

  return {
    testReady: isPaystackTestKey(testKey) || true, // test mode works without Paystack (uses simulator)
    liveReady: liveKeyOk,
    liveRequirements,
  };
}

// ---------------------------------------------------------------------------
// Get the correct secret key for the current environment
// ---------------------------------------------------------------------------
export function getSecretKeyForEnv(env: PaymentEnvironment): string | null {
  if (env === 'live') return config.paystackLiveSecretKey;
  return config.paystackTestSecretKey;
}

export function getWebhookSecretForEnv(env: PaymentEnvironment): string | null {
  if (env === 'live') return config.paystackLiveWebhookSecret;
  return config.paystackTestWebhookSecret;
}
