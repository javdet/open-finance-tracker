-- Add sort_order for user-defined account ordering in the sidebar.
-- Run on existing databases created before this column existed.

ALTER TABLE accounts
	ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;

UPDATE accounts a SET sort_order = s.rn
FROM (
	SELECT id, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY name) AS rn
	FROM accounts
) s
WHERE a.id = s.id;
