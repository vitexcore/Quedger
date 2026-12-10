/**
 * QR Checkout service.
 *
 * Handles:
 *  - Generating / regenerating the permanent merchant QR checkout identifier.
 *  - Creating manual-amount orders (customer supplies amount; backend validates).
 *  - Resolving a qr_checkout_id to public merchant info.
 *
 * Security:
 *  - qr_checkout_id is 16 random bytes (hex) — never derived from store ID.
 *  - Manual amounts are validated server-side; frontend totals are ignored.
 *  - All order/transaction writes are inside a single DB transaction.
 *  - Regeneration requires authenticated merchant ownership.
 */

import crypto from 'node:crypto';
import { query, getClient } from '../db/pool.js';
import { PAYMENT_EXPIRY_MINUTES } from '@quedger/shared';
import type { MerchantQRInfo, ManualCheckoutResponse } from '@quedger/shared';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function generateQrCheckoutId(): string {
  return crypto.randomBytes(16).toString('hex'); // 32-char hex
}

function generateSecureToken(): string {
  return crypto.randomBytes(48).toString('hex'); // 96-char hex payment token
}

function generateOrderReference(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const bytes = crypto.randomBytes(12);
  let ref = 'ORD-';
  for (const byte of bytes) {
    ref += chars[byte % chars.length];
  }
  return ref;
}

// ---------------------------------------------------------------------------
// Resolve public merchant info from QR checkout ID
// ---------------------------------------------------------------------------

export async function getMerchantByQrId(qrId: string): Promise<MerchantQRInfo | null> {
  if (typeof qrId !== 'string' || !/^[0-9a-f]{32}$/.test(qrId)) return null;

  const result = await query<{
    name: string;
    slug: string;
    description: string | null;
    contact_email: string | null;
    default_currency: string;
    qr_checkout_id: string;
  }>(
    `SELECT name, slug, description, contact_email, default_currency, qr_checkout_id
     FROM stores
     WHERE qr_checkout_id = $1`,
    [qrId],
  );

  const row = result.rows[0];
  if (!row) return null;

  return {
    name: row.name,
    slug: row.slug,
    description: row.description,
    contactEmail: row.contact_email,
    defaultCurrency: row.default_currency,
    qrCheckoutId: row.qr_checkout_id,
  };
}

// ---------------------------------------------------------------------------
// Get a merchant's own QR info (authenticated)
// ---------------------------------------------------------------------------

export async function getMerchantQRInfo(storeId: string): Promise<MerchantQRInfo | null> {
  const result = await query<{
    name: string;
    slug: string;
    description: string | null;
    contact_email: string | null;
    default_currency: string;
    qr_checkout_id: string;
  }>(
    `SELECT name, slug, description, contact_email, default_currency, qr_checkout_id
     FROM stores WHERE id = $1`,
    [storeId],
  );
  const row = result.rows[0];
  if (!row) return null;

  return {
    name: row.name,
    slug: row.slug,
    description: row.description,
    contactEmail: row.contact_email,
    defaultCurrency: row.default_currency,
    qrCheckoutId: row.qr_checkout_id,
  };
}

// ---------------------------------------------------------------------------
// Regenerate QR checkout ID (authenticated, with confirmation)
// ---------------------------------------------------------------------------

export async function regenerateQrCheckoutId(storeId: string): Promise<string> {
  // Keep generating until we find a value that doesn't collide (vanishingly rare).
  for (let attempt = 0; attempt < 10; attempt++) {
    const newId = generateQrCheckoutId();
    try {
      await query(
        `UPDATE stores SET qr_checkout_id = $1, updated_at = NOW() WHERE id = $2`,
        [newId, storeId],
      );
      return newId;
    } catch (err) {
      // Unique violation — try again
      if ((err as { code?: string }).code === '23505') continue;
      throw err;
    }
  }
  throw new Error('Could not generate a unique QR checkout identifier. Please try again.');
}

// ---------------------------------------------------------------------------
// Ensure a store has a QR checkout ID (called at registration / on demand)
// ---------------------------------------------------------------------------

export async function ensureQrCheckoutId(storeId: string): Promise<string> {
  // Try a quick read first (common path)
  const existing = await query<{ qr_checkout_id: string }>(
    'SELECT qr_checkout_id FROM stores WHERE id = $1',
    [storeId],
  );
  if (existing.rows[0]?.qr_checkout_id) {
    return existing.rows[0].qr_checkout_id;
  }
  return regenerateQrCheckoutId(storeId);
}

// ---------------------------------------------------------------------------
// Manual-amount checkout
// ---------------------------------------------------------------------------

const MIN_MANUAL_AMOUNT_KOBOS = 100;    // ₦1.00
const MAX_MANUAL_AMOUNT_KOBOS = 50_000_000_00; // ₦50,000,000 (50M naira)

export interface ManualCheckoutInput {
  amountKobos: number;
  currency: string;
  customerName?: string | null | undefined;
  customerEmail?: string | null | undefined;
  idempotencyKey: string;
  paymentEnv?: 'test' | 'live';
}

export async function createManualOrder(
  storeId: string,
  input: ManualCheckoutInput,
): Promise<ManualCheckoutResponse> {
  const { amountKobos, currency, customerName, customerEmail, idempotencyKey, paymentEnv = 'test' } = input;

  // --- Server-side validation ---
  if (
    typeof amountKobos !== 'number' ||
    !Number.isInteger(amountKobos) ||
    amountKobos < MIN_MANUAL_AMOUNT_KOBOS ||
    amountKobos > MAX_MANUAL_AMOUNT_KOBOS
  ) {
    throw Object.assign(
      new Error(`Amount must be between ₦1.00 and ₦50,000,000.`),
      { code: 'INVALID_AMOUNT', statusCode: 400 },
    );
  }

  if (!['NGN', 'GBP', 'USD', 'EUR'].includes(currency)) {
    throw Object.assign(
      new Error('Unsupported currency.'),
      { code: 'INVALID_CURRENCY', statusCode: 400 },
    );
  }

  if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 128) {
    throw Object.assign(
      new Error('idempotencyKey must be between 16 and 128 characters.'),
      { code: 'VALIDATION_ERROR', statusCode: 400 },
    );
  }

  if (customerEmail !== undefined && customerEmail !== null) {
    if (typeof customerEmail !== 'string' || customerEmail.length > 254 ||
        !/^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/.test(customerEmail)) {
      throw Object.assign(
        new Error('customerEmail is not a valid email address.'),
        { code: 'VALIDATION_ERROR', statusCode: 400 },
      );
    }
  }

  if (customerName !== undefined && customerName !== null) {
    if (typeof customerName !== 'string' || customerName.trim().length > 200) {
      throw Object.assign(
        new Error('customerName must be at most 200 characters.'),
        { code: 'VALIDATION_ERROR', statusCode: 400 },
      );
    }
  }

  const normEmail = customerEmail ? customerEmail.trim().toLowerCase() : null;
  const normName = customerName ? customerName.trim() : null;

  const client = await getClient();
  try {
    await client.query('BEGIN');

    // --- Idempotency check ---
    const existing = await client.query<{
      id: string;
      reference: string;
      total_cents: number;
      currency: string;
    }>(
      `SELECT o.id, o.reference, o.total_cents, o.currency
       FROM orders o
       WHERE o.store_id = $1 AND o.idempotency_key = $2 AND o.order_type = 'manual'`,
      [storeId, idempotencyKey],
    );

    if (existing.rows[0]) {
      const order = existing.rows[0];
      const txn = await client.query<{ payment_token: string; expires_at: string | null }>(
        `SELECT payment_token, expires_at FROM transactions WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [order.id],
      );
      await client.query('ROLLBACK');
      return {
        orderId: order.id,
        orderReference: order.reference,
        paymentToken: txn.rows[0]?.payment_token ?? '',
        amountCents: order.total_cents,
        currency: order.currency,
        expiresAt: txn.rows[0]?.expires_at ?? new Date(Date.now() + PAYMENT_EXPIRY_MINUTES * 60_000).toISOString(),
        orderType: 'manual',
      };
    }

    // --- Create order ---
    const reference = generateOrderReference();
    const orderResult = await client.query<{ id: string }>(
      `INSERT INTO orders
         (store_id, reference, status, total_cents, currency,
          customer_name, customer_email, idempotency_key, order_type)
       VALUES ($1, $2, 'pending', $3, $4, $5, $6, $7, 'manual')
       RETURNING id`,
      [storeId, reference, amountKobos, currency, normName, normEmail, idempotencyKey],
    );

    const orderId = orderResult.rows[0]?.id;
    if (!orderId) throw new Error('Failed to create order.');

    // --- Create transaction ---
    const paymentToken = generateSecureToken();
    const expiresAt = new Date(Date.now() + PAYMENT_EXPIRY_MINUTES * 60_000);

    await client.query(
      `INSERT INTO transactions
         (store_id, order_id, payment_token, status, amount_cents, currency, expires_at, payment_env)
       VALUES ($1, $2, $3, 'awaiting_payment', $4, $5, $6, $7)`,
      [storeId, orderId, paymentToken, amountKobos, currency, expiresAt.toISOString(), paymentEnv],
    );

    await client.query('COMMIT');

    return {
      orderId,
      orderReference: reference,
      paymentToken,
      amountCents: amountKobos,
      currency,
      expiresAt: expiresAt.toISOString(),
      orderType: 'manual',
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
