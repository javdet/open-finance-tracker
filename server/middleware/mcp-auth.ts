/**
 * Authentication for the MCP endpoint (/mcp).
 *
 * Accepts either credential, sent as `Authorization: Bearer <token>`
 * (or `X-Api-Key: <key>` for API keys):
 *   - an API key (`ftk_…`) created in Settings with the mcp:read scope
 *     — used by Claude Code via `claude mcp add --header …`;
 *   - an OAuth access token (`fto_…`) issued by our authorization server
 *     — used by claude.ai / Claude Desktop custom connectors.
 *
 * On success sets `req.auth` (the MCP SDK forwards it to the server factory
 * as `authInfo`). On failure answers 401/403 with a WWW-Authenticate
 * challenge that points clients at the protected resource metadata, which
 * is how OAuth-capable clients discover the authorization server.
 */
import type { Request, Response, NextFunction } from 'express'
import type { AuthInfo } from '@modelcontextprotocol/server'
import * as apiKeysRepo from '../repositories/api-keys.js'
import { verifyAccessToken } from '../services/oauth.js'
import { MCP_SCOPES, SCOPE_MCP_READ } from '../services/auth-scopes.js'
import {
	getMcpResourceUrl,
	getProtectedResourceMetadataUrl,
	isSameResource,
} from '../services/public-url.js'

/** Identity of an authenticated MCP caller, carried in AuthInfo.extra. */
export interface McpPrincipal {
	userId: string
	/** 'api-key:<id>' for API keys, the OAuth client_id otherwise. */
	clientId: string
	scopes: string[]
}

export type RequestWithAuth = Request & { auth?: AuthInfo }

const API_KEY_PREFIX = 'ftk_'
/** API keys do not expire; report a rolling horizon to satisfy AuthInfo consumers. */
const API_KEY_NOMINAL_TTL_SECONDS = 60 * 60

function extractCredential(req: Request): string | null {
	const header = req.headers.authorization
	if (typeof header === 'string') {
		const [type, value] = header.split(' ')
		if (type?.toLowerCase() === 'bearer' && value) return value.trim()
	}
	const apiKey = req.headers['x-api-key']
	if (typeof apiKey === 'string' && apiKey) return apiKey.trim()
	return null
}

function challenge(
	req: Request,
	res: Response,
	status: 401 | 403,
	error: string | null,
	description: string,
): void {
	const parts = [`resource_metadata="${getProtectedResourceMetadataUrl(req)}"`]
	if (error) parts.push(`error="${error}"`, `error_description="${description}"`)
	if (status === 403) parts.push(`scope="${SCOPE_MCP_READ}"`)
	res.setHeader('WWW-Authenticate', `Bearer ${parts.join(', ')}`)
	res.status(status).json({ error: error ?? 'unauthorized', error_description: description })
}

/** Resolves a raw credential to an AuthInfo, or null when it is not valid. */
export async function resolveMcpCredential(
	rawToken: string,
	mcpResourceUrl: string,
): Promise<AuthInfo | null> {
	if (rawToken.startsWith(API_KEY_PREFIX)) {
		const key = await apiKeysRepo.findByRawKey(rawToken)
		if (!key) return null
		const principal: McpPrincipal = {
			userId: key.userId,
			clientId: `api-key:${key.id}`,
			scopes: key.scopes.filter((s) => (MCP_SCOPES as readonly string[]).includes(s)),
		}
		return {
			token: rawToken,
			clientId: principal.clientId,
			scopes: principal.scopes,
			expiresAt: Math.floor(Date.now() / 1000) + API_KEY_NOMINAL_TTL_SECONDS,
			extra: { principal },
		}
	}

	const grant = await verifyAccessToken(rawToken)
	if (!grant) return null
	if (grant.resource && !isSameResource(grant.resource, mcpResourceUrl)) return null
	const principal: McpPrincipal = {
		userId: grant.userId,
		clientId: grant.clientId,
		scopes: grant.scopes,
	}
	return {
		token: rawToken,
		clientId: grant.clientId,
		scopes: grant.scopes,
		expiresAt: Math.floor(grant.accessExpiresAt.getTime() / 1000),
		resource: grant.resource ? new URL(grant.resource) : undefined,
		extra: { principal },
	}
}

/** Reads the principal stored by mcpAuth from an AuthInfo. */
export function getPrincipal(authInfo: AuthInfo | undefined): McpPrincipal | null {
	const principal = authInfo?.extra?.principal as McpPrincipal | undefined
	return principal ?? null
}

export async function mcpAuth(
	req: Request,
	res: Response,
	next: NextFunction,
): Promise<void> {
	const token = extractCredential(req)
	if (!token) {
		challenge(req, res, 401, null, 'Authentication required')
		return
	}
	try {
		const authInfo = await resolveMcpCredential(token, getMcpResourceUrl(req))
		if (!authInfo) {
			challenge(req, res, 401, 'invalid_token', 'Invalid, expired or revoked token')
			return
		}
		if (!authInfo.scopes.includes(SCOPE_MCP_READ)) {
			challenge(req, res, 403, 'insufficient_scope', 'The mcp:read scope is required')
			return
		}
		const authedReq: RequestWithAuth = req
		authedReq.auth = authInfo
		next()
	} catch (err) {
		console.error('mcpAuth', err)
		res.status(500).json({ error: 'Authentication failed' })
	}
}
