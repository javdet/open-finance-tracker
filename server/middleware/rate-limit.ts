/**
 * Tiny in-memory fixed-window rate limiter. Good enough for a single-process,
 * single-user deployment; it resets on restart and is not shared between
 * processes.
 */
import type { Request, Response, NextFunction } from 'express'

export interface RateLimitOptions {
	/** Window length in milliseconds. */
	windowMs: number
	/** Max requests per key per window. */
	max: number
	/** Derives the bucket key from the request (e.g. client IP or credential). */
	keyFn: (req: Request) => string
}

export function createRateLimiter(options: RateLimitOptions) {
	const buckets = new Map<string, { count: number; resetAt: number }>()

	return function rateLimit(req: Request, res: Response, next: NextFunction): void {
		const now = Date.now()
		const key = options.keyFn(req)

		// Opportunistic cleanup so the map cannot grow without bound.
		if (buckets.size > 10_000) {
			for (const [k, b] of buckets) {
				if (b.resetAt <= now) buckets.delete(k)
			}
		}

		let bucket = buckets.get(key)
		if (!bucket || bucket.resetAt <= now) {
			bucket = { count: 0, resetAt: now + options.windowMs }
			buckets.set(key, bucket)
		}
		bucket.count += 1

		if (bucket.count > options.max) {
			res.setHeader('Retry-After', String(Math.ceil((bucket.resetAt - now) / 1000)))
			res.status(429).json({ error: 'Too many requests' })
			return
		}
		next()
	}
}
