-- Rollback migration 0013
ALTER TABLE orders DROP COLUMN IF EXISTS order_type;
ALTER TABLE stores DROP COLUMN IF EXISTS qr_checkout_id;
