/**
 * Admin API routes — platform administrator endpoints.
 *
 * All routes require: authenticated session + role = 'admin'.
 * Role is verified server-side from the database, never from client claims.
 *
 * Routes:
 *   GET  /api/admin/payment-environment        — read active environment + readiness
 *   POST /api/admin/payment-environment/switch — switch environment (with audit)
 *   GET  /api/admin/payment-environment/audit  — recent audit log
 */

import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth, loadUser, requireAdmin } from '../auth/middleware.js';
import {
  getActivePaymentEnvironment,
  switchPaymentEnvironment,
  getEnvironmentAuditLog,
  checkEnvironmentReadiness,
  type PaymentEnvironment,
} from '../services/paymentEnvironmentService.js';
import { config } from '../config.js';
import type { ApiSuccess, ApiError } from '@quedger/shared';

export const adminRouter = Router();

// All admin routes require authentication + admin role.
adminRouter.use(requireAuth, loadUser, requireAdmin);

// Switch operations are strictly rate-limited.
const switchLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skip: () => config.env === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, code: 'RATE_LIMITED', message: 'Too many environment switch attempts.' },
});

// ---------------------------------------------------------------------------
// GET /api/admin/payment-environment
// ---------------------------------------------------------------------------
adminRouter.get('/payment-environment', async (_req: Request, res: Response) => {
  try {
    const [current, readiness] = await Promise.all([
      getActivePaymentEnvironment(),
      Promise.resolve(checkEnvironmentReadiness()),
    ]);
    const body: ApiSuccess<{
      environment: PaymentEnvironment;
      readiness: typeof readiness;
    }> = {
      ok: true,
      data: { environment: current, readiness },
    };
    res.status(200).json(body);
  } catch (err) {
    console.error('[admin] get environment error:', err instanceof Error ? err.message : String(err));
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: 'Failed to load payment environment.' } satisfies ApiError);
  }
});

// ---------------------------------------------------------------------------
// POST /api/admin/payment-environment/switch
// ---------------------------------------------------------------------------
adminRouter.post('/payment-environment/switch', switchLimiter, async (req: Request, res: Response) => {
  const { environment, reason, confirm } = (req.body ?? {}) as Record<string, unknown>;

  if (environment !== 'test' && environment !== 'live') {
    return res.status(400).json({
      ok: false, code: 'VALIDATION_ERROR',
      message: 'environment must be "test" or "live".',
    } satisfies ApiError);
  }

  if (confirm !== true) {
    return res.status(400).json({
      ok: false, code: 'CONFIRMATION_REQUIRED',
      message: 'Send { "confirm": true } to confirm the environment switch.',
    } satisfies ApiError);
  }

  if (typeof reason !== 'string' || reason.trim().length === 0 || reason.length > 500) {
    return res.status(400).json({
      ok: false, code: 'VALIDATION_ERROR',
      message: 'A reason (1–500 characters) is required for the audit log.',
    } satisfies ApiError);
  }

  try {
    const result = await switchPaymentEnvironment({
      adminUserId: req.user!.id,
      adminEmail: req.user!.email,
      newEnvironment: environment as PaymentEnvironment,
      reason: reason.trim(),
    });
    const body: ApiSuccess<typeof result> = { ok: true, data: result };
    res.status(200).json(body);
  } catch (err) {
    const code = (err as { code?: string }).code ?? 'INTERNAL_ERROR';
    const statusCode = (err as { statusCode?: number }).statusCode ?? 500;
    const message = err instanceof Error ? err.message : 'Failed to switch payment environment.';
    if (statusCode >= 500) console.error('[admin] switch environment error:', message);
    res.status(statusCode).json({ ok: false, code, message } satisfies ApiError);
  }
});

// ---------------------------------------------------------------------------
// GET /api/admin/payment-environment/audit
// ---------------------------------------------------------------------------
adminRouter.get('/payment-environment/audit', async (_req: Request, res: Response) => {
  try {
    const log = await getEnvironmentAuditLog(50);
    const body: ApiSuccess<typeof log> = { ok: true, data: log };
    res.status(200).json(body);
  } catch (err) {
    console.error('[admin] audit log error:', err instanceof Error ? err.message : String(err));
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: 'Failed to load audit log.' } satisfies ApiError);
  }
});
