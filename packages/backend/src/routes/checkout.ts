/**
 * Checkout routes — customer-facing order creation and payment management.
 *
 * Route map:
 *  POST /api/checkout/cart                — public buyer order creation (CSRF + IP rate limit)
 *  POST /api/checkout/paystack/initialize — public buyer payment init (opaque token + CSRF + rate limit)
 *  GET  /api/checkout/status/:token       — get payment status by token (public, no auth)
 *  GET  /api/checkout/paystack/callback   — redirect from Paystack (does NOT mark paid)
 *
 *  GET  /api/storefront/:storeSlug        — get store info (public)
 *  GET  /api/storefront/:storeSlug/products — browse active products (public)
 *
 *  POST /api/webhooks/paystack            — Paystack webhook (raw body required)
 *
 * Security:
 *  - Checkout endpoints are rate limited.
 *  - Payment status is read-only and keyed by opaque token.
 *  - Webhook signature is verified before any DB write.
 *  - Paystack secret key is never returned to frontend or logged.
 *  - Browser redirect from Paystack does NOT mark payment as successful.
 */

import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import type { ApiSuccess, ApiError, CheckoutResponse, PaymentStatusResponse, PaymentOrderItem } from '@quedger/shared';
import { query, getClient } from '../db/pool.js';
import { createOrderFromCart, getStoreBySlug, CheckoutError } from '../services/orderService.js';
import {
  initializePaystackPayment,
  verifyPaystackWebhookSignature,
  processPaystackWebhook,
  isPaystackConfigured,
  isPaystackSubaccountReady,
  type PaystackWebhookEvent,
} from '../services/paystackService.js';
import { isValidAmountKobos } from '../utils/currency.js';
import { config } from '../config.js';
import { getActivePaymentEnvironment } from '../services/paymentEnvironmentService.js';

export const checkoutRouter: Router = Router();
export const storefrontRouter: Router = Router();
export const webhookRouter: Router = Router();

// ---------------------------------------------------------------------------
// Rate limits
// ---------------------------------------------------------------------------

const checkoutRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20,
  skip: () => config.env === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, code: 'RATE_LIMITED', message: 'Too many checkout requests. Please wait and try again.' },
});

const statusRateLimit = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 120,
  skip: () => config.env === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, code: 'RATE_LIMITED', message: 'Too many status requests. Please wait and try again.' },
});

// ---------------------------------------------------------------------------
// Checkout: POST /api/checkout/cart
// Public buyer checkout; CSRF and per-IP rate limits are enforced globally/here.
// ---------------------------------------------------------------------------
checkoutRouter.post(
  '/cart',
  checkoutRateLimit,
  async (req: Request, res: Response) => {
    const { idempotencyKey, storeSlug, items, customerName, customerEmail } =
      (req.body ?? {}) as Record<string, unknown>;

    if (typeof storeSlug !== 'string' || storeSlug.trim().length < 1 || storeSlug.length > 120) {
      const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'A valid storeSlug is required.' };
      return res.status(400).json(body);
    }

    // Buyer checkout is public. Resolve the target tenant from the public slug,
    // then keep all product, price, and order reads scoped to that store.
    try {
      const store = await getStoreBySlug(storeSlug);
      if (!store) {
        const body: ApiError = { ok: false, code: 'NOT_FOUND', message: 'Store not found.' };
        return res.status(404).json(body);
      }

      const result = await createOrderFromCart(store.id, storeSlug, {
        idempotencyKey: idempotencyKey as string,
        storeSlug,
        items: items as Array<{ productId: string; quantity: number }>,
        ...(customerName !== undefined ? { customerName: customerName as string } : {}),
        ...(customerEmail !== undefined ? { customerEmail: customerEmail as string } : {}),
      }, await getActivePaymentEnvironment());

      const body: ApiSuccess<CheckoutResponse> = { ok: true, data: result };
      return res.status(201).json(body);
    } catch (err) {
      if (err instanceof CheckoutError) {
        const body: ApiError = { ok: false, code: err.code, message: err.message };
        return res.status(err.statusCode).json(body);
      }
      console.error('[checkout] cart error:', err instanceof Error ? err.message : String(err));
      const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to create order.' };
      return res.status(500).json(body);
    }
  },
);

// ---------------------------------------------------------------------------
// Checkout: POST /api/checkout/paystack/initialize
// Public buyer request, protected by CSRF, an opaque payment token, and rate limiting.
// ---------------------------------------------------------------------------
checkoutRouter.post(
  '/paystack/initialize',
  checkoutRateLimit,
  async (req: Request, res: Response) => {
    const { paymentToken } = (req.body ?? {}) as Record<string, unknown>;

    if (typeof paymentToken !== 'string' || !/^[0-9a-f]{96}$/i.test(paymentToken)) {
      const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'A valid paymentToken is required.' };
      return res.status(400).json(body);
    }

    try {
      // Look up the transaction — verify it belongs to this store
      const txnResult = await query<{
        id: string;
        order_id: string;
        order_status: string;
        status: string;
        amount_cents: number;
        currency: string;
        expires_at: string | null;
        paystack_reference: string | null;
        paystack_authorization_url: string | null;
        initialized_subaccount_code: string | null;
        paystack_subaccount_code: string | null;
      }>(
        `SELECT t.id, t.order_id, o.status AS order_status, t.status,
                t.amount_cents, t.currency, t.expires_at,
                t.paystack_reference, t.paystack_authorization_url,
                t.paystack_subaccount_code AS initialized_subaccount_code,
                COALESCE(t.paystack_subaccount_code, s.paystack_subaccount_code) AS paystack_subaccount_code
         FROM transactions t
         JOIN orders o ON o.id = t.order_id
         JOIN stores s ON s.id = t.store_id
         WHERE t.payment_token = $1`,
        [paymentToken],
      );

      if (txnResult.rows.length === 0) {
        const body: ApiError = { ok: false, code: 'NOT_FOUND', message: 'Payment request not found.' };
        return res.status(404).json(body);
      }

      const txn = txnResult.rows[0]!;

      if (txn.status === 'paid') {
        const body: ApiError = { ok: false, code: 'ALREADY_PAID', message: 'This order has already been paid.' };
        return res.status(409).json(body);
      }

      if (txn.status === 'expired' || txn.status === 'cancelled') {
        const body: ApiError = { ok: false, code: 'PAYMENT_EXPIRED', message: 'This payment request has expired or been cancelled.' };
        return res.status(410).json(body);
      }

      if (txn.status !== 'awaiting_payment' || txn.order_status !== 'pending') {
        const body: ApiError = { ok: false, code: 'PAYMENT_NOT_PAYABLE', message: 'This order is not available for payment.' };
        return res.status(409).json(body);
      }

      // Check expiry
      if (txn.expires_at && new Date(txn.expires_at) < new Date()) {
        await query("UPDATE transactions SET status = 'expired', updated_at = NOW() WHERE id = $1", [txn.id]);
        const body: ApiError = { ok: false, code: 'PAYMENT_EXPIRED', message: 'This payment request has expired.' };
        return res.status(410).json(body);
      }

      if (config.paystackSubaccountsRequired) {
        if (!txn.paystack_subaccount_code) {
          const body: ApiError = { ok: false, code: 'PAYOUT_ACCOUNT_NOT_CONFIGURED', message: 'This store is not ready to accept payments.' };
          return res.status(409).json(body);
        }
        if (txn.currency !== 'NGN') {
          const body: ApiError = { ok: false, code: 'PAYOUT_CURRENCY_UNSUPPORTED', message: 'Merchant settlement is currently available for NGN payments only.' };
          return res.status(422).json(body);
        }
        if (!isPaystackConfigured()) {
          const body: ApiError = { ok: false, code: 'PAYMENT_PROVIDER_NOT_CONFIGURED', message: 'Paystack is not configured.' };
          return res.status(503).json(body);
        }
        if (!(await isPaystackSubaccountReady(txn.paystack_subaccount_code))) {
          const body: ApiError = { ok: false, code: 'PAYOUT_ACCOUNT_PENDING', message: 'This store’s payout account is awaiting Paystack verification.' };
          return res.status(409).json(body);
        }
      }

      // If already initialized, return existing auth URL
      if (txn.paystack_authorization_url && txn.paystack_reference) {
        if (
          config.paystackSubaccountsRequired &&
          txn.initialized_subaccount_code !== txn.paystack_subaccount_code
        ) {
          const body: ApiError = {
            ok: false,
            code: 'PAYOUT_ACCOUNT_CHANGED',
            message: 'This payment was initialized for a different payout account. Create a new payment request.',
          };
          return res.status(409).json(body);
        }
        const body: ApiSuccess<{ authorizationUrl: string; reference: string }> = {
          ok: true,
          data: { authorizationUrl: txn.paystack_authorization_url, reference: txn.paystack_reference },
        };
        return res.status(200).json(body);
      }

      if (!isPaystackConfigured()) {
        const body: ApiError = {
          ok: false,
          code: 'PAYMENT_PROVIDER_NOT_CONFIGURED',
          message: 'Paystack test credentials are not configured.',
        };
        return res.status(503).json(body);
      }

      if (!isValidAmountKobos(txn.amount_cents)) {
        const body: ApiError = { ok: false, code: 'INVALID_AMOUNT', message: 'Invalid payment amount.' };
        return res.status(422).json(body);
      }

      // Get customer email for Paystack (required)
      const orderResult = await query<{ customer_email: string | null }>(
        'SELECT customer_email FROM orders WHERE id = $1',
        [txn.order_id],
      );
      const customerEmail = orderResult.rows[0]?.customer_email;
      if (!customerEmail) {
        const body: ApiError = {
          ok: false,
          code: 'CUSTOMER_EMAIL_REQUIRED',
          message: 'A customer email is required to start this payment.',
        };
        return res.status(422).json(body);
      }

      const paystackResult = await initializePaystackPayment(
        paymentToken,
        txn.amount_cents,
        txn.currency,
        customerEmail,
        config.paystackCallbackUrl,
        txn.paystack_subaccount_code,
      );

      // Atomically re-verify expiry and store the Paystack reference.
      // This closes the window between the check above and the update below.
      const client = await getClient();
      let storedOk = false;
      try {
        await client.query('BEGIN');

        // Re-read the row under lock to guard against a race with expiry
        const recheckResult = await client.query<{ id: string; status: string; expires_at: string | null }>(
          `SELECT id, status, expires_at FROM transactions WHERE id = $1 FOR UPDATE`,
          [txn.id],
        );
        const recheck = recheckResult.rows[0];
        if (!recheck || recheck.status !== 'awaiting_payment') {
          await client.query('ROLLBACK');
          const body: ApiError = { ok: false, code: 'PAYMENT_NOT_PAYABLE', message: 'This payment request is no longer available.' };
          return res.status(409).json(body);
        }
        if (recheck.expires_at && new Date(recheck.expires_at) < new Date()) {
          await client.query(
            "UPDATE transactions SET status = 'expired', updated_at = NOW() WHERE id = $1",
            [txn.id],
          );
          await client.query('COMMIT');
          const body: ApiError = { ok: false, code: 'PAYMENT_EXPIRED', message: 'This payment request has expired.' };
          return res.status(410).json(body);
        }

        await client.query(
          `UPDATE transactions
           SET paystack_reference = $1, paystack_authorization_url = $2,
               paystack_subaccount_code = $4,
               status = 'awaiting_payment', updated_at = NOW()
           WHERE id = $3`,
          [paystackResult.reference, paystackResult.authorizationUrl, txn.id, txn.paystack_subaccount_code],
        );
        await client.query('COMMIT');
        storedOk = true;
      } catch (dbErr) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw dbErr;
      } finally {
        client.release();
      }

      if (!storedOk) {
        const body: ApiError = { ok: false, code: 'PAYMENT_PROVIDER_ERROR', message: 'Could not initialize payment. Please try again.' };
        return res.status(502).json(body);
      }

      const body: ApiSuccess<{ authorizationUrl: string; reference: string }> = {
        ok: true,
        data: { authorizationUrl: paystackResult.authorizationUrl, reference: paystackResult.reference },
      };
      return res.status(200).json(body);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[checkout] paystack initialize error:', msg);
      // Never include provider error details that might contain sensitive info
      const body: ApiError = { ok: false, code: 'PAYMENT_PROVIDER_ERROR', message: 'Could not initialize payment. Please try again.' };
      return res.status(502).json(body);
    }
  },
);

// ---------------------------------------------------------------------------
// Payment status: GET /api/checkout/status/:token
// Public — no authentication required; token is opaque
// ---------------------------------------------------------------------------

/**
 * Cached flag: does the orders table have an order_type column?
 * Checked once per process lifetime. Protects against the case where
 * migration 0013 hasn't run yet on the production database — the status
 * endpoint returns the payment details without order_type rather than 500.
 */
let ordersHasOrderTypeColumn: boolean | null = null;

async function checkOrderTypeColumnExists(): Promise<boolean> {
  if (ordersHasOrderTypeColumn !== null) return ordersHasOrderTypeColumn;
  try {
    const result = await query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_name = 'orders' AND column_name = 'order_type'
       ) AS exists`,
      [],
    );
    ordersHasOrderTypeColumn = result.rows[0]?.exists ?? false;
    if (!ordersHasOrderTypeColumn) {
      console.warn(
        '[checkout] orders.order_type column not found — migration 0013 has not been applied. ' +
        'Run pnpm db:migrate to apply pending migrations. ' +
        'Payment status will work but orderType and orderItems will be empty until migration runs.',
      );
    }
  } catch {
    ordersHasOrderTypeColumn = false;
  }
  return ordersHasOrderTypeColumn;
}

checkoutRouter.get('/status/:token', statusRateLimit, async (req: Request, res: Response) => {
  const { token } = req.params;

  if (typeof token !== 'string' || token.length < 16 || token.length > 200) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'Invalid payment token.' };
    return res.status(400).json(body);
  }

  try {
    const hasOrderType = await checkOrderTypeColumnExists();

    const result = await query<{
      payment_token: string;
      status: string;
      amount_cents: number;
      currency: string;
      expires_at: string | null;
      paid_at: string | null;
      paystack_authorization_url: string | null;
      order_reference: string;
      order_id: string;
      order_type: string;
      store_name: string;
      payment_env: string;
    }>(
      hasOrderType
        ? `SELECT t.payment_token, t.status, t.amount_cents, t.currency,
                  t.expires_at, t.paid_at, t.paystack_authorization_url,
                  o.reference AS order_reference, o.id AS order_id,
                  COALESCE(o.order_type, 'cart') AS order_type,
                  s.name AS store_name,
                  COALESCE(t.payment_env, 'test') AS payment_env
           FROM transactions t
           JOIN orders o ON o.id = t.order_id
           JOIN stores s ON s.id = t.store_id
           WHERE t.payment_token = $1`
        : `SELECT t.payment_token, t.status, t.amount_cents, t.currency,
                  t.expires_at, t.paid_at, t.paystack_authorization_url,
                  o.reference AS order_reference, o.id AS order_id,
                  'cart'::text AS order_type,
                  s.name AS store_name,
                  'test'::text AS payment_env
           FROM transactions t
           JOIN orders o ON o.id = t.order_id
           JOIN stores s ON s.id = t.store_id
           WHERE t.payment_token = $1`,
      [token],
    );

    if (result.rows.length === 0) {
      const body: ApiError = { ok: false, code: 'NOT_FOUND', message: 'Payment request not found.' };
      return res.status(404).json(body);
    }

    const row = result.rows[0]!;

    // Auto-expire if past expiry date and not yet terminal
    if (
      row.status === 'awaiting_payment' &&
      row.expires_at &&
      new Date(row.expires_at) < new Date()
    ) {
      await query("UPDATE transactions SET status = 'expired', updated_at = NOW() WHERE payment_token = $1", [token]);
      row.status = 'expired';
    }

    // Fetch order items for cart orders (empty array for manual orders or pre-migration)
    let orderItems: PaymentOrderItem[] = [];
    if (row.order_type === 'cart' && hasOrderType) {
      const itemsResult = await query<{
        product_id: string | null;
        product_name: string;
        quantity: number;
        unit_price_cents: number;
        total_cents: number;
        currency: string;
      }>(
        `SELECT oi.product_id, oi.product_name, oi.quantity,
                oi.unit_price_cents, oi.total_cents,
                t2.currency
         FROM order_items oi
         JOIN transactions t2 ON t2.order_id = oi.order_id
         WHERE oi.order_id = $1
         ORDER BY oi.product_name ASC`,
        [row.order_id],
      );
      orderItems = itemsResult.rows.map((r) => ({
        productId: r.product_id,
        productName: r.product_name,
        quantity: r.quantity,
        unitPriceCents: r.unit_price_cents,
        totalCents: r.total_cents,
        currency: r.currency,
      }));
    }

    const data: PaymentStatusResponse = {
      paymentToken: row.payment_token,
      status: row.status as PaymentStatusResponse['status'],
      amountCents: row.amount_cents,
      currency: row.currency,
      orderReference: row.order_reference,
      storeName: row.store_name,
      orderType: (row.order_type === 'manual' ? 'manual' : 'cart') as 'cart' | 'manual',
      expiresAt: row.expires_at,
      paidAt: row.paid_at,
      paystackAuthorizationUrl: row.paystack_authorization_url,
      orderItems,
      // isTestMode is true only when this transaction was created in test mode
      // AND the backend test payment simulator is enabled.
      // The client must only show the "Confirm Test Payment" button when this is true.
      isTestMode: row.payment_env === 'test' && config.enableTestPayment,
    };

    const body: ApiSuccess<PaymentStatusResponse> = { ok: true, data };
    return res.status(200).json(body);
  } catch (err) {
    console.error('[checkout] status error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to retrieve payment status.' };
    return res.status(500).json(body);
  }
});

// ---------------------------------------------------------------------------
// Test payment confirmation: POST /api/checkout/test-confirm
// Only available when ENABLE_TEST_PAYMENT=true (never in production).
// Simulates a Paystack webhook success event server-side.
//
// Security:
//  - Disabled by default in production (config.enableTestPayment always false there).
//  - Validates token format, payment state, expiry, and store before confirming.
//  - Uses the same atomic DB transaction as the real webhook processor.
//  - Idempotent: confirming an already-paid order returns 200 without side effects.
//  - CSRF protected (sits under /api/checkout which is behind doubleCsrfProtection).
//  - Rate-limited.
// ---------------------------------------------------------------------------
checkoutRouter.post('/test-confirm', checkoutRateLimit, async (req: Request, res: Response) => {
  // Hard gate: never allow in production, regardless of request content.
  if (!config.enableTestPayment) {
    const body: ApiError = {
      ok: false,
      code: 'NOT_AVAILABLE',
      message: 'Test payment confirmation is not available.',
    };
    return res.status(403).json(body);
  }

  const { paymentToken } = (req.body ?? {}) as Record<string, unknown>;
  if (typeof paymentToken !== 'string' || !/^[0-9a-f]{96}$/i.test(paymentToken)) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'A valid paymentToken is required.' };
    return res.status(400).json(body);
  }

  const client = await getClient();
  try {
    await client.query('BEGIN');

    // Fetch and lock the transaction row.
    const txnResult = await client.query<{
      id: string;
      order_id: string;
      store_id: string;
      status: string;
      amount_cents: number;
      currency: string;
      expires_at: string | null;
      order_status: string;
      payment_env: string;
    }>(
      `SELECT t.id, t.order_id, t.store_id, t.status, t.amount_cents,
              t.currency, t.expires_at, o.status AS order_status,
              COALESCE(t.payment_env, 'test') AS payment_env
       FROM transactions t
       JOIN orders o ON o.id = t.order_id
       WHERE t.payment_token = $1
       FOR UPDATE`,
      [paymentToken],
    );

    if (txnResult.rows.length === 0) {
      await client.query('ROLLBACK');
      const body: ApiError = { ok: false, code: 'NOT_FOUND', message: 'Payment request not found.' };
      return res.status(404).json(body);
    }

    const txn = txnResult.rows[0]!;

    // Idempotent: already paid
    if (txn.status === 'paid') {
      await client.query('ROLLBACK');
      const body: ApiSuccess<{ confirmed: boolean }> = { ok: true, data: { confirmed: true } };
      return res.status(200).json(body);
    }

    // Reject if the transaction was created in live mode
    if (txn.payment_env === 'live') {
      await client.query('ROLLBACK');
      const body: ApiError = {
        ok: false,
        code: 'NOT_AVAILABLE',
        message: 'Test payment confirmation is not available for live-mode transactions.',
      };
      return res.status(403).json(body);
    }

    // Reject terminal states other than paid
    if (['expired', 'cancelled', 'failed'].includes(txn.status)) {
      await client.query('ROLLBACK');
      const body: ApiError = {
        ok: false,
        code: 'PAYMENT_NOT_PAYABLE',
        message: `This payment is ${txn.status} and cannot be confirmed.`,
      };
      return res.status(409).json(body);
    }

    // Enforce expiry
    if (txn.expires_at && new Date(txn.expires_at) < new Date()) {
      await client.query(
        "UPDATE transactions SET status = 'expired', updated_at = NOW() WHERE id = $1",
        [txn.id],
      );
      await client.query('COMMIT');
      const body: ApiError = {
        ok: false,
        code: 'PAYMENT_EXPIRED',
        message: 'This payment request has expired.',
      };
      return res.status(410).json(body);
    }

    const paidAt = new Date().toISOString();

    // Mark transaction paid
    await client.query(
      `UPDATE transactions SET status = 'paid', paid_at = $1, updated_at = NOW() WHERE id = $2`,
      [paidAt, txn.id],
    );

    // Mark order confirmed
    await client.query(
      `UPDATE orders SET status = 'confirmed', updated_at = NOW() WHERE id = $1`,
      [txn.order_id],
    );

    // Decrement inventory — same logic as the real webhook handler.
    const orderItems = await client.query<{ product_id: string | null; quantity: number }>(
      'SELECT product_id, quantity FROM order_items WHERE order_id = $1',
      [txn.order_id],
    );

    const itemsWithProduct = orderItems.rows.filter((i) => i.product_id !== null);
    if (itemsWithProduct.length > 0) {
      const productIds = [...new Set(itemsWithProduct.map((i) => i.product_id!))].sort();
      const lockedResult = await client.query<{ id: string; stock_quantity: number }>(
        `SELECT id, stock_quantity FROM products WHERE id = ANY($1::uuid[]) FOR UPDATE`,
        [productIds],
      );
      const stockByProduct = new Map(lockedResult.rows.map((r) => [r.id, r.stock_quantity]));
      const deltaByProduct = new Map<string, number>();
      for (const item of itemsWithProduct) {
        deltaByProduct.set(item.product_id!, (deltaByProduct.get(item.product_id!) ?? 0) + item.quantity);
      }
      for (const [productId, ordered] of deltaByProduct) {
        const current = stockByProduct.get(productId);
        if (current === undefined) continue;
        const newStock = current - ordered;
        if (newStock < 0) {
          console.warn('[test-confirm] stock inconsistency:', productId, { current, ordered });
        }
        await client.query(
          'UPDATE products SET stock_quantity = $1, updated_at = NOW() WHERE id = $2',
          [Math.max(0, newStock), productId],
        );
      }
    }

    await client.query('COMMIT');
    console.info('[test-confirm] simulated payment confirmed for transaction:', txn.id);

    const body: ApiSuccess<{ confirmed: boolean; paidAt: string }> = {
      ok: true,
      data: { confirmed: true, paidAt },
    };
    return res.status(200).json(body);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error('[test-confirm] error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to confirm test payment.' };
    return res.status(500).json(body);
  } finally {
    client.release();
  }
});

// ---------------------------------------------------------------------------
// Paystack callback redirect: GET /api/checkout/paystack/callback
// This is where Paystack redirects the browser after payment attempt.
// Does NOT mark payment as paid — only the webhook does that.
// ---------------------------------------------------------------------------
checkoutRouter.get('/paystack/callback', (req: Request, res: Response) => {
  const { reference, trxref } = req.query;
  const ref = reference ?? trxref;

  // Redirect to the payment status page in the frontend.
  // The frontend will poll the status endpoint to get authoritative status.
  // We do NOT trust this redirect as proof of payment.
  if (ref && typeof ref === 'string') {
    // Look up the payment token for this Paystack reference
    query<{ payment_token: string }>(
      'SELECT payment_token FROM transactions WHERE paystack_reference = $1',
      [ref],
    )
      .then((result) => {
        if (result.rows[0]) {
          const frontendUrl = config.corsOrigin.split(',')[0]!.trim();
          return res.redirect(302, `${frontendUrl}/payment/${result.rows[0].payment_token}`);
        }
        const frontendUrl = config.corsOrigin.split(',')[0]!.trim();
        return res.redirect(302, `${frontendUrl}/`);
      })
      .catch(() => {
        const frontendUrl = config.corsOrigin.split(',')[0]!.trim();
        return res.redirect(302, `${frontendUrl}/`);
      });
  } else {
    const frontendUrl = config.corsOrigin.split(',')[0]!.trim();
    return res.redirect(302, `${frontendUrl}/`);
  }
});

// ---------------------------------------------------------------------------
// Storefront: GET /api/storefront/:storeSlug
// Public — returns store info
// ---------------------------------------------------------------------------
storefrontRouter.get('/:storeSlug', async (req: Request, res: Response) => {
  const { storeSlug } = req.params;

  if (typeof storeSlug !== 'string' || storeSlug.length < 1 || storeSlug.length > 120) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'Invalid store slug.' };
    return res.status(400).json(body);
  }

  try {
    const store = await getStoreBySlug(storeSlug);
    if (!store) {
      const body: ApiError = { ok: false, code: 'NOT_FOUND', message: 'Store not found.' };
      return res.status(404).json(body);
    }

    // Return only public fields — do not expose internal DB ID
    const publicStore = {
      name: store.name,
      slug: store.slug,
      description: store.description,
      defaultCurrency: store.defaultCurrency,
      contactEmail: store.contactEmail,
    };

    const body: ApiSuccess<typeof publicStore> = { ok: true, data: publicStore };
    return res.status(200).json(body);
  } catch (err) {
    console.error('[storefront] get error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to load store.' };
    return res.status(500).json(body);
  }
});

// ---------------------------------------------------------------------------
// Storefront: GET /api/storefront/:storeSlug/products
// Public — lists active products only, paginated
// ---------------------------------------------------------------------------
storefrontRouter.get('/:storeSlug/products', async (req: Request, res: Response) => {
  const { storeSlug } = req.params;

  if (typeof storeSlug !== 'string' || storeSlug.length < 1 || storeSlug.length > 120) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'Invalid store slug.' };
    return res.status(400).json(body);
  }

  const pageRaw = parseInt(String(req.query['page'] ?? '1'), 10);
  const pageSizeRaw = parseInt(String(req.query['pageSize'] ?? '20'), 10);
  const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? pageRaw : 1;
  const pageSize = Number.isFinite(pageSizeRaw) && pageSizeRaw >= 1 ? Math.min(pageSizeRaw, 50) : 20;
  const offset = (page - 1) * pageSize;
  const rawSearch = req.query['search'];
  const search = typeof rawSearch === 'string' && rawSearch.trim().length > 0 && rawSearch.trim().length <= 200
    ? rawSearch.trim()
    : null;

  try {
    const store = await getStoreBySlug(storeSlug);
    if (!store) {
      const body: ApiError = { ok: false, code: 'NOT_FOUND', message: 'Store not found.' };
      return res.status(404).json(body);
    }

    const countResult = search
      ? await query<{ total: string }>(
          `SELECT COUNT(*) AS total FROM products
           WHERE store_id = $1 AND status = 'active'
             AND (name ILIKE $2 OR description ILIKE $2)`,
          [store.id, `%${search}%`],
        )
      : await query<{ total: string }>(
          "SELECT COUNT(*) AS total FROM products WHERE store_id = $1 AND status = 'active'",
          [store.id],
        );
    const total = parseInt(countResult.rows[0]?.total ?? '0', 10);

    const productsResult = search
      ? await query<{
          id: string; name: string; description: string; updated_at: string;
          price_cents: number; currency: string; image_url: string | null; stock_quantity: number;
        }>(
          `SELECT id, name, description, price_cents, currency, image_url, stock_quantity, updated_at
           FROM products
           WHERE store_id = $1 AND status = 'active'
             AND (name ILIKE $2 OR description ILIKE $2)
           ORDER BY name ASC
           LIMIT $3 OFFSET $4`,
          [store.id, `%${search}%`, pageSize, offset],
        )
      : await query<{
          id: string; name: string; description: string; updated_at: string;
          price_cents: number; currency: string; image_url: string | null; stock_quantity: number;
        }>(
          `SELECT id, name, description, price_cents, currency, image_url, stock_quantity, updated_at
           FROM products
           WHERE store_id = $1 AND status = 'active'
           ORDER BY name ASC
           LIMIT $2 OFFSET $3`,
          [store.id, pageSize, offset],
        );

    const products = productsResult.rows.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      priceCents: p.price_cents,
      currency: p.currency,
      imageUrl: p.image_url,
      stockQuantity: p.stock_quantity,
      updatedAt: p.updated_at,
      available: p.stock_quantity > 0,
    }));

    // Strip internal ID — public buyers do not need the store's DB primary key.
    const publicStore = {
      name: store.name,
      slug: store.slug,
      description: store.description,
      defaultCurrency: store.defaultCurrency,
      contactEmail: store.contactEmail,
    };

    const body: ApiSuccess<{
      store: typeof publicStore;
      products: typeof products;
      meta: { page: number; pageSize: number; total: number; totalPages: number };
    }> = {
      ok: true,
      data: {
        store: publicStore,
        products,
        meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
      },
    };
    return res.status(200).json(body);
  } catch (err) {
    console.error('[storefront] products error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to load products.' };
    return res.status(500).json(body);
  }
});

// ---------------------------------------------------------------------------
// Webhook: POST /api/webhooks/paystack
// Raw body must be available for HMAC verification.
// This endpoint does NOT use CSRF protection (external provider).
// ---------------------------------------------------------------------------
webhookRouter.post('/paystack', async (req: Request, res: Response) => {
  const currentSignature = req.headers['paystack-signature'];
  const legacySignature = req.headers['x-paystack-signature'];
  const signature = currentSignature ?? legacySignature;
  const signatureFormat = currentSignature !== undefined ? 'current' : 'legacy';

  if (typeof signature !== 'string' || signature.length === 0) {
    console.warn('[webhook] missing Paystack signature header');
    return res.status(401).json({ ok: false });
  }

  // req.body should be the raw Buffer (app.ts must use express.raw for this route)
  const rawBody: Buffer = req.body;

  if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
    console.warn('[webhook] empty or non-buffer body');
    return res.status(400).json({ ok: false });
  }

  // Verify signature
  const isValid = verifyPaystackWebhookSignature(rawBody, signature, signatureFormat);
  if (!isValid) {
    console.warn('[webhook] invalid Paystack signature — request rejected');
    return res.status(401).json({ ok: false });
  }

  let event: PaystackWebhookEvent;
  try {
    event = JSON.parse(rawBody.toString('utf8')) as PaystackWebhookEvent;
  } catch {
    console.warn('[webhook] could not parse webhook body');
    return res.status(400).json({ ok: false });
  }

  try {
    await processPaystackWebhook(event);
    // Processing is a short, bounded database transaction. Acknowledge only
    // after commit so transient database failures can be retried by Paystack.
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('[webhook] processing error:', err instanceof Error ? err.message : String(err));
    return res.status(500).json({ ok: false });
  }
});

// ---------------------------------------------------------------------------
// Public payment environment: GET /api/checkout/environment
// Returns the active payment environment only — no credentials or admin detail.
// Used by public-facing checkout pages (QR landing, payment page) to show
// the correct TEST/LIVE indicator before the first payment status call.
// ---------------------------------------------------------------------------
checkoutRouter.get('/environment', async (_req: Request, res: Response) => {
  try {
    const environment = await getActivePaymentEnvironment();
    const body: ApiSuccess<{ environment: typeof environment; isTest: boolean }> = {
      ok: true,
      data: {
        environment,
        isTest: environment === 'test',
      },
    };
    return res.status(200).json(body);
  } catch (err) {
    console.error('[checkout] environment error:', err instanceof Error ? err.message : String(err));
    // Fail safe: return test mode if the DB isn't reachable
    const body: ApiSuccess<{ environment: 'test'; isTest: boolean }> = {
      ok: true,
      data: { environment: 'test', isTest: true },
    };
    return res.status(200).json(body);
  }
});
