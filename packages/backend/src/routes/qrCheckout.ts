/**
 * QR Checkout routes — permanent merchant QR code and customer landing.
 *
 * Public routes (no auth):
 *   GET  /api/qr/:qrId              — resolve merchant from QR ID
 *   POST /api/qr/:qrId/manual       — create manual-amount order
 *   POST /api/qr/:qrId/cart         — create product-cart order (delegates to orderService)
 *
 * Authenticated merchant routes:
 *   GET  /api/merchant/qr           — get own QR info (authenticated)
 *   POST /api/merchant/qr/regenerate — regenerate QR ID (authenticated, CSRF)
 *
 * Security:
 *  - qrId is validated as 32-char hex before any DB query.
 *  - Internal store IDs are never exposed.
 *  - Amounts are validated on the backend; frontend totals are ignored.
 *  - Regeneration requires authenticated session and CSRF token.
 *  - Rate limits on public endpoints to prevent enumeration.
 */

import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { config } from '../config.js';
import { query } from '../db/pool.js';
import { requireAuth, loadUser } from '../auth/middleware.js';
import {
  getMerchantByQrId,
  getMerchantQRInfo,
  regenerateQrCheckoutId,
  createManualOrder,
} from '../services/qrCheckoutService.js';
import { getStoreBySlug, createOrderFromCart, CheckoutError } from '../services/orderService.js';
import type { ApiSuccess, ApiError, MerchantQRInfo, ManualCheckoutResponse } from '@quedger/shared';
import { isValidEmail } from '@quedger/shared';
import { getActivePaymentEnvironment } from '../services/paymentEnvironmentService.js';

export const qrPublicRouter = Router();
export const qrMerchantRouter = Router();

// ---------------------------------------------------------------------------
// Rate limits
// ---------------------------------------------------------------------------

const qrLookupLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  skip: () => config.env === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, code: 'RATE_LIMITED', message: 'Too many requests. Please wait.' },
});

const qrCheckoutLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  skip: () => config.env === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, code: 'RATE_LIMITED', message: 'Too many checkout requests. Please wait.' },
});

const qrRegenerateLimit = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 request per hour
  max: 5,
  skip: () => config.env === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, code: 'RATE_LIMITED', message: 'Too many regeneration requests.' },
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isValidQrId(id: unknown): id is string {
  return typeof id === 'string' && /^[0-9a-f]{32}$/.test(id);
}

// ---------------------------------------------------------------------------
// GET /api/qr/:qrId — public: resolve merchant from QR ID
// ---------------------------------------------------------------------------
qrPublicRouter.get('/:qrId', qrLookupLimit, async (req: Request, res: Response) => {
  const { qrId } = req.params;

  if (!isValidQrId(qrId)) {
    return res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', message: 'Invalid QR code.' } satisfies ApiError);
  }

  try {
    const info = await getMerchantByQrId(qrId);
    if (!info) {
      return res.status(404).json({ ok: false, code: 'NOT_FOUND', message: 'QR code not found.' } satisfies ApiError);
    }
    return res.status(200).json({ ok: true, data: info } satisfies ApiSuccess<MerchantQRInfo>);
  } catch (err) {
    console.error('[qr] lookup error:', err instanceof Error ? err.message : String(err));
    return res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: 'Failed to load merchant.' } satisfies ApiError);
  }
});

// ---------------------------------------------------------------------------
// POST /api/qr/:qrId/manual — public: create manual-amount order
// ---------------------------------------------------------------------------
qrPublicRouter.post('/:qrId/manual', qrCheckoutLimit, async (req: Request, res: Response) => {
  const { qrId } = req.params;

  if (!isValidQrId(qrId)) {
    return res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', message: 'Invalid QR code.' } satisfies ApiError);
  }

  const { amountKobos, currency, customerName, customerEmail, idempotencyKey } =
    (req.body ?? {}) as Record<string, unknown>;

  // Basic input guards before hitting the service
  if (typeof amountKobos !== 'number' || typeof currency !== 'string') {
    return res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', message: 'amountKobos (number) and currency (string) are required.' } satisfies ApiError);
  }
  if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 128) {
    return res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', message: 'idempotencyKey must be a string of 16–128 characters.' } satisfies ApiError);
  }
  if (customerEmail !== undefined && customerEmail !== null) {
    if (!isValidEmail(customerEmail)) {
      return res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', message: 'customerEmail is not a valid email address.' } satisfies ApiError);
    }
  }

  try {
    // Resolve store from QR ID
    const merchantInfo = await getMerchantByQrId(qrId);
    if (!merchantInfo) {
      return res.status(404).json({ ok: false, code: 'NOT_FOUND', message: 'QR code not found.' } satisfies ApiError);
    }

    // Look up the store ID (not in public MerchantQRInfo)
    const storeResult = await query<{ id: string }>(
      'SELECT id FROM stores WHERE qr_checkout_id = $1',
      [qrId],
    );
    const storeId = storeResult.rows[0]?.id;
    if (!storeId) {
      return res.status(404).json({ ok: false, code: 'NOT_FOUND', message: 'Store not found.' } satisfies ApiError);
    }

    const result = await createManualOrder(storeId, {
      amountKobos: amountKobos as number,
      currency: currency as string,
      customerName: (customerName as string | null | undefined) ?? undefined,
      customerEmail: (customerEmail as string | null | undefined) ?? undefined,
      idempotencyKey: idempotencyKey as string,
      paymentEnv: await getActivePaymentEnvironment(),
    });

    return res.status(201).json({ ok: true, data: result } satisfies ApiSuccess<ManualCheckoutResponse>);
  } catch (err) {
    const code = (err as { code?: string }).code ?? 'INTERNAL_ERROR';
    const statusCode = (err as { statusCode?: number }).statusCode ?? 500;
    const message = err instanceof Error ? err.message : 'Failed to create order.';
    if (statusCode < 500) {
      return res.status(statusCode).json({ ok: false, code, message } satisfies ApiError);
    }
    console.error('[qr] manual checkout error:', message);
    return res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: 'Failed to create order.' } satisfies ApiError);
  }
});

// ---------------------------------------------------------------------------
// POST /api/qr/:qrId/cart — public: create product-cart order via QR
// Delegates to existing createOrderFromCart — same validation/security.
// ---------------------------------------------------------------------------
qrPublicRouter.post('/:qrId/cart', qrCheckoutLimit, async (req: Request, res: Response) => {
  const { qrId } = req.params;

  if (!isValidQrId(qrId)) {
    return res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', message: 'Invalid QR code.' } satisfies ApiError);
  }

  const { idempotencyKey, items, customerName, customerEmail } =
    (req.body ?? {}) as Record<string, unknown>;

  try {
    // Resolve store from QR ID
    const storeResult = await query<{ id: string; slug: string }>(
      'SELECT id, slug FROM stores WHERE qr_checkout_id = $1',
      [qrId],
    );
    const storeRow = storeResult.rows[0];
    if (!storeRow) {
      return res.status(404).json({ ok: false, code: 'NOT_FOUND', message: 'QR code not found.' } satisfies ApiError);
    }

    const result = await createOrderFromCart(storeRow.id, storeRow.slug, {
      idempotencyKey: idempotencyKey as string,
      storeSlug: storeRow.slug,
      items: items as Array<{ productId: string; quantity: number }>,
      ...(customerName !== undefined ? { customerName: customerName as string } : {}),
      ...(customerEmail !== undefined ? { customerEmail: customerEmail as string } : {}),
    }, await getActivePaymentEnvironment());

    return res.status(201).json({ ok: true, data: result });
  } catch (err) {
    if (err instanceof CheckoutError) {
      return res.status(err.statusCode).json({ ok: false, code: err.code, message: err.message } satisfies ApiError);
    }
    console.error('[qr] cart checkout error:', err instanceof Error ? err.message : String(err));
    return res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: 'Failed to create order.' } satisfies ApiError);
  }
});

// ---------------------------------------------------------------------------
// GET /api/merchant/qr — authenticated: get own QR info
// ---------------------------------------------------------------------------
qrMerchantRouter.get('/', requireAuth, loadUser, async (req: Request, res: Response) => {
  const storeId = req.user?.storeId;
  if (!storeId) {
    return res.status(400).json({ ok: false, code: 'NO_STORE', message: 'No store associated with this account.' } satisfies ApiError);
  }

  try {
    const info = await getMerchantQRInfo(storeId);
    if (!info) {
      return res.status(404).json({ ok: false, code: 'NOT_FOUND', message: 'Store not found.' } satisfies ApiError);
    }
    return res.status(200).json({ ok: true, data: info } satisfies ApiSuccess<MerchantQRInfo>);
  } catch (err) {
    console.error('[qr] merchant info error:', err instanceof Error ? err.message : String(err));
    return res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: 'Failed to load QR info.' } satisfies ApiError);
  }
});

// ---------------------------------------------------------------------------
// POST /api/merchant/qr/regenerate — authenticated: regenerate QR ID
// Requires explicit confirmation flag in body to prevent accidental calls.
// ---------------------------------------------------------------------------
qrMerchantRouter.post('/regenerate', requireAuth, loadUser, qrRegenerateLimit, async (req: Request, res: Response) => {
  const storeId = req.user?.storeId;
  if (!storeId) {
    return res.status(400).json({ ok: false, code: 'NO_STORE', message: 'No store associated with this account.' } satisfies ApiError);
  }

  const { confirm } = (req.body ?? {}) as Record<string, unknown>;
  if (confirm !== true) {
    return res.status(400).json({
      ok: false,
      code: 'CONFIRMATION_REQUIRED',
      message: 'Send { "confirm": true } to confirm QR code regeneration. The old QR code will stop working immediately.',
    } satisfies ApiError);
  }

  try {
    const newId = await regenerateQrCheckoutId(storeId);
    const info = await getMerchantQRInfo(storeId);
    if (!info) {
      return res.status(404).json({ ok: false, code: 'NOT_FOUND', message: 'Store not found.' } satisfies ApiError);
    }
    return res.status(200).json({ ok: true, data: { ...info, qrCheckoutId: newId } } satisfies ApiSuccess<MerchantQRInfo>);
  } catch (err) {
    console.error('[qr] regenerate error:', err instanceof Error ? err.message : String(err));
    return res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: 'Failed to regenerate QR code.' } satisfies ApiError);
  }
});
