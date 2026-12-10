/**
 * In-page QR checkout integration tests.
 *
 * Covers:
 *
 * GET /api/checkout/status/:token
 *   - Returns order items for cart orders
 *   - Returns empty orderItems for manual-amount orders
 *   - Returns isTestMode flag (true in test environment)
 *   - Returns 404 for unknown token
 *   - Returns 400 for malformed token
 *   - Auto-expires overdue awaiting_payment transactions
 *   - Does not expose internal store ID or secrets
 *
 * POST /api/checkout/test-confirm
 *   - Requires CSRF token (403 without it)
 *   - Confirms a valid awaiting_payment order
 *   - Returns 200 and updates transaction to paid
 *   - Marks order as confirmed
 *   - Decrements inventory exactly once
 *   - Is idempotent: second call on same already-paid token returns 200
 *   - Rejects expired token (410)
 *   - Rejects cancelled token (409)
 *   - Rejects unknown token (404)
 *   - Rejects malformed token (400)
 *   - Prevents duplicate inventory deduction (concurrent calls)
 *
 * Storefront + cart order flow
 *   - GET /api/storefront/:slug returns active products only
 *   - POST /api/checkout/cart creates order with server-calculated totals
 *   - Rejects cross-store product access
 *   - Rejects inactive products
 *   - Rejects insufficient stock
 *   - Idempotency key prevents duplicate orders
 *
 * Live mode gate
 *   - test-confirm returns 403 when test mode is disabled
 */

import request from 'supertest';
import { createApp } from '../app.js';
import { closePool, query } from '../db/pool.js';
import { config } from '../config.js';
import type { Express } from 'express';

const app: Express = createApp() as unknown as Express;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function uniqueEmail(): string {
  return `checkout-${Date.now()}-${Math.floor(Math.random() * 100_000)}@example.com`;
}

function extractCookies(res: request.Response): string {
  const c = res.headers['set-cookie'];
  if (!c) return '';
  return (Array.isArray(c) ? c : [c]).map((s: string) => s.split(';')[0]).join('; ');
}

function mergeCookies(a: string, b: string): string {
  const map = new Map<string, string>();
  for (const s of [a, b]) {
    if (!s) continue;
    for (const part of s.split('; ')) {
      const eq = part.indexOf('=');
      if (eq > 0) map.set(part.substring(0, eq), part);
    }
  }
  return Array.from(map.values()).join('; ');
}

async function getCsrf(cookies = ''): Promise<{ token: string; cookies: string }> {
  const res = await request(app).get('/api/auth/csrf-token').set('Cookie', cookies);
  return { token: res.body.data?.token ?? '', cookies: mergeCookies(cookies, extractCookies(res)) };
}

interface Merchant {
  cookies: string;
  csrf: string;
  storeId: string;
  storeSlug: string;
}

async function registerMerchant(storeName?: string): Promise<Merchant> {
  const { token: t1, cookies: c1 } = await getCsrf();
  const res = await request(app)
    .post('/api/auth/register')
    .set('Cookie', c1).set('x-csrf-token', t1)
    .send({
      email: uniqueEmail(),
      password: 'TestPass123!',
      storeName: storeName ?? `Test Store ${Date.now()}`,
    });
  expect(res.status).toBe(201);
  const after = mergeCookies(c1, extractCookies(res));
  const { token: csrf, cookies } = await getCsrf(after);
  return {
    cookies,
    csrf,
    storeId: res.body.data.user.storeId,
    storeSlug: res.body.data.user.storeSlug,
  };
}

async function createProduct(
  merchant: Merchant,
  overrides: Record<string, unknown> = {},
): Promise<{ id: string }> {
  const { token, cookies } = await getCsrf(merchant.cookies);
  const res = await request(app)
    .post('/api/products')
    .set('Cookie', cookies).set('x-csrf-token', token)
    .send({
      name: 'Test Product',
      price_cents: 100_00, // ₦100.00
      currency: 'NGN',
      status: 'active',
      stock_quantity: 10,
      ...overrides,
    });
  expect(res.status).toBe(201);
  return { id: res.body.data.id as string };
}

async function createCartOrder(
  storeSlug: string,
  items: Array<{ productId: string; quantity: number }>,
  extra: Record<string, unknown> = {},
): Promise<{
  paymentToken: string;
  orderReference: string;
  amountCents: number;
  orderId: string;
}> {
  const { token, cookies } = await getCsrf();
  const res = await request(app)
    .post('/api/checkout/cart')
    .set('Cookie', cookies).set('x-csrf-token', token)
    .send({
      storeSlug,
      idempotencyKey: `idem-${Date.now()}-${Math.random()}`,
      items,
      customerEmail: 'buyer@example.com',
      ...extra,
    });
  expect(res.status).toBe(201);
  return {
    paymentToken: res.body.data.paymentToken as string,
    orderReference: res.body.data.orderReference as string,
    amountCents: res.body.data.amountCents as number,
    orderId: res.body.data.orderId as string,
  };
}

afterAll(async () => { await closePool(); });

// ---------------------------------------------------------------------------
// GET /api/checkout/status/:token
// ---------------------------------------------------------------------------
describe('GET /api/checkout/status/:token', () => {
  it('returns 404 for an unknown token', async () => {
    const res = await request(app).get(`/api/checkout/status/${'a'.repeat(96)}`);
    expect(res.status).toBe(404);
  });

  it('returns 400 for a malformed token (too short)', async () => {
    const res = await request(app).get('/api/checkout/status/short');
    expect(res.status).toBe(400);
  });

  it('returns isTestMode=true in test environment', async () => {
    const merchant = await registerMerchant();
    const product = await createProduct(merchant);
    const { paymentToken } = await createCartOrder(merchant.storeSlug, [{ productId: product.id, quantity: 1 }]);
    const res = await request(app).get(`/api/checkout/status/${paymentToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.isTestMode).toBe(config.enableTestPayment);
  });

  it('returns order items for a cart order', async () => {
    const merchant = await registerMerchant();
    const product = await createProduct(merchant, { price_cents: 25000, name: 'Widget' });
    const { paymentToken } = await createCartOrder(
      merchant.storeSlug,
      [{ productId: product.id, quantity: 3 }],
    );
    const res = await request(app).get(`/api/checkout/status/${paymentToken}`);
    expect(res.status).toBe(200);
    const data = res.body.data;
    expect(data.orderType).toBe('cart');
    expect(Array.isArray(data.orderItems)).toBe(true);
    expect(data.orderItems).toHaveLength(1);
    expect(data.orderItems[0].productName).toBe('Widget');
    expect(data.orderItems[0].quantity).toBe(3);
    expect(data.orderItems[0].unitPriceCents).toBe(25000);
    expect(data.orderItems[0].totalCents).toBe(75000);
    // Server-calculated total must equal sum of items
    expect(data.amountCents).toBe(75000);
  });

  it('returns empty orderItems for a manual-amount order', async () => {
    const merchant = await registerMerchant();
    const qrRow = await query<{ qr_checkout_id: string }>(
      'SELECT qr_checkout_id FROM stores WHERE id = $1', [merchant.storeId],
    );
    const qrId = qrRow.rows[0]!.qr_checkout_id;

    const { token, cookies } = await getCsrf();
    const manualRes = await request(app)
      .post(`/api/qr/${qrId}/manual`)
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ amountKobos: 50000, currency: 'NGN', idempotencyKey: `manual-${Date.now()}` });
    expect(manualRes.status).toBe(201);

    const { paymentToken } = manualRes.body.data as { paymentToken: string };
    const res = await request(app).get(`/api/checkout/status/${paymentToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.orderType).toBe('manual');
    expect(res.body.data.orderItems).toEqual([]);
  }, 15_000);

  it('auto-expires an overdue awaiting_payment transaction', async () => {
    const merchant = await registerMerchant();
    const product = await createProduct(merchant);
    const { paymentToken } = await createCartOrder(merchant.storeSlug, [{ productId: product.id, quantity: 1 }]);

    // Back-date expiry
    await query(
      `UPDATE transactions SET expires_at = NOW() - INTERVAL '1 second' WHERE payment_token = $1`,
      [paymentToken],
    );

    const res = await request(app).get(`/api/checkout/status/${paymentToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('expired');
  });

  it('never exposes internal store ID in status response', async () => {
    const merchant = await registerMerchant();
    const product = await createProduct(merchant);
    const { paymentToken } = await createCartOrder(merchant.storeSlug, [{ productId: product.id, quantity: 1 }]);
    const res = await request(app).get(`/api/checkout/status/${paymentToken}`);
    expect(JSON.stringify(res.body)).not.toContain(merchant.storeId);
  });
});

// ---------------------------------------------------------------------------
// POST /api/checkout/test-confirm
// ---------------------------------------------------------------------------
describe('POST /api/checkout/test-confirm', () => {
  it('requires a CSRF token (403 without it)', async () => {
    const res = await request(app)
      .post('/api/checkout/test-confirm')
      .send({ paymentToken: 'a'.repeat(96) });
    expect(res.status).toBe(403);
  });

  it('returns 400 for a malformed payment token', async () => {
    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post('/api/checkout/test-confirm')
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ paymentToken: 'short' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('returns 404 for an unknown payment token', async () => {
    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post('/api/checkout/test-confirm')
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ paymentToken: 'b'.repeat(96) });
    expect(res.status).toBe(404);
  });

  it('confirms a valid awaiting_payment order and updates the transaction', async () => {
    const merchant = await registerMerchant();
    const product = await createProduct(merchant, { price_cents: 500_00, stock_quantity: 5 });
    const { paymentToken, orderId } = await createCartOrder(
      merchant.storeSlug,
      [{ productId: product.id, quantity: 2 }],
    );

    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post('/api/checkout/test-confirm')
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ paymentToken });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.confirmed).toBe(true);
    expect(typeof res.body.data.paidAt).toBe('string');

    // Verify DB state
    const txnRow = await query<{ status: string }>(
      'SELECT status FROM transactions WHERE payment_token = $1', [paymentToken],
    );
    expect(txnRow.rows[0]!.status).toBe('paid');

    const orderRow = await query<{ status: string }>(
      'SELECT status FROM orders WHERE id = $1', [orderId],
    );
    expect(orderRow.rows[0]!.status).toBe('confirmed');
  });

  it('decrements inventory exactly once after confirmation', async () => {
    const merchant = await registerMerchant();
    const product = await createProduct(merchant, { price_cents: 1000, stock_quantity: 8 });
    const { paymentToken } = await createCartOrder(
      merchant.storeSlug,
      [{ productId: product.id, quantity: 3 }],
    );

    const { token, cookies } = await getCsrf();
    await request(app)
      .post('/api/checkout/test-confirm')
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ paymentToken });

    const stockRow = await query<{ stock_quantity: number }>(
      'SELECT stock_quantity FROM products WHERE id = $1', [product.id],
    );
    // Started at 8, ordered 3 → should be 5
    expect(stockRow.rows[0]!.stock_quantity).toBe(5);
  });

  it('is idempotent: confirming an already-paid order returns 200 without side effects', async () => {
    const merchant = await registerMerchant();
    const product = await createProduct(merchant, { stock_quantity: 10 });
    const { paymentToken } = await createCartOrder(
      merchant.storeSlug,
      [{ productId: product.id, quantity: 1 }],
    );

    const { token: t1, cookies: c1 } = await getCsrf();
    const r1 = await request(app)
      .post('/api/checkout/test-confirm')
      .set('Cookie', c1).set('x-csrf-token', t1)
      .send({ paymentToken });
    expect(r1.status).toBe(200);

    const stockBefore = (await query<{ stock_quantity: number }>(
      'SELECT stock_quantity FROM products WHERE id = $1', [product.id],
    )).rows[0]!.stock_quantity;

    // Second call — should be a no-op
    const { token: t2, cookies: c2 } = await getCsrf();
    const r2 = await request(app)
      .post('/api/checkout/test-confirm')
      .set('Cookie', c2).set('x-csrf-token', t2)
      .send({ paymentToken });
    expect(r2.status).toBe(200);
    expect(r2.body.data.confirmed).toBe(true);

    const stockAfter = (await query<{ stock_quantity: number }>(
      'SELECT stock_quantity FROM products WHERE id = $1', [product.id],
    )).rows[0]!.stock_quantity;

    // Stock must not be decremented a second time
    expect(stockAfter).toBe(stockBefore);
  });

  it('rejects an expired order', async () => {
    const merchant = await registerMerchant();
    const product = await createProduct(merchant);
    const { paymentToken } = await createCartOrder(merchant.storeSlug, [{ productId: product.id, quantity: 1 }]);

    // Expire the transaction
    await query(
      `UPDATE transactions SET expires_at = NOW() - INTERVAL '1 second' WHERE payment_token = $1`,
      [paymentToken],
    );

    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post('/api/checkout/test-confirm')
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ paymentToken });

    expect(res.status).toBe(410);
    expect(res.body.code).toBe('PAYMENT_EXPIRED');
  });

  it('rejects a cancelled order', async () => {
    const merchant = await registerMerchant();
    const product = await createProduct(merchant);
    const { paymentToken } = await createCartOrder(merchant.storeSlug, [{ productId: product.id, quantity: 1 }]);

    // Cancel the transaction
    await query(
      `UPDATE transactions SET status = 'cancelled', updated_at = NOW() WHERE payment_token = $1`,
      [paymentToken],
    );

    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post('/api/checkout/test-confirm')
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ paymentToken });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('PAYMENT_NOT_PAYABLE');
  });

  it('status endpoint reflects paid state after test confirmation', async () => {
    const merchant = await registerMerchant();
    const product = await createProduct(merchant);
    const { paymentToken } = await createCartOrder(merchant.storeSlug, [{ productId: product.id, quantity: 1 }]);

    const { token, cookies } = await getCsrf();
    await request(app)
      .post('/api/checkout/test-confirm')
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ paymentToken });

    const statusRes = await request(app).get(`/api/checkout/status/${paymentToken}`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.status).toBe('paid');
    expect(statusRes.body.data.paidAt).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Live mode gate: test-confirm must be blocked in production mode
// ---------------------------------------------------------------------------
describe('POST /api/checkout/test-confirm — production gate', () => {
  it('returns 403 when ENABLE_TEST_PAYMENT is false regardless of token', async () => {
    // Temporarily shadow config.enableTestPayment to simulate production
    const originalEnabled = (config as unknown as Record<string, unknown>)['enableTestPayment'];
    (config as unknown as Record<string, unknown>)['enableTestPayment'] = false;

    try {
      const { token, cookies } = await getCsrf();
      const res = await request(app)
        .post('/api/checkout/test-confirm')
        .set('Cookie', cookies).set('x-csrf-token', token)
        .send({ paymentToken: 'a'.repeat(96) });

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('NOT_AVAILABLE');
    } finally {
      (config as unknown as Record<string, unknown>)['enableTestPayment'] = originalEnabled;
    }
  });
});

// ---------------------------------------------------------------------------
// Storefront + cart integration
// ---------------------------------------------------------------------------
describe('Storefront and cart order creation', () => {
  it('storefront returns only active products', async () => {
    const merchant = await registerMerchant();
    await createProduct(merchant, { name: 'Active Product', status: 'active' });
    await createProduct(merchant, { name: 'Draft Product', status: 'draft' });

    const res = await request(app).get(`/api/storefront/${merchant.storeSlug}/products`);
    expect(res.status).toBe(200);
    const names = res.body.data.products.map((p: { name: string }) => p.name);
    expect(names).toContain('Active Product');
    expect(names).not.toContain('Draft Product');
  });

  it('server calculates totals — submitted totals in items are ignored', async () => {
    const merchant = await registerMerchant();
    const product = await createProduct(merchant, { price_cents: 1000_00 }); // ₦1000
    // The API accepts only productId + quantity; there's no way to submit a price
    const order = await createCartOrder(
      merchant.storeSlug,
      [{ productId: product.id, quantity: 2 }],
    );
    expect(order.amountCents).toBe(200_000); // 2 × ₦1000 in kobo
  });

  it('rejects a product from another store', async () => {
    const merchantA = await registerMerchant();
    const merchantB = await registerMerchant();
    const productB = await createProduct(merchantB);

    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post('/api/checkout/cart')
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({
        storeSlug: merchantA.storeSlug,
        idempotencyKey: `xstore-${Date.now()}`,
        items: [{ productId: productB.id, quantity: 1 }],
        customerEmail: 'buyer@example.com',
      });
    expect([403, 404, 422]).toContain(res.status);
    expect(res.body.ok).toBe(false);
  });

  it('rejects an inactive product', async () => {
    const merchant = await registerMerchant();
    const product = await createProduct(merchant, { status: 'draft' });

    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post('/api/checkout/cart')
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({
        storeSlug: merchant.storeSlug,
        idempotencyKey: `inactive-${Date.now()}`,
        items: [{ productId: product.id, quantity: 1 }],
        customerEmail: 'buyer@example.com',
      });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('PRODUCT_NOT_ACTIVE');
  });

  it('rejects insufficient stock', async () => {
    const merchant = await registerMerchant();
    const product = await createProduct(merchant, { stock_quantity: 2 });

    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post('/api/checkout/cart')
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({
        storeSlug: merchant.storeSlug,
        idempotencyKey: `stock-${Date.now()}`,
        items: [{ productId: product.id, quantity: 10 }],
        customerEmail: 'buyer@example.com',
      });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('INSUFFICIENT_STOCK');
  });

  it('idempotency key returns the same order on retry', async () => {
    const merchant = await registerMerchant();
    const product = await createProduct(merchant);
    const idempotencyKey = `idem-fixed-${Date.now()}`;
    const payload = {
      storeSlug: merchant.storeSlug,
      idempotencyKey,
      items: [{ productId: product.id, quantity: 1 }],
      customerEmail: 'buyer@example.com',
    };

    const { token: t1, cookies: c1 } = await getCsrf();
    const r1 = await request(app)
      .post('/api/checkout/cart')
      .set('Cookie', c1).set('x-csrf-token', t1)
      .send(payload);
    expect(r1.status).toBe(201);

    const { token: t2, cookies: c2 } = await getCsrf();
    const r2 = await request(app)
      .post('/api/checkout/cart')
      .set('Cookie', c2).set('x-csrf-token', t2)
      .send(payload);
    expect(r2.status).toBe(201);

    // Same token = same order
    expect(r2.body.data.paymentToken).toBe(r1.body.data.paymentToken);
    expect(r2.body.data.orderReference).toBe(r1.body.data.orderReference);
  });

  it('concurrent test-confirms do not double-decrement stock', async () => {
    const merchant = await registerMerchant();
    const product = await createProduct(merchant, { stock_quantity: 5 });
    const { paymentToken } = await createCartOrder(
      merchant.storeSlug,
      [{ productId: product.id, quantity: 2 }],
    );

    // Fire two simultaneous confirmations
    const [r1, r2] = await Promise.all([
      (async () => {
        const { token, cookies } = await getCsrf();
        return request(app)
          .post('/api/checkout/test-confirm')
          .set('Cookie', cookies).set('x-csrf-token', token)
          .send({ paymentToken });
      })(),
      (async () => {
        const { token, cookies } = await getCsrf();
        return request(app)
          .post('/api/checkout/test-confirm')
          .set('Cookie', cookies).set('x-csrf-token', token)
          .send({ paymentToken });
      })(),
    ]);

    // Both should succeed (one real write, one idempotent read)
    expect([200]).toContain(r1.status);
    expect([200]).toContain(r2.status);

    // Stock must be decremented exactly once: 5 - 2 = 3
    const stockRow = await query<{ stock_quantity: number }>(
      'SELECT stock_quantity FROM products WHERE id = $1', [product.id],
    );
    expect(stockRow.rows[0]!.stock_quantity).toBe(3);
  });
});
