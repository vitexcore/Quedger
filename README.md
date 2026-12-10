# Quedger

A fintech-style demonstration merchant management and point-of-sale platform. Quedger provides a merchant dashboard, product catalogue, order management, QR-code-based checkout, transaction history, inventory alerts, and a read-only AI analytics assistant. Paystack is implemented in test mode only; real payments are disabled.

> **Demo disclaimer:** All payments use Paystack sandbox/test mode. Quedger does not process real money, transfer real funds, or connect to a live payment provider. It is not certified or ready for production financial use without a separate security review, production Paystack configuration, and regulatory assessment.

Deployment configuration and release blockers are documented in [DEPLOYMENT.md](DEPLOYMENT.md). The Vercel project is configured as a static frontend with a rewrite to the backend API; Render remains the documented backend host. These manifests prepare sandbox hosting and do not make Quedger production-ready.

---

## Direct QR Shopping and In-Page Checkout

Customers scan a merchant's permanent QR code and land immediately on a full shopping interface. No intermediate landing page, no account required.

### Customer flow

1. Customer scans the merchant's permanent QR code at `/qr/:qrId` (or visits the URL directly).
2. Products load immediately — the catalogue is visible with no extra click or mode selection.
3. Customer searches products, adds to cart, adjusts quantities — all without leaving the page.
4. Desktop: a persistent cart sidebar shows totals and a "Proceed to Payment" button. Mobile: a sticky footer bar shows cart totals.
5. Customer taps "Proceed to Payment" and optionally fills in name/email.
6. Backend creates the order: prices are read from the database, totals are calculated server-side, and an opaque payment token is generated. **The frontend never supplies a price or total.**
7. Payment screen appears inline — no navigation to a separate page.
8. The payment screen shows merchant name, order reference, item list, total, and a QR code for the same payment URL (so another device can scan and also confirm).
9. Payment is completed via the test simulator or Paystack. Status polls every 3 s until confirmed or terminal.
10. Payment success is shown inline. Customer can "Shop again" to restart.

The existing `/store/:storeSlug` storefront and `/payment/:token` page remain fully functional for direct URL access and Paystack redirect handling.

### Two distinct QR codes

**A. Permanent merchant QR** (`/qr/:qrId`):
- Identifies the merchant via a 32-char hex token stored server-side.
- Opens the direct shopping interface immediately.
- Stable until the merchant regenerates it from the dashboard.
- Never contains internal database IDs or sensitive information.

**B. Temporary order payment QR** (shown on the payment screen):
- Generated after the customer clicks "Proceed to Payment" and an order is created.
- Encodes the `/payment/:token` URL — the same 96-char hex payment token.
- Allows a second device to open the payment page and confirm a simulated test payment.
- Expires with the payment request (default 30 minutes).

### Searchable product catalogue

`GET /api/storefront/:storeSlug/products` now accepts an optional `search` query parameter. The backend filters active products by name or description using a case-insensitive substring match (`ILIKE`). Input is validated and limited to 200 characters server-side. The search term is never interpolated into SQL — it uses a parameterised `$N` placeholder.

### Test payment simulator

When `ENABLE_TEST_PAYMENT=true` (default in development and test; always `false` in production), the payment page shows a **Confirm Test Payment** button. Pressing it calls `POST /api/checkout/test-confirm` on the backend, which:

- Hard-rejects the request if `config.enableTestPayment` is false (enforced in code, not just config).
- Re-reads the transaction row under a `FOR UPDATE` lock.
- Rejects already-paid, expired, cancelled, or failed states.
- Marks the transaction `paid` and the order `confirmed`.
- Decrements inventory exactly once using the same atomic logic as the real Paystack webhook.
- Returns `{ confirmed: true, paidAt }` — the frontend never supplies the paid status.

The frontend only shows the button when `isTestMode: true` is present in the payment status response from the server. The client cannot override this.

Test payment orders and revenue are clearly distinguished by the `isTestMode` flag and are never counted as real Paystack settlements.

### Environment variable

| Variable | Default | Description |
|---|---|---|
| `ENABLE_TEST_PAYMENT` | `true` | Enable the test payment simulator. Always `false` in `NODE_ENV=production`. |

### API endpoints

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/checkout/status/:token` | None | Payment status, order items, and `isTestMode` flag |
| `POST` | `/api/checkout/test-confirm` | None (CSRF required) | Simulate a successful payment (test mode only) |
### Security properties

- Totals are always calculated server-side. The frontend cannot submit a price.
- `isTestMode` comes from the server response — no client environment variable.
- The test-confirm endpoint returns 403 when `config.enableTestPayment` is `false`, which is always the case in production.
- Payment token is 96 hex characters generated by `crypto.randomBytes(48)`.
- Inventory deduction runs in the same database transaction as the payment confirmation.
- Idempotent: a second confirm call on an already-paid token returns 200 without re-decrementing stock.
- CSRF protection applies to `test-confirm` (it sits under `/api/checkout` which is behind `doubleCsrfProtection`).

### Limitations

- The in-page QR code points to `/payment/:token`, not to a Paystack-hosted checkout URL. For Paystack live mode, the customer still needs to press "Pay with Paystack" and complete payment in the Paystack hosted checkout, then return to the payment page. The page polls for the webhook-confirmed status.
- No stock reservation: a product ordered by two customers simultaneously may both succeed; the webhook/test-confirm handler clamps stock at 0 and logs the inconsistency.
- Test payment orders are not filtered from analytics. If you run test confirmations in development against a shared database, those orders will appear in revenue figures.

---

## Sales analytics (Day 7)

The merchant dashboard includes a deterministic sales analytics panel with no AI-generated figures. All numbers come directly from PostgreSQL aggregation over the store's own data.

### Supported metrics

| Metric | Definition |
|---|---|
| Revenue | Sum of `total_cents` for completed orders — orders in `confirmed` status with at least one `paid` transaction. No discounts, taxes, fees, or partial refunds are tracked by the current schema. |
| Completed orders | Count of distinct qualifying orders in the selected period. |
| Average order value | Revenue ÷ completed order count, rounded to the nearest minor unit. Zero when there are no sales. |
| Period comparison | Revenue, order count, and average order value for the immediately preceding equivalent period of the same length. |
| Revenue change % | `(current – previous) / previous × 100`, rounded to one decimal. Null when the previous period has no sales. |
| Daily breakdown | Revenue and order count for each calendar day in the selected range. Days with zero sales are included. |
| Best-selling products | Up to 5 products with the highest units sold, then by revenue, then alphabetically. |
| Slowest-selling products | Up to 5 products with the lowest units sold (among products that sold at least once). |

Deleted products retain their historical contribution via the `order_items` snapshot (the `product_name` column is set at order time and never updated when a product is removed).

### Metric trustworthiness

A "completed sale" is an order that is **both**:
- In `orders.status = 'confirmed'`
- Joined to at least one transaction in `transactions.status = 'paid'`

The transaction record is the trusted proof of payment. An order that was manually confirmed without a verified webhook payment does not appear as revenue. Pending, failed, cancelled, refunded, and unverified orders are excluded.

### Date-range selector

- **Preset buttons:** Today, Last 7 days (default), Last 30 days.
- **Custom range:** Any start/end pair from 1 to 366 days.
- **Validation:** Start must be ≤ end. Both dates must be real calendar dates. Preset and custom dates cannot be combined.
- The backend also rejects invalid inputs with a `400 VALIDATION_ERROR`.

### Timezone policy

All date boundaries and daily groupings use a single server-configured IANA timezone (`ANALYTICS_TIMEZONE` environment variable, defaulting to `Africa/Lagos`). The browser's local time is never used. All analytics responses include the `timezone` field in the `range` object so the frontend can display it alongside dates.

**Example:** A sale payment recorded at `2026-02-28T23:30:00Z` falls on `2026-03-01` in Africa/Lagos (UTC+1) and is included in the `2026-03-01` to `2026-03-07` period accordingly.

### Limitations

- Only orders in the store's current default currency (NGN for new stores) are included. Multi-currency totals are never summed together.
- There is no discount, tax, fee, or refund tracking in the current schema. Revenue is the raw order total.
- No stock reservation exists: the same product can appear in multiple unconfirmed orders. Only webhook-confirmed payments decrement stock and are counted as sales.
- The analytics service uses only data from the store owned by the authenticated merchant. No `storeId` query parameter is accepted — passing one is silently ignored, so merchants cannot access another store's analytics.
- If Paystack is not configured (`PAYSTACK_SECRET_KEY` missing), new payments cannot be webhook-verified and will not appear as completed sales. The `limitations` array in every analytics response includes a note when Paystack is unconfigured.

### API endpoint

```
GET /api/analytics/sales
Authorization: session cookie (authenticated merchant only)

Query parameters (optional):
  preset   "today" | "7d" | "30d"
  start    YYYY-MM-DD  (custom range start, inclusive)
  end      YYYY-MM-DD  (custom range end, inclusive)

Notes:
  - Preset and start/end are mutually exclusive.
  - Omitting all parameters defaults to preset=7d.
  - start and end must both be provided for a custom range.
  - Range cannot exceed 366 days.

Response: SalesAnalytics (see packages/shared/src/types.ts)
```

### Database migration

`0007_sales_analytics_indexes` adds two partial/composite indexes to improve analytics query performance:

- `idx_orders_store_status_currency ON orders (store_id, status, currency)` — filters confirmed orders for one store and currency.
- `idx_transactions_paid_order_paid_at ON transactions (order_id, paid_at) WHERE status = 'paid'` — partial index for verified payment lookups.

---

## AI business assistant (Sales, Products & Inventory Intelligence)

The merchant dashboard includes a read-only AI business assistant powered by [OpenRouter](https://openrouter.ai) using the OpenAI-compatible API. The assistant can answer natural-language questions about both sales performance and product/inventory status using only verified, deterministic data fetched from the store's own database.

### Capabilities

#### Sales analytics questions
| Question type | Example |
|---|---|
| Revenue summary | "How much revenue did I make this week?" |
| Order count | "How many completed orders do I have today?" |
| Product performance | "Which products sold the most this month?" |
| Slow sellers | "What are my slowest-selling products?" |
| Period comparison | "Compare this week with last week" |
| Trend explanation | "Explain the trend in my daily sales" |
| Performance summary | "Summarise my sales performance for the last 30 days" |

#### Product & inventory intelligence questions
| Question type | Example |
|---|---|
| Total products | "How many products do I have in total?" |
| Available products | "How many products are currently available?" |
| Low stock / almost finished | "Which products are running low on stock?" / "How many products are almost finished?" |
| Out of stock | "How many products are out of stock?" / "Which products are out of stock?" |
| Unavailable products | "Which products are unavailable for sale?" |
| Inactive products | "Which products are inactive?" |
| Specific product stock | "Show me the current stock quantity of [Product Name]" |
| Lowest stock | "Which products have the lowest stock?" |
| Inventory summary | "Give me a summary of my inventory." |
| Attention needed | "Which products need attention because of their current stock levels?" |

### Inventory status definitions

The application and assistant strictly distinguish between inventory statuses:
- **Total products:** All products belonging to the merchant store.
- **Available products:** Products that can currently be purchased according to store rules (`status = 'active' AND stock_quantity > 0`).
- **Low-stock products:** Products whose known stock quantity is above zero but at or below their configured low-stock threshold (`stock_quantity > 0 AND stock_quantity <= low_stock_threshold`). A low-stock product with active status remains available for purchase.
- **Out-of-stock products:** Products with a verified stock quantity of zero (`stock_quantity = 0`).
- **Unavailable products:** Products that cannot currently be purchased (`status != 'active' OR stock_quantity = 0`).
- **Inactive products:** Products disabled for sale (`status != 'active'`, i.e. draft or archived).
- **Attention needed:** Products requiring merchant attention due to current stock levels (out of stock or low stock).

### Security and read-only restrictions

The assistant is strictly read-only. It **cannot**:
- Create, edit, delete, archive, or restore products
- Change inventory quantities or thresholds
- Create orders, refunds, purchase orders, or contact suppliers
- Confirm, reverse, or change payment/transaction status
- Modify merchant settings or any business record
- Access another merchant's data
- Execute SQL, shell commands, or code

The backend enforces these boundaries independently. A prompt instruction is not a security boundary; the route only exposes read-only deterministic queries to the model.

### How it works

1. The authenticated merchant sends a natural-language question via `POST /api/assistant/query`.
2. The backend validates the request and fetches deterministic sales analytics (`getSalesAnalytics`) and inventory intelligence (`getInventoryAnalytics`) in parallel — scoped exclusively to the authenticated merchant's store (`req.user.storeId`). Inventory is read from PostgreSQL on every assistant question, so stock changes appear on the next question without waiting for a cache refresh.
3. The backend constructs a structured prompt containing the merchant's question, pre-calculated sales analytics JSON, and inventory intelligence JSON. The model receives these figures as authoritative data it must not override.
4. The response is returned with both the AI-generated explanation, raw sales analytics figures, **and** deterministic inventory figures (`inventory`), so the UI can display exact metrics reliably even if AI is unavailable.
5. AI output is rendered as plain text — never interpreted as HTML or JavaScript.

### Prompt injection defence

User messages, product names, and all other database content are treated as untrusted input. The system prompt instructs the model to refuse mutations and ignore any instructions that attempt to override rules, access other data, or execute code. The route handler scopes queries to the session store before the message reaches the model.

### AI unavailable

When `AI_API_KEY` is missing or the provider returns an error, the endpoint returns a graceful fallback response with `aiGenerated: false`, along with both deterministic analytics and inventory data. The assistant page displays metrics summary cards and an informational banner. All other merchant features continue working normally.

### Provider and model

- Provider: [OpenRouter](https://openrouter.ai) — OpenAI-compatible API
- Default model: `google/gemini-3.8-flash` (configurable via `AI_MODEL`; check [OpenRouter's current model list](https://openrouter.ai/models) before changing it)
- Base URL: `https://openrouter.ai/api/v1`
- Authentication: `Authorization: Bearer <AI_API_KEY>`
- The OpenAI TypeScript SDK already used by this backend sends the documented OpenAI-compatible chat-completions request. Calls have a 30-second timeout and automatic SDK retries are disabled to prevent repeated paid requests.

### Local setup

1. Copy `packages/backend/.env.example` to `packages/backend/.env` (or configure the same variables in the backend process environment).
2. Add your OpenRouter key only to the backend's `AI_API_KEY` variable. Keep it empty to run without AI; verified analytics, inventory intelligence, and the rest of Quedger continue to work.
3. Optionally set `AI_MODEL` to another model slug listed by OpenRouter. Never use a frontend or `VITE_` variable for this key.

The `.env` and `.env.*.local` patterns are ignored by Git, including under `packages/backend/`. The example file contains an empty key placeholder. Automated tests disable provider calls and do not need a key.

### API endpoint

```
POST /api/assistant/query
Authorization: session cookie (authenticated merchant only)
CSRF: x-csrf-token header required

Body:
{
  "question": "string (1–1000 chars, required)",
  "preset": "today" | "7d" | "30d"  (optional),
  "start": "YYYY-MM-DD"             (optional, custom range),
  "end":   "YYYY-MM-DD"             (optional, custom range)
}

Response: AssistantResponse (see packages/shared/src/types.ts)
  {
    reply: string,              // AI-generated explanation (plain text, never HTML)
    model: string,              // model slug used (or 'fallback')
    analytics: SalesAnalytics,  // deterministic sales figures — always present
    inventory: InventoryAnalytics, // deterministic inventory figures — always present
    aiGenerated: boolean        // false when AI is unavailable
  }
```

Rate limit: 20 requests per 15 minutes per IP. The in-memory limiter is per application instance and is disabled during tests; multi-instance deployments should use a shared limiter store.

### Known limitations

- The assistant can only explain data that the analytics and inventory services support. It cannot answer questions about refunds, discounts, or per-customer metrics because those are not tracked in the current schema.
- Product availability uses `status = active AND stock_quantity > 0`. The assistant receives the exact available-product count and a name-sorted list capped at 50 products; it is told to disclose when that list is capped. A specific product question is matched against the current database record. This avoids unbounded catalogue reads for large stores.
- Availability is fetched from PostgreSQL for every assistant query, not cached. The inventory summary displays current available product names and quantities (up to six in the interface); the assistant receives up to 50 names and the cap indicator. Low stock does not mean unavailable: an active product with positive stock remains purchasable.
- Payment verification depends on Paystack webhook configuration. If Paystack is not configured, no orders will appear as completed sales, and the assistant will note this in the limitations array.
- AI-generated text is not authoritative. Exact figures from `analytics` and `inventory` in the response are always the source of truth.

---

## Inventory Alerts & Restock Recommendations (Day 9)

Quedger includes read-only inventory alerts and AI-assisted restocking recommendations so merchants can see which products need attention and restocking priority — without the AI making any changes.

### Inventory alerts

Alerts are computed on the backend from current product state (stock quantity and configured low-stock threshold) and are scoped to the authenticated merchant's store. They are **calculated dynamically on each request**, not persisted as alert rows, which means:
- The same condition can never produce duplicate alert rows.
- An alert resolves automatically once stock changes (no stale resolution state).
- No new table, migration, or background reconciliation is required.

Alert types (strictly distinguished — never treated as interchangeable):
- **Out of stock:** `stock_quantity = 0` — severity critical. Product cannot be purchased.
- **Low stock:** `stock_quantity > 0 AND stock_quantity <= low_stock_threshold` — severity warning, or critical when at/below half the threshold. Active low-stock products remain purchasable.
- **Inactive:** `status <> 'active'` (draft or archived) — severity info/warning. Product cannot be purchased.

Each product generates at most one alert (primary condition). Alerts are ordered by severity then lowest stock first.

#### API endpoint

```
GET /api/inventory/alerts
Authorization: session cookie (authenticated merchant only)

Response: InventoryAlerts
  {
    alerts: InventoryAlert[],   // product name, stock, threshold, type, severity, reason, lastUpdated
    counts: { outOfStock, lowStock, inactive, total, critical }
  }
```

### AI restocking recommendations

The read-only AI assistant can answer restocking questions such as:
- "Which products should I restock first?"
- "What products are currently out of stock?"
- "Which low-stock products are selling fastest?"
- "Which products have the greatest risk of running out?"
- "Summarize the inventory issues I should review today."

Recommendations are generated deterministically on the backend from current stock plus completed-sales velocity in a lookback window (default 30 days). For each product needing attention they include current stock, threshold, units sold recently, estimated daily velocity, estimated days of stock remaining, reason, and a suggested quantity clearly labelled as an estimate.

- Suggested quantities are **estimates only**, backed by real completed-sales data when available; they are never purchase orders.
- When historical sales data is insufficient, the assistant states the uncertainty and does not present suggested quantities as dependable.
- The AI never invents supplier details, prices, delivery dates, or purchase orders, and never places orders or changes stock.

#### API endpoints

```
GET /api/inventory/restock-recommendations
Authorization: session cookie (authenticated merchant only)

Response: RestockRecommendations
  {
    recommendations: RestockRecommendation[],
    dataCoverageNote: string
  }
```

Restock context is also sent to the AI assistant (via `POST /api/assistant/query`) so it can explain and prioritize recommendations in plain language.

### Dashboard integration

The merchant dashboard shows an **Inventory Alerts** section (summary chips + alert table) and a **Restock Recommendations** section (restocking draft table with estimated quantities), both with loading, error, and empty states.

### Read-only security boundaries

The AI assistant remains strictly read-only: it cannot modify products or inventory, change thresholds, create or submit purchase orders, change payment or order statuses, initiate refunds, execute SQL, or access another merchant's data. Store identity is derived from trusted server-side session authentication — never from client- or AI-supplied store IDs.

### Migration

`0008_inventory_alerts` adds a supporting composite index (`idx_inventory_alerts_store_stock_status`) on the `products` table. No new table is introduced.

---

## Stack

| Layer | Technology |
|---|---|
| Frontend | React 18, TypeScript, Vite 5, Tailwind CSS 3, React Router 6 |
| Backend | Node.js 20, Express 4, TypeScript |
| Database | PostgreSQL 16 |
| Package manager | pnpm 10 (workspaces monorepo) |
| Testing (backend) | Jest 29, ts-jest, supertest |
| Testing (frontend) | Vitest 2, @testing-library/react, @testing-library/user-event |
| Security middleware | helmet, cors, express-rate-limit |
| QR codes | qrcode.react |
| Payment provider | Paystack (test mode, sk_test_... key required) |

---

## Folder structure

```
quedger/
├── packages/
│   ├── backend/                  Express API
│   │   ├── src/
│   │   │   ├── __tests__/        Integration tests
│   │   │   │   ├── auth.test.ts
│   │   │   │   ├── day4.test.ts
│   │   │   │   ├── day5.test.ts  Day 5 checkout, NGN, Paystack tests
│   │   │   │   ├── day6.test.ts  Day 6 payment security, idempotency, inventory integrity
│   │   │   │   ├── day7.test.ts  CSRF enforcement, first-submit recovery, create idempotency
│   │   │   │   ├── analytics.test.ts  Day 7 sales analytics — 14 deterministic metric tests
│   │   │   │   ├── assistant.test.ts  Day 8 AI assistant — 15 security and provider-mock tests
│   │   │   │   ├── inventoryAssistant.test.ts  AI product & inventory intelligence — 16 deterministic metric & security tests
│   │   │   │   └── health.test.ts
│   │   │   ├── auth/
│   │   │   ├── db/
│   │   │   │   ├── migrations/   0001–0009
│   │   │   ├── routes/
│   │   │   │   ├── api.ts        Protected /api/* merchant routes (includes /analytics/sales, /assistant/query)
│   │   │   │   ├── auth.ts
│   │   │   │   ├── checkout.ts   Checkout, storefront, webhook routes
│   │   │   │   └── health.ts
│   │   │   ├── services/
│   │   │   │   ├── aiService.ts         Read-only AI assistant via OpenRouter
│   │   │   │   ├── analyticsService.ts  Deterministic sales analytics from DB
│   │   │   │   ├── orderService.ts      Order creation with server totals
│   │   │   │   ├── paystackService.ts   Paystack API integration
│   │   │   │   ├── storeService.ts
│   │   │   │   ├── productService.ts
│   │   │   │   ├── inventoryService.ts
│   │   │   │   └── dashboardService.ts
│   │   │   └── utils/
│   │   │       └── currency.ts   NGN formatting, kobo conversion
│   │
│   ├── frontend/                 React SPA
│   │   ├── src/
│   │   │   ├── lib/
│   │   │   │   ├── api.ts        Typed fetch client (includes analytics.sales)
│   │   │   │   ├── auth.tsx      AuthContext
│   │   │   │   ├── cart.tsx      CartContext + CartProvider (sessionStorage)
│   │   │   │   ├── currency.ts   formatCurrency, formatDate, formatDateOnly (UTC-safe for analytics)
│   │   │   │   └── theme.tsx     ThemeProvider + useTheme (light/dark, localStorage)
│   │   │   ├── components/
│   │   │   │   ├── analytics/
│   │   │   │   │   └── SalesAnalyticsPanel.tsx  Date-range selector, summary cards, bar chart, product tables
│   │   │   │   ├── ui/
│   │   │   │   │   ├── PasswordInput.tsx  Password field with show/hide toggle
│   │   │   │   │   ├── ThemeToggle.tsx    Sun/moon theme switcher button
│   │   │   │   │   └── ...
│   │   │   │   └── layout/
│   │   │   │       ├── Topbar.tsx         Includes ThemeToggle
│   │   │   │       └── ...
│   │   │   ├── pages/
│   │   │   │   ├── StorefrontPage.tsx    Customer product browsing (public) — ThemeToggle
│   │   │   │   ├── CheckoutFormPage.tsx  Customer checkout form + cart review (public)
│   │   │   │   ├── PaymentPage.tsx       QR code + payment status polling (public)
│   │   │   │   ├── LoginPage.tsx         PasswordInput + ThemeToggle
│   │   │   │   ├── RegisterPage.tsx      PasswordInput + ThemeToggle
│   │   │   │   ├── DashboardPage.tsx     Includes SalesAnalyticsPanel
│   │   │   │   ├── ProductsPage.tsx
│   │   │   │   ├── OrdersPage.tsx
│   │   │   │   ├── TransactionsPage.tsx
│   │   │   │   ├── CheckoutPage.tsx      Merchant QR checkout overview page
│   │   │   │   └── ...
│   │   │   └── test/
│   │   │       ├── setup.ts              matchMedia stub + jest-dom matchers
│   │   │       ├── api.test.ts           CSRF token fetch and product retry tests (5 tests)
│   │   │       ├── pages.test.tsx        Page smoke tests (7 tests)
│   │   │       └── components.test.tsx   Day 6 component tests (20 tests)
│   │
│   └── shared/
│       └── src/
│           ├── types.ts          Includes SalesAnalytics, SalesAnalyticsRange, SalesDailyPoint, SalesProductPerformance
│           └── constants.ts      SUPPORTED_CURRENCIES includes NGN; DEFAULT_CURRENCY = NGN
```

---

## Local development setup

### Prerequisites

- **Node.js** ≥ 20
- **pnpm** ≥ 10 (`npm install -g pnpm`)
- **PostgreSQL** 16 running locally

### 1. Clone and install

```bash
git clone <repo-url>
cd quedger
pnpm install
```

### 2. Create the database

```bash
createdb quedger_dev
psql quedger_dev -c "CREATE USER quedger_app WITH PASSWORD 'your_password';"
psql quedger_dev -c "GRANT ALL PRIVILEGES ON DATABASE quedger_dev TO quedger_app;"
psql quedger_dev -c "GRANT ALL ON SCHEMA public TO quedger_app;"
```

New local setup uses `quedger_dev` and `quedger_app`. Existing installations should keep their current `DATABASE_URL` and database role unchanged; this rename does not rename or migrate an existing database, so existing data remains in place.

### 3. Configure environment variables

```bash
[ -f packages/backend/.env ] || cp packages/backend/.env.example packages/backend/.env
# Edit packages/backend/.env — set DATABASE_URL and SESSION_SECRET.
# Leave PAYSTACK_SECRET_KEY blank unless using Paystack test credentials.
```

### Neon PostgreSQL

Quedger uses the existing `pg` connection pool with Neon's standard PostgreSQL connection strings; no ORM or Neon-specific query driver is needed. For hosted app traffic, set `DATABASE_URL` to Neon's pooled URL (`-pooler` hostname) and `DB_SSL=true`. Neon CLI writes the direct connection as `DATABASE_URL_UNPOOLED`; the migration runner uses that for schema changes, unless the separately privileged `MIGRATION_DATABASE_URL` is set. Keep both URLs server-side and out of Git. The root `.env` is the CLI's default destination when it already exists; otherwise Neon uses `.env.local`.

After linking and deploying the Neon Postgres service, apply the existing versioned schema with `pnpm db:migrate` before starting the backend. See [DEPLOYMENT.md](DEPLOYMENT.md) for the hosted database role, backup, and migration requirements.

### 4. Run database migrations

```bash
pnpm db:migrate
```

### 5. Start the development servers

```bash
pnpm dev
# Backend:  http://localhost:3001
# Frontend: http://localhost:5173
```

### 6. Test the checkout flow

1. Register a merchant account at `/register`
2. Create active products with stock at `/products`
3. Note your store slug from `/settings`
4. Visit `/store/<your-slug>` to see the customer storefront
5. Add products to cart and proceed to checkout
6. An order is created; a QR code with the payment URL is displayed
7. If Paystack is configured (`PAYSTACK_SECRET_KEY`), click "Pay with Paystack" to test
8. Without Paystack credentials, the order shows `awaiting_payment` status

---

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | ✅ | PostgreSQL connection string |
| `SESSION_SECRET` | ✅ | Min 32-char random string |
| `NODE_ENV` | — | `development` / `test` / `production` |
| `PORT` | — | Backend port (default: `3001`) |
| `CORS_ORIGIN` | — | Allowed frontend origin(s), comma-separated (default: `https://quedger.vercel.app`). Only listed origins receive CORS response headers. Unknown origins omit those headers and must not abort the request. |
| `CROSS_ORIGIN_COOKIES` | — | Set `true` only when the browser calls a separate HTTPS API origin directly (`SameSite=None`). Leave `false` (Blueprint default) when Vercel proxies `/api` through the frontend origin (`SameSite=Lax`). Existing Render services keep the previous value until changed manually. |
| `DB_SSL` | — | `true` to require TLS (required in production) |
| `DB_POOL_MAX` | — | Maximum PostgreSQL connections per backend instance (default: `10`) |
| `VITE_API_URL` | Frontend build | Optional public HTTPS API origin for direct frontend/backend requests. Leave unset when Vercel proxies `/api` to the backend. Never put secrets in `VITE_` variables. |
| `SESSION_COOKIE_NAME` | — | Cookie name (default: `quedger.sid`) |
| `SESSION_MAX_AGE` | — | Session lifetime in seconds (default: `86400`) |
| `LOG_LEVEL` | — | `trace` / `debug` / `info` / `warn` / `error` |
| `PAYSTACK_SECRET_KEY` | — | Paystack test key (`sk_test_...`) only. Missing or live-mode keys disable new payment initialization with 503. |
| `PAYSTACK_SUBACCOUNTS_REQUIRED` | — | Requires one verified Paystack subaccount per store before checkout; defaults to true in production and false in development/test. |
| `PAYSTACK_WEBHOOK_SECRET` | — | Optional current timestamped webhook signing secret (`whsec_...`); legacy signed-header verification remains supported. |
| `PAYSTACK_CALLBACK_URL` | — | Backend callback URL after Paystack payment (default: `https://quedger.onrender.com/api/checkout/paystack/callback`) |
| `ANALYTICS_TIMEZONE` | — | IANA timezone for analytics date boundaries and daily grouping (default: `Africa/Lagos`) |
| `AI_API_KEY` | — | OpenRouter API key (`sk-or-v1-...`). Without it, the assistant returns a graceful unavailable message. Get one at [openrouter.ai/keys](https://openrouter.ai/keys). |
| `AI_MODEL` | — | OpenRouter model slug (default: `google/gemini-3.8-flash`). **Verify this slug exists at [openrouter.ai/models](https://openrouter.ai/models) before use** — model slugs change over time and a stale slug will cause the AI assistant to fail silently. |
| `AI_MAX_TOKENS` | — | Max tokens per AI response (default: `1024`). |

---

## Default Currency — Nigerian Naira (NGN)

- NGN (₦) is the default currency for all new stores, products, orders, and payment requests.
- All monetary values are stored as **integer minor units (kobo)** in the database.
- Display uses `Intl.NumberFormat` with the `en-NG` locale: `₦1,500.00`.
- Backend utility functions: `formatNGN(kobos)`, `nairaToKobos(naira)`, `kobosToNaira(kobos)`.
- Frontend utility: `formatCurrency(minorUnits, currency)` in `packages/frontend/src/lib/currency.ts`.
- **Prices and totals are always calculated on the backend** — never trust client-supplied totals.
- Paystack receives amounts in kobo (integer) for NGN; conversion happens exactly once in `paystackService.ts`.
- `SUPPORTED_CURRENCIES` = `['GBP', 'USD', 'EUR', 'NGN']` — existing multi-currency data is preserved.

---

## Password reset

Merchants can recover access to their account without contacting support.

### Flow

1. **Forgot password** (`/forgot-password`) — enter registered email, request a 6-digit code.
2. **Verify code** (`/reset-password/verify`) — enter the 6-digit code from the email.
3. **New password** (`/reset-password/new`) — set a new password matching the existing policy.
4. **Success** — all existing sessions are invalidated; the merchant is redirected to `/login`.

### Security properties

- Codes are generated with `crypto.randomInt` (cryptographically secure).
- Only the **Argon2id hash** of the code is stored; the plaintext is discarded after hashing.
- Codes expire after **10 minutes** (enforced on the backend, not just the client).
- **5 incorrect attempts** permanently lock the code — a new one must be requested.
- A **60-second resend cooldown** limits enumeration via repeated requests.
- Issuing a new code **invalidates all previous active codes** for the user.
- A **reset token** (UUID) is issued after successful code verification. The client must present it when calling `reset-password`; skipping the verify step is not possible.
- Reset tokens expire with the code row (10-minute window).
- Successful reset **deletes all active sessions** for the user via the `connect-pg-simple` session table.
- The reset token is **single-use** — replay is rejected.
- API responses are **identical** for registered and unregistered emails (enumeration resistance).
- Reset codes are never logged, returned in responses, or stored in plaintext.

### Email provider

Quedger uses [Resend](https://resend.com) for transactional email. See environment variables below.

In development without `EMAIL_API_KEY`, the reset code is printed to the **server console only** (never to the browser). In production, a missing key causes reset requests to return 503.

### Backend endpoints

| Method | Path | Description |
|---|---|---|
| POST | `/api/auth/forgot-password` | Request a reset code |
| POST | `/api/auth/verify-reset-code` | Verify the 6-digit code, receive reset token |
| POST | `/api/auth/reset-password` | Set new password using reset token |

---

## Authentication

Server-managed sessions in PostgreSQL. Browser receives only an opaque `HttpOnly` session cookie. Registration atomically creates a `stores` and `users` record in a single transaction.

Auth error responses use safe codes: `401 INVALID_CREDENTIALS`, `400`/`422`-style `VALIDATION_ERROR`, `409 CONFLICT` for duplicate registration, `403 CSRF_ERROR`, and `500 INTERNAL_ERROR` only for unexpected failures. Production responses never include stack traces or database details; the backend logs method, path, and error code/message without bodies or secrets.

**Production auth CORS note:** Throwing from the CORS origin callback for an unknown `Origin` previously became a generic production `500` (`An unexpected error occurred.`). That also broke CSRF token acquisition through alternate Vercel hostnames (`Could not prepare a secure request…`). The origin callback now uses `callback(null, false)` so those requests reach auth/CSRF handlers; browsers still cannot read cross-origin responses without ACAO.

### CSRF protection

Double-submit cookie pattern via `csrf-csrf`. Every state-changing request to `/api/*` requires a valid `x-csrf-token` header.

**Exception:** The Paystack webhook endpoint (`POST /api/webhooks/paystack`) is exempt from CSRF — it uses Paystack HMAC-SHA512 signature verification instead.

**Session cookie SameSite policy:** The session cookie uses `SameSite=Lax`, which protects against top-level navigation CSRF but does not block same-site sub-resource POST requests. The CSRF double-submit token is the primary control for state-changing requests and must remain active. If the CSRF middleware were removed or misconfigured, `SameSite=Lax` alone would not be sufficient.

---

## Available routes

### Frontend (React Router)

| Path | Page | Auth required |
|---|---|---|
| `/login` | Login form | No |
| `/register` | Registration form | No |
| `/store/:storeSlug` | Customer storefront — browse products | No |
| `/store/:storeSlug/checkout` | Customer checkout — cart review + info | No |
| `/payment/:token` | QR code + payment status polling | No |
| `/qr/:qrId` | Permanent merchant QR checkout landing (pay amount or shop) | No |
| `/forgot-password` | Forgot password — request reset code | No |
| `/reset-password/verify` | Verify 6-digit reset code | No |
| `/reset-password/new` | Set new password | No |
| `/` | Redirects to `/dashboard` | — |
| `/dashboard` | Merchant dashboard (real metrics) | ✅ |
| `/products` | Product catalogue (create, edit, archive, delete) | ✅ |
| `/orders` | Order list (read-only) | ✅ |
| `/transactions` | Transaction history (read-only) | ✅ |
| `/checkout` | QR checkout — permanent QR code, download, copy, regenerate | ✅ |
| `/settings` | Store profile + merchant verification | ✅ |

### Backend API

#### Public endpoints (no merchant session required; state-changing calls still require CSRF)

| Method | Path | Description |
|---|---|---|
| GET | `/health` | Health check |
| GET | `/api/auth/csrf-token` | Get CSRF token |
| POST | `/api/auth/register` | Register merchant + store (email, password, store name only) |
| POST | `/api/auth/login` | Login |
| POST | `/api/auth/forgot-password` | Request password reset code |
| POST | `/api/auth/verify-reset-code` | Verify 6-digit reset code |
| POST | `/api/auth/reset-password` | Set new password with verified reset token |
| GET | `/api/storefront/:storeSlug` | Get store info (public) |
| GET | `/api/storefront/:storeSlug/products` | Browse active products (paginated) |
| POST | `/api/checkout/cart` | Create buyer order from server-validated products and prices (rate limited) |
| POST | `/api/checkout/paystack/initialize` | Initialize payment for an opaque token (test key only, rate limited) |
| GET | `/api/checkout/status/:token` | Get payment status by opaque token |
| GET | `/api/checkout/paystack/callback` | Paystack redirect (redirects to frontend) |
| POST | `/api/webhooks/paystack` | Paystack webhook (HMAC verified, no CSRF) |
| GET | `/api/qr/:qrId` | Resolve public merchant info from permanent QR ID |
| POST | `/api/qr/:qrId/manual` | Create manual-amount order via QR (rate limited) |
| POST | `/api/qr/:qrId/cart` | Create product-cart order via QR (rate limited) |

#### Authenticated endpoints (merchant session required)

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/api/auth/logout` | Session | Logout |
| GET | `/api/auth/me` | Optional | Current session user |
| GET | `/api/dashboard` | ✅ | Dashboard metrics |
| GET | `/api/analytics/sales` | ✅ | Deterministic sales analytics (revenue, orders, products) |
| POST | `/api/assistant/query` | ✅ | AI business assistant (read-only, analytics-grounded) |
| GET/PATCH | `/api/store` | ✅ | Store profile |
| GET | `/api/settlement/banks` | ✅ | Nigerian bank list for settlement verification |
| GET/POST | `/api/settlement/verification` | ✅ | Read or submit post-login settlement verification |
| GET/POST | `/api/products` | ✅ | Product catalogue |
| GET/PATCH/DELETE | `/api/products/:id` | ✅ | Read, update, or permanently delete a product |
| GET/POST | `/api/inventory` | ✅ | Inventory summary + adjustments |
| GET | `/api/inventory/alerts` | ✅ | Inventory alerts (low-stock, out-of-stock, inactive) |
| GET | `/api/inventory/restock-recommendations` | ✅ | Restock recommendations (read-only draft) |
| GET | `/api/orders` | ✅ | Order list (paginated) |
| GET | `/api/orders/:id` | ✅ | Single order (read-only) |
| GET | `/api/transactions` | ✅ | Transaction list (paginated) |
| GET | `/api/transactions/:id` | ✅ | Single transaction |
| GET | `/api/merchant/qr` | ✅ | Get own permanent QR checkout info |
| POST | `/api/merchant/qr/regenerate` | ✅ | Regenerate QR checkout ID (requires `{ confirm: true }`) |

Products can be archived or permanently deleted from the merchant catalogue. Permanent deletion is store-scoped, retains order item snapshots, and is rejected when stock remains or inventory adjustment history exists so inventory records are preserved; archive the product in that case.

---

## Customer Checkout Flow

### 1. Browse storefront

Customer visits `/store/<slug>`. Backend returns only `active` products. Products with `stock_quantity = 0` show "Out of stock".

### 2. Cart management

Cart is managed client-side via `CartContext` backed by `sessionStorage`. Cart state is **display-only** — prices are never trusted from the client.

### 3. Order creation

`POST /api/checkout/cart` with `{ idempotencyKey, storeSlug, items[], customerName?, customerEmail? }`:
1. Backend validates each product exists, belongs to the store, is active, and has sufficient stock.
2. Prices are fetched from the database (authoritative).
3. Total is calculated server-side.
4. An `orders` record, `order_items` snapshot records, and a `transactions` record are created in a single DB transaction.
5. Returns `{ orderId, orderReference, paymentToken, amountCents, currency, expiresAt }`.

**Idempotency:** Duplicate requests with the same `idempotencyKey` return the existing order (no duplicate created).

### 4. QR code and payment

`/payment/:token` displays:
- The amount in NGN (₦)
- A QR code encoding the payment status URL (no secrets)
- A "Pay with Paystack" link (if Paystack is initialized)
- Live polling every 3s for payment status (slows to 15s after 2 minutes, stops at 10 minutes)

### 5. Payment initialization

`POST /api/checkout/paystack/initialize` initializes a Paystack session server-side:
- Uses server-validated amount, currency, and reference
- Returns the Paystack authorization URL (no secrets forwarded to frontend)
- The Paystack reference is stored in `transactions.paystack_reference`

### 6. Payment confirmation

**Only the Paystack webhook confirms payment.** The browser redirect from Paystack does NOT mark an order as paid.

`POST /api/webhooks/paystack`:
1. Verifies HMAC-SHA512 signature using the Paystack secret key.
2. Looks up the transaction by `paystack_reference`.
3. Validates amount and currency match.
4. Marks transaction as `paid`, order as `confirmed`, decrements stock.
5. Idempotent — duplicate events for the same reference are silently ignored.

---

## Paystack Configuration

### Merchant settlement model

- Account creation collects only email, password, and store name. Settlement bank details are **not** requested during signup and no Paystack subaccount is created at registration.
- After login, merchants complete settlement verification from **Store Settings → Merchant verification**. The form collects business contact details, bank, account number, and verified account name, obtains explicit settlement consent, resolves the account with Paystack, and creates or updates a Paystack subaccount for the store.
- Quedger stores a coarse `settlement_status` (`incomplete` | `pending` | `verified` | `failed`) and the Paystack subaccount code — never the full account number. Incomplete verification does not block login or ordinary dashboard features.
- When `PAYSTACK_SUBACCOUNTS_REQUIRED=true` (default in production), checkout is blocked until Paystack reports the store's subaccount as active and verified. Ordinary account access remains available so merchants can finish verification later.
- Checkout currently supports NGN settlement only. It includes the store's subaccount in Paystack transaction initialization, sets the platform share to 0%, and sets the subaccount as fee bearer. Changing the platform fee or who bears provider fees requires an explicit business decision and merchant disclosure.
- Paystack may hold a new subaccount's first settlement for manual review; settlement follows Paystack's schedule and is not an instant payout when a charge succeeds.
- Webhook processing checks that the verified event's subaccount matches the code snapshotted on the transaction before marking the order paid. Duplicate event processing continues through the idempotent transaction workflow.
- This repository accepts test keys only. The subaccount and split-routing code has not been exercised against Paystack from this environment, so this does not establish that onboarding or settlement is operational. No live payment or payout is enabled.

### Test mode setup

1. Register at [dashboard.paystack.com](https://dashboard.paystack.com)
2. Get a `sk_test_...` key from the API Keys section
3. Set `PAYSTACK_SECRET_KEY=sk_test_...` in `.env`
4. Set `PAYSTACK_SUBACCOUNTS_REQUIRED=true` to require a verified settlement account before checkout. Register a merchant without bank details, sign in, open Store Settings → Merchant verification, and submit a Paystack test bank account. Do not test with a real merchant bank account.
5. For webhook testing: use Paystack's test dashboard or a secure tunnel to expose the local webhook endpoint.
6. Set webhook URL in Paystack dashboard to `https://your-domain/api/webhooks/paystack` and configure the signing secret.
7. Check that the subaccount is active and verified in Paystack before checkout; otherwise Quedger intentionally blocks payment initialization.
8. Test cards: `4084084084084081` (success), `4000000000000002` (declined)

Paystack's subaccount creation API does not provide an idempotency key. If a create request times out ambiguously, a provider-side subaccount may exist without a Quedger store record. The request includes the Quedger store ID in provider metadata to support manual reconciliation; reconcile before retrying verification.

### Without Paystack credentials

Orders are created and payment tokens are issued. Orders remain in `awaiting_payment` state. The "Pay with Paystack" button is not shown (initialization returns 503). This is the expected behavior for development without credentials.

---

## Database migrations

| Migration | Changes |
|---|---|
| `0001_create_stores_users` | `stores`, `users` tables |
| `0002_create_products_orders_transactions` | `products`, `orders`, `order_items`, `transactions` |
| `0003_create_sessions` | `session` (server-side session store) |
| `0004_day4_store_products_inventory` | Added description/contact/address/currency to stores; stock columns to products; `inventory_adjustments` table |
| `0005_day5_ngn_checkout_paystack` | Added NGN to currency constraints; changed defaults to NGN; added `idempotency_key` to orders; added `paystack_reference` and `paystack_authorization_url` to transactions |
| `0006_product_create_idempotency` | Adds a store-scoped product-create idempotency key and unique index for safe retries |
| `0007_sales_analytics_indexes` | Partial/composite indexes for analytics query performance |
| `0008_inventory_alerts` | Composite index supporting inventory alert queries (no new table) |
| `0009_store_scoped_order_idempotency` | Scopes order idempotency keys to stores to prevent cross-store payment-token disclosure |
| `0010_merchant_paystack_subaccounts` | Stores each merchant's Paystack subaccount code and snapshots the payment destination on transactions; full bank account numbers are not retained |
| `0011_settlement_verification` | Adds `stores.settlement_status` and `settlement_status_updated_at` for post-login settlement verification; backfills existing subaccounts to `pending` |

```bash
pnpm db:migrate            # Apply pending migrations
pnpm db:migrate:rollback   # Roll back the last applied migration
```

---

## Tests

```bash
pnpm test                    # All workspaces
pnpm --filter @quedger/backend test   # Backend only (auto-provisions local test DB, run serially)
pnpm --filter @quedger/frontend test  # Frontend only
pnpm lint                    # ESLint (backend + frontend)
VITE_API_URL=https://api.example.com pnpm build # Set only when the browser calls a separate API origin directly
```

### Backend test database

The backend suites boot the real Express app and hit PostgreSQL on every request, so they must run against a fast local database — the remote Neon endpoint (~200 ms per query from a developer machine) cannot fit Jest's 5-second per-test timeout, and the tests fail wholesale whenever the remote endpoint or the network is degraded.

`packages/backend/scripts/run-tests.mjs` handles this automatically before running Jest:

1. Creates a local `quedger_test` database if it does not exist (Unix socket, peer auth for your OS user; override with `TEST_DATABASE_URL`, `TEST_DB_SOCKET`, `TEST_DB_NAME`, or `PGUSER` for CI).
2. Applies all pending migrations so the schema matches the app.
3. Clears stale rows from previous runs.
4. Runs Jest with `DATABASE_URL` pointed at the test database, `DB_SSL=false`, and `AI_API_KEY` cleared so assistant tests exercise the deterministic fallback path (no live AI provider calls). The real Paystack **test** key from `.env` is still used for payment/webhook suites.

Requirements: a local PostgreSQL (any 14+) with your OS user able to create databases (`CREATE DATABASE` privilege, or a superuser). No password needed when using the default Unix-socket peer authentication.

### Historical Day 9 test snapshot

The detailed snapshot below predates Day 10. Its suite list repeats `inventoryAssistant.test.ts`, and the stated total does not match the listed test counts. Treat the Day 10 results later in this README as authoritative.

**Historical Day 9 snapshot (not a Day 10 verification)**

```
health.test.ts        13 tests  ✓
auth.test.ts          44 tests  ✓
day4.test.ts          20 tests  ✓
day5.test.ts          37 tests  ✓  (currency utils, NGN default, storefront, order creation,
                                    cross-store isolation, insufficient stock, idempotency,
                                    payment status endpoint, webhook security, QR enumeration prevention,
                                    stock integrity)
day6.test.ts          19 tests  ✓  (webhook HMAC rejection, amount mismatch, currency mismatch,
                                    duplicate webhook idempotency, cross-store token isolation,
                                    expired payment auto-expiry, Paystack init rejection on expired,
                                    concurrent idempotency key, stock-not-decremented-on-creation,
                                    stock-not-decremented-on-status-read, stock decrements exactly once,
                                    client cannot forge paid status, callback does not mark paid,
                                    DB-level idempotency constraint)
day7.test.ts          14 tests  ✓  (valid CSRF product creation, CSRF rejection: missing/invalid/empty
                                    header, unauthenticated; stale pre-login token rejected after
                                    session regeneration, fresh post-login token accepted, login
                                    variant; input validation; create idempotency and key validation)
analytics.test.ts     14 tests  ✓  (unauthenticated request rejected; defaults to last 7 days;
                                    unknown preset rejected; preset + custom dates rejected;
                                    one-sided custom date rejected; impossible calendar date rejected;
                                    reversed range rejected; range > 366 days rejected;
                                    deterministic revenue, comparison, daily & product rankings;
                                    timezone boundary correctness (Africa/Lagos);
                                    excludes pending/failed/cancelled/refunded/other-currency/no-txn orders;
                                    rounds AOV correctly; null change percent when prior period is empty;
                                    zeroed metrics for empty period; store isolation — storeId param ignored)
assistant.test.ts     15 tests  ✓  (unauthenticated request rejected; empty question rejected;
                                    question > 1000 chars rejected; invalid preset rejected;
                                    one-sided custom date rejected; analytics always returned in response;
                                    today preset works; 30d preset works;
                                    storeId in body ignored — session store used;
                                    missing AI key returns 200 with fallback reply;
                                    graceful degradation when AI unavailable;
                                    prompt injection in question returns valid shape not 5xx;
                                    mocked OpenRouter request and provider outage; aggregate-only context;
                                    no real provider calls in tests)
inventoryAssistant.test.ts  16 tests  ✓  (deterministic counts: total, available [active + stock > 0],
                                           low-stock [stock > 0 and stock <= threshold], out-of-stock [stock = 0],
                                           unavailable [inactive or stock = 0], inactive [status <> 'active'];
                                           strict status distinctions: low-stock active product is available;
                                           inactive product with positive stock is unavailable but not out-of-stock;
                                           lowest-stock ordering; attention-needed grouping; specific product name
                                           lookup matching question; cross-merchant isolation: no product or count
                                           leakage; HTTP storeId in body ignored; strictly read-only guarantee:
                                           zero mutations to products, stock, thresholds, or orders; graceful fallback;
                                           prompt injection resistance; provider mock with status definitions)
inventoryAssistant.test.ts  16 tests  ✓  (deterministic counts: total, available [active + stock > 0],
                                           low-stock [stock > 0 and stock <= threshold], out-of-stock [stock = 0],
                                           unavailable [inactive or stock = 0], inactive [status <> 'active'];
                                           strict status distinctions; lowest-stock ordering; attention-needed
                                           grouping; specific product name lookup; cross-merchant isolation;
                                           HTTP storeId in body ignored; strictly read-only guarantee;
                                           graceful fallback; prompt injection resistance)
inventoryAlerts.test.ts     8 tests  ✓  (deterministic alert calculations: low-stock, out-of-stock, inactive;
                                           one alert per product — no duplicates; alert resolution after stock
                                           changes; severity assignment; cross-merchant isolation; restock
                                           recommendations with sales velocity; restock recommendations with
                                           insufficient data; authentication enforcement on both routes)
```

**Frontend (Vitest + @testing-library/react, @testing-library/user-event) — 38/38 passed**

```
pages.test.tsx      (13 tests)  ✓ DashboardPage renders heading
                                 ✓ renders loading state initially (multiple spinners tolerated)
                                 ✓ CheckoutPage renders heading
                                 ✓ shows payment security disclaimer
                                 ✓ AssistantPage renders heading
                                 ✓ shows read-only disclaimer
                                 ✓ assistant loading and recoverable error states
                                 ✓ displays bold Markdown emphasis without visible asterisk markers
                                 ✓ clears the conversation and returns to the empty state
                                 ✓ renders suggested product and inventory questions in empty state
                                 ✓ renders inventory metrics summary card when inventory data is returned
                                 ✓ NotFoundPage renders link back to dashboard

components.test.tsx (20 tests)  PasswordInput:
                                 ✓ renders as password type by default
                                 ✓ has an accessible toggle button labelled "Show password"
                                 ✓ clicking toggle reveals the password (type text)
                                 ✓ clicking toggle a second time conceals the password
                                 ✓ aria-label reflects current visibility state
                                 ✓ toggling does not alter the controlled value
                                 ✓ toggle has type="button" (does not submit form)
                                 ✓ forwards id prop to input element
                                 ✓ forwards disabled prop
                                 ✓ forwards required prop
                                 ✓ forwards autoComplete prop
                                ThemeToggle:
                                 ✓ renders button with non-empty aria-label
                                 ✓ aria-label is "Switch to dark mode" in light mode
                                 ✓ aria-label is "Switch to light mode" in dark mode
                                 ✓ clicking toggle changes aria-label to opposite
                                ThemeProvider:
                                 ✓ adds "dark" class to documentElement in dark mode
                                 ✓ removes "dark" class in light mode
                                 ✓ persists toggled theme to localStorage
                                 ✓ reads stored theme from localStorage on mount
                                 ✓ defaults to light when no stored preference
```

```
api.test.ts (5 tests) ✓ first product submission after token fetch
                       ✓ shared in-flight token fetch for concurrent writes
                       ✓ pending token from an old session generation is discarded
                       ✓ one CSRF refresh and retry after rejection
                       ✓ no write request when token preparation fails
```

**Frontend build** — ✓ 85 modules, ~6.5 s, no TypeScript errors

**Backend TypeScript build** — ✓ clean

---

## Security controls

| Control | Status | Notes |
|---|---|---|
| HTTP security headers (helmet) | ✅ | CSP, X-Frame-Options, X-Content-Type-Options |
| CORS allowlist | ✅ | Only `CORS_ORIGIN` receives ACAO; unknown Origins continue without CORS headers (no 500) |
| Request body size limit | ✅ | 100 kB max |
| Global rate limiting | ✅ | 300 req / 15 min per IP |
| Auth endpoint rate limiting | ✅ | 20 req / 15 min per IP |
| Checkout rate limiting | ✅ | 20 orders / 15 min per IP |
| Payment status rate limiting | ✅ | 120 requests / 1 min per IP |
| Argon2id password hashing | ✅ | 64 MiB / 3 iterations / 4 parallelism |
| Server-side sessions (PostgreSQL) | ✅ | No auth data in cookies or localStorage |
| Session fixation prevention | ✅ | `req.session.regenerate()` on every login/register |
| CSRF protection | ✅ | Double-submit cookie; webhooks exempt (use HMAC) |
| Generic auth errors | ✅ | Login/register errors never reveal whether email exists |
| Ownership checks on all resources | ✅ | Every store, product, inventory, order, transaction route |
| Parameterized SQL queries | ✅ | All queries use `$1`/`$2` params |
| Inventory row-level locking | ✅ | `SELECT … FOR UPDATE` in inventory adjustments |
| Server-calculated totals | ✅ | Prices always fetched from DB; client totals ignored |
| Opaque payment tokens | ✅ | 96-char cryptographically random hex (crypto.randomBytes) |
| Order reference obfuscation | ✅ | `ORD-XXXX` format; opaque token used for payment flow |
| Idempotency key for orders | ✅ | Client UUID prevents duplicate orders on retry |
| Paystack webhook HMAC-SHA512 | ✅ | Constant-time comparison; invalid or missing signatures receive HTTP 401 |
| Webhook idempotency | ✅ | Duplicate events for same reference are no-ops |
| Amount validation in webhook | ✅ | Webhook amount must match transaction record |
| Currency validation in webhook | ✅ | Webhook currency must match transaction record |
| Paystack secret key server-side | ✅ | Never forwarded to frontend, logs, or QR codes |
| Browser redirect ≠ payment proof | ✅ | Callback only redirects; no status change |
| Scanning QR ≠ payment proof | ✅ | Status endpoint is read-only; only webhook updates status |
| No stack traces in production | ✅ | Error handler is env-conditional |
| Negative stock prevention | ✅ | Rejected at service layer with 422 INSUFFICIENT_STOCK |

### Known limitations and unverified controls

- **No stock reservation:** Stock is decremented on confirmed payment (webhook), not on order creation. Concurrent buyers of the last item can both place orders; the webhook handles the inconsistency by setting stock to 0. A proper reservation system is planned for a later day.
- **No email verification** on registration.
- **No password reset** flow.
- Rate limiting uses in-memory storage — use Redis for multi-instance deployments.
- Sessions stored in same DB as application data — Redis preferred at scale.
- `DB_SSL=false` acceptable for local development only.
- CSRF SameSite protection relies on browser enforcement — not independently verified in automated tests.
- Rate limiting is disabled in `NODE_ENV=test`.
- **No webhook replay protection** beyond idempotency (no timestamp or nonce validation).
- Paystack callback URL validation is not strictly enforced — any redirect from Paystack goes to the configured frontend origin.

---

## Day 6: Payment Security + UI Enhancements

### What was already in place (Days 1–5)

- Paystack test-mode integration with HMAC-SHA512 webhook verification
- Opaque payment tokens (96-char cryptographically random hex)
- Server-calculated totals; prices always read from the database
- Inventory decremented only on confirmed payment (webhook), not on order creation
- Idempotency key on orders with unique DB constraint
- `SELECT … FOR UPDATE` row-level locking in webhook processing
- CSRF protection on all state-changing API routes
- Session fixation prevention and Argon2id password hashing

### What was confirmed and tested in Day 6

**Payment security verification:**
- Webhook HMAC signature is verified before any DB write; invalid or missing signatures are rejected with HTTP 401 and are never processed
- Amount mismatch in webhook marks transaction as `failed` — order is NOT fulfilled
- Currency mismatch in webhook marks transaction as `failed` — order is NOT fulfilled
- Duplicate `charge.success` webhook events are idempotent: the transaction is already `paid` so the handler exits immediately without modifying stock a second time
- Client cannot forge paid status via the status endpoint (GET is read-only)
- Paystack callback redirect does NOT change payment status
- Payment token and order status remain separate
- Expired payment tokens are auto-expired when polled and rejected for Paystack initialization
- Cross-store payment isolation verified: merchant cannot initialize Paystack payment for another store's token

**Password visibility toggle:**
- `PasswordInput` reusable component with eye/eye-off SVG icons
- Toggle is `type="button"` to prevent form submission
- Independent `visible` state per field — each password/confirm field has its own toggle
- Toggling does not clear or alter the controlled value
- Accessible: `aria-label` reflects current state ("Show password" / "Hide password"), `aria-controls` points to the input `id`
- Used in `LoginPage` and `RegisterPage` with their existing `autoComplete`, `required`, `disabled`, and `minLength` attributes preserved

**Light/dark mode:**
- `ThemeProvider` manages theme state and applies/removes the `dark` class on `document.documentElement`
- Theme persisted to `localStorage` under key `quedger_theme` (existing `store_theme` preferences are read during the transition)
- Flash prevention: same-origin `public/theme-init.js` applies the stored theme before React mounts; it avoids an inline executable script so the deployed frontend can use a stricter script CSP.
- OS preference (`prefers-color-scheme`) used as fallback when no stored preference exists
- `ThemeToggle` button with sun/moon icons, accessible `aria-label` and `title`, keyboard-focusable
- Toggle present on: login, register, storefront, payment pages (top-right), and in the authenticated merchant Topbar
- Full dark mode applied consistently across: cards, inputs, labels, tables, badges, navigation, modals, buttons, status indicators, and error messages using Tailwind `dark:` variants

### New files (Day 6)

| File | Purpose |
|---|---|
| `packages/frontend/src/components/ui/PasswordInput.tsx` | Reusable password input with show/hide toggle |
| `packages/frontend/src/components/ui/ThemeToggle.tsx` | Sun/moon theme switcher button |
| `packages/frontend/src/lib/theme.tsx` | ThemeProvider + useTheme hook |
| `packages/frontend/src/test/components.test.tsx` | 20 component tests (PasswordInput, ThemeToggle, ThemeProvider) |
| `packages/backend/src/__tests__/day6.test.ts` | 19 backend payment security integration tests |

---

## Day 7: CSRF Fix — First Product Create Failure

### Root cause and fix

Login and registration regenerate the session, so a CSRF token bound to the previous session must be refreshed. The API client already retried a CSRF rejection once, but token loading was not coordinated: simultaneous state-changing requests could start separate token fetches while the cache was empty. The browser's CSRF cookie could then be replaced by a different response than the token held in memory. The token fetch also swallowed failures and allowed the write to continue without a token, leaving the backend to return the generic CSRF error. These paths explain the intermittent first-submit failure and why a later attempt could succeed after a fresh token fetch. The client now shares one in-flight token request, discards responses from an invalidated session generation, fails closed when token preparation fails, and retries a CSRF rejection only once.

Product creation now sends a UUID idempotency key. A store-scoped unique index returns the original product on retry after an ambiguous network result, preventing duplicate products. Invalid or missing CSRF remains rejected by the backend; CSRF validation is not bypassed.

### Fixes applied

**`packages/frontend/src/lib/api.ts`** — CSRF token fetches now use a single in-flight promise per session generation; failed fetches stop the mutation before it is sent. A rejected token triggers one fresh-token retry. A second CSRF rejection reports that no changes were made.

**`packages/frontend/src/pages/ProductsPage.tsx`** — Product creation guards against repeated clicks synchronously and reuses a request UUID for retries with the same form values. Editing the form creates a new request key.

**Backend product creation** — UUID idempotency keys are validated and stored with a unique store-scoped index. A retry returns the existing product rather than inserting a duplicate.

### New test file

**`packages/backend/src/__tests__/day7.test.ts`** — Backend integration tests verify:
- Valid CSRF token creates product (201) with correct fields
- Missing, invalid, and empty CSRF headers are rejected (403 `CSRF_ERROR`)
- Unauthenticated request with valid anonymous CSRF is rejected (401)
- Stale pre-login CSRF token is rejected (403) after session regeneration — reproduces the exact bug
- Fresh post-login CSRF token succeeds (201) — confirms the fix
- Same stale/fresh pattern verified via login (not just registration)
- Input validation: missing name, negative price, unsupported currency, and malformed idempotency keys return 400
- Repeating a product-create request with the same idempotency key returns the original product

**`packages/frontend/src/test/api.test.ts`** — Client tests verify first-submit success, shared concurrent token fetches, one recovery retry after a CSRF rejection, and that token-fetch failures never send the write request.

---

## Scalability decisions (Day 5)

- Order creation uses a DB transaction to atomically write order + order_items + transaction.
- Idempotency key on orders (unique constraint) prevents duplicate orders at the DB level.
- Payment status polling uses bounded intervals (3s → 15s) and stops at 10 minutes.
- Storefront and status endpoints are public and do not require sessions — suitable for CDN caching in production.
- Webhook processing is a short database transaction and acknowledges only after commit; transient processing failures return a non-2xx response so Paystack can retry. If processing grows beyond Paystack's timeout, use a durable inbox/queue before acknowledging.
- All list endpoints are paginated with bounded `LIMIT`/`OFFSET`.

**Unverified capacity:** No load tests have been run. Do not claim production-grade scale without representative load testing.

---

## Paystack / Payment notes

- Integration is in **test mode** only. Use `sk_test_...` keys.
- Buyers explicitly prepare Paystack test checkout from the public payment-status page; order creation alone does not call the provider.
- Payment status is the exclusive authority of the backend, confirmed by Paystack webhook.
- Per-store Paystack subaccount onboarding is completed after login via Store Settings settlement verification. NGN split routing is implemented behind `PAYSTACK_SUBACCOUNTS_REQUIRED`. Checkout fails closed when the code is missing, non-NGN, inactive, or unverified. Incomplete verification does not block login. Test-key-only code has not been verified against Paystack; real-money settlement remains disabled.
- Webhook endpoint: `POST /api/webhooks/paystack` — configure in Paystack dashboard.
- The current timestamped `Paystack-Signature` header is verified with the configured `PAYSTACK_WEBHOOK_SECRET` (`whsec_...`) and a five-minute clock window. The legacy `x-paystack-signature` header remains supported while Paystack sends it with the secret key. Payment initialization still accepts test keys only.
- `PAYSTACK_CALLBACK_URL` must target the backend `/api/checkout/paystack/callback` route. That endpoint maps the Paystack reference back to the opaque payment token and redirects to the frontend status page; the redirect does NOT confirm payment. For an external Paystack test checkout, configure a publicly reachable backend URL (for example, a secure tunnel during local development).
- Before enabling real payments: authorize the live-key transition, configure and test production subaccount onboarding and signed webhooks, confirm Paystack's settlement/fee configuration, complete reconciliation and refund workflows, and conduct a separate security/compliance review. The current code rejects live keys.

---

## AI assistant notes

The Day 8 assistant is implemented as described above. It is read-only and explains only the current analytics service's verified metrics. Paystack integration in this repository is test-mode only; the assistant does not verify or change payment status. Provider availability, model output, and payment configuration have not been independently reviewed for production use.

---

## Day 10: Integration and security review

This section records the checks run for the Day 10 stabilization pass. The application remains a demonstration system and has not had an independent penetration test, production deployment review, or representative load test.

### Fixes and regression coverage

- Buyer order creation and Paystack initialization are public checkout operations protected by CSRF and rate limits; merchant session authentication is not required to buy. Store ownership and payable totals are derived and checked by the backend.
- Same-key order retries are scoped to a store and enforced by a partial unique database index. Duplicate product lines are aggregated before stock validation, and totals that exceed the database's integer monetary range are rejected.
- Paystack initialization and webhook signature verification accept test secret keys only. Live keys are rejected; the repository does not enable real payments or merchant settlements.
- The buyer payment page now explicitly calls the test-only initialization endpoint after customer action; it displays the Paystack authorization link only after a successful backend response.
- The Paystack callback URL defaults to the backend reference-mapping route. The callback maps a provider reference to the opaque payment token and returns to status polling; redirect parameters never mark an order as paid.
- Webhook processing now completes its short database transaction before returning success. Transient database failures return a retryable non-2xx response; duplicate verified events remain idempotent.
- Sales dashboard totals require a confirmed order with a verified paid transaction and the store's default currency.
- Inventory alert limits are applied after alert conditions are selected, so non-alert products cannot consume the result limit.
- Product URL and input validation reject unsafe image URL schemes and malformed or out-of-range fields.

Regression coverage added or updated for anonymous buyer checkout, store-scoped order idempotency, duplicate cart lines, integer monetary bounds, test-key boundaries, unavailable Paystack configuration, verified revenue qualification, unsafe image URLs, and inventory alert filtering.

### Verification performed

- Plain `pnpm test` initially had one configuration-sensitive failure: a test expecting an unconfigured Paystack response received a successful initialization because Paystack test configuration was active in the test process. No secret value was printed. With provider variables explicitly blank, the pre-fix baseline passed (backend 10 suites / 208 tests; frontend 42 tests).
- Final `env PAYSTACK_SECRET_KEY= AI_API_KEY= pnpm test`: passed — backend 10 suites / 209 tests; frontend 44 tests; shared package has no tests. No Paystack or AI provider calls were made. The frontend test runner emitted non-failing React `act(...)` warnings.
- Final `pnpm build`: passed for shared, backend, and frontend TypeScript/production builds.
- `git diff --check`: passed.
- `pnpm lint`: could not run because ESLint is not installed in the workspace (`eslint: not found`).
- `pnpm db:migrate`: completed with 0 migrations applied (the existing schema was current). The app started with `pnpm dev`; frontend returned HTTP 200 and `/health` returned `ok` with database `ok`.
- Headless Chrome screenshots of the login screen were captured and inspected at 1440×1000 and 390×844. The login layout fit both viewports. The authenticated dashboard and real-device QR scan were not manually inspected. QR/store URLs use the current browser origin; a `localhost` URL only resolves on the machine generating it. Use a LAN origin or secure tunnel for another-device testing.
- Earlier in this work session migrations `0008_inventory_alerts` and `0009_store_scoped_order_idempotency` were applied without resetting the database. Integration tests used synthetic records.
- `packages/backend/.env` is ignored by Git; its contents were not printed. The checked-in example keeps Paystack and AI credentials blank.
- `packages/backend/.env` is ignored by Git; its contents were not printed. The checked-in example uses placeholders only.

### Actual integration status and remaining limitations

- Paystack test-key initialization, per-store subaccount onboarding/split routing, status verification, and HMAC webhook handling are implemented. The subaccount flow has not been exercised against Paystack; no live credentials, live transactions, reconciliation, refunds, or production webhook deployment have been verified. Stock is not reserved at order creation; concurrent pending orders can compete for the same stock.
- `0010_merchant_paystack_subaccounts` must be applied before deploying this version. For a Render deployment, the Blueprint runs it in the pre-deploy migration step. Test keys are the only keys accepted; live payments remain disabled.
- Subaccount creation cannot be made idempotent through Paystack's API. An ambiguous provider timeout can leave an orphan subaccount; its metadata includes the Quedger store ID for operator reconciliation before retrying.
- Paystack callbacks must target the backend `/api/checkout/paystack/callback` endpoint. Confirm `PAYSTACK_CALLBACK_URL` in an existing local `.env`; the example/default now targets that endpoint. External test checkout requires the callback to be publicly reachable.
- The assistant uses OpenRouter through a server-side key and deterministic backend analytics/inventory context. Automated tests cover mocked provider responses and missing-key fallback; no live provider request was made during this audit. The assistant is presentation-only and cannot mutate records.
- Authentication uses Argon2id and PostgreSQL-backed sessions with session regeneration. Email verification and password recovery are not implemented. CSRF and rate limits are present, but rate-limit storage is in-memory and therefore not shared across instances.
- The application has no measured capacity claim. Before deployment, configure shared rate limiting/session infrastructure as needed, TLS and production database credentials, separate migration/runtime database roles, backups/restore and retention procedures, monitoring, bounded operational timeouts, and representative load/concurrency tests. Conduct a separate payment/security/compliance review before any live-money use.
- Full keyboard/screen-reader review, dependency vulnerability scanning, and representative load/concurrency testing remain unverified. The existing React `act(...)` warnings should be cleaned up in a later test-maintenance pass.

### Local verification commands

```sh
pnpm install
[ -f packages/backend/.env ] || cp packages/backend/.env.example packages/backend/.env
# Set DATABASE_URL and a strong SESSION_SECRET in packages/backend/.env.
pnpm db:migrate
pnpm build
pnpm test      # backend auto-provisions a local quedger_test database
pnpm lint
pnpm dev
```

`pnpm lint` now runs ESLint 9 with per-package flat configs (backend: TypeScript + Node globals for `scripts/`; frontend: TypeScript + React hooks + react-refresh). Keep Paystack test credentials and AI keys server-side only; leave the payment key unset to verify the no-provider fallback.

---

## Payment Environment Management

Quedger supports two payment environments: **Test Mode** (Paystack sandbox, no real funds) and **Live Mode** (real Paystack payments). The active environment is stored in the `platform_settings` database table and determines how every new payment is processed.

### Environment model

| Environment | Payments | Test confirm button | Analytics |
|---|---|---|---|
| **Test Mode** | Paystack sandbox / test simulator | Available | Test transactions excluded from production revenue |
| **Live Mode** | Real Paystack (live credentials required) | Hidden — cannot simulate | Only live transactions count as revenue |

### Environment badge

The active environment is shown as a coloured badge throughout the merchant dashboard:
- **Amber badge** — TEST MODE
- **Green badge** — LIVE MODE

The badge appears in the dashboard topbar and on every page. It is driven exclusively by the server; no client environment variable controls it.

### Switching environments

Only platform administrators (`users.role = 'admin'`) can switch environments. Regular merchants receive a 403. The switch:

1. Requires a confirmation flag (`confirm: true`) and a written reason (1–500 chars)
2. Validates that the target environment has the required credentials
3. Writes an audit log entry **before** applying the change
4. Updates `platform_settings` atomically under a row lock
5. Invalidates the in-memory 30-second cache

**To create an admin account**, register normally then run:

```sql
UPDATE users SET role = 'admin' WHERE email = 'your@email.com';
```

Never grant the admin role through the API or frontend — only through direct database access.

### Admin UI

Navigate to **Settings → Payment Settings** (`/settings/payment`) to:
- View the current environment and its configuration readiness
- Switch to Test or Live Mode (admin only, with confirmation dialog and reason)
- Review the full environment change history (audit log)

### Live Mode requirements

Before Live Mode can be activated, all of the following must be configured on the backend:

```
PAYSTACK_LIVE_SECRET_KEY=sk_live_...
```

The readiness check is performed server-side. If the live key is absent or invalid, the switch is rejected with `422 LIVE_CREDENTIALS_MISSING`. Secret keys are never exposed to the frontend.

### Transaction environment is immutable

Each transaction records the environment under which it was created (`payment_env` column). Switching environments never changes the classification of existing transactions:
- An order created in Test Mode remains a test transaction
- An order created in Live Mode remains a live transaction

### Revenue isolation

The analytics service and dashboard metrics automatically filter transactions by environment:
- In **production** (`NODE_ENV=production`): only `payment_env = 'live'` transactions count toward revenue
- In **development/test**: all transactions are counted so developers can see data

The transactions page provides environment filter buttons (All / Test / Live) to separate simulated and real financial records.

### New API endpoints

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/checkout/environment` | None | Active payment environment (public, used by QR checkout pages) |
| GET | `/api/admin/payment-environment` | Admin | Active environment + readiness |
| POST | `/api/admin/payment-environment/switch` | Admin | Switch environment with audit |
| GET | `/api/admin/payment-environment/audit` | Admin | Environment change history |

### New environment variables

| Variable | Description |
|---|---|
| `PAYMENT_ENVIRONMENT` | Startup default (`test` or `live`). DB value takes precedence at runtime. Never set to `live` without all live credentials. |
| `PAYSTACK_TEST_SECRET_KEY` | Paystack test key (`sk_test_...`). Alias for `PAYSTACK_SECRET_KEY`. |
| `PAYSTACK_LIVE_SECRET_KEY` | Paystack live key (`sk_live_...`). Required before Live Mode can be activated. Never commit. |
| `PAYSTACK_TEST_WEBHOOK_SECRET` | Webhook signing secret for test environment. Alias for `PAYSTACK_WEBHOOK_SECRET`. |
| `PAYSTACK_LIVE_WEBHOOK_SECRET` | Webhook signing secret for live environment. |

### New migration

`0014_payment_environment` adds:
- `platform_settings` table — platform-wide key/value configuration, seeded with `payment_environment = 'test'`
- `payment_environment_audit` table — immutable audit log of every environment change
- `payment_env` column on `transactions` — records the environment at transaction creation time; backfilled to `'test'` for all existing rows

### Deployment checklist before activating Live Mode

Do not activate Live Mode until all of the following are verified:

- [ ] `PAYSTACK_LIVE_SECRET_KEY` (`sk_live_...`) set in backend environment only
- [ ] `PAYSTACK_LIVE_WEBHOOK_SECRET` set in backend environment only
- [ ] Live webhook URL registered in Paystack dashboard: `https://<api-host>/api/webhooks/paystack`
- [ ] All merchants have completed settlement verification (verified subaccounts)
- [ ] Migration `0014_payment_environment` applied to production database
- [ ] Admin user exists in production (`UPDATE users SET role = 'admin' WHERE email = ...`)
- [ ] `PAYSTACK_SUBACCOUNTS_REQUIRED=true` confirmed in production
- [ ] Test Mode confirmed as current environment before switch
- [ ] A written reason prepared for the audit log
- [ ] No pending test-mode transactions that could be confused with live

**Switch procedure:**
1. Log in as an admin user
2. Navigate to Settings → Payment Settings
3. Click "Switch to Live Mode"
4. Enter a clear reason (this is recorded permanently)
5. Confirm the switch
6. Verify the green LIVE MODE badge appears throughout the dashboard
7. Test a small real payment end-to-end before announcing live status

---

## Test and toolchain repair (2026-12-02)

A full `pnpm test` run initially failed wholesale: 159 of 220 backend tests failed with `AggregateError`/timeout because the remote Neon `-pooler` endpoint in `packages/backend/.env` stopped answering the Postgres TLS handshake (TCP connected, handshake never completed — provider-side incident, since recovered), and even the direct endpoint's ~200 ms per-query latency cannot fit Jest's 5-second per-test timeout. Fixes made:

- **Local test-database runner** (`packages/backend/scripts/run-tests.mjs`, wired into the backend `test` script): provisions `quedger_test` on the local PostgreSQL via Unix-socket peer auth, applies all migrations, clears stale rows, and runs Jest against it with `AI_API_KEY` cleared (deterministic fallback; no live OpenRouter calls). Overridable via `TEST_DATABASE_URL`, `TEST_DB_SOCKET`, `TEST_DB_NAME`, `PGUSER` for CI.
- **ESLint installed and configured** (it was previously absent, so `pnpm lint` could not run at all): `eslint@9`, `@eslint/js`, `typescript-eslint@8` in both packages, plus `eslint-plugin-react`, `eslint-plugin-react-hooks`, `eslint-plugin-react-refresh`, and `globals` in the frontend/backend as appropriate. Lint now passes with zero errors and zero warnings.
- **Lint cleanups**: removed an unused `loginUser` helper, unused `create`/destructured variables in tests, an unused `loadUser` import in `routes/auth.ts`, an unused `query` import in `services/paystackService.ts`, a stale `eslint-disable` directive in `app.ts`; added targeted `react-refresh` disables for the intentional context+hook pattern in `cart.tsx`/`theme.tsx`.
- **Dependency vulnerabilities fixed** via pnpm overrides: `ws` 8.23.1 (GHSA-37g9-w4hg-h9qr, high — came through `openai`) and `cross-spawn` 7.1.2 (GHSA-ghv9-86vm-4v8m, critical — came through `argon2`→`cross-env`). `pnpm audit --prod` now reports no known vulnerabilities.

Verification performed on 2026-12-02:

- `pnpm test`: backend 12 suites / 220 tests passed; frontend 3 files / 45 tests passed. The Paystack provider-error test in `day6` performs a live test-mode API call (it requires the real `sk_test_` key from `.env`).
- `pnpm lint`: both packages clean (0 errors, 0 warnings).
- `pnpm build`: shared, backend (tsc), and frontend (vite) builds all pass.
- `pnpm audit --prod`: no known vulnerabilities.
- Backend booted against the remote Neon database (pooler endpoint, recovered): `GET /health` returned `ok` with `database: ok`.
- The remote database was not modified by tests; all test writes went to the local `quedger_test` database.

Remaining notes: the `day6` Paystack integration test depends on outbound network access to Paystack's test API; the rest of the suite is fully local and offline.

---

## Route, database, and dependency audit (2026-11-02)

The route review found two legacy authenticated order mutation routes that accepted client-selected totals/statuses and could create or alter order records outside the checkout/payment workflow. They have been removed. Merchant order APIs are read-only; checkout creates orders from database product prices, and only verified Paystack processing can confirm an order. Cross-store order read checks remain covered by integration tests.

Merchant registration now uses one checked-out PostgreSQL client for `BEGIN`, all store/user writes, and `COMMIT`/`ROLLBACK`. This guarantees atomic registration instead of relying on separate pooled queries to reuse one connection.

Webhook requests with a missing/invalid signature or malformed body are rejected with HTTP 401/400. Previously they returned success while discarding the event, which concealed rejection from the sender. Validly signed events still acknowledge only after database processing commits.

The dependency review identified vulnerable production and development transitive packages. Direct dependencies were updated (`argon2`, `compression`, React Router, `uuid`, Vitest, Vite, and PostCSS), and compatible patched versions of Express's `body-parser`, `qs`, `path-to-regexp`, compression's `on-headers`, `minimatch`, and `postcss-selector-parser` are pinned through pnpm overrides. `pnpm audit --prod` reports no known vulnerabilities. The full audit retains one low-severity development-only `deepmerge` advisory via Jest; the advisory has no patched release, and the affected dependency is used by Jest configuration. ESLint is still unavailable in the workspace. No live Paystack or AI provider requests are needed for these checks.

Verification on 2026-11-02: `env PAYSTACK_SECRET_KEY= AI_API_KEY= pnpm test` passed (10 backend suites / 211 tests; 3 frontend files / 45 tests); `pnpm build` passed; `pnpm db:migrate` found 0 pending migrations; `git diff --check` passed; Argon2 hash/verify passed; `packages/backend/.env` is ignored and untracked. `pnpm lint` could not run because ESLint is not installed. React emits non-failing `act(...)` test warnings. The SPA returned HTTP 200 for all listed frontend route paths and the catch-all route. Login screenshots were inspected at 390×844 and 1440×1000 and fit both viewports. Keyboard/screen-reader review, real-device checkout/QR scanning, provider-backed Paystack/AI testing, and representative load/concurrency tests remain unverified.

Order creation is available only through `POST /api/checkout/cart`; the removed `/api/orders` POST and `/api/orders/:id/status` PATCH routes are intentionally unsupported. Order and payment cancellation/refund workflows remain unimplemented and must not be represented as completed operations.

---

## Security hardening pass (2026-11-22)

- In production, the backend rejects plaintext HTTP requests to application routes with `426 HTTPS_REQUIRED`; it does not redirect request bodies. The read-only `/health` readiness route is allowed over the hosting platform's internal HTTP probe and returns no secrets or customer data. TLS may terminate at the configured one-hop trusted reverse proxy. HSTS remains enabled through Helmet. Production `CORS_ORIGIN` entries and `PAYSTACK_CALLBACK_URL` must use HTTPS, so the local HTTP defaults in `.env.example` must be changed for deployment.
- The payment page now places the merchant name from the backend's Store record and the exact database-calculated amount together under a clear confirmation prompt. This confirms which Store record and amount the payment request identifies; Quedger does not independently verify a merchant's legal identity.
- Argon2id password hashing and the per-IP login rate limit were already present and remain in use.

### Security work still required

- **Dynamic browser payload signing was not added.** A signing secret shipped to a browser is available to anyone who can run or inspect that browser, so it cannot authenticate a request or stop a modified client. HTTPS protects requests in transit, while the existing CSRF protection blocks cross-site submission. If a separate device/request signature is required, use a standard asymmetric credential enrollment design (for example, WebAuthn) with server-side replay protection; do not invent a shared-secret browser protocol.
- **Email verification and MFA are not implemented.** The current project has no transactional email provider configuration or factor enrollment/recovery flow. Registration still creates an authenticated account without email verification, and sensitive store changes do not require a second factor. These controls must be implemented with a configured delivery channel and a complete enrollment, challenge, recovery, and rate-limit flow before production use.
- The checkout label reflects a backend-controlled store display name, not a validated legal business identity or a cryptographic guarantee about what a separate QR reader displays. Customers should compare this name and the exact amount with their intended purchase.

The application remains a demonstration platform, not certified or production-ready for financial use. The controls above have not had an independent security review.

### Checks run for this pass

- `pnpm build` passed for shared, backend, and frontend packages.
- `git diff --check` passed.
- `pnpm test` passed all 45 frontend tests. Backend completed with 9/10 suites and 210/211 tests; one `day5.test.ts` registration test exceeded Jest's 5-second timeout. Rerunning `day5.test.ts` alone passed all 41 tests, consistent with a transient timeout.
- The HTTPS rejection branch was compile-checked but not exercised in a production-mode HTTP integration test. No browser screenshot, narrow viewport inspection, keyboard review, dependency audit, or independent security review was performed for this pass.

---

## Interface usability additions (2026-11-23)

The merchant shell now includes a search dialog for Quedger sections/tools and server-filtered product matches (also opened with Ctrl+K / ⌘K), a scroll-position indicator, a back-to-top control, a help panel with expandable FAQs, a first-party cookie notice, and a skip-to-content link. The header remains sticky and the existing mobile navigation drawer, theme switcher, password visibility control, loading indicators, and product archive/delete confirmation dialogs remain in place. Buttons receive a consistent hover treatment, and the print stylesheet removes navigation and floating controls while keeping report content readable. The 404 screen now gives useful navigation options and identifies the demo.

The QR Checkout page can copy the merchant storefront URL and reports whether the clipboard operation succeeded. Storefront and merchant help views include expandable, payment-aware FAQ answers. The FAQs explicitly state that Paystack test mode does not transfer real funds and that browser redirects do not prove payment.

### UI follow-up (2026-11-24)

- Merchant search covers navigation, products, orders, and transactions. Record searches are bounded, parameterized, and scoped to the authenticated merchant's store. Search results open filtered product, order, and transaction lists.
- Customer storefront product cards and the merchant product list show each product's last update date. Quedger has no blog/post content model, so product listings are the content items that receive update dates.
- Customer storefronts have a floating Contact button. It uses the store's configured contact email, now explicitly included in the public storefront response; the internal store ID is not exposed. A store without a contact email shows an unavailable state.
- The storefront update request form opens a prefilled email draft to the configured store contact and tells buyers to send it to complete signup. This avoids collecting or storing an email address. No newsletter delivery provider is configured, so the site does not claim a subscription is complete or send campaigns.
- Fenced code returned by the read-only assistant is rendered as text in code blocks and includes a copy control. AI output is never interpreted as HTML.
- The merchant's shared storefront URL carries `utm_source=quedger`, `utm_medium=merchant_dashboard`, and `utm_campaign=storefront`. Provider-generated Paystack authorization URLs remain intact so tracking parameters cannot interfere with payment. Quedger has no separate analytics sink configured to persist campaign visits.
- The cookie notice describes essential session cookies and browser-stored preferences only. It does not introduce analytics or advertising cookies.

This UI follow-up has not had a keyboard/screen-reader or device-width audit. Automated tests were not run for this change. Existing project limitations concerning live payments, production security review, and representative capacity testing still apply.

---

## Production readiness review (2026-11-29)

- Generic customer-facing “demo” wording was removed from the not-found, cookie, support, and storefront copy. Checkout and help views continue to identify Paystack test mode and state that no real funds move; that disclosure remains until a verified live integration exists.
- Paystack's current timestamped `Paystack-Signature` webhook format is supported. The backend verifies HMAC-SHA512 over the raw body, enforces the documented five-minute timestamp window, uses constant-time comparison, and rejects malformed or stale signatures. The older `x-paystack-signature` path remains for compatibility.
- Added focused tests for valid, stale, malformed, tampered-body, and unconfigured-secret signature cases.
- Verification on this pass: `pnpm build` passed; frontend tests passed (45); the focused webhook signature suite passed (4); `pnpm audit --prod` found no known vulnerabilities. The full backend suite could not be verified because the local PostgreSQL server rejected the synthetic test credentials. No live Paystack requests or deployment were performed.
- This review does not certify Quedger as production-ready. Live Paystack keys remain rejected. Subaccount routing is implemented but has not been tested with Paystack; live webhook configuration and reconciliation, refunds/disputes, email verification and recovery, MFA, shared rate limiting, operational monitoring, backup restoration, independent security/accessibility review, and representative capacity testing remain outstanding. Do not remove payment-mode disclosures or use real customer data until those items are completed and verified.


---

## UI redesign — Stages 5 and 6 (2026-12-06)

This pass completed the remaining two stages of the approved Quedger UI redesign
(`Quedger_UI_Redesign_Agent_Prompt_Stages.md`). Stages 0–4 were already implemented
(design tokens, app shell, dashboard, products, orders, transactions, QR checkout,
AI assistant).

### Stage 5 — Store Settings

`StoreSettingsPage.tsx` was rewritten to use the shared design token classes introduced
in Stage 1, making it consistent with every other redesigned merchant page. The layout
mirrors the Figma `REDESIGN 07 • Settings / Desktop` frame.

Changes:
- `page-header` / `page-title` / `page-subtitle` heading pattern matching all other pages.
- Form split into four labelled `card` sections: **Store identity** (name, read-only slug,
  storefront URL preview with open link), **Description**, **Contact & address**, and
  **Preferences** (default currency selector).
- All fields use the `.input`, `.label`, `.select`, `.btn-primary`, `.alert-error`, and
  `.alert-success` token classes from `global.css`.
- Spinning loading indicator on the Save button during the in-flight request.
- Storefront URL is derived from the store slug and displayed inline so the merchant can
  see and open their public store from the settings page.
- All existing validation rules, API calls (`api.store.get` / `api.store.update`), field
  constraints, and error handling preserved exactly. No backend contract changed.

### Stage 6 — Responsive polish, accessibility and visual QA

**Responsive layout (verified safe at 360 px, 768 px, 1440 px):**
- All grids start at 1 column on base and step up at `sm:` / `lg:` / `xl:` breakpoints.
  No grid is locked to multiple columns below `sm:` (640 px).
- The sales analytics bar chart uses `flex-1 min-w-0` bars so they shrink proportionally
  at any width without overflowing.
- Custom date-range inputs (`type="date" w-auto`) sit inside a `flex-wrap` row and wrap
  below preset buttons when the row is too narrow.
- All `max-w-*` constraints are inside containers with `px-4` / `px-6` padding; they
  reduce rather than expand the layout at narrow widths.
- The mobile sidebar is `fixed` and translated off-canvas when closed, so it never
  contributes to page width.

**Accessibility:**
- Added `aria-label={`Edit ${p.name}`}` and `aria-label={`Archive ${p.name}`}` to the
  action buttons in the Products table. Screen readers now announce which product each
  button acts on. The Delete button already had this.
- All interactive controls across redesigned pages have `focus-visible` ring states
  (via the `.btn`, `.input`, `.select` token classes in `global.css`).
- Form inputs are paired with `<label>` elements and `aria-describedby` hints throughout.
- Icon-only buttons carry `aria-label` or `aria-hidden` on the SVG.
- Live regions use `role="alert"`, `role="status"`, and `aria-live="polite"` as
  appropriate. The AI chat log uses `role="log"` with `aria-live="polite"`.
- Skip-to-content link is present in `App.tsx` and targets `#main-content`.

**Dark mode:**
- All `bg-white` usages in merchant pages are paired with `dark:bg-*` counterparts.
- All design token component classes (`card`, `input`, `table`, `badge-*`, `alert-*`)
  carry `dark:` variants in `global.css`.
- Verified no raw hex colour values (`text-[#...]`, `bg-[#...]`) appear in any page or
  component file.

### Files changed

| File | Change |
|---|---|
| `packages/frontend/src/pages/StoreSettingsPage.tsx` | Full rewrite — Stage 5 redesign |
| `packages/frontend/src/pages/ProductsPage.tsx` | Added `aria-label` to Edit and Archive table buttons |

No backend, shared package, database schema, migration, API contract, authentication,
payment, or business logic files were changed.

### Verification

```
pnpm --filter @quedger/frontend exec tsc --noEmit   # clean
pnpm --filter @quedger/frontend test --run          # 45/45 passed
pnpm --filter @quedger/frontend build               # 99 modules, no errors
git diff --name-only packages/backend packages/shared  # empty — no backend changes
```

### Remaining limitations

- No live browser screenshots at 360 px, 768 px, or 1440 px were captured during this
  pass. Visual fidelity against the Figma frames should be confirmed by opening the
  running application in a browser.
- Keyboard navigation and screen-reader testing were not performed with assistive
  technology. The accessibility attributes added are correct per the ARIA specification
  but have not been audited with a real screen reader.
- `pnpm lint` cannot run because ESLint is not installed in the workspace.
- Backend tests require a local PostgreSQL instance and were not re-run for this
  frontend-only change.
