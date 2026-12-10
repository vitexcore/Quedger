/**
 * Paystack service — server-side integration with Paystack payment API.
 *
 * Security requirements enforced here:
 *  - Secret key is NEVER returned to frontend, never logged, never included in responses.
 *  - Payment initialization uses server-validated amounts and references.
 *  - Webhook signature is verified using HMAC-SHA512 before any processing.
 *  - Browser redirects are NOT treated as proof of payment.
 *  - Duplicate webhook events are handled idempotently.
 *
 * Merchant settlement model:
 *  - A Paystack subaccount is linked to each merchant store.
 *  - Transactions pass that store's subaccount to Paystack for split settlement.
 *  - The current default platform percentage is zero; the merchant bears provider fees.
 *
 * Test mode:
 *  - Use PAYSTACK_SECRET_KEY=sk_test_... to use Paystack test mode.
 *  - Live transactions are NOT enabled in this implementation.
 *  - Test cards: https://paystack.com/docs/payments/test-payments/
 */

import crypto from 'node:crypto';
import { getClient } from '../db/pool.js';
import { config } from '../config.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PaystackInitializeResult {
  authorizationUrl: string;
  reference: string;
  accessCode: string;
}

export interface PaystackVerifyResult {
  status: 'success' | 'failed' | 'abandoned' | 'pending';
  reference: string;
  amountKobos: number;
  currency: string;
  paidAt: string | null;
  gatewayResponse: string;
}

export interface PaystackWebhookEvent {
  event: string;
  data: {
    reference: string;
    status: string;
    amount: number;
    currency: string;
    paid_at: string | null;
    id: number;
    subaccount_code?: string | null;
    [key: string]: unknown;
  };
}

export interface PaystackBank {
  name: string;
  code: string;
}

export interface PaystackPayoutAccountInput {
  storeId: string;
  businessName: string;
  contactEmail: string;
  accountHolderName: string;
  bankCode: string;
  accountNumber: string;
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const PAYSTACK_BASE_URL = 'https://api.paystack.co';
const REQUEST_TIMEOUT_MS = 15_000;

function getSecretKey(): string | null {
  return config.paystackTestSecretKey ?? null;
}

export function isPaystackTestKey(key: string | null): boolean {
  if (typeof key !== 'string' || !key.startsWith('sk_test_') || key.length <= 10) return false;
  return !/(?:change[_-]?me|placeholder|your[_-]?key)/i.test(key.slice('sk_test_'.length));
}

function isConfigured(): boolean {
  return isPaystackTestKey(config.paystackTestSecretKey);
}

// ---------------------------------------------------------------------------
// HTTP helper — never exposes secret key in errors or logs
// ---------------------------------------------------------------------------

async function paystackRequest<T>(
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body?: Record<string, unknown>,
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  const secretKey = getSecretKey();
  if (!isPaystackTestKey(secretKey)) {
    return { ok: false, error: 'Paystack test credentials are not configured.' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${PAYSTACK_BASE_URL}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${secretKey}`, // secret key used here only, never forwarded
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache',
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });

    clearTimeout(timeout);

    const json = (await response.json()) as { status: boolean; message: string; data: T };

    if (!response.ok || !json.status) {
      // Never log query values or provider messages: account-resolution paths
      // contain bank account numbers and provider text is outside our control.
      console.error('[paystack] request failed:', path.split('?')[0], response.status);
      return { ok: false, error: 'Payment provider request failed.' };
    }

    return { ok: true, data: json.data };
  } catch (err) {
    clearTimeout(timeout);
    const errorName = err instanceof Error ? err.name : 'UnknownError';
    if (errorName === 'AbortError') {
      console.error('[paystack] request timed out:', path.split('?')[0]);
      return { ok: false, error: 'Payment provider request timed out. Please try again.' };
    }
    console.error('[paystack] request error:', path.split('?')[0], errorName);
    return { ok: false, error: 'Could not reach payment provider. Please try again.' };
  }
}

export async function listPaystackBanks(): Promise<PaystackBank[]> {
  const result = await paystackRequest<Array<{ name: string; code: string; active?: boolean; is_deleted?: boolean }>>(
    'GET',
    '/bank?country=nigeria&perPage=100',
  );
  if (!result.ok) throw new Error(result.error);
  return result.data
    .filter((bank) => bank.active !== false && bank.is_deleted !== true)
    .map(({ name, code }) => ({ name, code }));
}

export async function resolvePaystackBankAccount(
  accountNumber: string,
  bankCode: string,
): Promise<{ accountName: string }> {
  const query = new URLSearchParams({ account_number: accountNumber, bank_code: bankCode });
  const result = await paystackRequest<{ account_name: string }>('GET', `/bank/resolve?${query.toString()}`);
  if (!result.ok) throw new Error(result.error);
  if (typeof result.data.account_name !== 'string' || result.data.account_name.trim().length === 0) {
    throw new Error('Payment provider could not verify the bank account.');
  }
  return { accountName: result.data.account_name.trim() };
}

export async function createPaystackSubaccount(input: PaystackPayoutAccountInput): Promise<string> {
  const result = await paystackRequest<{
    subaccount_code: string;
    account_name?: string;
    active?: boolean;
  }>('POST', '/subaccount', {
    business_name: input.businessName,
    settlement_bank: input.bankCode,
    account_number: input.accountNumber,
    // This platform currently keeps no percentage of merchant sales.
    percentage_charge: 0,
    primary_contact_email: input.contactEmail,
    primary_contact_name: input.accountHolderName,
    metadata: JSON.stringify({ custom_fields: [{ display_name: 'Quedger Store ID', variable_name: 'quedger_store_id', value: input.storeId }] }),
  });
  if (!result.ok) throw new Error(result.error);
  if (!/^ACCT_[A-Za-z0-9]+$/.test(result.data.subaccount_code) || result.data.active === false) {
    throw new Error('Payment provider did not return an active payout account.');
  }
  if (
    result.data.account_name &&
    normalizeAccountName(result.data.account_name) !== normalizeAccountName(input.accountHolderName)
  ) {
    await deactivatePaystackSubaccount(result.data.subaccount_code);
    throw new Error('The verified bank account name changed. Confirm your account details and try again.');
  }
  return result.data.subaccount_code;
}

export async function deactivatePaystackSubaccount(code: string): Promise<void> {
  const result = await paystackRequest<{ active: boolean }>('PUT', `/subaccount/${encodeURIComponent(code)}`, { active: false });
  if (!result.ok) console.error('[paystack] could not deactivate a mismatched subaccount');
}

/**
 * Update an existing Paystack subaccount's settlement destination.
 * Account numbers are sent only to Paystack and must never be persisted by Quedger.
 */
export async function updatePaystackSubaccount(
  subaccountCode: string,
  input: PaystackPayoutAccountInput,
): Promise<string> {
  const result = await paystackRequest<{
    subaccount_code?: string;
    account_name?: string;
    active?: boolean;
  }>('PUT', `/subaccount/${encodeURIComponent(subaccountCode)}`, {
    business_name: input.businessName,
    settlement_bank: input.bankCode,
    account_number: input.accountNumber,
    percentage_charge: 0,
    primary_contact_email: input.contactEmail,
    primary_contact_name: input.accountHolderName,
  });
  if (!result.ok) throw new Error(result.error);
  const code = result.data.subaccount_code ?? subaccountCode;
  if (!/^ACCT_[A-Za-z0-9]+$/.test(code)) {
    throw new Error('Payment provider did not return a valid payout account.');
  }
  if (
    result.data.account_name &&
    normalizeAccountName(result.data.account_name) !== normalizeAccountName(input.accountHolderName)
  ) {
    throw new Error('The verified bank account name changed. Confirm your account details and try again.');
  }
  return code;
}

export async function isPaystackSubaccountReady(code: string): Promise<boolean> {
  const result = await paystackRequest<{ active: boolean | number; is_verified: boolean }>(
    'GET',
    `/subaccount/${encodeURIComponent(code)}`,
  );
  return result.ok && (result.data.active === true || result.data.active === 1) && result.data.is_verified === true;
}

function normalizeAccountName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleUpperCase('en-NG');
}

// ---------------------------------------------------------------------------
// Initialize a Paystack transaction
// ---------------------------------------------------------------------------

/**
 * Initialize a Paystack payment session.
 *
 * @param paymentToken - our internal opaque token (used to retrieve state)
 * @param amountKobos  - server-validated amount in minor units (kobo)
 * @param currency     - must match the payment request currency
 * @param customerEmail - required by Paystack; must be present
 * @param callbackUrl  - validated redirect URL from environment config
 */
export async function initializePaystackPayment(
  paymentToken: string,
  amountKobos: number,
  currency: string,
  customerEmail: string,
  callbackUrl: string,
  subaccountCode?: string | null,
): Promise<PaystackInitializeResult> {
  if (!isConfigured()) {
    throw new Error('Paystack is not configured. Set PAYSTACK_SECRET_KEY in environment.');
  }

  // Use a fresh random opaque reference for each Paystack initialization.
  // We bind this reference back to our transaction via the metadata.payment_token field.
  // A random reference avoids leaking any portion of the internal payment token.
  const paystackReference = `quedger_${crypto.randomBytes(16).toString('hex')}`;

  const result = await paystackRequest<{
    authorization_url: string;
    reference: string;
    access_code: string;
  }>('POST', '/transaction/initialize', {
    amount: amountKobos,
    currency: currency.toUpperCase(),
    email: customerEmail,
    reference: paystackReference,
    callback_url: callbackUrl,
    ...(subaccountCode ? { subaccount: subaccountCode, bearer: 'subaccount' } : {}),
    metadata: {
      // Safe metadata — no secrets
      payment_token: paymentToken,
      custom_fields: [
        { display_name: 'Payment Token', variable_name: 'payment_token', value: paymentToken },
      ],
    },
  });

  if (!result.ok) {
    throw new Error(result.error);
  }

  // Validate the returned reference matches what we submitted.
  // If Paystack transforms or truncates it, our webhook lookup will break.
  if (result.data.reference !== paystackReference) {
    throw new Error(
      `Paystack returned a different reference than submitted. Submitted: ${paystackReference}, received: ${result.data.reference}`,
    );
  }

  return {
    authorizationUrl: result.data.authorization_url,
    reference: result.data.reference,
    accessCode: result.data.access_code,
  };
}

// ---------------------------------------------------------------------------
// Verify a Paystack transaction (server-side only)
// ---------------------------------------------------------------------------

export async function verifyPaystackPayment(
  paystackReference: string,
): Promise<PaystackVerifyResult> {
  const result = await paystackRequest<{
    status: string;
    reference: string;
    amount: number;
    currency: string;
    paid_at: string | null;
    gateway_response: string;
  }>('GET', `/transaction/verify/${encodeURIComponent(paystackReference)}`);

  if (!result.ok) {
    throw new Error(result.error);
  }

  const status = result.data.status;
  let mappedStatus: PaystackVerifyResult['status'];

  if (status === 'success') mappedStatus = 'success';
  else if (status === 'failed') mappedStatus = 'failed';
  else if (status === 'abandoned') mappedStatus = 'abandoned';
  else mappedStatus = 'pending';

  return {
    status: mappedStatus,
    reference: result.data.reference,
    amountKobos: result.data.amount,
    currency: result.data.currency,
    paidAt: result.data.paid_at,
    gatewayResponse: result.data.gateway_response,
  };
}

// ---------------------------------------------------------------------------
// Webhook signature verification
// ---------------------------------------------------------------------------

/**
 * Verify the current timestamped Paystack-Signature header or the legacy
 * x-paystack-signature header. Both signatures are checked over raw body bytes.
 */
export function verifyPaystackWebhookSignature(
  rawBody: Buffer,
  signature: string,
  format: 'current' | 'legacy' = 'legacy',
  webhookSecret: string | null = config.paystackWebhookSecret,
): boolean {
  if (format === 'current') {
    const signingSecret = webhookSecret;
    if (!signingSecret?.startsWith('whsec_')) return false;

    const fields = new Map<string, string[]>();
    for (const part of signature.split(',')) {
      const separator = part.indexOf('=');
      if (separator < 1) continue;
      const name = part.slice(0, separator).trim();
      const value = part.slice(separator + 1).trim();
      const values = fields.get(name) ?? [];
      values.push(value);
      fields.set(name, values);
    }

    const timestampText = fields.get('t')?.[0];
    if (!timestampText || !/^\d{1,12}$/.test(timestampText)) return false;
    const timestamp = Number(timestampText);
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (!Number.isSafeInteger(timestamp) || Math.abs(nowSeconds - timestamp) > 300) return false;

    const expected = crypto
      .createHmac('sha512', signingSecret)
      .update(`${timestampText}.`, 'utf8')
      .update(rawBody)
      .digest();

    for (const value of fields.get('v1') ?? []) {
      const signatureSeparator = value.indexOf(':');
      if (signatureSeparator < 1) continue;
      const candidateHex = value.slice(signatureSeparator + 1);
      if (!/^[0-9a-f]{128}$/.test(candidateHex)) continue;
      const candidate = Buffer.from(candidateHex, 'hex');
      if (candidate.length === expected.length && crypto.timingSafeEqual(expected, candidate)) return true;
    }
    return false;
  }

  const secretKey = getSecretKey();
  if (typeof secretKey !== 'string' || !isPaystackTestKey(secretKey)) return false;

  try {
    const expected = crypto
      .createHmac('sha512', secretKey)
      .update(rawBody)
      .digest();

    // Constant-time comparison to prevent timing attacks
    if (!/^[0-9a-f]{128}$/.test(signature)) return false;
    const candidate = Buffer.from(signature, 'hex');
    return candidate.length === expected.length && crypto.timingSafeEqual(expected, candidate);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Process a verified webhook event (idempotent)
// ---------------------------------------------------------------------------

/**
 * Process a verified Paystack webhook charge.success event.
 *
 * Idempotency: if the transaction is already paid, this is a no-op.
 * All database changes run in a single transaction.
 *
 * Stock decrement policy:
 *  - Stock is decremented HERE (on confirmed payment), not on order creation.
 *  - If stock has dropped below the ordered quantity, we record payment success
 *    but log a stock inconsistency warning. The order is still marked paid.
 *    This is the trade-off of not using stock reservation (Day 5 limitation).
 */
export async function processPaystackWebhook(event: PaystackWebhookEvent): Promise<void> {
  if (event.event !== 'charge.success') {
    // Only process charge.success; ignore other events
    return;
  }

  const { reference: paystackReference, amount, currency } = event.data;

  if (!paystackReference || !amount || !currency) {
    console.error('[webhook] charge.success missing required fields', { paystackReference, amount, currency });
    return;
  }

  const client = await getClient();
  try {
    await client.query('BEGIN');

    // Find the transaction using the Paystack reference
    const txnResult = await client.query<{
      id: string;
      order_id: string;
      store_id: string;
      status: string;
      amount_cents: number;
      currency: string;
      payment_token: string;
      expires_at: string | null;
      paystack_subaccount_code: string | null;
    }>(
      `SELECT id, order_id, store_id, status, amount_cents, currency, payment_token,
              expires_at, paystack_subaccount_code
       FROM transactions
       WHERE paystack_reference = $1
       FOR UPDATE`,
      [paystackReference],
    );

    if (txnResult.rows.length === 0) {
      console.error('[webhook] no transaction found for Paystack reference:', paystackReference);
      await client.query('ROLLBACK');
      return;
    }

    const txn = txnResult.rows[0]!;

    if (
      config.paystackSubaccountsRequired &&
      (!txn.paystack_subaccount_code || event.data.subaccount_code !== txn.paystack_subaccount_code)
    ) {
      console.error('[webhook] subaccount mismatch for transaction:', txn.id);
      await client.query('ROLLBACK');
      return;
    }

    // Idempotency: already processed
    if (txn.status === 'paid') {
      console.info('[webhook] duplicate event for already-paid transaction:', txn.id);
      await client.query('ROLLBACK');
      return;
    }

    // Validate amount matches exactly (prevent amount-tampering attacks)
    if (txn.amount_cents !== amount) {
      console.error('[webhook] amount mismatch for transaction:', txn.id, {
        expected: txn.amount_cents,
        received: amount,
      });
      // Do NOT mutate the transaction — a forged or replayed event with a wrong
      // amount must not permanently block the legitimate payment for this order.
      // Log for investigation and return without changing state.
      await client.query('ROLLBACK');
      return;
    }

    // Validate currency matches
    if (txn.currency.toUpperCase() !== currency.toUpperCase()) {
      console.error('[webhook] currency mismatch for transaction:', txn.id, {
        expected: txn.currency,
        received: currency,
      });
      // Same reasoning: do not mutate state on a mismatched event.
      await client.query('ROLLBACK');
      return;
    }

    const paidAt = event.data.paid_at ?? new Date().toISOString();

    // Mark transaction as paid
    await client.query(
      `UPDATE transactions
       SET status = 'paid', paid_at = $1, updated_at = NOW()
       WHERE id = $2`,
      [paidAt, txn.id],
    );

    // Mark order as confirmed
    await client.query(
      `UPDATE orders
       SET status = 'confirmed', updated_at = NOW()
       WHERE id = $1`,
      [txn.order_id],
    );

    // Decrement stock for each order item — single bulk query instead of N+1 loop.
    const orderItems = await client.query<{
      product_id: string; quantity: number;
    }>(
      'SELECT product_id, quantity FROM order_items WHERE order_id = $1',
      [txn.order_id],
    );

    if (orderItems.rows.length > 0) {
      // Collect only items with a live product reference
      const itemsWithProduct = orderItems.rows.filter((i) => i.product_id);

      if (itemsWithProduct.length > 0) {
        // Lock all affected products in a single query (sorted for consistent lock order)
        const productIds = [...new Set(itemsWithProduct.map((i) => i.product_id))].sort();
        const lockedResult = await client.query<{ id: string; stock_quantity: number }>(
          `SELECT id, stock_quantity FROM products WHERE id = ANY($1::uuid[]) FOR UPDATE`,
          [productIds],
        );

        const stockByProduct = new Map<string, number>(
          lockedResult.rows.map((r) => [r.id, r.stock_quantity]),
        );

        // Aggregate ordered quantities per product (handles duplicate items in cart)
        const deltaByProduct = new Map<string, number>();
        for (const item of itemsWithProduct) {
          deltaByProduct.set(
            item.product_id,
            (deltaByProduct.get(item.product_id) ?? 0) + item.quantity,
          );
        }

        for (const [productId, ordered] of deltaByProduct) {
          const current = stockByProduct.get(productId);
          if (current === undefined) continue; // product deleted after order was placed

          const newStock = current - ordered;
          if (newStock < 0) {
            // Stock inconsistency — payment confirmed but stock insufficient.
            // This can happen due to the no-reservation policy (documented limitation).
            // Log for manual reconciliation; clamp to 0 rather than go negative.
            console.warn('[webhook] stock inconsistency for product:', productId, {
              currentStock: current,
              orderedQuantity: ordered,
            });
          }
          await client.query(
            'UPDATE products SET stock_quantity = $1, updated_at = NOW() WHERE id = $2',
            [Math.max(0, newStock), productId],
          );
        }
      }
    }

    await client.query('COMMIT');

    console.info('[webhook] payment confirmed for transaction:', txn.id, 'order:', txn.order_id);
  } catch (err) {
    await client.query('ROLLBACK');
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[webhook] processing error:', msg);
    throw err;
  } finally {
    client.release();
  }
}

export { isConfigured as isPaystackConfigured };
