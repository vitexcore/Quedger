-- Migration 0013: permanent merchant QR checkout identifier
--
-- Each store gets one permanent, opaque checkout identifier. The 32-char
-- hex token is generated server-side using crypto.randomBytes and never
-- derived from internal IDs. It is safe to embed in public QR codes.
--
-- order_type distinguishes product-cart orders from manual-amount orders.

ALTER TABLE stores
  ADD COLUMN IF NOT EXISTS qr_checkout_id TEXT UNIQUE
    CHECK (qr_checkout_id IS NULL OR char_length(qr_checkout_id) = 32);

CREATE UNIQUE INDEX IF NOT EXISTS idx_stores_qr_checkout_id
  ON stores (qr_checkout_id)
  WHERE qr_checkout_id IS NOT NULL;

-- Backfill existing stores with a unique identifier.
-- Each UPDATE is independent so collisions are vanishingly rare; the UNIQUE
-- constraint enforces correctness regardless.
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN SELECT id FROM stores WHERE qr_checkout_id IS NULL LOOP
    UPDATE stores
      SET qr_checkout_id = encode(gen_random_bytes(16), 'hex')
    WHERE id = r.id AND qr_checkout_id IS NULL;
  END LOOP;
END $$;

-- Make non-null after backfill so all future stores must have an identifier.
ALTER TABLE stores
  ALTER COLUMN qr_checkout_id SET NOT NULL;

-- order_type: 'cart' (product checkout, existing behaviour) or 'manual' (amount entry).
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS order_type TEXT NOT NULL DEFAULT 'cart'
    CHECK (order_type IN ('cart', 'manual'));
