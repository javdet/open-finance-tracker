/**
 * Helpers for opaque bearer secrets (OAuth codes and tokens): generation,
 * SHA-256 hashing for storage, and PKCE S256 verification.
 */
import crypto from 'crypto'

/** Hex SHA-256 of a secret. Only hashes are stored in the database. */
export function hashToken(raw: string): string {
	return crypto.createHash('sha256').update(raw).digest('hex')
}

/** Generates a random secret with a recognizable prefix, e.g. `fto_…`. */
export function generateToken(prefix: string): string {
	return `${prefix}_${crypto.randomBytes(32).toString('hex')}`
}

/** Generates a random OAuth client identifier. */
export function generateClientId(): string {
	return `ftc_${crypto.randomBytes(16).toString('hex')}`
}

/**
 * Verifies a PKCE code_verifier against an S256 code_challenge (RFC 7636).
 * The verifier must be 43–128 characters from the unreserved set.
 */
export function verifyPkceS256(codeVerifier: string, codeChallenge: string): boolean {
	if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(codeVerifier)) return false
	const computed = crypto
		.createHash('sha256')
		.update(codeVerifier)
		.digest('base64url')
	const a = Buffer.from(computed)
	const b = Buffer.from(codeChallenge)
	return a.length === b.length && crypto.timingSafeEqual(a, b)
}
