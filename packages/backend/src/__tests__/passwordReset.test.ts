/**
 * Password reset integration tests.
 *
 * Uses jest.unstable_mockModule (required for ESM) to intercept the email
 * service so no real emails are sent and codes can be captured for verification.
 *
 * Covers:
 *  - Request for registered and unregistered emails (identical responses)
 *  - 60-second resend cooldown
 *  - Previous codes invalidated on new request
 *  - Incorrect code increments attempts
 *  - Expired codes rejected
 *  - Too-many-attempts lockout
 *  - Successful code verification issues reset token
 *  - Reset token required to set new password
 *  - Password changed: new password works, old one rejected
 *  - Sessions invalidated after reset
 *  - Reusing a reset token is rejected
 *  - CSRF protection on all endpoints
 *  - Input validation
 */

import { jest } from '@jest/globals';

// ---------------------------------------------------------------------------
// Mock the email service BEFORE importing anything that transitively uses it.
// jest.unstable_mockModule is the ESM-correct equivalent of jest.mock hoisting.
// ---------------------------------------------------------------------------
let lastSentCode: string | null = null;

jest.unstable_mockModule('../services/emailService.js', () => ({
  sendPasswordResetCode: jest.fn(async (opts: { to: string; code: string }) => {
    lastSentCode = opts.code;
    return { ok: true };
  }),
}));

// Dynamic imports AFTER the mock is registered so the mock takes effect.
const { createApp } = await import('../app.js');
const { closePool, query } = await import('../db/pool.js');

import type { Express } from 'express';
import request from 'supertest';

const app: Express = createApp();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function uniqueEmail(): string {
  return `reset-${Date.now()}-${Math.floor(Math.random() * 100_000)}@example.com`;
}

function extractCookies(res: request.Response): string {
  const setCookies = res.headers['set-cookie'];
  if (!setCookies) return '';
  return setCookies.map((c: string) => c.split(';')[0]).join('; ');
}

function mergeCookies(existing: string, next: string): string {
  const map = new Map<string, string>();
  for (const c of [existing, next]) {
    if (!c) continue;
    for (const part of c.split('; ')) {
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

async function registerAndLogin(
  email: string,
  password = 'OldPass123!',
): Promise<{ cookies: string; csrf: string }> {
  const { token: t1, cookies: c1 } = await getCsrf();
  const reg = await request(app)
    .post('/api/auth/register')
    .set('Cookie', c1).set('x-csrf-token', t1)
    .send({ email, password, storeName: 'Reset Test Store' });
  expect(reg.status).toBe(201);
  const after = mergeCookies(c1, extractCookies(reg));
  const { token: csrf, cookies } = await getCsrf(after);
  return { cookies, csrf };
}

async function getLatestResetRow(userId: string) {
  const res = await query<{
    id: string;
    attempts: number;
    expires_at: Date;
    used_at: Date | null;
    reset_token: string | null;
  }>(
    `SELECT id, attempts, expires_at, used_at, reset_token
     FROM password_reset_codes
     WHERE user_id = $1 AND used_at IS NULL
     ORDER BY created_at DESC LIMIT 1`,
    [userId],
  );
  return res.rows[0] ?? null;
}

async function getUserId(email: string): Promise<string> {
  const r = await query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email.toLowerCase()]);
  return r.rows[0]!.id;
}

afterAll(async () => { await closePool(); });
beforeEach(() => { lastSentCode = null; });

// ---------------------------------------------------------------------------
describe('POST /api/auth/forgot-password', () => {
  it('requires CSRF token', async () => {
    const res = await request(app).post('/api/auth/forgot-password').send({ email: 'x@example.com' });
    expect(res.status).toBe(403);
  });

  it('returns 200 for a non-existent email (enumeration resistance)', async () => {
    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post('/api/auth/forgot-password')
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ email: `nonexistent-${Date.now()}@example.com` });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  it('returns 200 and triggers email for a registered email', async () => {
    const email = uniqueEmail();
    await registerAndLogin(email);

    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post('/api/auth/forgot-password')
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ email });
    expect(res.status).toBe(200);
    expect(res.body.data.sent).toBe(true);
    expect(lastSentCode).toMatch(/^\d{6}$/);
  });

  it('enforces 60-second resend cooldown', async () => {
    const email = uniqueEmail();
    await registerAndLogin(email);

    const { token: t1, cookies: c1 } = await getCsrf();
    const r1 = await request(app)
      .post('/api/auth/forgot-password')
      .set('Cookie', c1).set('x-csrf-token', t1)
      .send({ email });
    expect(r1.status).toBe(200);

    const { token: t2, cookies: c2 } = await getCsrf();
    const r2 = await request(app)
      .post('/api/auth/forgot-password')
      .set('Cookie', c2).set('x-csrf-token', t2)
      .send({ email });
    expect(r2.status).toBe(429);
    expect(r2.body.code).toBe('RESET_COOLDOWN');
    expect(r2.body.data.cooldownSeconds).toBeGreaterThan(0);
  });

  it('invalidates previous codes when a new one is issued (after cooldown bypass)', async () => {
    const email = uniqueEmail();
    await registerAndLogin(email);
    const userId = await getUserId(email);

    const { token: t1, cookies: c1 } = await getCsrf();
    await request(app)
      .post('/api/auth/forgot-password')
      .set('Cookie', c1).set('x-csrf-token', t1)
      .send({ email });
    const firstCode = lastSentCode!;
    expect(firstCode).toMatch(/^\d{6}$/);

    // Bypass cooldown by back-dating the first row
    await query(
      `UPDATE password_reset_codes SET created_at = NOW() - INTERVAL '90 seconds' WHERE user_id = $1 AND used_at IS NULL`,
      [userId],
    );

    lastSentCode = null;
    const { token: t2, cookies: c2 } = await getCsrf();
    await request(app)
      .post('/api/auth/forgot-password')
      .set('Cookie', c2).set('x-csrf-token', t2)
      .send({ email });
    expect(lastSentCode).not.toBeNull();

    // The first code row should now be marked used
    const rows = await query<{ used_at: Date | null }>(
      'SELECT used_at FROM password_reset_codes WHERE user_id = $1 ORDER BY created_at ASC',
      [userId],
    );
    expect(rows.rows[0]!.used_at).not.toBeNull();
  });

  it('returns 200 for a malformed email (enumeration resistance)', async () => {
    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post('/api/auth/forgot-password')
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ email: 'not-an-email' });
    expect(res.status).toBe(200);
  });
});

// ---------------------------------------------------------------------------
describe('POST /api/auth/verify-reset-code', () => {
  it('requires CSRF token', async () => {
    const res = await request(app).post('/api/auth/verify-reset-code').send({ email: 'x@example.com', code: '123456' });
    expect(res.status).toBe(403);
  });

  it('rejects a missing or malformed code', async () => {
    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post('/api/auth/verify-reset-code')
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ email: 'x@example.com', code: 'abc' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('rejects an incorrect code', async () => {
    const email = uniqueEmail();
    await registerAndLogin(email);

    const { token: t1, cookies: c1 } = await getCsrf();
    await request(app)
      .post('/api/auth/forgot-password')
      .set('Cookie', c1).set('x-csrf-token', t1)
      .send({ email });

    const { token: t2, cookies: c2 } = await getCsrf();
    const res = await request(app)
      .post('/api/auth/verify-reset-code')
      .set('Cookie', c2).set('x-csrf-token', t2)
      .send({ email, code: '000000' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_RESET_CODE');
  });

  it('rejects an expired code', async () => {
    const email = uniqueEmail();
    await registerAndLogin(email);
    const userId = await getUserId(email);

    const { token: t1, cookies: c1 } = await getCsrf();
    await request(app)
      .post('/api/auth/forgot-password')
      .set('Cookie', c1).set('x-csrf-token', t1)
      .send({ email });
    expect(lastSentCode).not.toBeNull();

    // Back-date the expiry
    await query(
      `UPDATE password_reset_codes SET expires_at = NOW() - INTERVAL '1 second' WHERE user_id = $1`,
      [userId],
    );

    const { token: t2, cookies: c2 } = await getCsrf();
    const res = await request(app)
      .post('/api/auth/verify-reset-code')
      .set('Cookie', c2).set('x-csrf-token', t2)
      .send({ email, code: lastSentCode! });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/expired/i);
  });

  it('locks the code after MAX_ATTEMPTS incorrect guesses', async () => {
    const email = uniqueEmail();
    await registerAndLogin(email);
    const userId = await getUserId(email);

    const { token: t1, cookies: c1 } = await getCsrf();
    await request(app)
      .post('/api/auth/forgot-password')
      .set('Cookie', c1).set('x-csrf-token', t1)
      .send({ email });
    expect(lastSentCode).not.toBeNull();

    // Attempt 5 wrong codes
    for (let i = 0; i < 5; i++) {
      const { token, cookies } = await getCsrf();
      await request(app)
        .post('/api/auth/verify-reset-code')
        .set('Cookie', cookies).set('x-csrf-token', token)
        .send({ email, code: '000000' });
    }

    // 6th attempt — now locked
    const { token: t6, cookies: c6 } = await getCsrf();
    const res = await request(app)
      .post('/api/auth/verify-reset-code')
      .set('Cookie', c6).set('x-csrf-token', t6)
      .send({ email, code: lastSentCode! });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/too many/i);

    const row = await getLatestResetRow(userId);
    expect(row?.attempts).toBeGreaterThanOrEqual(5);
  });

  it('succeeds with the correct code and returns a reset token', async () => {
    const email = uniqueEmail();
    await registerAndLogin(email);

    const { token: t1, cookies: c1 } = await getCsrf();
    await request(app)
      .post('/api/auth/forgot-password')
      .set('Cookie', c1).set('x-csrf-token', t1)
      .send({ email });
    expect(lastSentCode).not.toBeNull();

    const { token: t2, cookies: c2 } = await getCsrf();
    const res = await request(app)
      .post('/api/auth/verify-reset-code')
      .set('Cookie', c2).set('x-csrf-token', t2)
      .send({ email, code: lastSentCode! });
    expect(res.status).toBe(200);
    expect(typeof res.body.data.resetToken).toBe('string');
    expect(res.body.data.resetToken.length).toBeGreaterThan(10);
    expect(JSON.stringify(res.body)).not.toMatch(/code_hash|password_hash/i);
  });
});

// ---------------------------------------------------------------------------
describe('POST /api/auth/reset-password', () => {
  it('requires CSRF token', async () => {
    const res = await request(app).post('/api/auth/reset-password').send({ email: 'x@example.com', resetToken: 'tok', newPassword: 'Pass1234!' });
    expect(res.status).toBe(403);
  });

  it('rejects a missing reset token', async () => {
    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post('/api/auth/reset-password')
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ email: 'x@example.com', resetToken: '', newPassword: 'Pass1234!' });
    expect(res.status).toBe(400);
  });

  it('rejects a password that is too short', async () => {
    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post('/api/auth/reset-password')
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ email: 'x@example.com', resetToken: 'fake-token', newPassword: 'short' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('rejects an invalid/unknown reset token', async () => {
    const email = uniqueEmail();
    await registerAndLogin(email);

    const { token, cookies } = await getCsrf();
    const res = await request(app)
      .post('/api/auth/reset-password')
      .set('Cookie', cookies).set('x-csrf-token', token)
      .send({ email, resetToken: 'totally-fake-token', newPassword: 'NewPass456!' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_RESET_TOKEN');
  });

  it('successfully resets the password and allows login with the new password', async () => {
    const email = uniqueEmail();
    const oldPassword = 'OldPass123!';
    const newPassword = 'NewPass789!';
    await registerAndLogin(email, oldPassword);

    const { token: t1, cookies: c1 } = await getCsrf();
    await request(app).post('/api/auth/forgot-password').set('Cookie', c1).set('x-csrf-token', t1).send({ email });
    const code = lastSentCode!;
    expect(code).toMatch(/^\d{6}$/);

    const { token: t2, cookies: c2 } = await getCsrf();
    const verifyRes = await request(app).post('/api/auth/verify-reset-code').set('Cookie', c2).set('x-csrf-token', t2).send({ email, code });
    expect(verifyRes.status).toBe(200);
    const { resetToken } = verifyRes.body.data as { resetToken: string };

    const { token: t3, cookies: c3 } = await getCsrf();
    const resetRes = await request(app).post('/api/auth/reset-password').set('Cookie', c3).set('x-csrf-token', t3).send({ email, resetToken, newPassword });
    expect(resetRes.status).toBe(200);

    // Old password rejected
    const { token: t4, cookies: c4 } = await getCsrf();
    const oldLogin = await request(app).post('/api/auth/login').set('Cookie', c4).set('x-csrf-token', t4).send({ email, password: oldPassword });
    expect(oldLogin.status).toBe(401);

    // New password accepted
    const { token: t5, cookies: c5 } = await getCsrf();
    const newLogin = await request(app).post('/api/auth/login').set('Cookie', c5).set('x-csrf-token', t5).send({ email, password: newPassword });
    expect(newLogin.status).toBe(200);
    expect(newLogin.body.data.user.email).toBe(email.toLowerCase());
  });

  it('marks the reset code as used after a successful reset', async () => {
    const email = uniqueEmail();
    await registerAndLogin(email);
    const userId = await getUserId(email);

    const { token: t1, cookies: c1 } = await getCsrf();
    await request(app).post('/api/auth/forgot-password').set('Cookie', c1).set('x-csrf-token', t1).send({ email });
    const code = lastSentCode!;

    const { token: t2, cookies: c2 } = await getCsrf();
    const verifyRes = await request(app).post('/api/auth/verify-reset-code').set('Cookie', c2).set('x-csrf-token', t2).send({ email, code });
    expect(verifyRes.status).toBe(200);
    const { resetToken } = verifyRes.body.data as { resetToken: string };

    const { token: t3, cookies: c3 } = await getCsrf();
    const r = await request(app).post('/api/auth/reset-password').set('Cookie', c3).set('x-csrf-token', t3).send({ email, resetToken, newPassword: 'NewPass789!' });
    expect(r.status).toBe(200);

    const row = await query<{ used_at: Date | null }>('SELECT used_at FROM password_reset_codes WHERE user_id = $1', [userId]);
    expect(row.rows[0]!.used_at).not.toBeNull();
  });

  it('rejects reuse of a reset token after a successful reset', async () => {
    const email = uniqueEmail();
    await registerAndLogin(email);

    const { token: t1, cookies: c1 } = await getCsrf();
    await request(app).post('/api/auth/forgot-password').set('Cookie', c1).set('x-csrf-token', t1).send({ email });

    const { token: t2, cookies: c2 } = await getCsrf();
    const verifyRes = await request(app).post('/api/auth/verify-reset-code').set('Cookie', c2).set('x-csrf-token', t2).send({ email, code: lastSentCode! });
    expect(verifyRes.status).toBe(200);
    const { resetToken } = verifyRes.body.data as { resetToken: string };

    const { token: t3, cookies: c3 } = await getCsrf();
    const r1 = await request(app).post('/api/auth/reset-password').set('Cookie', c3).set('x-csrf-token', t3).send({ email, resetToken, newPassword: 'NewPass789!' });
    expect(r1.status).toBe(200);

    // Replay
    const { token: t4, cookies: c4 } = await getCsrf();
    const replay = await request(app).post('/api/auth/reset-password').set('Cookie', c4).set('x-csrf-token', t4).send({ email, resetToken, newPassword: 'AnotherPass1!' });
    expect(replay.status).toBe(400);
    expect(replay.body.code).toBe('INVALID_RESET_TOKEN');
  });

  it('invalidates active login sessions after reset', async () => {
    const email = uniqueEmail();
    const { cookies: sessionCookies } = await registerAndLogin(email);

    // Verify the session is valid
    const me1 = await request(app).get('/api/auth/me').set('Cookie', sessionCookies);
    expect(me1.body.data.user).not.toBeNull();

    // Full reset flow
    const { token: t1, cookies: c1 } = await getCsrf();
    await request(app).post('/api/auth/forgot-password').set('Cookie', c1).set('x-csrf-token', t1).send({ email });

    const { token: t2, cookies: c2 } = await getCsrf();
    const verifyRes = await request(app).post('/api/auth/verify-reset-code').set('Cookie', c2).set('x-csrf-token', t2).send({ email, code: lastSentCode! });
    expect(verifyRes.status).toBe(200);
    const { resetToken } = verifyRes.body.data as { resetToken: string };

    const { token: t3, cookies: c3 } = await getCsrf();
    const r = await request(app).post('/api/auth/reset-password').set('Cookie', c3).set('x-csrf-token', t3).send({ email, resetToken, newPassword: 'NewSess789!' });
    expect(r.status).toBe(200);

    // Original session should now be invalid
    const me2 = await request(app).get('/api/auth/me').set('Cookie', sessionCookies);
    expect(me2.body.data.user).toBeNull();
  });
});
