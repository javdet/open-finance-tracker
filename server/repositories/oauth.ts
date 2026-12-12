/**
 * Data access for the OAuth 2.1 authorization server tables:
 * oauth_clients, oauth_authorization_codes, oauth_tokens.
 * Codes and tokens are looked up by SHA-256 hash; raw values never reach the DB.
 */
import type { Pool } from 'pg'
import { getPool } from '../db/client.js'

export interface OAuthClientRow {
	client_id: string
	client_name: string | null
	redirect_uris: string[]
	created_at: Date
}

export interface OAuthAuthorizationCodeRow {
	code_hash: string
	client_id: string
	user_id: string
	redirect_uri: string
	code_challenge: string
	scopes: string[]
	resource: string | null
	expires_at: Date
	used_at: Date | null
	created_at: Date
}

export interface OAuthTokenRow {
	id: string
	client_id: string
	user_id: string
	scopes: string[]
	resource: string | null
	access_token_hash: string
	access_expires_at: Date
	refresh_token_hash: string
	refresh_expires_at: Date
	revoked_at: Date | null
	created_at: Date
}

export interface OAuthGrantRow {
	client_id: string
	client_name: string | null
	scopes: string[]
	created_at: Date
	last_issued_at: Date
}

function rowToClient(row: OAuthClientRow) {
	return {
		clientId: row.client_id,
		clientName: row.client_name,
		redirectUris: row.redirect_uris,
		createdAt: row.created_at.toISOString(),
	}
}

function rowToCode(row: OAuthAuthorizationCodeRow) {
	return {
		clientId: row.client_id,
		userId: String(row.user_id),
		redirectUri: row.redirect_uri,
		codeChallenge: row.code_challenge,
		scopes: row.scopes,
		resource: row.resource,
		expiresAt: row.expires_at,
		usedAt: row.used_at,
	}
}

function rowToToken(row: OAuthTokenRow) {
	return {
		id: String(row.id),
		clientId: row.client_id,
		userId: String(row.user_id),
		scopes: row.scopes,
		resource: row.resource,
		accessExpiresAt: row.access_expires_at,
		refreshExpiresAt: row.refresh_expires_at,
		revokedAt: row.revoked_at,
	}
}

export type OAuthClient = ReturnType<typeof rowToClient>
export type OAuthAuthorizationCode = ReturnType<typeof rowToCode>
export type OAuthToken = ReturnType<typeof rowToToken>

const TOKEN_COLUMNS = `id, client_id, user_id, scopes, resource, access_token_hash,
	access_expires_at, refresh_token_hash, refresh_expires_at, revoked_at, created_at`

export async function createClient(
	clientId: string,
	clientName: string | null,
	redirectUris: string[],
	pool?: Pool,
): Promise<OAuthClient> {
	const client = pool ?? getPool()
	const result = await client.query<OAuthClientRow>(
		`INSERT INTO oauth_clients (client_id, client_name, redirect_uris)
		 VALUES ($1, $2, $3)
		 RETURNING client_id, client_name, redirect_uris, created_at`,
		[clientId, clientName, redirectUris],
	)
	return rowToClient(result.rows[0])
}

export async function getClient(
	clientId: string,
	pool?: Pool,
): Promise<OAuthClient | null> {
	const client = pool ?? getPool()
	const result = await client.query<OAuthClientRow>(
		`SELECT client_id, client_name, redirect_uris, created_at
		 FROM oauth_clients WHERE client_id = $1`,
		[clientId],
	)
	const row = result.rows[0]
	return row ? rowToClient(row) : null
}

export async function createAuthorizationCode(
	data: {
		codeHash: string
		clientId: string
		userId: string
		redirectUri: string
		codeChallenge: string
		scopes: string[]
		resource: string | null
		expiresAt: Date
	},
	pool?: Pool,
): Promise<void> {
	const client = pool ?? getPool()
	await client.query(
		`INSERT INTO oauth_authorization_codes
		 (code_hash, client_id, user_id, redirect_uri, code_challenge, scopes, resource, expires_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
		[
			data.codeHash,
			data.clientId,
			data.userId,
			data.redirectUri,
			data.codeChallenge,
			data.scopes,
			data.resource,
			data.expiresAt,
		],
	)
}

/**
 * Atomically marks an authorization code as used and returns it.
 * Returns null when the code does not exist or was already used, so a code
 * can be redeemed at most once even under concurrent requests.
 */
export async function consumeAuthorizationCode(
	codeHash: string,
	pool?: Pool,
): Promise<OAuthAuthorizationCode | null> {
	const client = pool ?? getPool()
	const result = await client.query<OAuthAuthorizationCodeRow>(
		`UPDATE oauth_authorization_codes
		 SET used_at = NOW()
		 WHERE code_hash = $1 AND used_at IS NULL
		 RETURNING code_hash, client_id, user_id, redirect_uri, code_challenge,
		           scopes, resource, expires_at, used_at, created_at`,
		[codeHash],
	)
	const row = result.rows[0]
	return row ? rowToCode(row) : null
}

export async function createToken(
	data: {
		clientId: string
		userId: string
		scopes: string[]
		resource: string | null
		accessTokenHash: string
		accessExpiresAt: Date
		refreshTokenHash: string
		refreshExpiresAt: Date
	},
	pool?: Pool,
): Promise<OAuthToken> {
	const client = pool ?? getPool()
	const result = await client.query<OAuthTokenRow>(
		`INSERT INTO oauth_tokens
		 (client_id, user_id, scopes, resource, access_token_hash, access_expires_at,
		  refresh_token_hash, refresh_expires_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		 RETURNING ${TOKEN_COLUMNS}`,
		[
			data.clientId,
			data.userId,
			data.scopes,
			data.resource,
			data.accessTokenHash,
			data.accessExpiresAt,
			data.refreshTokenHash,
			data.refreshExpiresAt,
		],
	)
	return rowToToken(result.rows[0])
}

/** Finds a non-revoked, non-expired token pair by access token hash. */
export async function findActiveByAccessHash(
	accessTokenHash: string,
	pool?: Pool,
): Promise<OAuthToken | null> {
	const client = pool ?? getPool()
	const result = await client.query<OAuthTokenRow>(
		`SELECT ${TOKEN_COLUMNS} FROM oauth_tokens
		 WHERE access_token_hash = $1
		   AND revoked_at IS NULL
		   AND access_expires_at > NOW()`,
		[accessTokenHash],
	)
	const row = result.rows[0]
	return row ? rowToToken(row) : null
}

/** Finds a token pair by refresh token hash, including revoked ones (for reuse detection). */
export async function findByRefreshHash(
	refreshTokenHash: string,
	pool?: Pool,
): Promise<OAuthToken | null> {
	const client = pool ?? getPool()
	const result = await client.query<OAuthTokenRow>(
		`SELECT ${TOKEN_COLUMNS} FROM oauth_tokens WHERE refresh_token_hash = $1`,
		[refreshTokenHash],
	)
	const row = result.rows[0]
	return row ? rowToToken(row) : null
}

/**
 * Revokes one token pair if it is still active. Returns true when this call
 * revoked it, so concurrent refreshes of the same token cannot both succeed.
 */
export async function revokeToken(id: string, pool?: Pool): Promise<boolean> {
	const client = pool ?? getPool()
	const result = await client.query(
		`UPDATE oauth_tokens SET revoked_at = NOW()
		 WHERE id = $1 AND revoked_at IS NULL`,
		[id],
	)
	return (result.rowCount ?? 0) > 0
}

/** Revokes a token pair identified by either its access or refresh token hash. */
export async function revokeByAnyHash(
	tokenHash: string,
	pool?: Pool,
): Promise<void> {
	const client = pool ?? getPool()
	await client.query(
		`UPDATE oauth_tokens SET revoked_at = NOW()
		 WHERE (access_token_hash = $1 OR refresh_token_hash = $1)
		   AND revoked_at IS NULL`,
		[tokenHash],
	)
}

/** Revokes every active token a user granted to a client. Returns the count. */
export async function revokeAllForClient(
	userId: string,
	clientId: string,
	pool?: Pool,
): Promise<number> {
	const client = pool ?? getPool()
	const result = await client.query(
		`UPDATE oauth_tokens SET revoked_at = NOW()
		 WHERE user_id = $1 AND client_id = $2 AND revoked_at IS NULL`,
		[userId, clientId],
	)
	return result.rowCount ?? 0
}

/**
 * Lists the clients a user has active (refreshable) grants for, with the
 * union of granted scopes and when the grant was first and last issued.
 */
export async function listActiveGrants(
	userId: string,
	pool?: Pool,
): Promise<OAuthGrantRow[]> {
	const client = pool ?? getPool()
	const result = await client.query<OAuthGrantRow>(
		`SELECT t.client_id,
		        c.client_name,
		        ARRAY(
		          SELECT DISTINCT s
		          FROM oauth_tokens t2, unnest(t2.scopes) AS s
		          WHERE t2.user_id = $1
		            AND t2.client_id = t.client_id
		            AND t2.revoked_at IS NULL
		            AND t2.refresh_expires_at > NOW()
		          ORDER BY s
		        ) AS scopes,
		        MIN(t.created_at) AS created_at,
		        MAX(t.created_at) AS last_issued_at
		 FROM oauth_tokens t
		 JOIN oauth_clients c ON c.client_id = t.client_id
		 WHERE t.user_id = $1
		   AND t.revoked_at IS NULL
		   AND t.refresh_expires_at > NOW()
		 GROUP BY t.client_id, c.client_name
		 ORDER BY MAX(t.created_at) DESC`,
		[userId],
	)
	return result.rows
}

/** Deletes expired authorization codes and long-dead tokens. Best-effort housekeeping. */
export async function deleteExpired(pool?: Pool): Promise<void> {
	const client = pool ?? getPool()
	await client.query(
		`DELETE FROM oauth_authorization_codes WHERE expires_at < NOW() - INTERVAL '1 day'`,
	)
	await client.query(
		`DELETE FROM oauth_tokens
		 WHERE refresh_expires_at < NOW() - INTERVAL '7 days'
		    OR revoked_at < NOW() - INTERVAL '30 days'`,
	)
}
