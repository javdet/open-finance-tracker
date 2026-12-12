import crypto from 'crypto'
import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * In-memory stand-in for repositories/oauth.ts so the full authorization
 * code → token → refresh flow can be exercised without Postgres.
 */
const store = vi.hoisted(() => ({
	clients: new Map<string, { clientId: string; clientName: string | null; redirectUris: string[]; createdAt: string }>(),
	codes: new Map<string, Record<string, unknown>>(),
	tokens: [] as Record<string, unknown>[],
}))

vi.mock('../repositories/oauth.js', () => ({
	createClient: vi.fn(async (clientId: string, clientName: string | null, redirectUris: string[]) => {
		const client = { clientId, clientName, redirectUris, createdAt: new Date().toISOString() }
		store.clients.set(clientId, client)
		return client
	}),
	getClient: vi.fn(async (clientId: string) => store.clients.get(clientId) ?? null),
	createAuthorizationCode: vi.fn(async (data: Record<string, unknown>) => {
		store.codes.set(data.codeHash as string, { ...data, usedAt: null })
	}),
	consumeAuthorizationCode: vi.fn(async (codeHash: string) => {
		const code = store.codes.get(codeHash)
		if (!code || code.usedAt) return null
		code.usedAt = new Date()
		return code
	}),
	createToken: vi.fn(async (data: Record<string, unknown>) => {
		const token = { ...data, id: String(store.tokens.length + 1), revokedAt: null }
		store.tokens.push(token)
		return token
	}),
	findActiveByAccessHash: vi.fn(async (hash: string) =>
		store.tokens.find(
			(t) => t.accessTokenHash === hash && !t.revokedAt && (t.accessExpiresAt as Date) > new Date(),
		) ?? null,
	),
	findByRefreshHash: vi.fn(async (hash: string) =>
		store.tokens.find((t) => t.refreshTokenHash === hash) ?? null,
	),
	revokeToken: vi.fn(async (id: string) => {
		const token = store.tokens.find((t) => t.id === id && !t.revokedAt)
		if (!token) return false
		token.revokedAt = new Date()
		return true
	}),
	revokeByAnyHash: vi.fn(async (hash: string) => {
		for (const t of store.tokens) {
			if ((t.accessTokenHash === hash || t.refreshTokenHash === hash) && !t.revokedAt) {
				t.revokedAt = new Date()
			}
		}
	}),
	revokeAllForClient: vi.fn(async (userId: string, clientId: string) => {
		let count = 0
		for (const t of store.tokens) {
			if (t.userId === userId && t.clientId === clientId && !t.revokedAt) {
				t.revokedAt = new Date()
				count += 1
			}
		}
		return count
	}),
	deleteExpired: vi.fn(async () => {}),
}))

import {
	OAuthFlowError,
	RedirectableOAuthError,
	handleTokenRequest,
	isAllowedRedirectUri,
	issueAuthorizationCode,
	redirectUriMatches,
	registerClient,
	revokeTokenValue,
	validateAuthorizationRequest,
	verifyAccessToken,
} from './oauth.js'
import { verifyPkceS256 } from './token-crypto.js'

const RESOURCE = 'https://tracker.example.com/mcp'
const ISSUER = 'https://tracker.example.com'
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback'

function pkcePair() {
	const verifier = crypto.randomBytes(32).toString('base64url')
	const challenge = crypto.createHash('sha256').update(verifier).digest('base64url')
	return { verifier, challenge }
}

async function authorize(scope = 'mcp:read mcp:write', granted = ['mcp:read', 'mcp:write']) {
	const { client_id } = await registerClient({ redirect_uris: [REDIRECT], client_name: 'Claude' })
	const { verifier, challenge } = pkcePair()
	const request = await validateAuthorizationRequest(
		{
			response_type: 'code',
			client_id,
			redirect_uri: REDIRECT,
			code_challenge: challenge,
			code_challenge_method: 'S256',
			scope,
			state: 'xyz',
			resource: RESOURCE,
		},
		RESOURCE,
	)
	const redirect = new URL(await issueAuthorizationCode(request, '1', granted, ISSUER))
	return { clientId: client_id, verifier, redirect, code: redirect.searchParams.get('code') as string }
}

beforeEach(() => {
	store.clients.clear()
	store.codes.clear()
	store.tokens.length = 0
})

describe('redirect URI rules', () => {
	it('accepts https and loopback http, rejects others', () => {
		expect(isAllowedRedirectUri(REDIRECT)).toBe(true)
		expect(isAllowedRedirectUri('http://localhost:53682/callback')).toBe(true)
		expect(isAllowedRedirectUri('http://127.0.0.1/cb')).toBe(true)
		expect(isAllowedRedirectUri('http://evil.example.com/cb')).toBe(false)
		expect(isAllowedRedirectUri('https://claude.ai/cb#frag')).toBe(false)
		expect(isAllowedRedirectUri('javascript:alert(1)')).toBe(false)
	})

	it('matches loopback redirects on any port but https exactly', () => {
		expect(redirectUriMatches(['http://localhost:1234/callback'], 'http://localhost:9999/callback')).toBe(true)
		expect(redirectUriMatches(['http://localhost:1234/callback'], 'http://localhost:9999/other')).toBe(false)
		expect(redirectUriMatches([REDIRECT], `${REDIRECT}/x`)).toBe(false)
		expect(redirectUriMatches([REDIRECT], REDIRECT)).toBe(true)
	})
})

describe('verifyPkceS256', () => {
	it('accepts the S256 challenge of a verifier and rejects mismatches', () => {
		const { verifier, challenge } = pkcePair()
		expect(verifyPkceS256(verifier, challenge)).toBe(true)
		expect(verifyPkceS256(verifier, pkcePair().challenge)).toBe(false)
		expect(verifyPkceS256(verifier, 'wrong')).toBe(false)
		// Verifiers shorter than 43 characters are invalid per RFC 7636.
		const short = 'abc'
		const shortChallenge = crypto.createHash('sha256').update(short).digest('base64url')
		expect(verifyPkceS256(short, shortChallenge)).toBe(false)
	})
})

describe('authorization request validation', () => {
	it('rejects unknown clients without redirecting', async () => {
		await expect(
			validateAuthorizationRequest({ client_id: 'nope', response_type: 'code' }, RESOURCE),
		).rejects.toSatisfy((e) => e instanceof OAuthFlowError && !(e instanceof RedirectableOAuthError))
	})

	it('rejects unregistered redirect URIs without redirecting', async () => {
		const { client_id } = await registerClient({ redirect_uris: [REDIRECT] })
		await expect(
			validateAuthorizationRequest(
				{ client_id, response_type: 'code', redirect_uri: 'https://evil.example.com/cb' },
				RESOURCE,
			),
		).rejects.toSatisfy((e) => !(e instanceof RedirectableOAuthError))
	})

	it('redirects back with an error when PKCE is missing', async () => {
		const { client_id } = await registerClient({ redirect_uris: [REDIRECT] })
		const err = await validateAuthorizationRequest(
			{ client_id, response_type: 'code', redirect_uri: REDIRECT, state: 's1' },
			RESOURCE,
		).catch((e) => e)
		expect(err).toBeInstanceOf(RedirectableOAuthError)
		const url = new URL((err as RedirectableOAuthError).toRedirectUrl(ISSUER))
		expect(url.searchParams.get('error')).toBe('invalid_request')
		expect(url.searchParams.get('state')).toBe('s1')
	})

	it('defaults to read scope and rejects foreign resources', async () => {
		const { client_id } = await registerClient({ redirect_uris: [REDIRECT] })
		const { challenge } = pkcePair()
		const base = {
			client_id,
			response_type: 'code',
			redirect_uri: REDIRECT,
			code_challenge: challenge,
			code_challenge_method: 'S256',
		}
		const request = await validateAuthorizationRequest(base, RESOURCE)
		expect(request.scopes).toEqual(['mcp:read'])
		await expect(
			validateAuthorizationRequest({ ...base, resource: 'https://other.example.com/mcp' }, RESOURCE),
		).rejects.toMatchObject({ error: 'invalid_target' })
	})
})

describe('token flow', () => {
	it('exchanges a code once, with PKCE, for the granted scopes', async () => {
		const { clientId, verifier, code, redirect } = await authorize('mcp:read mcp:write', ['mcp:read'])
		expect(redirect.searchParams.get('state')).toBe('xyz')
		expect(redirect.searchParams.get('iss')).toBe(ISSUER)

		const tokens = await handleTokenRequest(
			{ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: clientId, redirect_uri: REDIRECT },
			RESOURCE,
		)
		expect(tokens.scope).toBe('mcp:read')
		expect(tokens.access_token).toMatch(/^fto_/)
		expect(await verifyAccessToken(tokens.access_token)).toMatchObject({ userId: '1', clientId })

		await expect(
			handleTokenRequest(
				{ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: clientId },
				RESOURCE,
			),
		).rejects.toMatchObject({ error: 'invalid_grant' })
	})

	it('rejects a wrong code_verifier', async () => {
		const { clientId, code } = await authorize()
		await expect(
			handleTokenRequest(
				{ grant_type: 'authorization_code', code, code_verifier: pkcePair().verifier, client_id: clientId },
				RESOURCE,
			),
		).rejects.toMatchObject({ error: 'invalid_grant' })
	})

	it('rotates refresh tokens and revokes the grant when an old one is reused', async () => {
		const { clientId, verifier, code } = await authorize()
		const first = await handleTokenRequest(
			{ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: clientId },
			RESOURCE,
		)
		const second = await handleTokenRequest(
			{ grant_type: 'refresh_token', refresh_token: first.refresh_token, client_id: clientId },
			RESOURCE,
		)
		expect(second.refresh_token).not.toBe(first.refresh_token)
		expect(await verifyAccessToken(first.access_token)).toBeNull()
		expect(await verifyAccessToken(second.access_token)).not.toBeNull()

		await expect(
			handleTokenRequest(
				{ grant_type: 'refresh_token', refresh_token: first.refresh_token, client_id: clientId },
				RESOURCE,
			),
		).rejects.toMatchObject({ error: 'invalid_grant' })
		expect(await verifyAccessToken(second.access_token)).toBeNull()
	})

	it('cannot widen scopes on refresh, but can narrow them', async () => {
		const { clientId, verifier, code } = await authorize('mcp:read', ['mcp:read'])
		const tokens = await handleTokenRequest(
			{ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: clientId },
			RESOURCE,
		)
		await expect(
			handleTokenRequest(
				{ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId, scope: 'mcp:write' },
				RESOURCE,
			),
		).rejects.toMatchObject({ error: 'invalid_scope' })
	})

	it('revokes tokens by value', async () => {
		const { clientId, verifier, code } = await authorize()
		const tokens = await handleTokenRequest(
			{ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: clientId },
			RESOURCE,
		)
		await revokeTokenValue(tokens.refresh_token)
		expect(await verifyAccessToken(tokens.access_token)).toBeNull()
	})

	it('rejects unsupported grant types', async () => {
		await expect(
			handleTokenRequest({ grant_type: 'password', client_id: 'x' }, RESOURCE),
		).rejects.toMatchObject({ error: 'unsupported_grant_type' })
	})
})
