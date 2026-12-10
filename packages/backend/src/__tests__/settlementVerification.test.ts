/**
 * Post-login settlement verification tests.
 *
 * Covers:
 *  - Account creation without bank details
 *  - Login and ordinary access with incomplete verification
 *  - Settlement status read + bank list endpoints
 *  - Invalid bank details, name mismatch, successful submit (mocked Paystack)
 *  - Duplicate/update submissions
 *  - Auth required; responses never include account numbers
 */

import request from 'supertest';
import { jest } from '@jest/globals';
import { createApp } from '../app.js';
import { closePool, query } from '../db/pool.js';
import { config } from '../config.js';
import type { Express } from 'express';

const app: Express = createApp();

function uniqueEmail(): string {
  return `settle-${Date.now()}-${Math.floor(Math.random() * 10000)}@example.com`;
}

function extractCookies(res: request.Response): string {
  const setCookies = res.headers['set-cookie'];
  if (!setCookies) return '';
  return setCookies.map((c: string) => c.split(';')[0]).join('; ');
}

function mergeCookies(existing: string, newCookies: string): string {
  const existingMap = new Map<string, string>();
  if (existing) {
    existing.split('; ').forEach((c) => {
      const eqIdx = c.indexOf('=');
      if (eqIdx > 0) existingMap.set(c.substring(0, eqIdx), c);
    });
  }
  if (newCookies) {
    newCookies.split('; ').forEach((c) => {
      const eqIdx = c.indexOf('=');
      if (eqIdx > 0) existingMap.set(c.substring(0, eqIdx), c);
    });
  }
  return Array.from(existingMap.values()).join('; ');
}

async function getCsrfToken(cookies: string): Promise<{ csrfToken: string; cookies: string }> {
  const res = await request(app).get('/api/auth/csrf-token').set('Cookie', cookies);
  const token = res.body.data?.token ?? '';
  const mergedCookies = mergeCookies(cookies, extractCookies(res));
  return { csrfToken: token, cookies: mergedCookies };
}

async function registerUser(
  email: string,
  password = 'TestPass123!',
  storeName = 'Settlement Store',
): Promise<{ cookies: string; csrfToken: string; storeId: string }> {
  const { csrfToken: token1, cookies: cookies1 } = await getCsrfToken('');
  const res = await request(app)
    .post('/api/auth/register')
    .set('Cookie', cookies1)
    .set('x-csrf-token', token1)
    .send({ email, password, storeName });
  expect(res.status).toBe(201);
  const sessionCookies = mergeCookies(cookies1, extractCookies(res));
  const { csrfToken, cookies: finalCookies } = await getCsrfToken(sessionCookies);
  return {
    cookies: finalCookies,
    csrfToken,
    storeId: res.body.data?.user?.storeId ?? '',
  };
}

function providerResponse(data: unknown, status = 200, ok = true): Response {
  return new Response(JSON.stringify({ status: ok, message: 'ok', data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterAll(async () => {
  await closePool();
});

describe('Settlement verification after login', () => {
  const fetchMock = jest.fn<typeof fetch>();
  const originalFetch = global.fetch;
  const previousKey = config.paystackSecretKey;

  beforeAll(() => {
    // config is loaded once at import time; mutate for Paystack-backed cases.
    (config as { paystackSecretKey: string | null }).paystackSecretKey = 'sk_test_quedger_settlement_test_key';
    global.fetch = fetchMock;
  });

  afterAll(() => {
    global.fetch = originalFetch;
    (config as { paystackSecretKey: string | null }).paystackSecretKey = previousKey;
  });

  beforeEach(() => fetchMock.mockReset());

  it('creates an account without bank details and leaves settlement incomplete', async () => {
    const email = uniqueEmail();
    const { cookies, csrfToken, storeId } = await registerUser(email);

    const store = await query<{
      paystack_subaccount_code: string | null;
      settlement_status: string;
    }>(
      'SELECT paystack_subaccount_code, settlement_status FROM stores WHERE id = $1',
      [storeId],
    );
    expect(store.rows[0]?.paystack_subaccount_code).toBeNull();
    expect(store.rows[0]?.settlement_status).toBe('incomplete');

    const verification = await request(app)
      .get('/api/settlement/verification')
      .set('Cookie', cookies)
      .set('x-csrf-token', csrfToken);
    expect(verification.status).toBe(200);
    expect(verification.body.data.status).toBe('incomplete');
    expect(verification.body.data.hasSubaccount).toBe(false);
    expect(JSON.stringify(verification.body)).not.toMatch(/accountNumber|account_number|0123456789/i);
  });

  it('rejects bank fields on registration (unknown keys)', async () => {
    const { csrfToken, cookies } = await getCsrfToken('');
    const res = await request(app)
      .post('/api/auth/register')
      .set('Cookie', cookies)
      .set('x-csrf-token', csrfToken)
      .send({
        email: uniqueEmail(),
        password: 'TestPass123!',
        storeName: 'Bank Fields Rejected',
        bankCode: '001',
        accountNumber: '0123456789',
        accountName: 'Ada Merchant',
        payoutConsent: true,
      });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('allows login and dashboard access without settlement', async () => {
    const email = uniqueEmail();
    await registerUser(email);

    const { csrfToken, cookies } = await getCsrfToken('');
    const login = await request(app)
      .post('/api/auth/login')
      .set('Cookie', cookies)
      .set('x-csrf-token', csrfToken)
      .send({ email, password: 'TestPass123!' });
    expect(login.status).toBe(200);

    const sessionCookies = mergeCookies(cookies, extractCookies(login));
    const { csrfToken: authedToken, cookies: authedCookies } = await getCsrfToken(sessionCookies);

    const dashboard = await request(app)
      .get('/api/dashboard')
      .set('Cookie', authedCookies)
      .set('x-csrf-token', authedToken);
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.ok).toBe(true);
  });

  it('requires authentication for settlement endpoints', async () => {
    const banks = await request(app).get('/api/settlement/banks');
    expect(banks.status).toBe(401);

    const verification = await request(app).get('/api/settlement/verification');
    expect(verification.status).toBe(401);

    const { csrfToken, cookies } = await getCsrfToken('');
    const submit = await request(app)
      .post('/api/settlement/verification')
      .set('Cookie', cookies)
      .set('x-csrf-token', csrfToken)
      .send({
        bankCode: '001',
        accountNumber: '0123456789',
        accountName: 'Ada Merchant',
        payoutConsent: true,
      });
    expect(submit.status).toBe(401);
  });

  it('rejects invalid bank details without calling Paystack create', async () => {
    const { cookies, csrfToken } = await registerUser(uniqueEmail());
    const res = await request(app)
      .post('/api/settlement/verification')
      .set('Cookie', cookies)
      .set('x-csrf-token', csrfToken)
      .send({
        bankCode: '001',
        accountNumber: '123',
        accountName: 'Ada Merchant',
        payoutConsent: true,
      });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects mismatched account names and marks verification failed', async () => {
    const { cookies, csrfToken, storeId } = await registerUser(uniqueEmail());
    fetchMock.mockResolvedValueOnce(providerResponse({ account_name: 'Bank Verified Name' }));

    const res = await request(app)
      .post('/api/settlement/verification')
      .set('Cookie', cookies)
      .set('x-csrf-token', csrfToken)
      .send({
        bankCode: '001',
        accountNumber: '0123456789',
        accountName: 'Wrong Name',
        payoutConsent: true,
      });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PAYOUT_ACCOUNT_NAME_MISMATCH');
    expect(JSON.stringify(res.body)).not.toMatch(/0123456789/);

    const store = await query<{ settlement_status: string }>(
      'SELECT settlement_status FROM stores WHERE id = $1',
      [storeId],
    );
    expect(store.rows[0]?.settlement_status).toBe('failed');
  });

  it('registers a settlement account after successful Paystack validation', async () => {
    const { cookies, csrfToken, storeId } = await registerUser(uniqueEmail());

    fetchMock
      .mockResolvedValueOnce(providerResponse({ account_name: 'Ada Merchant' }))
      .mockResolvedValueOnce(providerResponse({
        subaccount_code: 'ACCT_settle123',
        account_name: 'Ada Merchant',
        active: true,
      }))
      .mockResolvedValueOnce(providerResponse({ active: true, is_verified: true }));

    const res = await request(app)
      .post('/api/settlement/verification')
      .set('Cookie', cookies)
      .set('x-csrf-token', csrfToken)
      .send({
        bankCode: '001',
        accountNumber: '0123456789',
        accountName: 'Ada Merchant',
        payoutConsent: true,
        contactEmail: 'biz@example.com',
        address: '12 Broad Street, Lagos',
      });

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('verified');
    expect(res.body.data.hasSubaccount).toBe(true);
    expect(res.body.data.contactEmail).toBe('biz@example.com');
    expect(JSON.stringify(res.body)).not.toMatch(/0123456789|account_number|accountNumber/);

    const store = await query<{
      paystack_subaccount_code: string | null;
      settlement_status: string;
      contact_email: string | null;
    }>(
      'SELECT paystack_subaccount_code, settlement_status, contact_email FROM stores WHERE id = $1',
      [storeId],
    );
    expect(store.rows[0]?.paystack_subaccount_code).toBe('ACCT_settle123');
    expect(store.rows[0]?.settlement_status).toBe('verified');
    expect(store.rows[0]?.contact_email).toBe('biz@example.com');
  });

  it('updates an existing settlement subaccount on resubmission', async () => {
    const { cookies, csrfToken, storeId } = await registerUser(uniqueEmail());
    await query(
      `UPDATE stores
       SET paystack_subaccount_code = 'ACCT_existing',
           settlement_status = 'pending',
           settlement_status_updated_at = NOW()
       WHERE id = $1`,
      [storeId],
    );

    fetchMock
      .mockResolvedValueOnce(providerResponse({ account_name: 'Ada Merchant' }))
      .mockResolvedValueOnce(providerResponse({
        subaccount_code: 'ACCT_existing',
        account_name: 'Ada Merchant',
        active: true,
      }))
      .mockResolvedValueOnce(providerResponse({ active: true, is_verified: false }));

    const res = await request(app)
      .post('/api/settlement/verification')
      .set('Cookie', cookies)
      .set('x-csrf-token', csrfToken)
      .send({
        bankCode: '058',
        accountNumber: '0987654321',
        accountName: 'Ada Merchant',
        payoutConsent: true,
      });

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('pending');
    expect(res.body.data.hasSubaccount).toBe(true);

    const updateCall = fetchMock.mock.calls.find(([url]) => String(url).includes('/subaccount/ACCT_existing'));
    expect(updateCall).toBeDefined();
    const body = JSON.parse(String(updateCall?.[1]?.body)) as Record<string, unknown>;
    expect(body['account_number']).toBe('0987654321');
    expect(body['settlement_bank']).toBe('058');
  });

  it('lists settlement banks for authenticated merchants', async () => {
    const { cookies, csrfToken } = await registerUser(uniqueEmail());
    fetchMock.mockResolvedValueOnce(providerResponse([
      { name: 'Bank One', code: '001', active: true },
      { name: 'Closed', code: '002', active: false },
    ]));

    const res = await request(app)
      .get('/api/settlement/banks')
      .set('Cookie', cookies)
      .set('x-csrf-token', csrfToken);

    expect(res.status).toBe(200);
    expect(res.body.data.available).toBe(true);
    expect(res.body.data.banks).toEqual([{ name: 'Bank One', code: '001' }]);
  });
});
