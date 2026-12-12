/**
 * Reusable zod schemas for MCP tool inputs. Descriptions end up in the JSON
 * Schema the agent sees, so they explain formats and defaults.
 */
import { z } from 'zod'
import { isIsoDate, isIsoMonth } from '../services/report-dates.js'

export const isoDate = z
	.string()
	.refine(isIsoDate, { message: 'Expected a valid date in YYYY-MM-DD format' })

export const isoMonth = z
	.string()
	.refine(isIsoMonth, { message: 'Expected a month in YYYY-MM format' })

export const entityId = z
	.string()
	.regex(/^\d{1,18}$/, 'Expected a numeric id as returned by other tools')

export const entityIds = z.array(entityId).max(50)

export const readOnlyAnnotations = {
	readOnlyHint: true,
	destructiveHint: false,
	idempotentHint: true,
	openWorldHint: false,
} as const
