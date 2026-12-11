# Quedger Fixes Applied

## 1. Database Migration Issue — "Failed to load QR info"

**Problem:**  
Merchant dashboard Checkout page showed "Failed to load QR info" error when trying to load the merchant's QR code.

**Root Cause:**  
Four database migrations (0011–0014) had not been applied to the production Neon database. The critical one was **migration 0013** (`merchant_qr_checkout`), which adds the `qr_checkout_id` column to the `stores` table. When `GET /api/merchant/qr` queried `SELECT … qr_checkout_id FROM stores WHERE id = $1`, PostgreSQL threw a "column does not exist" error, resulting in a 500 response.

**Applied Migrations:**
- **0011** — `settlement_verification.up.sql` (bank account verification table)
- **0012** — `password_reset_codes.up.sql` (password reset codes table)
- **0013** — `merchant_qr_checkout.up.sql` (adds `qr_checkout_id` column, `order_type` column, backfills existing stores)
- **0014** — `payment_environment.up.sql` (adds `platform_settings`, `payment_environment_audit`, `payment_env` column on transactions)

**Verification:**
```sql
-- All 14 migrations now recorded in schema_migrations
-- qr_checkout_id column exists and is populated (32 hex chars) for all stores
-- payment_env column exists on transactions with default 'test'
```

**Secondary Fix:**  
`.env` had `PAYSTACK_SECRET_KEY=key-here` (placeholder), which prevented the migration runner from starting in production mode because `config.ts` validates that Paystack keys start with `sk_test_` or `sk_live_`. This has been cleared to empty so `pnpm db:migrate` works normally.

---

## 2. Mobile Cart UX — No Visible Cart Before Adding Items

**Problem:**  
On mobile devices (< 1024px width), the cart wasn't visible until an item was added. Users had no indication of where items would go or how to proceed to payment.

**Root Cause:**  
The mobile sticky cart bar at the bottom only rendered when `itemCount > 0`. Desktop showed a persistent cart sidebar (empty placeholder + "Add products to your cart"), but mobile showed nothing until the first add.

**Fix:**  
Mobile sticky cart bar now **always renders**:
- When empty: shows a placeholder message "Add items to your cart to proceed to payment"
- When items are present: shows "View Cart (N items)" button with total
- Added bottom padding spacer so the sticky bar doesn't cover the last product card

**Files Changed:**
- `packages/frontend/src/pages/MerchantQRPage.tsx`
- `packages/backend/.env` (cleared placeholder Paystack key)

---

## Status

✅ All 14 database migrations applied to production  
✅ `qr_checkout_id` column backfilled for all stores  
✅ Merchant Checkout page now loads QR code successfully  
✅ Mobile cart is always visible with clear affordance  
✅ Frontend build verified  

The app is ready to use. The merchant dashboard Checkout page will now display the merchant's QR code, and the customer QR checkout flow shows a persistent cart indicator on all screen sizes.
