/**
 * API client for the OAuth consent flow and connected AI applications
 * (MCP connectors such as claude.ai), plus the MCP tool-call audit log.
 */
import { get, post, del } from './client'

export interface AuthorizationRequestInfo {
	clientId: string
	clientName: string | null
	/** Host the browser returns to after the decision, e.g. claude.ai. */
	redirectHost: string
	scopes: { scope: string; description: string }[]
}

export interface OAuthGrant {
	clientId: string
	clientName: string | null
	scopes: string[]
	connectedAt: string
	lastAuthorizedAt: string
}

export interface McpToolCall {
	id: string
	clientId: string
	toolName: string
	arguments: unknown
	isError: boolean
	durationMs: number | null
	createdAt: string
}

/** Validates the pending authorization (query string of /oauth/consent). */
export function fetchAuthorizationRequest(search: string): Promise<AuthorizationRequestInfo> {
	const query = search.startsWith('?') ? search : `?${search}`
	return get<AuthorizationRequestInfo>(`/api/oauth/authorization-request${query}`)
}

/**
 * Approves (with the chosen scopes) or denies the request. Returns the URL
 * to send the browser to: the client's redirect URI with a code or error.
 */
export function decideAuthorization(
	params: Record<string, string>,
	approved: boolean,
	scopes: string[],
): Promise<{ redirectTo: string }> {
	return post<{ redirectTo: string }>('/api/oauth/authorize', { params, approved, scopes })
}

export function fetchOAuthGrants(): Promise<OAuthGrant[]> {
	return get<OAuthGrant[]>('/api/oauth/grants')
}

export function revokeOAuthGrant(clientId: string): Promise<void> {
	return del(`/api/oauth/grants/${encodeURIComponent(clientId)}`)
}

export function fetchMcpToolCalls(limit = 20): Promise<McpToolCall[]> {
	return get<McpToolCall[]>(`/api/oauth/tool-calls?limit=${limit}`)
}
