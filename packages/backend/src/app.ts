/**
 * Express application factory.
 *
 * Security controls applied here (in order):
 *  1. helmet — restrictive HTTP security headers + CSP
 *  2. cors — explicit allowlist, not wildcard
 *  3. cookieParser — populates req.cookies (required by csrf-csrf and session)
 *  4. compression — gzip response compression
 *  5. express.json with size limit — prevents large payload DoS
 *  6. Global rate limiter — baseline abuse protection
 *  7. Session management — server-side sessions in PostgreSQL
 *  8. CSRF token endpoint — GET /api/auth/csrf-token (before protection middleware)
 *  9. CSRF protection — double-submit cookie on all /api/* state-changing requests
 * 10. Routes — all business logic
 * 11. 404 handler — no route leakage
 * 12. Global error handler — strips stack traces and secrets from responses
 */

import express, { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import cookieParser from 'cookie-parser';
import hpp from 'hpp';
import { pinoHttp } from 'pino-http';
import { config } from './config.js';
import { healthRouter } from './routes/health.js';
import { apiRouter } from './routes/api.js';
import { authRouter } from './routes/auth.js';
import { checkoutRouter, storefrontRouter, webhookRouter } from './routes/checkout.js';
import { qrPublicRouter, qrMerchantRouter } from './routes/qrCheckout.js';
import { adminRouter } from './routes/admin.js';
import { sessionMiddleware } from './auth/session.js';
import { doubleCsrfProtection, generateCsrfToken } from './auth/csrf.js';
import type { ApiError, ApiSuccess } from '@quedger/shared';

export function createApp(): express.Application {
  const app = express();

  // -------------------------------------------------------------------------
  // Trust proxy — needed when behind nginx/load balancer for real IPs in limits
  // -------------------------------------------------------------------------
  if (config.env === 'production') {
    app.set('trust proxy', 1);
  }

  // Request logs deliberately omit URLs, headers, bodies, and client IPs so
  // payment tokens, cookies, and personal data do not land in application logs.
  app.use(
    pinoHttp({
      serializers: {
        req: (req) => ({ id: req.id, method: req.method }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
      customSuccessMessage: (req, res) => `${req.method} completed with ${res.statusCode}`,
      customErrorMessage: (req, res) => `${req.method} failed with ${res.statusCode}`,
      customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
    }),
  );

  // Production traffic must arrive over TLS. When TLS terminates at a trusted
  // reverse proxy, Express uses the forwarded protocol from that proxy (trust
  // proxy is deliberately limited to one hop above). Reject plain HTTP instead
  // of redirecting state-changing requests and their bodies.
  app.use((req: Request, res: Response, next: NextFunction) => {
    // Render's private health probes connect to the service over HTTP. The
    // health response contains only readiness/version data, so allow that
    // read-only endpoint through while keeping all application routes HTTPS-only.
    if (config.env === 'production' && !req.secure && req.path !== '/health') {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(426).json({
        ok: false,
        code: 'HTTPS_REQUIRED',
        message: 'Use HTTPS to access this service.',
      } satisfies ApiError);
    }
    next();
  });

  // -------------------------------------------------------------------------
  // Security headers via helmet
  // -------------------------------------------------------------------------
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          fontSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      },
      crossOriginEmbedderPolicy: config.env === 'production', // only enable in prod; relaxed in dev for third-party assets
    }),
  );

  // Health checks must not touch CORS policy, rate limits, or the
  // PostgreSQL-backed session store. The endpoint exposes readiness/version
  // data only and reports database failure itself as 503.
  app.use('/health', healthRouter);

  // -------------------------------------------------------------------------
  // Cookie parsing — required by CORS origin detection, CSRF token generation,
  // and the session middleware. Must run before all of them.
  // -------------------------------------------------------------------------
  app.use(cookieParser());

  // -------------------------------------------------------------------------
  // CORS — explicit allowlist, not wildcard.
  //
  // Origin handling notes:
  //  - Requests with a known, explicitly allowed Origin header get full CORS
  //    response headers (required for direct cross-origin frontend → backend
  //    calls, e.g. when VITE_API_URL is set to the Render backend origin).
  //  - Requests with NO Origin header are server-to-server requests (e.g.
  //    Vercel's server-side rewrite proxying a browser request to Render, or
  //    health checks). These cannot be browser-initiated CSRF attacks — a
  //    browser always includes an Origin on cross-site requests. Passing them
  //    through without CORS headers is correct; the double-submit CSRF token
  //    is the actual protection for state-changing requests.
  //  - Unknown Origin values must NOT throw. Throwing turns into a 500 that the
  //    Vercel same-origin proxy surfaces to the browser as
  //    "An unexpected error occurred." for login/register. Use callback(null,
  //    false) so the request continues without ACAO headers: cross-origin
  //    browsers cannot read the response, while same-origin proxied requests
  //    (preview aliases, etc.) still reach auth handlers.
  // -------------------------------------------------------------------------
  const allowedOrigins = config.corsOrigin.split(',').map((o) => o.trim());
  if (config.vercelUrl) allowedOrigins.push(`https://${config.vercelUrl}`);
  if (config.env === 'production' && allowedOrigins.some((origin) => new URL(origin).protocol !== 'https:')) {
    throw new Error('CORS_ORIGIN must contain HTTPS origins in production');
  }
  app.use(
    cors({
      origin: (origin, callback) => {
        // No Origin header — server-to-server proxy (e.g. Vercel rewrite → Render).
        // Cannot be a browser CSRF attack. Allow through without CORS headers.
        if (!origin) return callback(null, false);
        // Known allowed origin — set CORS response headers.
        if (allowedOrigins.includes(origin)) return callback(null, true);
        // Unknown origin — omit CORS headers; do not abort the request with an
        // Error (that becomes a user-visible 500 through the Vercel proxy).
        return callback(null, false);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'x-csrf-token'],
    }),
  );

  // -------------------------------------------------------------------------
  // CSRF token endpoint — GET /api/auth/csrf-token
  //
  // Registered after CORS so that:
  //  - Direct cross-origin browser requests (VITE_API_URL set to backend URL)
  //    receive the Access-Control-Allow-Origin response header and succeed.
  //  - Vercel-proxied requests (no Origin header) pass through CORS and also
  //    succeed — the browser treats those as same-origin requests anyway.
  //
  // This is a GET endpoint (safe, non-state-changing). It sets the signed CSRF
  // cookie and returns the token value the frontend must include as the
  // x-csrf-token header on every state-changing request.
  //
  // Session middleware has not yet run at this point, so req.session is not
  // populated. The CSRF HMAC session identifier defaults to 'anonymous' when
  // no session cookie is present — this is correct for the double-submit
  // pattern on unauthenticated requests.
  // -------------------------------------------------------------------------
  app.get('/api/auth/csrf-token', (req: Request, res: Response) => {
    const token = generateCsrfToken(req, res);
    const body: ApiSuccess<{ token: string }> = { ok: true, data: { token } };
    res.status(200).json(body);
  });

  // -------------------------------------------------------------------------
  // Cookie parsing note — cookieParser is mounted once above (before CORS).
  // -------------------------------------------------------------------------

  // -------------------------------------------------------------------------
  // Compression
  // -------------------------------------------------------------------------
  app.use(compression());

  // -------------------------------------------------------------------------
  // Body parsing with size limits (prevents large payload attacks)
  // -------------------------------------------------------------------------

  // Raw body for Paystack webhook — MUST be registered BEFORE express.json()
  // so that the signature can be verified against the unmodified raw bytes.
  app.use('/api/webhooks/paystack', express.raw({ type: 'application/json', limit: '100kb' }));

  app.use(express.json({ limit: '100kb' }));
  app.use(express.urlencoded({ extended: true, limit: '100kb' }));

  // Remove duplicate query/body parameters on ordinary routes. Preserve the
  // raw, signature-verified Paystack webhook body unchanged.
  const preventParameterPollution = hpp();
  app.use((req, res, next) => {
    if (req.path === '/api/webhooks/paystack') return next();
    return preventParameterPollution(req, res, next);
  });

  // -------------------------------------------------------------------------
  // Global rate limit — additional per-route limits applied where needed
  // -------------------------------------------------------------------------
  app.use(
    rateLimit({
      windowMs: 15 * 60 * 1000, // 15 minutes
      max: 300,
      // Skip rate limiting in test environment so integration tests can run freely
      skip: () => config.env === 'test',
      standardHeaders: true,
      legacyHeaders: false,
      message: { ok: false, code: 'RATE_LIMITED', message: 'Too many requests. Please try again later.' },
    }),
  );

  // -------------------------------------------------------------------------
  // Session management — server-side sessions stored in PostgreSQL
  // Cookie is HttpOnly, Secure in production, SameSite=Lax
  // -------------------------------------------------------------------------
  app.use(sessionMiddleware());

  // -------------------------------------------------------------------------
  // Paystack webhook — registered BEFORE CSRF middleware.
  // Paystack uses its own HMAC-SHA512 signature verification; no CSRF token.
  // Raw body is already set up above for this path.
  // -------------------------------------------------------------------------
  app.use('/api/webhooks', webhookRouter);

  // -------------------------------------------------------------------------
  // CSRF protection — double-submit cookie pattern via csrf-csrf library.
  //
  // State-changing requests (POST, PUT, PATCH, DELETE) to /api/* must include
  // the x-csrf-token header matching the value from the CSRF cookie.
  // The CSRF token endpoint (GET /api/auth/csrf-token) is registered above.
  // -------------------------------------------------------------------------

  // Apply CSRF protection to all /api/* routes (state-changing methods only)
  app.use('/api', doubleCsrfProtection);

  // -------------------------------------------------------------------------
  // Routes
  // -------------------------------------------------------------------------
  app.use('/api/auth', authRouter);

  // Public checkout/storefront routes MUST come before apiRouter.
  app.use('/api/checkout', checkoutRouter);
  app.use('/api/storefront', storefrontRouter);

  // QR checkout — public customer routes
  app.use('/api/qr', qrPublicRouter);

  // QR checkout — authenticated merchant routes (CSRF protected via /api/* doubleCsrfProtection)
  app.use('/api/merchant/qr', qrMerchantRouter);

  // Admin platform routes — require admin role (CSRF protected via /api/* doubleCsrfProtection)
  app.use('/api/admin', adminRouter);

  // Protected merchant API routes — requireAuth is applied globally inside apiRouter
  app.use('/api', apiRouter);

  // -------------------------------------------------------------------------
  // 404 handler — returns JSON, never leaks route details
  // -------------------------------------------------------------------------
  app.use((_req: Request, res: Response) => {
    const body: ApiError = { ok: false, code: 'NOT_FOUND', message: 'The requested resource was not found.' };
    res.status(404).json(body);
  });

  // -------------------------------------------------------------------------
  // Global error handler — NEVER exposes stack traces or internal details
  // -------------------------------------------------------------------------
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    // Log the real error internally with enough context to diagnose failures.
    // Never log bodies, cookies, Authorization, or other secrets.
    const message = err instanceof Error ? err.message : String(err);
    const errCode = err instanceof Error ? (err as { code?: string }).code : undefined;
    const errStatus = err instanceof Error ? (err as { status?: number; statusCode?: number }).status
      ?? (err as { statusCode?: number }).statusCode
      : undefined;
    console.error(
      '[error]',
      `${req.method} ${req.path}`,
      message,
      errCode ? `(code=${errCode})` : '',
      typeof errStatus === 'number' ? `(status=${errStatus})` : '',
    );

    // CSRF errors — return 403 with a clear, user-friendly message.
    // csrf-csrf generates errors via http-errors with code EBADCSRFTOKEN.
    // The error message from the library is "invalid csrf token" (lowercase).
    const isCsrfError =
      errCode === 'EBADCSRFTOKEN' ||
      (err instanceof Error && err.message.toLowerCase().includes('invalid csrf token'));

    if (isCsrfError) {
      const body: ApiError = {
        ok: false,
        code: 'CSRF_ERROR',
        message: 'CSRF token validation failed. Please refresh the page and try again.',
      };
      return res.status(403).json(body);
    }

    // Legacy CORS rejection path (callback(new Error(...))). Prefer callback(null,
    // false) above so this is defense-in-depth only.
    if (err instanceof Error && /not allowed by cors/i.test(err.message)) {
      const body: ApiError = {
        ok: false,
        code: 'CORS_ERROR',
        message: 'This origin is not allowed to access the API.',
      };
      return res.status(403).json(body);
    }

    // Malformed JSON bodies from express.json()
    const isJsonParseError =
      (err instanceof SyntaxError && 'body' in err) ||
      errCode === 'entity.parse.failed';
    if (isJsonParseError) {
      const body: ApiError = {
        ok: false,
        code: 'VALIDATION_ERROR',
        message: 'Request body must be valid JSON.',
      };
      return res.status(400).json(body);
    }

    // http-errors and similar carry an explicit status — honour safe 4xx codes.
    if (typeof errStatus === 'number' && errStatus >= 400 && errStatus < 500) {
      const body: ApiError = {
        ok: false,
        code: errStatus === 403 ? 'FORBIDDEN' : 'VALIDATION_ERROR',
        message: config.env !== 'production' ? message : 'The request could not be completed.',
      };
      return res.status(errStatus).json(body);
    }

    if (config.env !== 'production') {
      // In dev, include the message to help developers; still no stack trace in body
      const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message };
      res.status(500).json(body);
    } else {
      // In production, return a generic message — never internal details
      const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' };
      res.status(500).json(body);
    }
  });

  return app;
}
