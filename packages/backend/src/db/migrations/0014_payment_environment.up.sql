-- Migration 0014: payment environment management
--
-- Adds:
--   1. platform_settings table — stores platform-wide key/value configuration
--      including the active payment environment.
--   2. payment_environment_audit table — immutable audit log of environment changes.
--   3. payment_env column on transactions — records which environment was active
--      when each transaction was created. Immutable after creation.
--
-- The admin role already exists in the users.role constraint from migration 0001.

CREATE TABLE IF NOT EXISTS platform_settings (
  key         TEXT        PRIMARY KEY CHECK (char_length(key) BETWEEN 1 AND 100),
  value       TEXT        NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by  UUID        REFERENCES users (id) ON DELETE SET NULL
);

-- Seed the default environment: test mode.
INSERT INTO platform_settings (key, value, updated_at)
VALUES ('payment_environment', 'test', NOW())
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS payment_environment_audit (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  changed_by      UUID        NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  changed_by_email TEXT       NOT NULL,
  previous_env    TEXT        NOT NULL CHECK (previous_env IN ('test', 'live')),
  new_env         TEXT        NOT NULL CHECK (new_env IN ('test', 'live')),
  reason          TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_env_audit_created_at
  ON payment_environment_audit (created_at DESC);

-- Add payment_env to transactions.
-- 'test' for simulated payments, 'live' for real Paystack payments.
-- Immutable: set at transaction creation, never updated.
ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS payment_env TEXT NOT NULL DEFAULT 'test'
    CHECK (payment_env IN ('test', 'live'));

-- Backfill existing transactions as 'test' (they were all created before live mode existed).
UPDATE transactions SET payment_env = 'test' WHERE payment_env IS NULL;
