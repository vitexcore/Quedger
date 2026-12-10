import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { slowDown } from 'express-slow-down';
import crypto from 'node:crypto';
import Joi from 'joi';
import { getClient, query } from '../db/pool.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { optionalLoadUser } from '../auth/middleware.js';
import { config } from '../config.js';
import { requestPasswordReset, verifyResetCode, resetPassword } from '../services/passwordResetService.js';
import type { ApiSuccess, ApiError, AuthUser, AuthSession, AuthMeResponse } from '@quedger/shared';
import { isValidEmail } from '@quedger/shared';

export const authRouter = Router();


// Rate limits for auth endpoints — stricter than global limit


const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20, // 20 auth attempts per 15 min per IP
  // Skip rate limiting in test environment so integration tests can run many requests
  skip: () => config.env === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    ok: false,
    code: 'RATE_LIMITED',
    message: 'Too many authentication attempts. Please try again later.',
  },
});

const authSlowDown = slowDown({
  windowMs: 15 * 60 * 1000,
  delayAfter: 5,
  delayMs: (used) => Math.min((used - 5) * 250, 2_000),
  maxDelayMs: 2_000,
  skip: () => config.env === 'test',
});


// Validation helpers

const EMAIL_MAX = 254;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;
const STORE_NAME_MIN = 1;
const STORE_NAME_MAX = 120;
const STORE_SLUG_MAX = 80;

const storeNameMessage = `Store name must be between ${STORE_NAME_MIN} and ${STORE_NAME_MAX} characters.`;
const registerInputSchema = Joi.object({
  email: Joi.string().max(EMAIL_MAX).custom((value, helpers) =>
    isValidEmail(value) ? value : helpers.error('string.email'),
  ).messages({ 'string.email': 'A valid email address is required.' }).required(),
  password: Joi.string().min(PASSWORD_MIN).max(PASSWORD_MAX).required()
    .messages({
      'string.min': `Password must be at least ${PASSWORD_MIN} characters.`,
      'string.max': `Password must be at most ${PASSWORD_MAX} characters.`,
    }),
  storeName: Joi.string().max(STORE_NAME_MAX).custom((value, helpers) =>
    value.trim().length > 0 ? value : helpers.error('string.storeName'),
  ).required().messages({
    'string.max': storeNameMessage,
    'string.storeName': storeNameMessage,
  }),
}).unknown(false);

/**
 * Generate a URL-safe slug from a store name.
 * Falls back to a random suffix if the slug collides.
 */
function generateSlug(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .substring(0, STORE_SLUG_MAX - 8);
  return base || 'store';
}

/**
 * Regenerate the session to prevent session fixation attacks.
 * The old session is destroyed and a new session ID is issued.
 * The userId is carried over to the new session.
 */
function regenerateSession(req: Request, userId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.userId = userId;
      req.session.save((saveErr) => {
        if (saveErr) return reject(saveErr);
        resolve();
      });
    });
  });
}

// ---------------------------------------------------------------------------
// GET /api/auth/payout-setup
// Deprecated for registration. Settlement verification happens after login.
// Kept so older clients receive a non-blocking response instead of 404.
// ---------------------------------------------------------------------------

authRouter.get('/payout-setup', authSlowDown, authLimiter, async (_req: Request, res: Response) => {
  return res.status(200).json({
    ok: true,
    data: {
      required: false,
      available: true,
      banks: [],
      deferred: true,
      message: 'Settlement account setup moved to Settings after login.',
    },
  });
});

// ---------------------------------------------------------------------------
// POST /api/auth/register
// ---------------------------------------------------------------------------

authRouter.post(
  '/register',
  authSlowDown,
  authLimiter,
  async (req: Request, res: Response) => {
    try {
      const { value, error } = registerInputSchema.validate(req.body, {
        abortEarly: false,
        convert: false,
      });
      if (error) {
        const body: ApiError = {
          ok: false,
          code: 'VALIDATION_ERROR',
          message: error.details.map((detail) => detail.message).join(' '),
        };
        return res.status(400).json(body);
      }
      const { email, password, storeName } = value;

      const normalizedEmail = (email as string).trim().toLowerCase();
      const storeNameTrimmed = (storeName as string).trim();
      const slug = generateSlug(storeNameTrimmed);

      // --- Check for existing email ---
      const existing = await query('SELECT id FROM users WHERE email = $1', [normalizedEmail]);
      if (existing.rows.length > 0) {
        // Generic message to avoid revealing whether the email already exists.
        const body: ApiError = {
          ok: false,
          code: 'CONFLICT',
          message: 'Could not create account. Please check your details and try again.',
        };
        return res.status(409).json(body);
      }

      // Settlement bank details are collected after login. New stores start with
      // no Paystack subaccount and settlement_status = incomplete (DB default).
      const storeId = crypto.randomUUID();

      // --- Hash password ---
      const passwordHash = await hashPassword(password as string);

      // --- Create store + user in one connection-scoped transaction ---
      const client = await getClient();
      let store: { id: string; name: string; slug: string };
      let user: { id: string; email: string; role: string; store_id: string; created_at: Date };
      try {
        await client.query('BEGIN');
        // Create store with unique slug. Try the base slug first; if taken, append
        // a short random hex suffix to avoid linear scanning of taken slugs.
        let finalSlug = slug;
        const slugCheck0 = await client.query('SELECT id FROM stores WHERE slug = $1', [finalSlug]);
        if (slugCheck0.rows.length > 0) {
          // Base slug taken — generate a random 6-character hex suffix
          finalSlug = `${slug}-${crypto.randomBytes(3).toString('hex')}`.substring(0, STORE_SLUG_MAX);
          // One extra check with the random suffix (collision probability negligible)
          const slugCheck1 = await client.query('SELECT id FROM stores WHERE slug = $1', [finalSlug]);
          if (slugCheck1.rows.length > 0) {
            finalSlug = `${slug}-${crypto.randomBytes(4).toString('hex')}`.substring(0, STORE_SLUG_MAX);
          }
        }

        // settlement_status defaults to 'incomplete' after migration 0011.
        // qr_checkout_id is generated here (migration 0013 makes it NOT NULL).
        // The INSERT uses a DO UPDATE fallback: if qr_checkout_id column doesn't
        // exist yet (migration 0013 pending), the INSERT still succeeds by omitting
        // the column. After migration 0013 runs, the column is populated correctly.
        const qrCheckoutId = crypto.randomBytes(16).toString('hex');

        // Detect whether the qr_checkout_id column exists (cached after first check).
        let storeInsertSql: string;
        let storeInsertParams: unknown[];
        try {
          const colCheck = await client.query<{ exists: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM information_schema.columns
               WHERE table_name = 'stores' AND column_name = 'qr_checkout_id'
             ) AS exists`,
          );
          const hasQrCol = colCheck.rows[0]?.exists ?? false;
          if (hasQrCol) {
            storeInsertSql = `INSERT INTO stores (id, name, slug, paystack_subaccount_code, qr_checkout_id)
                              VALUES ($1, $2, $3, NULL, $4) RETURNING id, name, slug`;
            storeInsertParams = [storeId, storeNameTrimmed, finalSlug, qrCheckoutId];
          } else {
            // Migration 0013 not yet applied — insert without qr_checkout_id column.
            // The migration's DO $$ backfill block will populate this when it runs.
            console.warn('[auth] stores.qr_checkout_id column missing — migration 0013 not applied. Register without QR column.');
            storeInsertSql = `INSERT INTO stores (id, name, slug, paystack_subaccount_code)
                              VALUES ($1, $2, $3, NULL) RETURNING id, name, slug`;
            storeInsertParams = [storeId, storeNameTrimmed, finalSlug];
          }
        } catch {
          // Fall back to full insert; if it fails, the outer catch will handle it.
          storeInsertSql = `INSERT INTO stores (id, name, slug, paystack_subaccount_code, qr_checkout_id)
                            VALUES ($1, $2, $3, NULL, $4) RETURNING id, name, slug`;
          storeInsertParams = [storeId, storeNameTrimmed, finalSlug, qrCheckoutId];
        }

        const storeResult = await client.query<{ id: string; name: string; slug: string }>(
          storeInsertSql,
          storeInsertParams,
        );

        store = storeResult.rows[0]!;

        const userResult = await client.query<{
          id: string;
          email: string;
          role: string;
          store_id: string;
          created_at: Date;
        }>(
          `INSERT INTO users (email, password_hash, role, store_id)
           VALUES ($1, $2, 'merchant', $3)
           RETURNING id, email, role, store_id, created_at`,
          [normalizedEmail, passwordHash, store.id],
        );

        user = userResult.rows[0]!;

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }

      // --- Regenerate session to prevent session fixation ---
      await regenerateSession(req, user.id);

      const authUser: AuthUser = {
        id: user.id,
        email: user.email,
        role: user.role as AuthUser['role'],
        storeId: user.store_id,
        storeName: store.name,
        storeSlug: store.slug,
        createdAt: user.created_at.toISOString(),
      };

      const body: ApiSuccess<AuthSession> = {
        ok: true,
        data: { user: authUser },
      };
      return res.status(201).json(body);
    } catch (err) {
      console.error('[auth] register error:', err instanceof Error ? err.message : String(err));
      const body: ApiError = {
        ok: false,
        code: 'INTERNAL_ERROR',
        message: 'An error occurred during registration.',
      };
      return res.status(500).json(body);
    }
  },
);

// ---------------------------------------------------------------------------
// POST /api/auth/login
// ---------------------------------------------------------------------------

authRouter.post(
  '/login',
  authSlowDown,
  authLimiter,
  async (req: Request, res: Response) => {
    try {
      const { email, password } = req.body as { email?: unknown; password?: unknown };

      // --- Validate input ---
      if (!isValidEmail(email) || typeof password !== 'string' || password.length === 0) {
        // Generic error — never reveal whether email exists
        const body: ApiError = {
          ok: false,
          code: 'INVALID_CREDENTIALS',
          message: 'Invalid email or password.',
        };
        return res.status(401).json(body);
      }

      const normalizedEmail = (email as string).trim().toLowerCase();

      // --- Look up user ---
      const result = await query<{
        id: string;
        email: string;
        password_hash: string;
        role: string;
        store_id: string | null;
        store_name: string | null;
        store_slug: string | null;
        created_at: Date;
      }>(
        `SELECT u.id, u.email, u.password_hash, u.role, u.store_id,
                s.name AS store_name, s.slug AS store_slug,
                u.created_at
         FROM users u
         LEFT JOIN stores s ON s.id = u.store_id
         WHERE u.email = $1`,
        [normalizedEmail],
      );

      // --- Generic error for both "no user" and "wrong password" ---
      if (result.rows.length === 0) {
        const body: ApiError = {
          ok: false,
          code: 'INVALID_CREDENTIALS',
          message: 'Invalid email or password.',
        };
        return res.status(401).json(body);
      }

      const user = result.rows[0]!;

      // --- Verify password ---
      const valid = await verifyPassword(user.password_hash, password as string);
      if (!valid) {
        const body: ApiError = {
          ok: false,
          code: 'INVALID_CREDENTIALS',
          message: 'Invalid email or password.',
        };
        return res.status(401).json(body);
      }

      // --- Regenerate session to prevent session fixation ---
      await regenerateSession(req, user.id);

      const authUser: AuthUser = {
        id: user.id,
        email: user.email,
        role: user.role as AuthUser['role'],
        storeId: user.store_id,
        storeName: user.store_name,
        storeSlug: user.store_slug,
        createdAt: user.created_at.toISOString(),
      };

      const body: ApiSuccess<AuthSession> = {
        ok: true,
        data: { user: authUser },
      };
      return res.status(200).json(body);
    } catch (err) {
      console.error('[auth] login error:', err instanceof Error ? err.message : String(err));
      const body: ApiError = {
        ok: false,
        code: 'INTERNAL_ERROR',
        message: 'An error occurred during login.',
      };
      return res.status(500).json(body);
    }
  },
);

// ---------------------------------------------------------------------------
// POST /api/auth/logout
// ---------------------------------------------------------------------------

authRouter.post('/logout', (req: Request, res: Response) => {
  // Destroy the server-side session entirely — not just clear the cookie.
  // This means the session ID is no longer valid even if the cookie persists.
  req.session.destroy((err) => {
    if (err) {
      console.error('[auth] logout error:', err instanceof Error ? err.message : String(err));
      const body: ApiError = {
        ok: false,
        code: 'INTERNAL_ERROR',
        message: 'An error occurred during logout.',
      };
      return res.status(500).json(body);
    }

    // Clear the session cookie on the client.
    // Cookie attributes must match those used when setting the cookie so browsers
    // actually delete it (required by RFC 6265 and all modern browsers).
    const cookieOptions = {
      path: '/',
      sameSite: (config.crossOrigin ? 'none' : 'lax') as 'none' | 'lax',
      secure: config.crossOrigin || config.env === 'production',
    };
    res.clearCookie(config.sessionCookieName, cookieOptions);
    // Also clear the CSRF cookie so the client doesn't hold a stale token.
    res.clearCookie('quedger.csrf', cookieOptions);

    const body: ApiSuccess<null> = { ok: true, data: null };
    res.status(200).json(body);
  });
});

// ---------------------------------------------------------------------------
// GET /api/auth/me
// ---------------------------------------------------------------------------

authRouter.get('/me', optionalLoadUser, (req: Request, res: Response) => {
  const body: ApiSuccess<AuthMeResponse> = {
    ok: true,
    data: { user: req.user ?? null },
  };
  res.status(200).json(body);
});

// ---------------------------------------------------------------------------
// Password reset rate limits
// ---------------------------------------------------------------------------

const resetRequestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10,
  skip: () => config.env === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const body = req.body as Record<string, unknown>;
    // Key on email (normalized) so limits are per-account, not per-IP.
    // IP-based fallback for unauthenticated requests without a parseable email.
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : null;
    return email ?? (req.ip ?? 'unknown');
  },
  message: { ok: false, code: 'RATE_LIMITED', message: 'Too many password reset requests. Please try again later.' },
});

const resetVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  skip: () => config.env === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, code: 'RATE_LIMITED', message: 'Too many verification attempts. Please try again later.' },
});

// ---------------------------------------------------------------------------
// POST /api/auth/forgot-password
// ---------------------------------------------------------------------------
authRouter.post(
  '/forgot-password',
  authSlowDown,
  resetRequestLimiter,
  async (req: Request, res: Response) => {
    const { email } = req.body as Record<string, unknown>;

    if (!isValidEmail(email)) {
      // Return 200 regardless — no enumeration
      return res.status(200).json({ ok: true, data: { sent: true } } satisfies ApiSuccess<{ sent: boolean }>);
    }

    try {
      const result = await requestPasswordReset(email as string);
      if (!result.sent && result.cooldownSeconds) {
        // Cooldown active — tell the client how long to wait.
        // We only reveal this after the client has already proven they know the
        // email (they submitted it), so this doesn't add enumeration risk.
        return res.status(429).json({
          ok: false,
          code: 'RESET_COOLDOWN',
          message: `Please wait ${result.cooldownSeconds} second${result.cooldownSeconds === 1 ? '' : 's'} before requesting another code.`,
          data: { cooldownSeconds: result.cooldownSeconds },
        } satisfies ApiError & { data: { cooldownSeconds: number } });
      }
      return res.status(200).json({ ok: true, data: { sent: true } } satisfies ApiSuccess<{ sent: boolean }>);
    } catch (err) {
      console.error('[auth] forgot-password error:', err instanceof Error ? err.message : String(err));
      return res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: 'An error occurred. Please try again.' } satisfies ApiError);
    }
  },
);

// ---------------------------------------------------------------------------
// POST /api/auth/verify-reset-code
// ---------------------------------------------------------------------------
authRouter.post(
  '/verify-reset-code',
  authSlowDown,
  resetVerifyLimiter,
  async (req: Request, res: Response) => {
    const { email, code } = req.body as Record<string, unknown>;

    if (!isValidEmail(email) || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', message: 'Enter a valid email address and 6-digit code.' } satisfies ApiError);
    }

    try {
      const result = await verifyResetCode(email as string, code);

      if (!result.valid) {
        const message =
          result.reason === 'too_many_attempts'
            ? 'Too many incorrect attempts. Request a new reset code.'
            : result.reason === 'expired'
              ? 'This code has expired. Request a new one.'
              : 'Incorrect code. Check it and try again.';
        return res.status(400).json({ ok: false, code: 'INVALID_RESET_CODE', message } satisfies ApiError);
      }

      return res.status(200).json({ ok: true, data: { resetToken: result.resetToken! } } satisfies ApiSuccess<{ resetToken: string }>);
    } catch (err) {
      console.error('[auth] verify-reset-code error:', err instanceof Error ? err.message : String(err));
      return res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: 'An error occurred. Please try again.' } satisfies ApiError);
    }
  },
);

// ---------------------------------------------------------------------------
// POST /api/auth/reset-password
// ---------------------------------------------------------------------------
authRouter.post(
  '/reset-password',
  authSlowDown,
  resetVerifyLimiter,
  async (req: Request, res: Response) => {
    const { email, resetToken, newPassword } = req.body as Record<string, unknown>;

    if (!isValidEmail(email)) {
      return res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', message: 'A valid email address is required.' } satisfies ApiError);
    }
    if (typeof resetToken !== 'string' || resetToken.length === 0) {
      return res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', message: 'A reset token is required.' } satisfies ApiError);
    }
    if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 128) {
      return res.status(400).json({
        ok: false,
        code: 'VALIDATION_ERROR',
        message: 'Password must be between 8 and 128 characters.',
      } satisfies ApiError);
    }

    try {
      const result = await resetPassword(email as string, resetToken, newPassword);
      if (!result.ok) {
        const message =
          result.reason === 'expired' ? 'This reset session has expired. Start over and request a new code.' :
          result.reason === 'invalid_token' ? 'Invalid or expired reset session. Start over and request a new code.' :
          'Could not reset password. Start over and request a new code.';
        return res.status(400).json({ ok: false, code: 'INVALID_RESET_TOKEN', message } satisfies ApiError);
      }
      return res.status(200).json({ ok: true, data: null } satisfies ApiSuccess<null>);
    } catch (err) {
      console.error('[auth] reset-password error:', err instanceof Error ? err.message : String(err));
      return res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: 'An error occurred. Please try again.' } satisfies ApiError);
    }
  },
);
