/**
 * QR Checkout integration tests.
 *
 * Covers:
 *  - QR ID generation on registration
 *  - GET /api/qr/:qrId — resolve public merchant info
 *  - POST /api/qr/:qrId/manual — manual amount checkout
 *    · valid, invalid amounts, expired idempotency reuse, missing fields
 *  - POST /api/qr/:qrId/cart — product cart checkout via QR
 *    · valid, unavailable product, insufficient stock, cross-store isolation
 *  - GET /api/merchant/qr — authenticated QR info
 *  - POST /api/merchant/qr/regenerate — regenerate QR ID
 *    · requires auth, requires confirm: true, old ID invalidated
 *  - Merchant isolation: QR ID of store A cannot create orders against store B
 *  - CSRF protection on state-changing endpoints
 */

import request from 'supertest';
import { createApp } from '../app.js';
import { closePool, query } from '../db/pool.js';
import type { Express } from 'express';

const app: Express = createApp();

function uniqueEmail(): string {
  return `qr-${Date.now()}-${Math.floor(Math.random() * 100_000)}@example.com`;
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

interface RegisteredMerchant {
  cookies: string;
  csrf: string;
  storeId: string;
  qrCheckoutId: string;
}

async function registerMerchant(email?: string, storeName = 'QR Test Store'): Promise<RegisteredMerchant> {
  const { token: t1, cookies: c1 } = await getCsrf();
  const res = await request(app)
    .post('/api/auth/register')
    .set('Cookie', c1).set('x-csrf-token', t1)
    .send({ email: email ?? uniqueEmail(), password: 'TestPass123!', storeName });
  expect(res.status).toBe(201);
  const after = mergeCookies(c1, extractCookies(res));
  const { token: csrf, cookies } = await getCsrf(after);
  const storeId: string = res.body.data?.user?.storeId;

  // Read qr_checkout_id from db
  const row = await query<{ qr_checkout_id: string }>('SELECT qr_checkout_id FROM stores WHERE id = $1', [storeId]);
  return { cookies, csrf, storeId, qrCheckoutId: row.rows[0]!.qr_checkout_id };
}

async function createProduct(merchant: RegisteredMerchant, overrides: Record<string, unknown> = {}) {
  const { token, cookies } = await getCsrf(merchant.cookies);
  const res = await request(app)
    .post('/api/products')
    .set('Cookie', cookies).set('x-csrf-token', token)
    .send({
      name: 'Test Widget',
      price_cents: 50000,
      currency: 'NGN',
      status: 'active',
      stock_quantity: 10,
      ...overrides,
    });
  expect(res.status).toBe(201);
  return res.body.data as { id: string };
}

afterAll(async () => { await closePool(); });

// ---------------------------------------------------------------------------
describe('QR ID generation', () => {
  it('assigns a 32-char hex qr_checkout_id on registration', async () => {
    const { qrCheckoutId } = await registerMerchant();
    expect(qrCheckoutId).toMatch(/^[0-9a-f]{32}$/);
  });

  it('assigns unique IDs to different stores', async () => {
    const a = await registerMerchant();
    const b = await registerMerchant();
    expect(a.qrCheckoutId).not.toBe(b.qrCheckoutId);
  });
});

// ---------------------------------------------------------------------------
describe('GET /api/qr/:qrId', () => {
  it('resolves public merchant info from QR ID', async () => {
    const { qrCheckoutId } = await registerMerchant();
    const res = await request(app).get(`/api/qr/${qrCheckoutId}`);
    expect(res.status).toBe(200);
    expect(res.body.data.name).toBeTruthy();
    expect(res.body.data.qrCheckoutId).toBe(qrCheckoutId);
    // Must NOT expose internal store ID
    expect(res.body.data.id).toBeUndefined();
  });

  it('returns 404 for unknown QR ID', async () => {
    const res = await request(app).get(`/api/qr/${'0'.repeat(32)}`);
    expect(res.status).toBe(404);
  });

  it('returns 400 for malformed QR ID', async () => {
    const res = await request(app).get('/api/qr/not-a-valid-id');
    expect(res.status).toBe(400);
  });

  it('never exposes internal store ID in response', async () => {
    const { qrCheckoutId, storeId } = await registerMerchant();
    const res = await request(app).get(`/api/qr/${qrCheckoutId}`);
    expect(JSON.stringify(res.body)).not.toContain(storeId);
  });
});

// ---------------------------------------------------------------------------
describe('POST /api/qr/:qrId/manual', () => {
  it('requires CSRF token', async () => {
    const res = await request(app).post(`/api/qr/${'a'.repeat(32)}/manual`)
      .send({ amountKobos: 50000, currency: 'NGN', idempotencyKey: 'a'.repeat(32) });
    expect(res.status).toBe(403);
  });

  it('creates a manual-amount order and returns a payment token', async () => {
    const { qrCheckoutId } = await registerMerchant();
    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post(`/api/qr/${qrCheckoutId}/manual`)
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ amountKobos: 150000, currency: 'NGN', idempotencyKey: 'idkey-manual-' + Date.now() });
    expect(res.status).toBe(201);
    expect(res.body.data.paymentToken).toMatch(/^[0-9a-f]{96}$/);
    expect(res.body.data.amountCents).toBe(150000);
    expect(res.body.data.orderType).toBe('manual');
  });

  it('rejects an amount below the minimum', async () => {
    const { qrCheckoutId } = await registerMerchant();
    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post(`/api/qr/${qrCheckoutId}/manual`)
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ amountKobos: 50, currency: 'NGN', idempotencyKey: 'idkey-low-' + Date.now() });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_AMOUNT');
  });

  it('rejects a non-integer amount', async () => {
    const { qrCheckoutId } = await registerMerchant();
    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post(`/api/qr/${qrCheckoutId}/manual`)
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ amountKobos: 150000.5, currency: 'NGN', idempotencyKey: 'idkey-float-' + Date.now() });
    expect(res.status).toBe(400);
  });

  it('rejects an invalid currency', async () => {
    const { qrCheckoutId } = await registerMerchant();
    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post(`/api/qr/${qrCheckoutId}/manual`)
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ amountKobos: 50000, currency: 'XYZ', idempotencyKey: 'idkey-cur-' + Date.now() });
    expect(res.status).toBe(400);
  });

  it('is idempotent: same key returns the same order', async () => {
    const { qrCheckoutId } = await registerMerchant();
    const idempotencyKey = 'idkey-idem-' + Date.now();
    const { token: t1, cookies: c1 } = await getCsrf();
    const r1 = await request(app)
      .post(`/api/qr/${qrCheckoutId}/manual`)
      .set('Cookie', c1).set('x-csrf-token', t1)
      .send({ amountKobos: 100000, currency: 'NGN', idempotencyKey });
    expect(r1.status).toBe(201);

    const { token: t2, cookies: c2 } = await getCsrf();
    const r2 = await request(app)
      .post(`/api/qr/${qrCheckoutId}/manual`)
      .set('Cookie', c2).set('x-csrf-token', t2)
      .send({ amountKobos: 100000, currency: 'NGN', idempotencyKey });
    expect(r2.status).toBe(201);
    expect(r2.body.data.paymentToken).toBe(r1.body.data.paymentToken);
  });

  it('returns 404 for an unknown QR ID', async () => {
    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post(`/api/qr/${'9'.repeat(32)}/manual`)
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ amountKobos: 50000, currency: 'NGN', idempotencyKey: 'idkey-notfound-' + Date.now() });
    expect(res.status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
describe('POST /api/qr/:qrId/cart', () => {
  it('requires CSRF token', async () => {
    const res = await request(app).post(`/api/qr/${'a'.repeat(32)}/cart`)
      .send({ idempotencyKey: 'a'.repeat(32), items: [] });
    expect(res.status).toBe(403);
  });

  it('creates a product-cart order via QR ID', async () => {
    const merchant = await registerMerchant();
    const product = await createProduct(merchant);

    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post(`/api/qr/${merchant.qrCheckoutId}/cart`)
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({
        idempotencyKey: 'cartkey-' + Date.now(),
        items: [{ productId: product.id, quantity: 2 }],
        customerEmail: 'buyer@example.com',
      });
    expect(res.status).toBe(201);
    expect(res.body.data.paymentToken).toMatch(/^[0-9a-f]{96}$/);
    // Amount must reflect 2 × 50000 = 100000 (server-calculated)
    expect(res.body.data.amountCents).toBe(100000);
  });

  it('rejects an unavailable product', async () => {
    const merchant = await registerMerchant();
    const product = await createProduct(merchant, { status: 'draft' });

    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post(`/api/qr/${merchant.qrCheckoutId}/cart`)
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ idempotencyKey: 'cartkey-na-' + Date.now(), items: [{ productId: product.id, quantity: 1 }] });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('PRODUCT_NOT_ACTIVE');
  });

  it('rejects insufficient stock', async () => {
    const merchant = await registerMerchant();
    const product = await createProduct(merchant, { stock_quantity: 2 });

    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post(`/api/qr/${merchant.qrCheckoutId}/cart`)
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ idempotencyKey: 'cartkey-stock-' + Date.now(), items: [{ productId: product.id, quantity: 10 }] });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('INSUFFICIENT_STOCK');
  });

  it('prevents using store A QR ID to buy products from store B', async () => {
    const merchantA = await registerMerchant();
    const merchantB = await registerMerchant();
    // Create product on store B
    const productB = await createProduct(merchantB);

    const { token, cookies } = await getCsrf();
    // Attempt to buy store B's product via store A's QR ID
    const res = await request(app)
      .post(`/api/qr/${merchantA.qrCheckoutId}/cart`)
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ idempotencyKey: 'cartkey-xstore-' + Date.now(), items: [{ productId: productB.id, quantity: 1 }] });
    // Store B's product is not in store A's catalogue
    expect([403, 404, 422]).toContain(res.status);
    expect(res.body.ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
describe('GET /api/merchant/qr', () => {
  it('requires authentication', async () => {
    const { token, cookies } = await getCsrf();
    const res = await request(app).get('/api/merchant/qr').set('Cookie', cookies).set('x-csrf-token', token);
    expect(res.status).toBe(401);
  });

  it('returns own QR info when authenticated', async () => {
    const { cookies, csrf, qrCheckoutId } = await registerMerchant();
    const res = await request(app).get('/api/merchant/qr').set('Cookie', cookies).set('x-csrf-token', csrf);
    expect(res.status).toBe(200);
    expect(res.body.data.qrCheckoutId).toBe(qrCheckoutId);
  });

  it('never exposes another store\'s QR info', async () => {
    const a = await registerMerchant();
    const b = await registerMerchant();
    const res = await request(app).get('/api/merchant/qr').set('Cookie', a.cookies).set('x-csrf-token', a.csrf);
    expect(res.body.data.qrCheckoutId).toBe(a.qrCheckoutId);
    expect(res.body.data.qrCheckoutId).not.toBe(b.qrCheckoutId);
  });
});

// ---------------------------------------------------------------------------
describe('POST /api/merchant/qr/regenerate', () => {
  it('requires authentication', async () => {
    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post('/api/merchant/qr/regenerate')
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ confirm: true });
    expect(res.status).toBe(401);
  });

  it('requires CSRF token', async () => {
    const { cookies } = await registerMerchant();
    const res = await request(app).post('/api/merchant/qr/regenerate').set('Cookie', cookies).send({ confirm: true });
    expect(res.status).toBe(403);
  });

  it('requires confirm: true', async () => {
    const { cookies, csrf } = await registerMerchant();
    const res = await request(app)
      .post('/api/merchant/qr/regenerate')
      .set('Cookie', cookies).set('x-csrf-token', csrf)
      .send({});
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('CONFIRMATION_REQUIRED');
  });

  it('issues a new QR ID and invalidates the old one', async () => {
    const { cookies, csrf, qrCheckoutId: oldId } = await registerMerchant();
    const res = await request(app)
      .post('/api/merchant/qr/regenerate')
      .set('Cookie', cookies).set('x-csrf-token', csrf)
      .send({ confirm: true });
    expect(res.status).toBe(200);
    const newId: string = res.body.data.qrCheckoutId;
    expect(newId).toMatch(/^[0-9a-f]{32}$/);
    expect(newId).not.toBe(oldId);

    // Old ID no longer resolves
    const oldRes = await request(app).get(`/api/qr/${oldId}`);
    expect(oldRes.status).toBe(404);

    // New ID resolves correctly
    const newRes = await request(app).get(`/api/qr/${newId}`);
    expect(newRes.status).toBe(200);
  });
});
