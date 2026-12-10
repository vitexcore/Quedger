ALTER TABLE transactions DROP COLUMN IF EXISTS payment_env;
DROP TABLE IF EXISTS payment_environment_audit;
DROP TABLE IF EXISTS platform_settings;
