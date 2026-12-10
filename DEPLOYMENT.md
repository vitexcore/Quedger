# Deployment Guide

Quedger has a Vercel frontend configuration (`packages/frontend/vercel.json`) and a Render backend Blueprint (`render.yaml`). This guide prepares a **sandbox deployment**. It does not certify the application for production financial use or enable real payments.

## Before deploying

- Use synthetic data and a dedicated remote PostgreSQL database. Configure a migration identity separately from the least-privilege application identity.
- Set the frontend's exact public origin and backend's exact public origin. Use HTTPS on both.
- Do not paste credentials into Git, build logs, tickets, or chat. Set them in the platform's secret environment-variable settings.
- Keep Paystack unset to disable checkout initialization, or use a Paystack test key only. Live keys are rejected by the current implementation.
- Merchant subaccounts are enabled by default in production. Registration resolves and confirms a Nigerian bank account through Paystack, creates one subaccount per store, and retains only its Paystack subaccount code. Checkout sends NGN payments to that subaccount with a 0% platform share and the subaccount bearing Paystack processing fees.
- Paystack settlement follows the provider's settlement schedule; it is not an instant payout at the moment a charge succeeds. Paystack may hold a new subaccount's first settlement until manual verification. Quedger blocks checkout until Paystack reports the subaccount active and verified.
- Review the outstanding release blockers below before exposing a deployment to customers.

## Vercel frontend

1. Import the repository into Vercel and set **Root Directory** to `packages/frontend`, **Framework Preset** to Vite, and **Output Directory** to `dist` with the override enabled. The matching `packages/frontend/vercel.json` provides the monorepo install/build commands, SPA fallback, API proxy, and security headers.
2. Replace `YOUR_BACKEND_URL` in the `/api/(.*)` rewrite with the backend hostname, without `https://` or a path (for example `quedger-api.onrender.com`). The rewrite sends browser API requests through the frontend origin to the backend. Do not deploy while the placeholder remains.
3. Add the Vercel site's exact HTTPS origin to the backend `CORS_ORIGIN` and use secure session cookies appropriate for the proxy deployment. Set `PAYSTACK_CALLBACK_URL` to the backend's public HTTPS callback URL.
4. `VITE_API_URL` can remain unset when the proxy rewrite is configured, because the frontend calls relative `/api` and `/health` paths. If you set it, it must be an absolute HTTPS backend origin. Never put secrets in `VITE_` variables.
5. Use HTTPS preview and production domains. Avoid sharing preview deployments containing real customer data.

The frontend build no longer publishes JavaScript source maps. Theme initialization is loaded from a same-origin static script so the configured script CSP does not need `unsafe-inline`. The standalone Vercel config has not been deployed from this environment; verify its external rewrite after setting the real backend hostname.

## Render backend

1. Create a Render PostgreSQL database and a restricted runtime database role, then create a separate migration role with the schema privileges required by the SQL migrations. Keep backups enabled and test a restore before using valuable data. Render's Blueprint intentionally does not provision a database or assume the default owner role is suitable for runtime.
2. Import the repository as a Render Blueprint and select `render.yaml`. The build runs from the monorepo root, installs from the checked-in pnpm lockfile, and builds the shared package and backend.
3. Because Render's `preDeployCommand` is not supported on the Free plan, `render.yaml` runs `pnpm db:migrate && node packages/backend/dist/server.js` in `startCommand` so pending SQL migrations apply on startup before the server binds. On paid plans or multi-instance deployments, move `pnpm db:migrate` to `preDeployCommand` instead of running migrations from every app instance.
4. Use the database's **external** connection string for both database roles, with its hostname intact. The backend requires TLS and validates the database certificate (`DB_SSL=true`); Render's internal PostgreSQL URL uses a self-signed certificate and does not work with this strict validation setting. If PostgreSQL external access is restricted by IP, allow the Render service's current outbound IP ranges. Keep the service and database in the Frankfurt region where practical; external PostgreSQL connections traverse the network and can add latency.
5. Set the Blueprint's prompted `CORS_ORIGIN` to the exact HTTPS origin of the frontend, without a trailing slash or path. The backend health check is `/health`; it reports 503 when PostgreSQL is unavailable. Render's HTTP health probe uses the service's internal HTTP hop, so only this read-only health endpoint is allowed over that hop. Application routes still require HTTPS.
6. Render terminates public TLS and forwards requests to the app over HTTP. The backend trusts one proxy hop, and the service listens on Render's `PORT`.

## Backend environment

Set these values in the backend service environment (not in frontend build settings):

| Variable | Deployment value |
|---|---|
| `NODE_ENV` | `production` |
| `PORT` | Set by Render; otherwise defaults to `3001` |
| `DATABASE_URL` | Render PostgreSQL external connection string for the restricted runtime identity |
| `MIGRATION_DATABASE_URL` | Separate migration-role connection string, used only by `pnpm db:migrate`; the normal service pool continues to use `DATABASE_URL` |
| `DB_SSL` | `true`; the external database certificate must validate |
| `DB_POOL_MAX` | Blueprint defaults to 5; keep total connections within the database limit across all instances and migration jobs |
| `SESSION_SECRET` | Unique random value of at least 32 characters; generate with `openssl rand -base64 48` |
| `CORS_ORIGIN` | Exact HTTPS frontend origin(s), comma-separated, no paths |
| `CROSS_ORIGIN_COOKIES` | `false` for the default Vercel `/api` proxy (SameSite=Lax session/CSRF cookies). Set `true` only when the browser calls the Render API origin directly |
| `PAYSTACK_CALLBACK_URL` | `https://<render-api-host>/api/checkout/paystack/callback` |
| `PAYSTACK_SECRET_KEY` | Test secret key (`sk_test_...`) required for merchant subaccount onboarding and checkout; live keys are rejected |
| `PAYSTACK_SUBACCOUNTS_REQUIRED` | `true` in production (default); set `true` in test environments to require verified settlement before checkout. Bank details are collected after login in Store Settings, not during registration |
| `PAYSTACK_WEBHOOK_SECRET` | Paystack webhook signing secret (`whsec_...`) for timestamped `Paystack-Signature` validation; keep blank only while using the legacy signed header |
| `AI_API_KEY` | Optional server-side provider key; omit to use deterministic fallback responses |
| `AI_MODEL` / `AI_MAX_TOKENS` | Optional model and response budget |
| `ANALYTICS_TIMEZONE` | Optional IANA timezone; defaults to `Africa/Lagos` | Do not copy those HTTP origins or `DB_SSL=false` into production. `packages/frontend/.env.example` contains only the public API-origin placeholder. Set secrets in Render's service environment; do not put secret values in `render.yaml` or browser-facing `VITE_` variables. With subaccounts required, omitting `PAYSTACK_SECRET_KEY` intentionally blocks post-login settlement verification and checkout; account registration still succeeds without bank details.

## Database migration and rollback

The Render Blueprint runs `pnpm db:migrate` on startup before launching `node packages/backend/dist/server.js`, using `MIGRATION_DATABASE_URL` first and falling back only to `DATABASE_URL_UNPOOLED` (never the pooled `DATABASE_URL`). Set one of those direct connection strings explicitly in both local and hosted environments. Keep a verified backup before schema changes; rollback migration files are not a substitute for restoring and validating a backup. The app needs only runtime table privileges after migration; avoid granting schema-owner privileges to the runtime user.

For Paystack webhooks, prefer the current timestamped `Paystack-Signature` header and configure its `whsec_...` signing secret. The backend validates the timestamp within a five-minute window and checks the HMAC against the unmodified raw request body. The older `x-paystack-signature` format remains a compatibility fallback while Paystack sends it. Configure and verify separate test/live endpoints and signing secrets in Paystack; this repository currently accepts test secret keys only. In production mode, a successful webhook must also contain the same Paystack subaccount code that was snapshotted when the transaction was initialized.

Before changing or rolling back a deployed schema, confirm that the previous application version remains compatible. Migration and recovery procedures have not been exercised against a production-sized database.

## Deployment verification

After deployment:

1. Confirm `/health` returns HTTP 200 and `services.database` is `ok` on both the Render URL and the Vercel `/health` rewrite.
2. Confirm the frontend loads from HTTPS and API requests use same-origin `/api` (or the configured HTTPS backend origin when `VITE_API_URL` is set).
3. Confirm a plaintext request to an application route is rejected and the HTTPS response has HSTS/security headers. `/health` is intentionally exempt from the HTTPS gate for Render's private readiness probe and contains no secrets or customer data.
4. Confirm login and registration return auth JSON (401/400/201), never a generic `500` `An unexpected error occurred.` caused by CORS middleware. Unknown `Origin` values must omit CORS headers without aborting the request.
5. Register a synthetic merchant, sign in, create a synthetic product, and confirm store isolation with a second account.
6. After deploying the proxy cookie fix, set Render `CROSS_ORIGIN_COOKIES=false` (Blueprint default) unless the browser calls Render directly. Existing Render services keep the previous env value until it is changed manually.
7. If testing checkout, use Paystack test credentials. Verify that the test subaccount is active and verified in Paystack, then verify payment through the backend webhook. Browser redirects are not payment evidence.
8. Confirm no secret value appears in the frontend bundle, responses, or logs. Keep secrets in the platform settings and rotate any value accidentally exposed.
9. Confirm database backups and a restore procedure before storing valuable data.
10. Ensure `CORS_ORIGIN` lists every browser-facing frontend origin that calls the API directly (exact HTTPS origins, comma-separated). Preview aliases that only use the Vercel `/api` rewrite do not need to be listed after the CORS non-throwing fix, because same-origin proxied responses do not require `Access-Control-Allow-Origin`.

## Release blockers and limits

This project is not ready for production financial use. Before production exposure, complete and independently review at least the following:

- Email verification and a secure recovery flow are not implemented.
- MFA enrollment, challenge, recovery, and enforcement for sensitive account changes are not implemented.
- Browser-side request signing is not an available security boundary: any browser-held signing secret can be read by the client. Use a standard asymmetric device-authentication design only if a concrete threat model requires it. HTTPS and CSRF are the current request protections.
- Login, assistant, and checkout rate limits use per-process memory and are not shared or durable across replicas. Use a shared store before horizontal scaling.
- Paystack is test-key only. Subaccount onboarding and split routing are implemented, but have not been exercised against Paystack from this environment. Live credentials, production webhook delivery, reconciliation, refunds, and live-money security review are not configured.
- A Paystack timeout during subaccount creation can leave a provider-side subaccount without a Quedger store record. The request includes the Quedger store ID as provider metadata for reconciliation, but the provider API does not offer an idempotency key for subaccount creation. Check/reconcile provider subaccounts before retrying an ambiguous registration.
- No independent penetration test, representative load test, full keyboard/screen-reader audit, or production backup-restore test has been performed. The millions-of-users target is unmeasured.

The deployment manifests are operational templates, not evidence of production readiness. Do not enable live payments or use real customer data until these release blockers and applicable compliance requirements are resolved.

## Preparation checks (2026-11-22)

- `env VITE_API_URL=https://api.example.com pnpm build` passed. The API origin was a build-time placeholder, not a deployed service.
- `pnpm test` passed: backend 10 suites / 211 tests and frontend 45 tests.
- `pnpm audit --prod` reported no known vulnerabilities.
- The compiled production app rejected a plaintext request with `426 HTTPS_REQUIRED` using synthetic environment values.
- Both local development services responded successfully; backend health reported the database as `ok`.
- `git diff --check` and Vercel/Railway manifest JSON parsing passed. No `.env` files are tracked by Git.
- `pnpm lint` could not run because ESLint is not installed in this workspace.

No external Vercel/Railway deployment, production database TLS handshake, domain/CORS configuration, webhook delivery, backup restore, or production-sized load test was performed.

## Payment environment management — deployment notes

Migration `0014_payment_environment` must be applied before the payment environment UI or admin API will work. It is included in the versioned migration set and runs automatically via `pnpm db:migrate`. The migration:

- Creates `platform_settings` and seeds `payment_environment = 'test'`
- Creates `payment_environment_audit` for the immutable environment change history
- Adds `payment_env` column to `transactions` (backfills existing rows as `'test'`)

**New backend environment variables** (see `.env.example` for full detail):

| Variable | Required for Live Mode | Notes |
|---|---|---|
| `PAYMENT_ENVIRONMENT` | No | Startup default (`test`). DB value takes precedence. |
| `PAYSTACK_TEST_SECRET_KEY` | No | Alias for `PAYSTACK_SECRET_KEY`. |
| `PAYSTACK_LIVE_SECRET_KEY` | **Yes** | `sk_live_...`. Server-side only. Never commit. |
| `PAYSTACK_TEST_WEBHOOK_SECRET` | No | Alias for `PAYSTACK_WEBHOOK_SECRET`. |
| `PAYSTACK_LIVE_WEBHOOK_SECRET` | **Yes** | Required for live webhook signature verification. |

Admin role must be assigned manually:

```sql
UPDATE users SET role = 'admin' WHERE email = 'your-admin@example.com';
```

The `PAYSTACK_LIVE_SECRET_KEY` is validated server-side before Live Mode can be activated. If it is absent or not a `sk_live_...` key, the switch is blocked with `422 LIVE_CREDENTIALS_MISSING`. Secret keys are never returned through any API response.

Do not set `PAYMENT_ENVIRONMENT=live` on a new deployment unless all live credentials and merchant verification are confirmed. The default (`test`) is safe.

## Merchant subaccount implementation checks (2026-11-29)

- `pnpm build` passed for shared, backend, and frontend packages.
- Focused mocked backend tests passed for Paystack bank filtering, account resolution, subaccount creation payload, split initialization, active/verified gating, and webhook signature validation (2 suites / 9 tests).
- `git diff --check` passed. No live or sandbox Paystack API call was made; registration, provider account verification, provider settlement timing, and webhook delivery still require a Paystack test account and a publicly reachable test deployment.
- Migration `0010_merchant_paystack_subaccounts` has not been applied to a hosted database. Apply it through the Render migration release step before serving the new backend.
- Because Paystack's create-subaccount endpoint has no idempotency key, manually reconcile provider subaccounts using their Quedger store ID metadata after an ambiguous timeout before retrying registration.

## Render preparation checks (2026-11-29)

- `render.yaml` parsed successfully with PyYAML. `pnpm install --frozen-lockfile` completed without changing the lockfile.
- `pnpm build` passed for shared, backend, and frontend packages.
- A production-mode local probe confirmed plain HTTP application routes return `426 HTTPS_REQUIRED`, while `/health` remains probeable and returns `503` when the configured database is unreachable. The health route runs before CORS and database-backed session middleware so it can report database readiness reliably.
- Frontend tests passed (45 tests). Backend tests were attempted using synthetic local database credentials but could not run successfully because the configured local PostgreSQL server rejected those credentials (159 failures; 52 passed). No existing database credentials were inspected or changed.
- No Render Blueprint sync/deploy, Render PostgreSQL TLS connection, real migration, frontend domain/CORS handshake, Paystack subaccount or webhook, or backup/restore was performed. Those must be checked in the Render account before treating the service as deployable.

## Vercel static frontend and backend middleware checks (2026-11-29)

- The Vercel project root config is `packages/frontend/vercel.json`; it keeps the prior security headers unchanged, builds the pnpm workspace, publishes `dist`, proxies `/api/*`, and falls back to `index.html`. Replace `YOUR_BACKEND_URL` before deployment.
- `pnpm build` from `packages/frontend` passed and produced `dist/index.html`. `pnpm --filter @quedger/backend build` passed. `git diff --check` passed, and the only Vercel config under `packages/` is `packages/frontend/vercel.json`.
- Backend controls are wired with Helmet, CORS, express-rate-limit, express-slow-down, Joi registration validation, Argon2id, server-side cookie sessions, cookie-parser, dotenv, HPP, CSRF protection, parameterized `pg` queries, and Pino HTTP logging. JWT is not installed because authentication uses server-side sessions. Request logs omit URLs, headers, bodies, and client IPs.
- `pnpm audit --prod` reported no known vulnerabilities after pinning the transitive Zod peer used by OpenAI to patched `4.6.7`. `npm audit` could not run because this pnpm workspace has no npm package-lock; no npm lockfile was created.
- No Vercel deployment or external API proxy check was performed. Recheck the rewrite, session cookies, CORS, and callback URL in a Vercel preview after setting the real backend hostname.
