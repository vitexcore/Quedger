-- Migration 0012: password reset codes
--
-- Stores a bcrypt/argon2 hash of a 6-digit OTP. The plaintext code is NEVER
-- persisted. Each row is single-use and expires after 10 minutes.
-- Indexes support fast lookup by user_id (for invalidation on new request)
-- and by id+user_id (for verification).

CREATE TABLE IF NOT EXISTS password_reset_codes (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- Argon2id hash of the 6-digit code. Never the plaintext code.
  code_hash       TEXT        NOT NULL,
  -- Allow at most MAX_ATTEMPTS wrong guesses before the code is locked.
  attempts        INTEGER     NOT NULL DEFAULT 0,
  -- Hard expiry enforced on the backend.
  expires_at      TIMESTAMPTZ NOT NULL,
  -- NULL until the code is successfully used to change the password.
  used_at         TIMESTAMPTZ,
  -- One-time token issued after successful code verification.
  -- The client must present this to call reset-password.
  reset_token             UUID,
  reset_token_issued_at   TIMESTAMPTZ,
  -- When this row was created — used for the 60-second resend cooldown.
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Fast lookup of all active codes for a user (invalidation on new request).
CREATE INDEX IF NOT EXISTS idx_prc_user_id ON password_reset_codes (user_id);
-- Partial index for active, unexpired, unused codes only.
CREATE INDEX IF NOT EXISTS idx_prc_active
  ON password_reset_codes (user_id, expires_at)
  WHERE used_at IS NULL;
