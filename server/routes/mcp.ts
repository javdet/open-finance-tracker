/**
 * MCP endpoint (Streamable HTTP, stateless). Mounted at /mcp.
 * Every request is authenticated by mcpAuth (API key or OAuth access token),
 * rate-limited per credential, and served by a fresh McpServer built for the
 * caller's user and scopes.
 */
import { Router, type Request, type Response } from 'express'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { toNodeHandler } from '@modelcontextprotocol/node'
import { getPrincipal, mcpAuth, type RequestWithAuth } from '../middleware/mcp-auth.js'
import { createRateLimiter } from '../middleware/rate-limit.js'
import { buildMcpServer } from '../mcp/server.js'

const router = Router()

const handler = createMcpHandler(
	(ctx) => {
		const principal = getPrincipal(ctx.authInfo)
		if (!principal) throw new Error('MCP request reached the handler without authentication')
		return buildMcpServer(principal)
	},
	{ onerror: (err) => console.error('MCP handler error', err) },
)

const nodeHandler = toNodeHandler(handler, {
	onerror: (err) => console.error('MCP adapter error', err),
})

const mcpRateLimit = createRateLimiter({
	windowMs: 60_000,
	max: 120,
	keyFn: (req) => (req as RequestWithAuth).auth?.clientId ?? req.ip ?? 'unknown',
})

router.all('/', mcpAuth, mcpRateLimit, (req: Request, res: Response) => {
	void nodeHandler(req as RequestWithAuth, res, req.body)
})

export default router
