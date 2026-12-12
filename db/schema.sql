-- Core Postgres schema for finance-tracker
-- Defines users, accounts, categories, category_groups, currencies,
-- exchange_rates, operations, budgets, and budget_items tables with
-- keys, constraints, and enums.

BEGIN;

-- =========================
-- Enum types
-- =========================

DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM pg_type
		WHERE typname = 'account_type'
	) THEN
		CREATE TYPE account_type AS ENUM (
			'cash',
			'card',
			'bank',
			'investment',
			'loan',
			'crypto',
			'credit_card',
			'mortgage',
			'other'
		);
	END IF;
END$$;

DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM pg_type
		WHERE typname = 'category_group_direction'
	) THEN
		CREATE TYPE category_group_direction AS ENUM (
			'income',
			'expense',
			'both'
		);
	END IF;
END$$;

DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM pg_type
		WHERE typname = 'category_direction'
	) THEN
		CREATE TYPE category_direction AS ENUM (
			'income',
			'expense'
		);
	END IF;
END$$;

DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM pg_type
		WHERE typname = 'gender_type'
	) THEN
		CREATE TYPE gender_type AS ENUM (
			'male',
			'female',
			'other',
			'unspecified'
		);
	END IF;
END$$;

DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM pg_type
		WHERE typname = 'operation_type'
	) THEN
		CREATE TYPE operation_type AS ENUM (
			'payment',
			'income',
			'transfer'
		);
	END IF;
END$$;

DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM pg_type
		WHERE typname = 'period_type'
	) THEN
		CREATE TYPE period_type AS ENUM (
			'month',
			'week',
			'custom'
		);
	END IF;
END$$;

DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM pg_type
		WHERE typname = 'recurrence_period'
	) THEN
		CREATE TYPE recurrence_period AS ENUM (
			'daily',
			'weekly',
			'biweekly',
			'monthly',
			'quarterly',
			'yearly'
		);
	END IF;
END$$;

-- =========================
-- Currencies
-- =========================

CREATE TABLE IF NOT EXISTS currencies (
	code            VARCHAR(10) PRIMARY KEY,
	name            TEXT        NOT NULL,
	symbol          TEXT,
	decimal_places  SMALLINT    NOT NULL DEFAULT 2,

	CONSTRAINT currencies_decimal_places_check
		CHECK (decimal_places >= 0 AND decimal_places <= 8),
	CONSTRAINT currencies_code_upper_check
		CHECK (code = UPPER(code))
);

-- =========================
-- Users
-- =========================

CREATE TABLE IF NOT EXISTS users (
	id                  BIGSERIAL      PRIMARY KEY,
	email               TEXT           NOT NULL,
	password_hash       TEXT,
	external_auth_id    TEXT,
	nickname            TEXT,
	gender              gender_type    NOT NULL DEFAULT 'unspecified',
	birth_date          DATE,
	base_currency_code  VARCHAR(10)    NOT NULL,
	created_at          TIMESTAMPTZ    NOT NULL DEFAULT NOW(),

	CONSTRAINT users_email_not_empty_check
		CHECK (length(trim(email)) > 0),
	CONSTRAINT users_auth_presence_check
		CHECK (
			password_hash IS NOT NULL
			OR external_auth_id IS NOT NULL
		),
	CONSTRAINT users_base_currency_fk
		FOREIGN KEY (base_currency_code)
		REFERENCES currencies (code)
);

CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_unique
	ON users (LOWER(email));

-- =========================
-- Accounts
-- =========================

CREATE TABLE IF NOT EXISTS accounts (
	id              BIGSERIAL     PRIMARY KEY,
	user_id         BIGINT        NOT NULL,
	name            TEXT          NOT NULL,
	account_type    account_type  NOT NULL,
	description     TEXT,
	currency_code   VARCHAR(10)   NOT NULL,
	initial_balance NUMERIC(18,2) NOT NULL DEFAULT 0,
	is_active       BOOLEAN       NOT NULL DEFAULT TRUE,
	sort_order      INTEGER       NOT NULL DEFAULT 0,
	created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),

	CONSTRAINT accounts_name_not_empty_check
		CHECK (length(trim(name)) > 0),
	CONSTRAINT accounts_crypto_currency_check
		CHECK (
			account_type <> 'crypto'
			OR currency_code IN ('USDT', 'USDC')
		),
	CONSTRAINT accounts_user_fk
		FOREIGN KEY (user_id)
		REFERENCES users (id)
		ON DELETE CASCADE,
	CONSTRAINT accounts_currency_fk
		FOREIGN KEY (currency_code)
		REFERENCES currencies (code)
);

CREATE INDEX IF NOT EXISTS accounts_user_idx
	ON accounts (user_id);

CREATE UNIQUE INDEX IF NOT EXISTS accounts_user_name_unique
	ON accounts (user_id, name);

-- =========================
-- Category groups
-- =========================

CREATE TABLE IF NOT EXISTS category_groups (
	id         BIGSERIAL               PRIMARY KEY,
	user_id    BIGINT                  NOT NULL,
	name       TEXT                    NOT NULL,
	direction  category_group_direction NOT NULL
	                                      DEFAULT 'expense',

	CONSTRAINT category_groups_name_not_empty_check
		CHECK (length(trim(name)) > 0),
	CONSTRAINT category_groups_user_fk
		FOREIGN KEY (user_id)
		REFERENCES users (id)
		ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS category_groups_user_idx
	ON category_groups (user_id);

CREATE UNIQUE INDEX IF NOT EXISTS category_groups_user_name_unique
	ON category_groups (user_id, name);

-- =========================
-- Categories
-- =========================

CREATE TABLE IF NOT EXISTS categories (
	id                 BIGSERIAL          PRIMARY KEY,
	user_id            BIGINT             NOT NULL,
	group_id           BIGINT,
	parent_category_id BIGINT,
	name               TEXT               NOT NULL,
	direction          category_direction NOT NULL,
	description        TEXT,
	is_active          BOOLEAN            NOT NULL DEFAULT TRUE,

	CONSTRAINT categories_name_not_empty_check
		CHECK (length(trim(name)) > 0),
	CONSTRAINT categories_user_fk
		FOREIGN KEY (user_id)
		REFERENCES users (id)
		ON DELETE CASCADE,
	CONSTRAINT categories_group_fk
		FOREIGN KEY (group_id)
		REFERENCES category_groups (id)
		ON DELETE SET NULL,
	CONSTRAINT categories_parent_fk
		FOREIGN KEY (parent_category_id)
		REFERENCES categories (id)
		ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS categories_user_idx
	ON categories (user_id);

CREATE INDEX IF NOT EXISTS categories_user_direction_active_idx
	ON categories (user_id, direction, is_active);

CREATE UNIQUE INDEX IF NOT EXISTS categories_user_name_direction_unique
	ON categories (user_id, name, direction);

-- =========================
-- Exchange rates
-- =========================

CREATE TABLE IF NOT EXISTS exchange_rates (
	id                     BIGSERIAL   PRIMARY KEY,
	rate_date              DATE        NOT NULL,
	base_currency_code     VARCHAR(10) NOT NULL,
	counter_currency_code  VARCHAR(10) NOT NULL,
	rate                   NUMERIC(18,8) NOT NULL,
	created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),

	CONSTRAINT exchange_rates_rate_positive_check
		CHECK (rate > 0),
	CONSTRAINT exchange_rates_base_currency_fk
		FOREIGN KEY (base_currency_code)
		REFERENCES currencies (code),
	CONSTRAINT exchange_rates_counter_currency_fk
		FOREIGN KEY (counter_currency_code)
		REFERENCES currencies (code),
	CONSTRAINT exchange_rates_no_self_pair_check
		CHECK (base_currency_code <> counter_currency_code)
);

CREATE UNIQUE INDEX IF NOT EXISTS exchange_rates_unique_pair_per_date
	ON exchange_rates (
		rate_date,
		base_currency_code,
		counter_currency_code
	);

-- =========================
-- Operations (partitioned)
-- =========================

CREATE TABLE IF NOT EXISTS operations (
	id                  BIGSERIAL,
	user_id             BIGINT          NOT NULL,
	operation_type      operation_type  NOT NULL,
	operation_time      TIMESTAMPTZ     NOT NULL,
	account_id          BIGINT          NOT NULL,
	transfer_account_id BIGINT,
	category_id         BIGINT,
	amount              NUMERIC(18,2)   NOT NULL,
	currency_code       VARCHAR(10)     NOT NULL,
	transfer_amount     NUMERIC(18,2),
	amount_in_base      NUMERIC(18,2),
	notes               TEXT,
	scheduled_transaction_id BIGINT,
	created_at          TIMESTAMPTZ     NOT NULL DEFAULT NOW(),

	CONSTRAINT operations_pk
		PRIMARY KEY (id, operation_time),
	CONSTRAINT operations_amount_non_zero_check
		CHECK (amount <> 0),
	CONSTRAINT operations_transfer_accounts_check
		CHECK (
			(operation_type = 'transfer'
				AND transfer_account_id IS NOT NULL
				AND transfer_account_id <> account_id)
			OR (
				operation_type IN ('payment', 'income')
				AND transfer_account_id IS NULL
			)
		),
	CONSTRAINT operations_category_presence_check
		CHECK (
			(operation_type = 'transfer' AND category_id IS NULL)
			OR (
				operation_type IN ('payment', 'income')
				AND category_id IS NOT NULL
			)
		),
	CONSTRAINT operations_user_fk
		FOREIGN KEY (user_id)
		REFERENCES users (id)
		ON DELETE CASCADE,
	CONSTRAINT operations_account_fk
		FOREIGN KEY (account_id)
		REFERENCES accounts (id),
	CONSTRAINT operations_transfer_account_fk
		FOREIGN KEY (transfer_account_id)
		REFERENCES accounts (id),
	CONSTRAINT operations_category_fk
		FOREIGN KEY (category_id)
		REFERENCES categories (id),
	CONSTRAINT operations_currency_fk
		FOREIGN KEY (currency_code)
		REFERENCES currencies (code)
	-- operations_scheduled_tx_fk is added after scheduled_transactions exists
) PARTITION BY RANGE (operation_time);

CREATE TABLE IF NOT EXISTS operations_default
	PARTITION OF operations DEFAULT;

CREATE INDEX IF NOT EXISTS operations_user_operation_time_idx
	ON operations (user_id, operation_time);

CREATE INDEX IF NOT EXISTS operations_user_category_operation_time_idx
	ON operations (user_id, category_id, operation_time);

CREATE INDEX IF NOT EXISTS operations_user_account_operation_time_idx
	ON operations (user_id, account_id, operation_time);

CREATE INDEX IF NOT EXISTS operations_scheduled_transaction_id_idx
	ON operations (scheduled_transaction_id)
	WHERE scheduled_transaction_id IS NOT NULL;

-- =========================
-- Budgets
-- =========================

CREATE TABLE IF NOT EXISTS budgets (
	id              BIGSERIAL   PRIMARY KEY,
	user_id         BIGINT      NOT NULL,
	name            TEXT        NOT NULL,
	period_type     period_type NOT NULL,
	start_date      DATE        NOT NULL,
	end_date        DATE        NOT NULL,
	base_currency_code VARCHAR(10) NOT NULL,
	notes           TEXT,
	created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

	CONSTRAINT budgets_name_not_empty_check
		CHECK (length(trim(name)) > 0),
	CONSTRAINT budgets_date_range_check
		CHECK (end_date >= start_date),
	CONSTRAINT budgets_user_fk
		FOREIGN KEY (user_id)
		REFERENCES users (id)
		ON DELETE CASCADE,
	CONSTRAINT budgets_base_currency_fk
		FOREIGN KEY (base_currency_code)
		REFERENCES currencies (code)
);

CREATE INDEX IF NOT EXISTS budgets_user_idx
	ON budgets (user_id);

CREATE INDEX IF NOT EXISTS budgets_user_date_range_idx
	ON budgets (user_id, start_date, end_date);

-- =========================
-- Budget items
-- =========================

CREATE TABLE IF NOT EXISTS budget_items (
	id              BIGSERIAL     PRIMARY KEY,
	budget_id       BIGINT        NOT NULL,
	category_id     BIGINT        NOT NULL,
	planned_amount  NUMERIC(18,2) NOT NULL,
	account_id      BIGINT,
	created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),

	CONSTRAINT budget_items_planned_amount_positive_check
		CHECK (planned_amount > 0),
	CONSTRAINT budget_items_budget_fk
		FOREIGN KEY (budget_id)
		REFERENCES budgets (id)
		ON DELETE CASCADE,
	CONSTRAINT budget_items_category_fk
		FOREIGN KEY (category_id)
		REFERENCES categories (id)
		ON DELETE CASCADE,
	CONSTRAINT budget_items_account_fk
		FOREIGN KEY (account_id)
		REFERENCES accounts (id)
		ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS budget_items_budget_idx
	ON budget_items (budget_id);

CREATE INDEX IF NOT EXISTS budget_items_category_idx
	ON budget_items (category_id);

CREATE INDEX IF NOT EXISTS budget_items_account_idx
	ON budget_items (account_id)
	WHERE account_id IS NOT NULL;

-- =========================
-- Scheduled transactions
-- =========================

CREATE TABLE IF NOT EXISTS scheduled_transactions (
	id                  BIGSERIAL         PRIMARY KEY,
	user_id             BIGINT            NOT NULL,
	name                TEXT              NOT NULL,
	operation_type      operation_type    NOT NULL,
	category_id         BIGINT,
	account_id          BIGINT            NOT NULL,
	transfer_account_id BIGINT,
	amount              NUMERIC(18,2)     NOT NULL,
	currency_code       VARCHAR(10)       NOT NULL,
	recurrence_period   recurrence_period NOT NULL,
	start_date          DATE              NOT NULL DEFAULT CURRENT_DATE,
	notify_payment      BOOLEAN           NOT NULL DEFAULT FALSE,
	is_active           BOOLEAN           NOT NULL DEFAULT TRUE,
	notes               TEXT,
	created_at          TIMESTAMPTZ       NOT NULL DEFAULT NOW(),
	updated_at          TIMESTAMPTZ       NOT NULL DEFAULT NOW(),

	CONSTRAINT scheduled_transactions_name_not_empty_check
		CHECK (length(trim(name)) > 0),
	CONSTRAINT scheduled_transactions_amount_non_zero_check
		CHECK (amount <> 0),
	CONSTRAINT scheduled_transactions_transfer_check
		CHECK (
			(operation_type = 'transfer'
				AND transfer_account_id IS NOT NULL
				AND transfer_account_id <> account_id)
			OR (
				operation_type IN ('payment', 'income')
				AND transfer_account_id IS NULL
			)
		),
	CONSTRAINT scheduled_transactions_category_presence_check
		CHECK (
			(operation_type = 'transfer' AND category_id IS NULL)
			OR (
				operation_type IN ('payment', 'income')
				AND category_id IS NOT NULL
			)
		),
	CONSTRAINT scheduled_transactions_user_fk
		FOREIGN KEY (user_id)
		REFERENCES users (id)
		ON DELETE CASCADE,
	CONSTRAINT scheduled_transactions_account_fk
		FOREIGN KEY (account_id)
		REFERENCES accounts (id),
	CONSTRAINT scheduled_transactions_transfer_account_fk
		FOREIGN KEY (transfer_account_id)
		REFERENCES accounts (id),
	CONSTRAINT scheduled_transactions_category_fk
		FOREIGN KEY (category_id)
		REFERENCES categories (id),
	CONSTRAINT scheduled_transactions_currency_fk
		FOREIGN KEY (currency_code)
		REFERENCES currencies (code)
);

CREATE INDEX IF NOT EXISTS scheduled_transactions_user_idx
	ON scheduled_transactions (user_id);

CREATE INDEX IF NOT EXISTS scheduled_transactions_user_active_idx
	ON scheduled_transactions (user_id, is_active)
	WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS scheduled_transactions_user_category_idx
	ON scheduled_transactions (user_id, category_id)
	WHERE category_id IS NOT NULL;

-- operations.scheduled_transaction_id -> scheduled_transactions; declared here
-- because operations is created before scheduled_transactions. Databases migrated
-- by db/scripts/add-scheduled-transaction-id-to-operations.sql already have this
-- FK under an auto-generated name, so match on the referenced table, not the name.
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM pg_constraint
		WHERE contype = 'f'
			AND conrelid = 'operations'::regclass
			AND confrelid = 'scheduled_transactions'::regclass
	) THEN
		ALTER TABLE operations
			ADD CONSTRAINT operations_scheduled_tx_fk
			FOREIGN KEY (scheduled_transaction_id)
			REFERENCES scheduled_transactions (id)
			ON DELETE SET NULL;
	END IF;
END$$;

-- =========================
-- API keys (SMS webhook + MCP agent auth)
-- =========================

-- scopes: 'sms' (SMS webhook), 'mcp:read' / 'mcp:write' (MCP server for AI agents)
CREATE TABLE IF NOT EXISTS api_keys (
	id          BIGSERIAL    PRIMARY KEY,
	user_id     BIGINT       NOT NULL,
	key_hash    TEXT         NOT NULL,
	label       TEXT         NOT NULL,
	is_active   BOOLEAN      NOT NULL DEFAULT TRUE,
	scopes      TEXT[]       NOT NULL DEFAULT ARRAY['sms']::TEXT[],
	created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

	CONSTRAINT api_keys_label_not_empty_check
		CHECK (length(trim(label)) > 0),
	CONSTRAINT api_keys_user_fk
		FOREIGN KEY (user_id)
		REFERENCES users (id)
		ON DELETE CASCADE
);

-- Existing databases: keys created before scopes existed keep SMS-only access.
ALTER TABLE api_keys
	ADD COLUMN IF NOT EXISTS scopes TEXT[] NOT NULL DEFAULT ARRAY['sms']::TEXT[];

CREATE INDEX IF NOT EXISTS api_keys_user_idx
	ON api_keys (user_id);

CREATE INDEX IF NOT EXISTS api_keys_hash_idx
	ON api_keys (key_hash)
	WHERE is_active = TRUE;

-- =========================
-- SMS imports (raw SMS audit log)
-- =========================

DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM pg_type
		WHERE typname = 'sms_import_status'
	) THEN
		CREATE TYPE sms_import_status AS ENUM (
			'pending',
			'processed',
			'failed',
			'duplicate'
		);
	END IF;
END$$;

CREATE TABLE IF NOT EXISTS sms_imports (
	id              BIGSERIAL          PRIMARY KEY,
	user_id         BIGINT             NOT NULL,
	raw_message     TEXT               NOT NULL,
	sender          TEXT,
	received_at     TIMESTAMPTZ,
	parser_used     TEXT,
	parsed_data     JSONB,
	operation_id    BIGINT,
	status          sms_import_status  NOT NULL DEFAULT 'pending',
	error_message   TEXT,
	message_hash    TEXT               NOT NULL,
	created_at      TIMESTAMPTZ        NOT NULL DEFAULT NOW(),

	CONSTRAINT sms_imports_unique_hash
		UNIQUE (user_id, message_hash),
	CONSTRAINT sms_imports_user_fk
		FOREIGN KEY (user_id)
		REFERENCES users (id)
		ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS sms_imports_user_idx
	ON sms_imports (user_id);

CREATE INDEX IF NOT EXISTS sms_imports_user_status_idx
	ON sms_imports (user_id, status);

-- =========================
-- SMS account mappings
-- =========================

CREATE TABLE IF NOT EXISTS sms_account_mappings (
	id                  BIGSERIAL   PRIMARY KEY,
	user_id             BIGINT      NOT NULL,
	sender_key          TEXT        NOT NULL,
	account_id          BIGINT      NOT NULL,
	default_category_id BIGINT,

	CONSTRAINT sms_account_mappings_sender_unique
		UNIQUE (user_id, sender_key),
	CONSTRAINT sms_account_mappings_user_fk
		FOREIGN KEY (user_id)
		REFERENCES users (id)
		ON DELETE CASCADE,
	CONSTRAINT sms_account_mappings_account_fk
		FOREIGN KEY (account_id)
		REFERENCES accounts (id)
		ON DELETE CASCADE,
	CONSTRAINT sms_account_mappings_category_fk
		FOREIGN KEY (default_category_id)
		REFERENCES categories (id)
		ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS sms_account_mappings_user_idx
	ON sms_account_mappings (user_id);

-- =========================
-- Blockchain chain enum
-- =========================

DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM pg_type
		WHERE typname = 'blockchain_chain'
	) THEN
		CREATE TYPE blockchain_chain AS ENUM (
			'ethereum',
			'tron',
			'solana'
		);
	END IF;
END$$;

DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM pg_type
		WHERE typname = 'blockchain_import_status'
	) THEN
		CREATE TYPE blockchain_import_status AS ENUM (
			'processed',
			'failed',
			'skipped'
		);
	END IF;
END$$;

-- =========================
-- Wallet watches
-- =========================

CREATE TABLE IF NOT EXISTS wallet_watches (
	id                  BIGSERIAL          PRIMARY KEY,
	user_id             BIGINT             NOT NULL,
	chain               blockchain_chain   NOT NULL,
	wallet_address      TEXT               NOT NULL,
	account_id          BIGINT             NOT NULL,
	default_category_id BIGINT,
	is_active           BOOLEAN            NOT NULL DEFAULT TRUE,
	poll_interval_ms    INTEGER            NOT NULL DEFAULT 3600000,
	last_checked_at     TIMESTAMPTZ,
	last_block_number   BIGINT,
	created_at          TIMESTAMPTZ        NOT NULL DEFAULT NOW(),

	CONSTRAINT wallet_watches_address_not_empty_check
		CHECK (length(trim(wallet_address)) > 0),
	CONSTRAINT wallet_watches_poll_interval_check
		CHECK (poll_interval_ms >= 60000),
	CONSTRAINT wallet_watches_user_fk
		FOREIGN KEY (user_id)
		REFERENCES users (id)
		ON DELETE CASCADE,
	CONSTRAINT wallet_watches_account_fk
		FOREIGN KEY (account_id)
		REFERENCES accounts (id)
		ON DELETE CASCADE,
	CONSTRAINT wallet_watches_category_fk
		FOREIGN KEY (default_category_id)
		REFERENCES categories (id)
		ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS wallet_watches_user_idx
	ON wallet_watches (user_id);

CREATE INDEX IF NOT EXISTS wallet_watches_active_idx
	ON wallet_watches (is_active)
	WHERE is_active = TRUE;

CREATE UNIQUE INDEX IF NOT EXISTS wallet_watches_user_chain_address_unique
	ON wallet_watches (user_id, chain, wallet_address);

CREATE UNIQUE INDEX IF NOT EXISTS wallet_watches_account_unique
	ON wallet_watches (account_id);

-- =========================
-- Blockchain imports
-- =========================

CREATE TABLE IF NOT EXISTS blockchain_imports (
	id                BIGSERIAL                PRIMARY KEY,
	user_id           BIGINT                   NOT NULL,
	wallet_watch_id   BIGINT                   NOT NULL,
	tx_hash           TEXT                     NOT NULL,
	chain             blockchain_chain         NOT NULL,
	from_address      TEXT                     NOT NULL,
	to_address        TEXT                     NOT NULL,
	token_symbol      TEXT                     NOT NULL,
	amount            NUMERIC(28,8)            NOT NULL,
	block_number      BIGINT                   NOT NULL,
	block_timestamp   TIMESTAMPTZ              NOT NULL,
	operation_id      BIGINT,
	status            blockchain_import_status NOT NULL DEFAULT 'processed',
	error_message     TEXT,
	raw_data          JSONB,
	created_at        TIMESTAMPTZ              NOT NULL DEFAULT NOW(),

	CONSTRAINT blockchain_imports_tx_hash_not_empty_check
		CHECK (length(trim(tx_hash)) > 0),
	CONSTRAINT blockchain_imports_chain_tx_unique
		UNIQUE (chain, tx_hash),
	CONSTRAINT blockchain_imports_user_fk
		FOREIGN KEY (user_id)
		REFERENCES users (id)
		ON DELETE CASCADE,
	CONSTRAINT blockchain_imports_wallet_watch_fk
		FOREIGN KEY (wallet_watch_id)
		REFERENCES wallet_watches (id)
		ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS blockchain_imports_user_idx
	ON blockchain_imports (user_id);

CREATE INDEX IF NOT EXISTS blockchain_imports_wallet_watch_idx
	ON blockchain_imports (wallet_watch_id);

CREATE INDEX IF NOT EXISTS blockchain_imports_user_status_idx
	ON blockchain_imports (user_id, status);

CREATE INDEX IF NOT EXISTS blockchain_imports_chain_tx_idx
	ON blockchain_imports (chain, tx_hash);

-- =========================
-- Password reset tokens
-- =========================

CREATE TABLE IF NOT EXISTS password_reset_tokens (
	id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
	user_id     BIGINT       NOT NULL,
	token_hash  TEXT         NOT NULL UNIQUE,
	expires_at  TIMESTAMPTZ  NOT NULL,
	used_at     TIMESTAMPTZ,
	created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

	CONSTRAINT password_reset_tokens_user_fk
		FOREIGN KEY (user_id)
		REFERENCES users (id)
		ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_prt_token_hash
	ON password_reset_tokens (token_hash);

CREATE INDEX IF NOT EXISTS idx_prt_user_expires
	ON password_reset_tokens (user_id, expires_at);

-- =========================
-- OAuth 2.1 authorization server for MCP connectors (e.g. claude.ai)
-- Public clients only (PKCE S256), registered via RFC 7591 dynamic registration.
-- All codes and tokens are stored as SHA-256 hashes.
-- =========================

CREATE TABLE IF NOT EXISTS oauth_clients (
	client_id      TEXT         PRIMARY KEY,
	client_name    TEXT,
	redirect_uris  TEXT[]       NOT NULL,
	created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

	CONSTRAINT oauth_clients_redirect_uris_not_empty_check
		CHECK (cardinality(redirect_uris) > 0)
);

CREATE TABLE IF NOT EXISTS oauth_authorization_codes (
	code_hash       TEXT         PRIMARY KEY,
	client_id       TEXT         NOT NULL,
	user_id         BIGINT       NOT NULL,
	redirect_uri    TEXT         NOT NULL,
	code_challenge  TEXT         NOT NULL,
	scopes          TEXT[]       NOT NULL,
	resource        TEXT,
	expires_at      TIMESTAMPTZ  NOT NULL,
	used_at         TIMESTAMPTZ,
	created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

	CONSTRAINT oauth_authorization_codes_client_fk
		FOREIGN KEY (client_id)
		REFERENCES oauth_clients (client_id)
		ON DELETE CASCADE,
	CONSTRAINT oauth_authorization_codes_user_fk
		FOREIGN KEY (user_id)
		REFERENCES users (id)
		ON DELETE CASCADE
);

-- One row per issued access/refresh token pair. Refreshing rotates the pair:
-- the old row is revoked and a new one inserted.
CREATE TABLE IF NOT EXISTS oauth_tokens (
	id                  BIGSERIAL    PRIMARY KEY,
	client_id           TEXT         NOT NULL,
	user_id             BIGINT       NOT NULL,
	scopes              TEXT[]       NOT NULL,
	resource            TEXT,
	access_token_hash   TEXT         NOT NULL UNIQUE,
	access_expires_at   TIMESTAMPTZ  NOT NULL,
	refresh_token_hash  TEXT         NOT NULL UNIQUE,
	refresh_expires_at  TIMESTAMPTZ  NOT NULL,
	revoked_at          TIMESTAMPTZ,
	created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

	CONSTRAINT oauth_tokens_client_fk
		FOREIGN KEY (client_id)
		REFERENCES oauth_clients (client_id)
		ON DELETE CASCADE,
	CONSTRAINT oauth_tokens_user_fk
		FOREIGN KEY (user_id)
		REFERENCES users (id)
		ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS oauth_tokens_user_client_active_idx
	ON oauth_tokens (user_id, client_id)
	WHERE revoked_at IS NULL;

-- =========================
-- MCP tool call audit log
-- =========================

CREATE TABLE IF NOT EXISTS mcp_tool_calls (
	id           BIGSERIAL    PRIMARY KEY,
	user_id      BIGINT       NOT NULL,
	client_id    TEXT         NOT NULL,
	tool_name    TEXT         NOT NULL,
	arguments    JSONB,
	is_error     BOOLEAN      NOT NULL DEFAULT FALSE,
	duration_ms  INTEGER,
	created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

	CONSTRAINT mcp_tool_calls_user_fk
		FOREIGN KEY (user_id)
		REFERENCES users (id)
		ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS mcp_tool_calls_user_created_idx
	ON mcp_tool_calls (user_id, created_at DESC);

COMMIT;

