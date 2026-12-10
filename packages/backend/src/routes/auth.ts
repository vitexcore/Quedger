import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { slowDown } from 'express-slow-down';
import crypto from 'node:crypto';
import Joi from 'joi';
import { getClient, query } from '../db/pool.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { optionalLoadUser } from '../auth/middleware.js';
import { config } from '../config.js';
import {
  createPaystackSubaccount,
  deactivatePaystackSubaccount,
  isPaystackConfigured,
  listPaystackBanks,
  resolvePaystackBankAccount,
} from '../services/paystackService.js';
import type { ApiSuccess, ApiError, AuthUser, AuthSession, AuthMeResponse } from '@quedger/shared';
import { isValidEmail, isNonEmptyString } from '@quedger/shared';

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
  bankCode: Joi.string(),
  accountNumber: Joi.string(),
  accountName: Joi.string().max(120),
  payoutConsent: Joi.boolean(),
}).unknown(false);

function normalizeAccountName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleUpperCase('en-NG');
}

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
// POST /api/auth/register
// ---------------------------------------------------------------------------

authRouter.get('/payout-setup', authSlowDown, authLimiter, async (_req: Request, res: Response) => {
  if (!config.paystackSubaccountsRequired) {
    return res.status(200).json({ ok: true, data: { required: false, available: true, banks: [] } });
  }
  if (!isPaystackConfigured()) {
    return res.status(200).json({ ok: true, data: { required: true, available: false, banks: [] } });
  }
  try {
    const banks = await listPaystackBanks();
    return res.status(200).json({ ok: true, data: { required: true, available: true, banks } });
  } catch {
    return res.status(200).json({ ok: true, data: { required: true, available: false, banks: [] } });
  }
});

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
      const { email, password, storeName, bankCode, accountNumber, accountName, payoutConsent } = value;

      // --- Validate input ---
      const errors: string[] = [];

      if (config.paystackSubaccountsRequired) {
        // Paystack bank codes are mostly numeric but include alphanumeric values
        // such as "035A", "MFB50094", and "FC40163". Reject only empty/odd shapes.
        if (typeof bankCode !== 'string' || !/^[A-Za-z0-9]{2,12}$/.test(bankCode)) {
          errors.push('Select a valid bank.');
        }
        if (typeof accountNumber !== 'string' || !/^\d{10}$/.test(accountNumber)) {
          errors.push('Enter a valid 10-digit bank account number.');
        }
        if (!isNonEmptyString(accountName, 120)) {
          errors.push('Enter the account holder name shown by your bank.');
        }
        if (payoutConsent !== true) {
          errors.push('Confirm that Paystack may settle this store’s payments to the selected account.');
        }
      }

      if (errors.length > 0) {
        const body: ApiError = {
          ok: false,
          code: 'VALIDATION_ERROR',
          message: errors.join(' '),
        };
        return res.status(400).json(body);
      }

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

      // Verify the merchant-provided destination with Paystack before creating
      // the subaccount. Account numbers are sent only to Paystack and are never
      // written to Quedger's database or logs.
      const storeId = crypto.randomUUID();
      let subaccountCode: string | null = null;
      if (config.paystackSubaccountsRequired) {
        if (!isPaystackConfigured()) {
          return res.status(503).json({
            ok: false,
            code: 'PAYOUT_SETUP_UNAVAILABLE',
            message: 'Payout account setup is temporarily unavailable. Please try again later.',
          } satisfies ApiError);
        }
        try {
          const resolved = await resolvePaystackBankAccount(accountNumber as string, bankCode as string);
          if (normalizeAccountName(resolved.accountName) !== normalizeAccountName(accountName as string)) {
            return res.status(400).json({
              ok: false,
              code: 'PAYOUT_ACCOUNT_NAME_MISMATCH',
              message: 'The account name does not match the bank’s verified name. Check the details and try again.',
            } satisfies ApiError);
          }
          subaccountCode = await createPaystackSubaccount({
            storeId,
            businessName: storeNameTrimmed,
            contactEmail: normalizedEmail,
            accountHolderName: resolved.accountName,
            bankCode: bankCode as string,
            accountNumber: accountNumber as string,
          });
        } catch {
          return res.status(503).json({
            ok: false,
            code: 'PAYOUT_SETUP_UNAVAILABLE',
            message: 'We could not verify or connect this payout account. Check the details or try again later.',
          } satisfies ApiError);
        }
      }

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

        const storeResult = await client.query<{ id: string; name: string; slug: string }>(
          `INSERT INTO stores (id, name, slug, paystack_subaccount_code)
           VALUES ($1, $2, $3, $4) RETURNING id, name, slug`,
          [storeId, storeNameTrimmed, finalSlug, subaccountCode],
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
        if (subaccountCode) await deactivatePaystackSubaccount(subaccountCode);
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
