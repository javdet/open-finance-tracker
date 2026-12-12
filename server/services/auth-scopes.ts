/**
 * Access scopes shared by API keys and OAuth tokens.
 *   - sms:       may post to the SMS webhook
 *   - mcp:read:  may read finance data through the MCP server
 *   - mcp:write: may create/update/delete operations through the MCP server
 */

export const SCOPE_SMS = 'sms'
export const SCOPE_MCP_READ = 'mcp:read'
export const SCOPE_MCP_WRITE = 'mcp:write'

export const ALL_SCOPES = [SCOPE_SMS, SCOPE_MCP_READ, SCOPE_MCP_WRITE] as const

export type Scope = (typeof ALL_SCOPES)[number]

/** Scopes an OAuth client (MCP connector) may request. */
export const MCP_SCOPES = [SCOPE_MCP_READ, SCOPE_MCP_WRITE] as const

export function isScope(value: string): value is Scope {
	return (ALL_SCOPES as readonly string[]).includes(value)
}

/**
 * Normalizes a requested scope list: drops unknown values and duplicates,
 * and adds mcp:read whenever mcp:write is present (writing implies reading).
 */
export function normalizeScopes(scopes: readonly string[]): Scope[] {
	const set = new Set<Scope>()
	for (const raw of scopes) {
		const scope = raw.trim()
		if (isScope(scope)) set.add(scope)
	}
	if (set.has(SCOPE_MCP_WRITE)) set.add(SCOPE_MCP_READ)
	return ALL_SCOPES.filter((s) => set.has(s))
}

/** Splits a space-delimited OAuth scope string. */
export function parseScopeString(value: string | undefined | null): string[] {
	if (!value) return []
	return value.split(/\s+/).filter(Boolean)
}
