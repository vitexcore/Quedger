/**
 * Application configuration.
 *
 * All config is read from environment variables. This module is the single
 * source of truth for env access — never read process.env directly elsewhere.
 *
 * Security notes:
 *  - Secrets are never logged or serialised into responses.
 *  - Missing required variables throw at startup so failures are obvious.
 *  - DATABASE_URL is kept private; only the pool is exported.
 */

import 'dotenv/config';

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function optional(name: string, fallback: string): string {
  return process.env[name] ?? fallback;
}

function optionalInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) throw new Error(`Environment variable ${name} must be a positive integer`);
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 1) throw new Error(`Environment variable ${name} must be a positive integer`);
  return n;
}

function optionalBool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  return raw === 'true' || raw === '1';
}

export const config = {
  env: optional('NODE_ENV', 'development') as 'development' | 'test' | 'production',
  port: optionalInt('PORT', 3001),

  // Database — URL kept in config, never exposed via API
  db: {
    url: required('DATABASE_URL'),
    // Optional elevated connection used only by the explicit migration command.
    // Keep it unset in the web service unless migrations run as a release step.
    migrationUrl: process.env['MIGRATION_DATABASE_URL']?.trim() || process.env['DATABASE_URL_UNPOOLED']?.trim() || null,
    poolMax: optionalInt('DB_POOL_MAX', 10),
    ssl: optionalBool('DB_SSL', false),
  },

  // CORS — only the listed origin(s) are allowed
  corsOrigin: optional('CORS_ORIGIN', 'https://quedger.vercel.app'),
  // Vercel injects the current deployment hostname at runtime. Allowing this
  // exact origin supports same-domain service rewrites in preview deployments.
  vercelUrl: process.env['VERCEL_URL'] ?? null,

  // Set to true when the frontend and backend are on different origins.
  // Switches session and CSRF cookies to SameSite=None; Secure so browsers send them cross-origin.
  // Must only be enabled with HTTPS on both ends.
  crossOrigin: optionalBool('CROSS_ORIGIN_COOKIES', false),

  // Session security
  sessionSecret: required('SESSION_SECRET'),
  sessionCookieName: optional('SESSION_COOKIE_NAME', 'quedger.sid'),
  sessionMaxAge: optionalInt('SESSION_MAX_AGE', 86_400), // 24 hours in seconds

  // Feature flags
  logLevel: optional('LOG_LEVEL', 'info'),

  // Calendar timezone used for analytics date boundaries and daily grouping.
  // All analytics requests are interpreted in this single timezone, never the
  // browser's local timezone or an implicit server timezone.
  analyticsTimeZone: optional('ANALYTICS_TIMEZONE', 'Africa/Lagos'),

  // Paystack — test mode only. Use sk_test_... key.
  // Keep secret key server-side; never expose to frontend or logs.
  paystackSecretKey: process.env['PAYSTACK_SECRET_KEY'] ?? null,
  // When true, checkout/payment settlement requires a verified Paystack subaccount.
  // Registration itself never requires bank details; merchants complete settlement
  // verification after login. Defaults to true in production.
  paystackSubaccountsRequired: process.env['NODE_ENV'] === 'production'
    ? true
    : optionalBool('PAYSTACK_SUBACCOUNTS_REQUIRED', false),
  // Current Paystack webhook signing secret (whsec_...). The legacy webhook
  // signature remains supported while the Paystack secret key is active.
  paystackWebhookSecret: process.env['PAYSTACK_WEBHOOK_SECRET'] ?? null,

  // Separate test and live Paystack credentials.
  // PAYSTACK_SECRET_KEY remains as a backward-compat alias for the test key.
  paystackTestSecretKey: process.env['PAYSTACK_TEST_SECRET_KEY'] ?? process.env['PAYSTACK_SECRET_KEY'] ?? null,
  paystackLiveSecretKey: process.env['PAYSTACK_LIVE_SECRET_KEY'] ?? null,
  paystackTestWebhookSecret: process.env['PAYSTACK_TEST_WEBHOOK_SECRET'] ?? process.env['PAYSTACK_WEBHOOK_SECRET'] ?? null,
  paystackLiveWebhookSecret: process.env['PAYSTACK_LIVE_WEBHOOK_SECRET'] ?? null,

  // Active payment environment. Overridden at runtime from platform_settings DB table.
  // This env var sets the startup default only; the DB value takes precedence.
  paymentEnvironmentDefault: (process.env['PAYMENT_ENVIRONMENT'] === 'live' ? 'live' : 'test') as 'test' | 'live',

  // Callback URL for Paystack redirect after payment (must be a trusted, configured URL).
  // The callback does NOT mark payment as successful — webhook verification does.
  paystackCallbackUrl: optional('PAYSTACK_CALLBACK_URL', 'https://quedger.onrender.com/api/checkout/paystack/callback'),

  // AI assistant — OpenRouter (OpenAI-compatible API).
  // Key prefix: sk-or-v1-... Keep server-side, never expose in responses or logs.
  // Without this key the assistant returns a graceful unavailable response.
  aiApiKey: process.env['AI_API_KEY'] ?? null,
  // Model slug for OpenRouter. See https://openrouter.ai/models
  aiModel: optional('AI_MODEL', 'google/gemini-3.8-flash'),
  // Max tokens per response (controls cost and latency)
  aiMaxTokens: optionalInt('AI_MAX_TOKENS', 1024),

  // Email — Resend (https://resend.com). Required for password reset emails.
  // Key format: re_... Keep server-side only. Without this key, reset codes are
  // printed to the console in development and the endpoint returns 503 in production.
  emailApiKey: process.env['EMAIL_API_KEY'] ?? null,
  // From address for transactional emails. Must be a verified domain/address in Resend.
  emailFrom: optional('EMAIL_FROM', 'Quedger <noreply@quedger.app>'),

  // Test payment simulator.
  // When true, POST /api/checkout/test-confirm is available to simulate a
  // successful payment server-side. Controlled entirely by ENABLE_TEST_PAYMENT.
  // The backend determines this — the frontend never supplies or overrides this flag.
  // Default: true in development/test, false in production. Set ENABLE_TEST_PAYMENT=true
  // in a Render/staging environment to allow simulated confirmations in that deployment.
  enableTestPayment: process.env['NODE_ENV'] === 'production'
    ? optionalBool('ENABLE_TEST_PAYMENT', false)
    : optionalBool('ENABLE_TEST_PAYMENT', true),
} as const;

if (!['development', 'test', 'production'].includes(config.env)) {
  throw new Error('NODE_ENV must be development, test, or production');
}

// Validate the analytics timezone early so a typo fails at startup, not on a request.
try {
  new Intl.DateTimeFormat('en-US', { timeZone: config.analyticsTimeZone });
} catch {
  throw new Error(`ANALYTICS_TIMEZONE is not a valid IANA timezone: ${config.analyticsTimeZone}`);
}

if (config.env === 'production') {
  const unsafePlaceholder = /change.?me|replace.?me|example|dummy/i;
  if (config.sessionSecret.length < 32 || unsafePlaceholder.test(config.sessionSecret)) {
    throw new Error('SESSION_SECRET must be a unique random value of at least 32 characters in production');
  }
  let databaseUrl: URL;
  try {
    databaseUrl = new URL(config.db.url);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL');
  }
  if (
    !['postgres:', 'postgresql:'].includes(databaseUrl.protocol) ||
    ['localhost', '127.0.0.1', '::1', '[::1]'].includes(databaseUrl.hostname)
  ) {
    throw new Error('DATABASE_URL must point to a remote PostgreSQL service in production');
  }
  if (
    unsafePlaceholder.test(decodeURIComponent(databaseUrl.username)) ||
    unsafePlaceholder.test(decodeURIComponent(databaseUrl.password)) ||
    databaseUrl.hostname.endsWith('.example.com')
  ) {
    throw new Error('DATABASE_URL must contain real production credentials, not example placeholders');
  }
  if (!config.db.ssl) {
    throw new Error('DB_SSL=true is required for production database connections');
  }
  for (const origin of config.corsOrigin.split(',').map((value) => value.trim())) {
    let parsedOrigin: URL;
    try {
      parsedOrigin = new URL(origin);
    } catch {
      throw new Error('CORS_ORIGIN must contain valid HTTPS frontend origins in production');
    }
    if (
      parsedOrigin.protocol !== 'https:' ||
      parsedOrigin.origin !== origin ||
      ['localhost', '127.0.0.1', '::1', '[::1]'].includes(parsedOrigin.hostname)
    ) {
      throw new Error('CORS_ORIGIN must contain HTTPS origins without paths or localhost in production');
    }
  }

  if (config.vercelUrl) {
    let deploymentOrigin: URL;
    try {
      deploymentOrigin = new URL(`https://${config.vercelUrl}`);
    } catch {
      throw new Error('VERCEL_URL must be a valid deployment hostname');
    }
    if (deploymentOrigin.hostname !== config.vercelUrl || deploymentOrigin.protocol !== 'https:') {
      throw new Error('VERCEL_URL must be a hostname without a scheme or path');
    }
  }

  let callback: URL;
  try {
    callback = new URL(config.paystackCallbackUrl);
  } catch {
    throw new Error('PAYSTACK_CALLBACK_URL must be an absolute HTTPS URL in production');
  }
  if (
    callback.protocol !== 'https:' ||
    ['localhost', '127.0.0.1', '::1', '[::1]'].includes(callback.hostname) ||
    callback.pathname !== '/api/checkout/paystack/callback' ||
    callback.username.length > 0 ||
    callback.password.length > 0
  ) {
    throw new Error('PAYSTACK_CALLBACK_URL must be the public HTTPS backend callback endpoint in production');
  }
  // Allow live keys only when PAYMENT_ENVIRONMENT=live is explicitly set
  if (config.paystackTestSecretKey && !config.paystackTestSecretKey.startsWith('sk_test_')) {
    throw new Error('PAYSTACK_TEST_SECRET_KEY must be a Paystack test key (sk_test_...).');
  }
  if (config.paystackLiveSecretKey && !config.paystackLiveSecretKey.startsWith('sk_live_')) {
    throw new Error('PAYSTACK_LIVE_SECRET_KEY must be a Paystack live key (sk_live_...).');
  }
}

// Validate session secret length in production AND test — dev allows placeholder for convenience
if (config.env !== 'development' && config.sessionSecret.length < 32) {
  throw new Error('SESSION_SECRET must be at least 32 characters in production');
}
