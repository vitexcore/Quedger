-- Merchant settlement verification is completed after login, not during signup.
-- Track a coarse status for dashboard/settings UI. Full bank account numbers are
-- never stored; only the Paystack subaccount reference remains on stores.

ALTER TABLE stores
  ADD COLUMN settlement_status TEXT NOT NULL DEFAULT 'incomplete'
    CHECK (settlement_status IN ('incomplete', 'pending', 'verified', 'failed')),
  ADD COLUMN settlement_status_updated_at TIMESTAMPTZ;

-- Existing stores that already have a Paystack subaccount are treated as pending
-- until the next authenticated settlement status refresh confirms verification.
UPDATE stores
SET settlement_status = 'pending',
    settlement_status_updated_at = NOW()
WHERE paystack_subaccount_code IS NOT NULL
  AND settlement_status = 'incomplete';
