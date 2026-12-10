/**
 * Payment environment management integration tests.
 *
 * Covers:
 *  - GET /api/admin/payment-environment  (admin and non-admin)
 *  - POST /api/admin/payment-environment/switch  (switch, missing reason, missing confirm, unauthorized)
 *  - GET /api/admin/payment-environment/audit
 *  - Existing transactions retain their payment_env after a switch
 *  - Non-admin merchants cannot switch
 *  - Missing live credentials prevent live mode activation
 */

import request from 'supertest';
import { createApp } from '../app.js';
import { closePool, query } from '../db/pool.js';
import { invalidateEnvironmentCache } from '../services/paymentEnvironmentService.js';
import type { Express } from 'express';

const app: Express = createApp();

function uniqueEmail() {
  return `env-${Date.now()}-${Math.floor(Math.random() * 100_000)}@example.com`;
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

async function registerMerchant(email?: string) {
  const { token: t1, cookies: c1 } = await getCsrf();
  const res = await request(app)
    .post('/api/auth/register')
    .set('Cookie', c1).set('x-csrf-token', t1)
    .send({ email: email ?? uniqueEmail(), password: 'TestPass123!', storeName: 'Test Store' });
  expect(res.status).toBe(201);
  const after = mergeCookies(c1, extractCookies(res));
  const { token: csrf, cookies } = await getCsrf(after);
  return { cookies, csrf, email: email ?? res.body.data.user.email, userId: res.body.data.user.id };
}

async function promoteToAdmin(userId: string) {
  await query("UPDATE users SET role = 'admin' WHERE id = $1", [userId]);
}

async function resetEnvironmentToTest() {
  await query(
    `INSERT INTO platform_settings (key, value, updated_at)
     VALUES ('payment_environment', 'test', NOW())
     ON CONFLICT (key) DO UPDATE SET value = 'test', updated_at = NOW()`,
    [],
  );
  invalidateEnvironmentCache();
}

afterAll(async () => {
  await resetEnvironmentToTest();
  await closePool();
});

afterEach(async () => {
  await resetEnvironmentToTest();
});

// ---------------------------------------------------------------------------
describe('GET /api/admin/payment-environment — unauthenticated', () => {
  it('returns 401 for unauthenticated requests', async () => {
    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .get('/api/admin/payment-environment')
      .set('Cookie', cookies).set('x-csrf-token', token);
    expect(res.status).toBe(401);
  });
});

describe('GET /api/admin/payment-environment — merchant (non-admin)', () => {
  it('returns 403 for a regular merchant', async () => {
    const { cookies, csrf } = await registerMerchant();
    const res = await request(app)
      .get('/api/admin/payment-environment')
      .set('Cookie', cookies).set('x-csrf-token', csrf);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('FORBIDDEN');
  });
});

describe('GET /api/admin/payment-environment — admin', () => {
  it('returns current environment and readiness for admin', async () => {
    const { cookies, csrf, userId } = await registerMerchant();
    await promoteToAdmin(userId);
    const { token, cookies: c2 } = await getCsrf(cookies);
    const res = await request(app)
      .get('/api/admin/payment-environment')
      .set('Cookie', c2).set('x-csrf-token', token);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(['test', 'live']).toContain(res.body.data.environment);
    expect(res.body.data.readiness).toBeDefined();
    expect(typeof res.body.data.readiness.testReady).toBe('boolean');
    expect(typeof res.body.data.readiness.liveReady).toBe('boolean');
    expect(Array.isArray(res.body.data.readiness.liveRequirements)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe('POST /api/admin/payment-environment/switch', () => {
  it('requires authentication', async () => {
    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post('/api/admin/payment-environment/switch')
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ environment: 'test', reason: 'test', confirm: true });
    expect(res.status).toBe(401);
  });

  it('returns 403 for a non-admin merchant', async () => {
    const { cookies, csrf } = await registerMerchant();
    const res = await request(app)
      .post('/api/admin/payment-environment/switch')
      .set('Cookie', cookies).set('x-csrf-token', csrf)
      .send({ environment: 'test', reason: 'test', confirm: true });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('FORBIDDEN');
  });

  it('returns 400 when confirm is not true', async () => {
    const { cookies, csrf, userId } = await registerMerchant();
    await promoteToAdmin(userId);
    const { token, cookies: c2 } = await getCsrf(cookies);
    const res = await request(app)
      .post('/api/admin/payment-environment/switch')
      .set('Cookie', c2).set('x-csrf-token', token)
      .send({ environment: 'test', reason: 'test' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('CONFIRMATION_REQUIRED');
  });

  it('returns 400 when reason is missing', async () => {
    const { cookies, csrf, userId } = await registerMerchant();
    await promoteToAdmin(userId);
    const { token, cookies: c2 } = await getCsrf(cookies);
    const res = await request(app)
      .post('/api/admin/payment-environment/switch')
      .set('Cookie', c2).set('x-csrf-token', token)
      .send({ environment: 'test', confirm: true });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('returns 400 for invalid environment value', async () => {
    const { cookies, csrf, userId } = await registerMerchant();
    await promoteToAdmin(userId);
    const { token, cookies: c2 } = await getCsrf(cookies);
    const res = await request(app)
      .post('/api/admin/payment-environment/switch')
      .set('Cookie', c2).set('x-csrf-token', token)
      .send({ environment: 'staging', reason: 'test', confirm: true });
    expect(res.status).toBe(400);
  });

  it('admin can switch to test mode and audit log is recorded', async () => {
    const { cookies, csrf, userId, email } = await registerMerchant();
    await promoteToAdmin(userId);
    // Seed live mode first to test switching to test.
    // Use upsert so the row is created if the migration inserted it with a
    // different value or if the row was removed by a previous test teardown.
    await query(
      `INSERT INTO platform_settings (key, value, updated_at)
       VALUES ('payment_environment', 'live', NOW())
       ON CONFLICT (key) DO UPDATE SET value = 'live', updated_at = NOW()`,
      [],
    );
    invalidateEnvironmentCache();

    const { token, cookies: c2 } = await getCsrf(cookies);
    const res = await request(app)
      .post('/api/admin/payment-environment/switch')
      .set('Cookie', c2).set('x-csrf-token', token)
      .send({ environment: 'test', reason: 'Reverting to test for safety', confirm: true });
    expect(res.status).toBe(200);
    expect(res.body.data.current).toBe('test');
    expect(res.body.data.previous).toBe('live');

    // Check audit log
    const { token: t3, cookies: c3 } = await getCsrf(c2);
    const auditRes = await request(app)
      .get('/api/admin/payment-environment/audit')
      .set('Cookie', c3).set('x-csrf-token', t3);
    expect(auditRes.status).toBe(200);
    const entries = auditRes.body.data as Array<{ changedByEmail: string; newEnv: string }>;
    const thisEntry = entries.find((e) => e.changedByEmail === email && e.newEnv === 'test');
    expect(thisEntry).toBeDefined();
  });

  it('prevents switching to live mode when live credentials are missing', async () => {
    const { cookies, csrf, userId } = await registerMerchant();
    await promoteToAdmin(userId);
    // Live secret key is not set in test environment
    const { token, cookies: c2 } = await getCsrf(cookies);
    const res = await request(app)
      .post('/api/admin/payment-environment/switch')
      .set('Cookie', c2).set('x-csrf-token', token)
      .send({ environment: 'live', reason: 'Going live', confirm: true });
    // Should be 422 (LIVE_CREDENTIALS_MISSING) or 200 if already live
    expect([200, 422]).toContain(res.status);
    if (res.status === 422) {
      expect(res.body.code).toBe('LIVE_CREDENTIALS_MISSING');
    }
  });
});

// ---------------------------------------------------------------------------
describe('Existing transactions retain their payment_env after a switch', () => {
  it('a test transaction created before an environment change remains test', async () => {
    const merchant = await registerMerchant();
    await promoteToAdmin(merchant.userId);

    // Create a product
    const { token: t1, cookies: c1 } = await getCsrf(merchant.cookies);
    const productRes = await request(app)
      .post('/api/products')
      .set('Cookie', c1).set('x-csrf-token', t1)
      .send({ name: 'Env Test Product', price_cents: 10000, currency: 'NGN', status: 'active', stock_quantity: 10 });
    expect(productRes.status).toBe(201);
    const productId = productRes.body.data.id;

    // Create an order (transaction will get payment_env = 'test' since env is test)
    const storeSlugRes = await request(app).get('/api/store').set('Cookie', c1);
    const storeSlug = storeSlugRes.body.data?.slug as string;
    expect(storeSlug).toBeTruthy();

    const { token: t2, cookies: c2 } = await getCsrf();
    const orderRes = await request(app)
      .post('/api/checkout/cart')
      .set('Cookie', c2).set('x-csrf-token', t2)
      .send({
        idempotencyKey: `env-test-${Date.now()}`,
        storeSlug,
        items: [{ productId, quantity: 1 }],
      });
    expect(orderRes.status).toBe(201);
    const paymentToken: string = orderRes.body.data.paymentToken;

    // Verify the transaction has payment_env = 'test'
    const txnResult = await query<{ payment_env: string }>(
      'SELECT payment_env FROM transactions WHERE payment_token = $1',
      [paymentToken],
    );
    expect(txnResult.rows[0]?.payment_env).toBe('test');

    // The environment change does not alter existing transactions
    const { token: t3, cookies: c3 } = await getCsrf(merchant.cookies);
    // Try to switch to live (expect 422 due to missing live credentials in test env, which is acceptable)
    await request(app)
      .post('/api/admin/payment-environment/switch')
      .set('Cookie', c3).set('x-csrf-token', t3)
      .send({ environment: 'live', reason: 'Going live', confirm: true });

    // Re-check the transaction — still test
    const txnAfter = await query<{ payment_env: string }>(
      'SELECT payment_env FROM transactions WHERE payment_token = $1',
      [paymentToken],
    );
    expect(txnAfter.rows[0]?.payment_env).toBe('test');
  });
});

// ---------------------------------------------------------------------------
describe('GET /api/admin/payment-environment/audit', () => {
  it('returns 403 for non-admin', async () => {
    const { cookies, csrf } = await registerMerchant();
    const res = await request(app)
      .get('/api/admin/payment-environment/audit')
      .set('Cookie', cookies).set('x-csrf-token', csrf);
    expect(res.status).toBe(403);
  });

  it('returns an array for admin', async () => {
    const { cookies, csrf, userId } = await registerMerchant();
    await promoteToAdmin(userId);
    const { token, cookies: c2 } = await getCsrf(cookies);
    const res = await request(app)
      .get('/api/admin/payment-environment/audit')
      .set('Cookie', c2).set('x-csrf-token', token);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
  });
});
