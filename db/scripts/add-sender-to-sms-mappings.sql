-- Replace card_last4 / account_last4 with sender_key on sms_account_mappings.
-- Run on existing databases that were created with the last4-based schema.
--
-- docker compose exec postgres psql -U tracker -d tracker \
--   -f /opt/scripts/add-sender-to-sms-mappings.sql

BEGIN;

ALTER TABLE sms_account_mappings
	DROP CONSTRAINT IF EXISTS sms_account_mappings_has_identifier_check,
	DROP CONSTRAINT IF EXISTS sms_account_mappings_unique;

-- last4 mappings cannot be converted to sender automatically
DELETE FROM sms_account_mappings;

ALTER TABLE sms_account_mappings
	DROP COLUMN IF EXISTS card_last4,
	DROP COLUMN IF EXISTS account_last4,
	ADD COLUMN IF NOT EXISTS sender_key TEXT NOT NULL;

ALTER TABLE sms_account_mappings
	ADD CONSTRAINT sms_account_mappings_sender_unique
		UNIQUE (user_id, sender_key);

COMMIT;
