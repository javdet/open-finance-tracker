-- MCP server access for AI agents (Claude Code, claude.ai connectors).
--   * api_keys.scopes: 'sms' | 'mcp:read' | 'mcp:write'. Existing keys keep SMS-only access.
--   * OAuth 2.1 authorization server tables (dynamic client registration, codes, tokens).
--   * mcp_tool_calls: audit log of every MCP tool call.
-- Idempotent. Run after schema.sql, BEFORE deploying the app version that reads api_keys.scopes.

BEGIN;

ALTER TABLE api_keys
	ADD COLUMN IF NOT EXISTS scopes TEXT[] NOT NULL DEFAULT ARRAY['sms']::TEXT[];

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
