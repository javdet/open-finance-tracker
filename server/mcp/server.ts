/**
 * Builds the per-request MCP server for an authenticated principal.
 * Read tools are always registered; write tools only with mcp:write.
 * The instructions below are sent to the client at initialization and tell
 * the agent how to interpret the data.
 */
import { McpServer } from '@modelcontextprotocol/server'
import type { McpPrincipal } from '../middleware/mcp-auth.js'
import { SCOPE_MCP_WRITE } from '../services/auth-scopes.js'
import { registerPrompts } from './prompts.js'
import { registerReadTools } from './read-tools.js'
import { registerWriteTools } from './write-tools.js'

export const MCP_SERVER_NAME = 'finance-tracker'
export const MCP_SERVER_VERSION = '1.0.0'

const INSTRUCTIONS = `Personal finance tracker of a single user.
- Base currency is USD. Every *Usd field is converted at the historical exchange rate of the operation date (balances at today's rate). USDT/USDC count 1:1 as USD.
- Summaries report positive magnitudes. In list_operations, \`amount\` is signed in the account currency: negative = money out (expense or outgoing transfer), positive = income.
- Transfers between the user's own accounts are neither spending nor income and are excluded from all spending/income totals.
- Dates are YYYY-MM-DD, ranges are inclusive. Today is the server's current UTC date.
- For broad questions ("how am I doing", "can I afford X") start with get_financial_overview, then drill down with get_spending_summary, get_cashflow and list_operations.
- Categories have subcategories; filtering by a parent category includes its subcategories.
- Prefer aggregated tools over paging through list_operations.`

const WRITE_INSTRUCTIONS = `
- This connection may create, edit and delete transactions. Always confirm amount, date, account and category with the user before writing, and report the result back.`

export function buildMcpServer(principal: McpPrincipal): McpServer {
	const canWrite = principal.scopes.includes(SCOPE_MCP_WRITE)
	const server = new McpServer(
		{ name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
		{ instructions: canWrite ? INSTRUCTIONS + WRITE_INSTRUCTIONS : INSTRUCTIONS },
	)
	registerReadTools(server, principal)
	if (canWrite) registerWriteTools(server, principal)
	registerPrompts(server)
	return server
}
