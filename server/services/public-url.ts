/**
 * Resolves the public base URL of this deployment, used as the OAuth issuer
 * and to build the MCP resource identifier. Prefers APP_URL (set in
 * production behind Traefik); otherwise derives it from the request.
 */
import type { Request } from 'express'

export const MCP_PATH = '/mcp'

export function getPublicBaseUrl(req: Request): string {
	const configured = process.env.APP_URL?.trim()
	if (configured) return configured.replace(/\/+$/, '')
	return `${req.protocol}://${req.get('host')}`
}

/** The MCP server URL, which is also the OAuth protected resource identifier. */
export function getMcpResourceUrl(req: Request): string {
	return `${getPublicBaseUrl(req)}${MCP_PATH}`
}

/** RFC 9728 metadata URL for the MCP resource (path-aware form). */
export function getProtectedResourceMetadataUrl(req: Request): string {
	return `${getPublicBaseUrl(req)}/.well-known/oauth-protected-resource${MCP_PATH}`
}

/** Compares two resource URLs ignoring a trailing slash and fragment. */
export function isSameResource(a: string, b: string): boolean {
	const normalize = (value: string) => {
		try {
			const url = new URL(value)
			url.hash = ''
			return url.href.replace(/\/+$/, '')
		} catch {
			return value.replace(/\/+$/, '')
		}
	}
	return normalize(a) === normalize(b)
}
