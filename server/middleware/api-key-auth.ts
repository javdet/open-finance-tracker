/**
 * Express middleware that authenticates requests via the X-Api-Key header.
 * On success it sets req.headers['x-user-id'] so downstream handlers
 * can use the same getUserId() helper as session-based routes.
 * The key must carry the scope the route requires (see auth-scopes.ts).
 */
import type { Request, Response, NextFunction } from 'express'
import * as apiKeysRepo from '../repositories/api-keys.js'
import { SCOPE_SMS, type Scope } from '../services/auth-scopes.js'

/** Builds an X-Api-Key middleware that requires `scope` on the key. */
export function requireApiKey(scope: Scope) {
	return async function apiKeyAuthMiddleware(
		req: Request,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		const rawKey = req.headers['x-api-key']
		if (typeof rawKey !== 'string' || !rawKey) {
			res.status(401).json({ error: 'Missing X-Api-Key header' })
			return
		}

		try {
			const key = await apiKeysRepo.findByRawKey(rawKey)
			if (!key) {
				res.status(401).json({ error: 'Invalid or revoked API key' })
				return
			}
			if (!key.scopes.includes(scope)) {
				res.status(403).json({ error: `API key lacks the '${scope}' scope` })
				return
			}

			req.headers['x-user-id'] = key.userId
			next()
		} catch (err) {
			console.error('apiKeyAuth', err)
			res.status(500).json({ error: 'Authentication failed' })
		}
	}
}

/** X-Api-Key auth for the SMS webhook (requires the 'sms' scope). */
export const apiKeyAuth = requireApiKey(SCOPE_SMS)
