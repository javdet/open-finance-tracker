/**
 * Session-authenticated OAuth endpoints used by the SPA. Mounted at /api/oauth.
 *   GET    /authorization-request  describe a pending authorization (consent screen)
 *   POST   /authorize              approve or deny → { redirectTo }
 *   GET    /grants                 connected applications
 *   DELETE /grants/:clientId       disconnect an application (revoke its tokens)
 *   GET    /tool-calls             recent MCP tool calls (audit log)
 */
import { Router, type Request, type Response } from 'express'
import * as oauthRepo from '../repositories/oauth.js'
import * as mcpToolCallsRepo from '../repositories/mcp-tool-calls.js'
import {
	OAuthFlowError,
	RedirectableOAuthError,
	SCOPE_DESCRIPTIONS,
	buildDeniedRedirect,
	issueAuthorizationCode,
	validateAuthorizationRequest,
	type AuthorizationRequestParams,
} from '../services/oauth.js'
import { getMcpResourceUrl, getPublicBaseUrl } from '../services/public-url.js'

const router = Router()

function getUserId(req: Request): string {
	const id = req.headers['x-user-id'] ?? req.query.userId
	if (typeof id === 'string') return id
	return '1'
}

const PARAM_KEYS = [
	'response_type',
	'client_id',
	'redirect_uri',
	'code_challenge',
	'code_challenge_method',
	'scope',
	'state',
	'resource',
] as const

function readParams(source: Record<string, unknown>): AuthorizationRequestParams {
	const params: Record<string, string> = {}
	for (const key of PARAM_KEYS) {
		const value = source[key]
		if (typeof value === 'string' && value !== '') params[key] = value
	}
	return params
}

function sendError(res: Response, err: unknown, context: string): void {
	// The SPA shows `error` verbatim, so it carries the readable description.
	if (err instanceof OAuthFlowError) {
		res.status(err.status).json({ error: err.description, code: err.error })
		return
	}
	console.error(context, err)
	res.status(500).json({ error: 'Internal error', code: 'server_error' })
}

router.get('/authorization-request', async (req: Request, res: Response) => {
	try {
		const request = await validateAuthorizationRequest(
			readParams(req.query as Record<string, unknown>),
			getMcpResourceUrl(req),
		)
		res.json({
			clientId: request.clientId,
			clientName: request.clientName,
			redirectHost: new URL(request.redirectUri).host,
			scopes: request.scopes.map((scope) => ({
				scope,
				description: SCOPE_DESCRIPTIONS[scope] ?? scope,
			})),
		})
	} catch (err) {
		sendError(res, err, 'oauth authorization-request')
	}
})

router.post('/authorize', async (req: Request, res: Response) => {
	const body = (req.body ?? {}) as Record<string, unknown>
	const issuer = getPublicBaseUrl(req)
	try {
		const request = await validateAuthorizationRequest(
			readParams((body.params ?? {}) as Record<string, unknown>),
			getMcpResourceUrl(req),
		)
		if (body.approved !== true) {
			res.json({ redirectTo: buildDeniedRedirect(request, issuer) })
			return
		}
		const granted = Array.isArray(body.scopes)
			? body.scopes.filter((s): s is string => typeof s === 'string')
			: request.scopes
		const redirectTo = await issueAuthorizationCode(request, getUserId(req), granted, issuer)
		res.json({ redirectTo })
	} catch (err) {
		if (err instanceof RedirectableOAuthError) {
			res.json({ redirectTo: err.toRedirectUrl(issuer) })
			return
		}
		sendError(res, err, 'oauth authorize decision')
	}
})

router.get('/grants', async (req: Request, res: Response) => {
	try {
		const grants = await oauthRepo.listActiveGrants(getUserId(req))
		res.json(
			grants.map((g) => ({
				clientId: g.client_id,
				clientName: g.client_name,
				scopes: g.scopes,
				connectedAt: g.created_at.toISOString(),
				lastAuthorizedAt: g.last_issued_at.toISOString(),
			})),
		)
	} catch (err) {
		sendError(res, err, 'oauth grants')
	}
})

router.delete('/grants/:clientId', async (req: Request, res: Response) => {
	try {
		const count = await oauthRepo.revokeAllForClient(getUserId(req), req.params.clientId)
		if (count === 0) {
			res.status(404).json({ error: 'No active connection for this application' })
			return
		}
		res.status(204).send()
	} catch (err) {
		sendError(res, err, 'oauth revoke grant')
	}
})

router.get('/tool-calls', async (req: Request, res: Response) => {
	try {
		const limit = Number(req.query.limit) || 50
		res.json(await mcpToolCallsRepo.listRecentToolCalls(getUserId(req), limit))
	} catch (err) {
		sendError(res, err, 'mcp tool calls')
	}
})

export default router
