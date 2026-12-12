/**
 * Minimal OAuth 2.1 authorization server for MCP connectors (claude.ai,
 * Claude Desktop, Claude Code's OAuth flow).
 *
 * Supported: dynamic client registration (RFC 7591, public clients only),
 * authorization code grant with mandatory PKCE S256, refresh token rotation
 * with reuse detection, token revocation (RFC 7009), resource indicators
 * (RFC 8707), and the discovery documents (RFC 8414, RFC 9728).
 *
 * The user authenticates with the app's normal session login; the consent
 * screen lives in the SPA (/oauth/consent) and calls issueAuthorizationCode().
 */
import * as oauthRepo from '../repositories/oauth.js'
import {
	MCP_SCOPES,
	SCOPE_MCP_READ,
	normalizeScopes,
	parseScopeString,
} from './auth-scopes.js'
import {
	generateClientId,
	generateToken,
	hashToken,
	verifyPkceS256,
} from './token-crypto.js'
import { MCP_PATH, isSameResource } from './public-url.js'

export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60
export const AUTHORIZATION_CODE_TTL_SECONDS = 10 * 60

export const ACCESS_TOKEN_PREFIX = 'fto'
const REFRESH_TOKEN_PREFIX = 'ftr'
const AUTHORIZATION_CODE_PREFIX = 'ftac'

const MAX_REDIRECT_URIS = 10
const MAX_CLIENT_NAME_LENGTH = 200

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * An OAuth protocol error answered directly (JSON or an error page).
 * Errors that must go back to the client's redirect_uri use
 * RedirectableOAuthError instead.
 */
export class OAuthFlowError extends Error {
	constructor(
		public readonly error: string,
		public readonly description: string,
		public readonly status = 400,
	) {
		super(description)
		this.name = 'OAuthFlowError'
	}

	toJSON() {
		return { error: this.error, error_description: this.description }
	}
}

/** Human-readable descriptions shown on the consent screen. */
export const SCOPE_DESCRIPTIONS: Record<string, string> = {
	'mcp:read': 'Read accounts, balances, transactions, categories, budgets and scheduled payments',
	'mcp:write': 'Create, edit and delete transactions',
}

// ---------------------------------------------------------------------------
// Redirect URIs
// ---------------------------------------------------------------------------

/**
 * A redirect URI is acceptable when it is absolute, has no fragment, and is
 * either HTTPS or HTTP on a loopback host (native apps such as Claude Code).
 */
export function isAllowedRedirectUri(value: string): boolean {
	let url: URL
	try {
		url = new URL(value)
	} catch {
		return false
	}
	if (url.hash) return false
	if (url.protocol === 'https:') return true
	return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)
}

/**
 * Exact match against a registered URI, except that loopback redirect URIs
 * may use any port (RFC 8252 §7.3).
 */
export function redirectUriMatches(registered: readonly string[], candidate: string): boolean {
	if (registered.includes(candidate)) return true
	let target: URL
	try {
		target = new URL(candidate)
	} catch {
		return false
	}
	if (target.protocol !== 'http:' || !LOOPBACK_HOSTS.has(target.hostname)) return false
	return registered.some((uri) => {
		try {
			const reg = new URL(uri)
			return (
				reg.protocol === 'http:' &&
				reg.hostname === target.hostname &&
				reg.pathname === target.pathname &&
				reg.search === target.search
			)
		} catch {
			return false
		}
	})
}

/** Appends query parameters to a redirect URI, skipping undefined values. */
export function buildRedirectUrl(
	redirectUri: string,
	params: Record<string, string | undefined>,
): string {
	const url = new URL(redirectUri)
	for (const [key, value] of Object.entries(params)) {
		if (value !== undefined) url.searchParams.set(key, value)
	}
	return url.toString()
}

// ---------------------------------------------------------------------------
// Discovery metadata
// ---------------------------------------------------------------------------

/** RFC 8414 authorization server metadata. */
export function buildAuthorizationServerMetadata(baseUrl: string) {
	return {
		issuer: baseUrl,
		authorization_endpoint: `${baseUrl}/oauth/authorize`,
		token_endpoint: `${baseUrl}/oauth/token`,
		registration_endpoint: `${baseUrl}/oauth/register`,
		revocation_endpoint: `${baseUrl}/oauth/revoke`,
		response_types_supported: ['code'],
		grant_types_supported: ['authorization_code', 'refresh_token'],
		code_challenge_methods_supported: ['S256'],
		token_endpoint_auth_methods_supported: ['none'],
		revocation_endpoint_auth_methods_supported: ['none'],
		scopes_supported: [...MCP_SCOPES],
		authorization_response_iss_parameter_supported: true,
	}
}

/** RFC 9728 protected resource metadata for the MCP endpoint. */
export function buildProtectedResourceMetadata(baseUrl: string) {
	return {
		resource: `${baseUrl}${MCP_PATH}`,
		authorization_servers: [baseUrl],
		scopes_supported: [...MCP_SCOPES],
		bearer_methods_supported: ['header'],
		resource_name: 'Finance Tracker',
	}
}

// ---------------------------------------------------------------------------
// Dynamic client registration
// ---------------------------------------------------------------------------

export interface ClientRegistrationRequest {
	redirect_uris?: unknown
	client_name?: unknown
}

/** Registers a public client (RFC 7591). Returns the registration response body. */
export async function registerClient(body: ClientRegistrationRequest) {
	const redirectUris = body.redirect_uris
	if (
		!Array.isArray(redirectUris) ||
		redirectUris.length === 0 ||
		redirectUris.length > MAX_REDIRECT_URIS ||
		!redirectUris.every((u) => typeof u === 'string' && isAllowedRedirectUri(u))
	) {
		throw new OAuthFlowError(
			'invalid_redirect_uri',
			'redirect_uris must be 1-10 absolute https:// URIs (or http:// on localhost) without fragments',
		)
	}
	const clientName =
		typeof body.client_name === 'string' && body.client_name.trim()
			? body.client_name.trim().slice(0, MAX_CLIENT_NAME_LENGTH)
			: null

	const client = await oauthRepo.createClient(
		generateClientId(),
		clientName,
		redirectUris as string[],
	)

	return {
		client_id: client.clientId,
		client_id_issued_at: Math.floor(new Date(client.createdAt).getTime() / 1000),
		client_name: client.clientName ?? undefined,
		redirect_uris: client.redirectUris,
		grant_types: ['authorization_code', 'refresh_token'],
		response_types: ['code'],
		token_endpoint_auth_method: 'none',
	}
}

// ---------------------------------------------------------------------------
// Authorization request
// ---------------------------------------------------------------------------

export interface AuthorizationRequestParams {
	response_type?: string
	client_id?: string
	redirect_uri?: string
	code_challenge?: string
	code_challenge_method?: string
	scope?: string
	state?: string
	resource?: string
}

export interface ValidatedAuthorizationRequest {
	clientId: string
	clientName: string | null
	redirectUri: string
	state: string | undefined
	codeChallenge: string
	scopes: string[]
	resource: string | null
}

/**
 * Validates an authorization request. Throws OAuthFlowError when the client
 * or redirect URI cannot be trusted (show an error page, never redirect),
 * and RedirectableOAuthError for every other problem.
 */
export async function validateAuthorizationRequest(
	params: AuthorizationRequestParams,
	mcpResourceUrl: string,
): Promise<ValidatedAuthorizationRequest> {
	const { redirectUri, client } = await resolveRedirectTarget(params)

	const fail = (error: string, description: string) =>
		new RedirectableOAuthError(error, description, redirectUri, params.state)

	if (params.response_type !== 'code') {
		throw fail('unsupported_response_type', 'Only response_type=code is supported')
	}
	if (!params.code_challenge) {
		throw fail('invalid_request', 'PKCE code_challenge is required')
	}
	if (params.code_challenge_method !== 'S256') {
		throw fail('invalid_request', 'code_challenge_method must be S256')
	}
	if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(params.code_challenge)) {
		throw fail('invalid_request', 'Malformed code_challenge')
	}
	if (params.resource && !isSameResource(params.resource, mcpResourceUrl)) {
		throw fail('invalid_target', `Unknown resource; expected ${mcpResourceUrl}`)
	}

	const requested = normalizeScopes(parseScopeString(params.scope)).filter((s) =>
		(MCP_SCOPES as readonly string[]).includes(s),
	)
	const scopes = requested.length > 0 ? requested : [SCOPE_MCP_READ]

	return {
		clientId: client.clientId,
		clientName: client.clientName,
		redirectUri,
		state: params.state,
		codeChallenge: params.code_challenge,
		scopes,
		resource: params.resource ?? null,
	}
}

/**
 * An authorization error that should be delivered to the client's
 * redirect_uri as `?error=…&state=…`.
 */
export class RedirectableOAuthError extends OAuthFlowError {
	constructor(
		error: string,
		description: string,
		public readonly redirectUri: string,
		public readonly state: string | undefined,
	) {
		super(error, description, 400)
		this.name = 'RedirectableOAuthError'
	}

	toRedirectUrl(issuer: string): string {
		return buildRedirectUrl(this.redirectUri, {
			error: this.error,
			error_description: this.description,
			state: this.state,
			iss: issuer,
		})
	}
}

/** Resolves the client and a trusted redirect URI; errors here are never redirected. */
async function resolveRedirectTarget(params: AuthorizationRequestParams) {
	if (!params.client_id) {
		throw new OAuthFlowError('invalid_request', 'client_id is required')
	}
	const client = await oauthRepo.getClient(params.client_id)
	if (!client) {
		throw new OAuthFlowError('invalid_client', 'Unknown client_id')
	}
	let redirectUri = params.redirect_uri
	if (!redirectUri) {
		if (client.redirectUris.length !== 1) {
			throw new OAuthFlowError('invalid_request', 'redirect_uri is required')
		}
		redirectUri = client.redirectUris[0]
	}
	if (!redirectUriMatches(client.redirectUris, redirectUri)) {
		throw new OAuthFlowError(
			'invalid_request',
			'redirect_uri does not match the registered redirect URIs',
		)
	}
	return { client, redirectUri }
}

/**
 * Called after the user approved the request on the consent screen.
 * Stores a single-use code and returns the redirect URL carrying it.
 * `grantedScopes` may be narrower than requested (e.g. write unticked).
 */
export async function issueAuthorizationCode(
	request: ValidatedAuthorizationRequest,
	userId: string,
	grantedScopes: string[],
	issuer: string,
): Promise<string> {
	const scopes = normalizeScopes(grantedScopes).filter((s) => request.scopes.includes(s))
	if (scopes.length === 0) {
		throw new RedirectableOAuthError(
			'access_denied',
			'No scopes were granted',
			request.redirectUri,
			request.state,
		)
	}
	const code = generateToken(AUTHORIZATION_CODE_PREFIX)
	await oauthRepo.createAuthorizationCode({
		codeHash: hashToken(code),
		clientId: request.clientId,
		userId,
		redirectUri: request.redirectUri,
		codeChallenge: request.codeChallenge,
		scopes,
		resource: request.resource,
		expiresAt: new Date(Date.now() + AUTHORIZATION_CODE_TTL_SECONDS * 1000),
	})
	oauthRepo.deleteExpired().catch((err) => console.error('oauth deleteExpired', err))
	return buildRedirectUrl(request.redirectUri, {
		code,
		state: request.state,
		iss: issuer,
	})
}

/** Redirect URL for a user who clicked "Deny" on the consent screen. */
export function buildDeniedRedirect(
	request: ValidatedAuthorizationRequest,
	issuer: string,
): string {
	return buildRedirectUrl(request.redirectUri, {
		error: 'access_denied',
		error_description: 'The user denied the request',
		state: request.state,
		iss: issuer,
	})
}

// ---------------------------------------------------------------------------
// Token endpoint
// ---------------------------------------------------------------------------

export interface TokenResponse {
	access_token: string
	token_type: 'Bearer'
	expires_in: number
	refresh_token: string
	scope: string
}

async function issueTokenPair(
	clientId: string,
	userId: string,
	scopes: string[],
	resource: string | null,
): Promise<TokenResponse> {
	const accessToken = generateToken(ACCESS_TOKEN_PREFIX)
	const refreshToken = generateToken(REFRESH_TOKEN_PREFIX)
	const now = Date.now()
	await oauthRepo.createToken({
		clientId,
		userId,
		scopes,
		resource,
		accessTokenHash: hashToken(accessToken),
		accessExpiresAt: new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1000),
		refreshTokenHash: hashToken(refreshToken),
		refreshExpiresAt: new Date(now + REFRESH_TOKEN_TTL_SECONDS * 1000),
	})
	return {
		access_token: accessToken,
		token_type: 'Bearer',
		expires_in: ACCESS_TOKEN_TTL_SECONDS,
		refresh_token: refreshToken,
		scope: scopes.join(' '),
	}
}

export interface TokenRequestParams {
	grant_type?: string
	code?: string
	code_verifier?: string
	redirect_uri?: string
	client_id?: string
	refresh_token?: string
	scope?: string
	resource?: string
}

/** Handles POST /oauth/token for both supported grant types. */
export async function handleTokenRequest(
	params: TokenRequestParams,
	mcpResourceUrl: string,
): Promise<TokenResponse> {
	if (!params.client_id) {
		throw new OAuthFlowError('invalid_request', 'client_id is required')
	}
	if (params.resource && !isSameResource(params.resource, mcpResourceUrl)) {
		throw new OAuthFlowError('invalid_target', `Unknown resource; expected ${mcpResourceUrl}`)
	}
	if (params.grant_type === 'authorization_code') {
		return exchangeAuthorizationCode(params)
	}
	if (params.grant_type === 'refresh_token') {
		return refreshTokenPair(params)
	}
	throw new OAuthFlowError('unsupported_grant_type', 'Supported: authorization_code, refresh_token')
}

async function exchangeAuthorizationCode(params: TokenRequestParams): Promise<TokenResponse> {
	if (!params.code || !params.code_verifier) {
		throw new OAuthFlowError('invalid_request', 'code and code_verifier are required')
	}
	const code = await oauthRepo.consumeAuthorizationCode(hashToken(params.code))
	if (!code) {
		throw new OAuthFlowError('invalid_grant', 'Invalid or already used authorization code')
	}
	if (code.expiresAt.getTime() < Date.now()) {
		throw new OAuthFlowError('invalid_grant', 'Authorization code expired')
	}
	if (code.clientId !== params.client_id) {
		throw new OAuthFlowError('invalid_grant', 'Code was issued to another client')
	}
	if (params.redirect_uri !== undefined && params.redirect_uri !== code.redirectUri) {
		throw new OAuthFlowError('invalid_grant', 'redirect_uri does not match the authorization request')
	}
	if (!verifyPkceS256(params.code_verifier, code.codeChallenge)) {
		throw new OAuthFlowError('invalid_grant', 'PKCE verification failed')
	}
	if (params.resource && code.resource && !isSameResource(params.resource, code.resource)) {
		throw new OAuthFlowError('invalid_target', 'resource does not match the authorization request')
	}
	return issueTokenPair(code.clientId, code.userId, code.scopes, code.resource ?? params.resource ?? null)
}

async function refreshTokenPair(params: TokenRequestParams): Promise<TokenResponse> {
	if (!params.refresh_token) {
		throw new OAuthFlowError('invalid_request', 'refresh_token is required')
	}
	const existing = await oauthRepo.findByRefreshHash(hashToken(params.refresh_token))
	if (!existing || existing.clientId !== params.client_id) {
		throw new OAuthFlowError('invalid_grant', 'Invalid refresh token')
	}
	if (existing.revokedAt) {
		// A rotated-out refresh token was presented again: assume it leaked
		// and revoke the whole grant for this client (OAuth 2.1 §4.3.1).
		await oauthRepo.revokeAllForClient(existing.userId, existing.clientId)
		throw new OAuthFlowError('invalid_grant', 'Refresh token was already used; grant revoked')
	}
	if (existing.refreshExpiresAt.getTime() < Date.now()) {
		throw new OAuthFlowError('invalid_grant', 'Refresh token expired')
	}

	let scopes = existing.scopes
	if (params.scope) {
		const requested = normalizeScopes(parseScopeString(params.scope))
		if (!requested.every((s) => existing.scopes.includes(s))) {
			throw new OAuthFlowError('invalid_scope', 'Cannot widen scopes on refresh')
		}
		scopes = requested
	}

	const didRevoke = await oauthRepo.revokeToken(existing.id)
	if (!didRevoke) {
		throw new OAuthFlowError('invalid_grant', 'Refresh token was already used')
	}
	return issueTokenPair(existing.clientId, existing.userId, scopes, existing.resource)
}

/** RFC 7009: revocation always succeeds from the client's point of view. */
export async function revokeTokenValue(token: string | undefined): Promise<void> {
	if (!token) return
	await oauthRepo.revokeByAnyHash(hashToken(token))
}

/** Resolves a raw access token to its active grant, or null. */
export async function verifyAccessToken(rawToken: string) {
	return oauthRepo.findActiveByAccessHash(hashToken(rawToken))
}
