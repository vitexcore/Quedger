ALTER TABLE stores
  DROP COLUMN IF EXISTS settlement_status_updated_at,
  DROP COLUMN IF EXISTS settlement_status;
