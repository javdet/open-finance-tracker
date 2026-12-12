/**
 * Public OAuth 2.1 authorization server endpoints for MCP connectors.
 * Mounted at the site root:
 *   GET  /.well-known/oauth-protected-resource[/mcp]  RFC 9728
 *   GET  /.well-known/oauth-authorization-server       RFC 8414
 *   POST /oauth/register                               RFC 7591
 *   GET  /oauth/authorize   → validates, then redirects to the SPA consent page
 *   POST /oauth/token                                  code + refresh grants
 *   POST /oauth/revoke                                 RFC 7009
 * The consent decision itself is posted to /api/oauth (routes/oauth-consent.ts).
 */
import express, { Router, type Request, type Response } from 'express'
import { createRateLimiter } from '../middleware/rate-limit.js'
import {
	OAuthFlowError,
	RedirectableOAuthError,
	buildAuthorizationServerMetadata,
	buildProtectedResourceMetadata,
	handleTokenRequest,
	registerClient,
	revokeTokenValue,
	validateAuthorizationRequest,
	type AuthorizationRequestParams,
	type TokenRequestParams,
} from '../services/oauth.js'
import { getMcpResourceUrl, getPublicBaseUrl } from '../services/public-url.js'

const router = Router()

const formParser = express.urlencoded({ extended: false })

const ipRateLimit = createRateLimiter({
	windowMs: 60_000,
	max: 30,
	keyFn: (req) => `oauth:${req.ip ?? 'unknown'}`,
})

/** Picks string-valued fields from a query or form body. */
function pickStrings<K extends string>(
	source: Record<string, unknown>,
	keys: readonly K[],
): Partial<Record<K, string>> {
	const result: Partial<Record<K, string>> = {}
	for (const key of keys) {
		const value = source[key]
		if (typeof value === 'string' && value !== '') result[key] = value
	}
	return result
}

const AUTHORIZE_KEYS = [
	'response_type',
	'client_id',
	'redirect_uri',
	'code_challenge',
	'code_challenge_method',
	'scope',
	'state',
	'resource',
] as const

const TOKEN_KEYS = [
	'grant_type',
	'code',
	'code_verifier',
	'redirect_uri',
	'client_id',
	'refresh_token',
	'scope',
	'resource',
] as const

function sendOAuthError(res: Response, err: unknown, context: string): void {
	if (err instanceof OAuthFlowError) {
		res.status(err.status).json(err.toJSON())
		return
	}
	console.error(context, err)
	res.status(500).json({ error: 'server_error', error_description: 'Internal error' })
}

function setNoStore(res: Response): void {
	res.setHeader('Cache-Control', 'no-store')
	res.setHeader('Pragma', 'no-cache')
}

// --- Discovery --------------------------------------------------------------

router.get(
	['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'],
	(req: Request, res: Response) => {
		res.json(buildProtectedResourceMetadata(getPublicBaseUrl(req)))
	},
)

router.get(
	['/.well-known/oauth-authorization-server', '/.well-known/oauth-authorization-server/mcp'],
	(req: Request, res: Response) => {
		res.json(buildAuthorizationServerMetadata(getPublicBaseUrl(req)))
	},
)

// --- Dynamic client registration ------------------------------------------

router.post('/oauth/register', ipRateLimit, async (req: Request, res: Response) => {
	try {
		const body = (req.body ?? {}) as Record<string, unknown>
		const registration = await registerClient(body)
		setNoStore(res)
		res.status(201).json(registration)
	} catch (err) {
		sendOAuthError(res, err, 'oauth register')
	}
})

// --- Authorization -----------------------------------------------------------

/** Minimal error page for requests we must not redirect back to the client. */
function renderAuthorizeError(res: Response, err: OAuthFlowError): void {
	const escape = (s: string) =>
		s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
	res
		.status(err.status)
		.type('html')
		.send(
			`<!doctype html><html><head><meta charset="utf-8"><title>Authorization error</title>` +
				`<meta name="viewport" content="width=device-width,initial-scale=1"></head>` +
				`<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem">` +
				`<h1 style="font-size:1.25rem">Cannot authorize this application</h1>` +
				`<p>${escape(err.description)}</p><p><code>${escape(err.error)}</code></p></body></html>`,
		)
}

router.get('/oauth/authorize', async (req: Request, res: Response) => {
	const params: AuthorizationRequestParams = pickStrings(
		req.query as Record<string, unknown>,
		AUTHORIZE_KEYS,
	)
	try {
		await validateAuthorizationRequest(params, getMcpResourceUrl(req))
		// Valid request: hand over to the SPA, which handles login and consent.
		const query = new URLSearchParams(params as Record<string, string>)
		res.redirect(302, `/oauth/consent?${query.toString()}`)
	} catch (err) {
		if (err instanceof RedirectableOAuthError) {
			res.redirect(302, err.toRedirectUrl(getPublicBaseUrl(req)))
			return
		}
		if (err instanceof OAuthFlowError) {
			renderAuthorizeError(res, err)
			return
		}
		console.error('oauth authorize', err)
		res.status(500).send('Internal error')
	}
})

// --- Token -------------------------------------------------------------------

router.post('/oauth/token', ipRateLimit, formParser, async (req: Request, res: Response) => {
	setNoStore(res)
	try {
		const params: TokenRequestParams = pickStrings(
			(req.body ?? {}) as Record<string, unknown>,
			TOKEN_KEYS,
		)
		const tokens = await handleTokenRequest(params, getMcpResourceUrl(req))
		res.json(tokens)
	} catch (err) {
		sendOAuthError(res, err, 'oauth token')
	}
})

router.post('/oauth/revoke', ipRateLimit, formParser, async (req: Request, res: Response) => {
	try {
		const body = (req.body ?? {}) as Record<string, unknown>
		await revokeTokenValue(typeof body.token === 'string' ? body.token : undefined)
		res.status(200).end()
	} catch (err) {
		sendOAuthError(res, err, 'oauth revoke')
	}
})

export default router
