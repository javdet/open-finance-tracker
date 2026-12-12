/**
 * Date helpers for reports. All report periods are whole UTC days given as
 * YYYY-MM-DD, inclusive on both ends; SQL receives [from 00:00Z, to+1 00:00Z).
 * (The UI stores date-only operations at 12:00Z, so UTC days match the dates
 * the user entered.)
 */

/** Invalid report parameters; the message is safe to show to the caller. */
export class ReportInputError extends Error {
	constructor(message: string) {
		super(message)
		this.name = 'ReportInputError'
	}
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const MONTH_RE = /^\d{4}-\d{2}$/

/** True for a real calendar date in YYYY-MM-DD form. */
export function isIsoDate(value: string): boolean {
	if (!DATE_RE.test(value)) return false
	const d = new Date(`${value}T00:00:00.000Z`)
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}

/** True for YYYY-MM with a month between 01 and 12. */
export function isIsoMonth(value: string): boolean {
	if (!MONTH_RE.test(value)) return false
	const month = Number(value.slice(5, 7))
	return month >= 1 && month <= 12
}

export function todayUtc(): string {
	return new Date().toISOString().slice(0, 10)
}

/** Adds days to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
	const d = new Date(`${date}T00:00:00.000Z`)
	d.setUTCDate(d.getUTCDate() + days)
	return d.toISOString().slice(0, 10)
}

/** Adds calendar months to a YYYY-MM month. */
export function addMonths(month: string, count: number): string {
	const year = Number(month.slice(0, 4))
	const m = Number(month.slice(5, 7)) - 1 + count
	const d = new Date(Date.UTC(year, m, 1))
	return d.toISOString().slice(0, 7)
}

export function firstDayOfMonth(month: string): string {
	return `${month}-01`
}

export function lastDayOfMonth(month: string): string {
	const year = Number(month.slice(0, 4))
	const m = Number(month.slice(5, 7))
	return new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10)
}

export interface ReportRange {
	from: string
	to: string
	/** ISO timestamp, inclusive. */
	fromTime: string
	/** ISO timestamp, exclusive (day after `to`). */
	toTimeExclusive: string
}

/** Validates an inclusive date range and converts it to SQL bounds. */
export function toReportRange(from: string, to: string): ReportRange {
	if (!isIsoDate(from) || !isIsoDate(to)) {
		throw new ReportInputError('Dates must be valid YYYY-MM-DD values')
	}
	if (from > to) {
		throw new ReportInputError(`"from" (${from}) must not be after "to" (${to})`)
	}
	return {
		from,
		to,
		fromTime: `${from}T00:00:00.000Z`,
		toTimeExclusive: `${addDays(to, 1)}T00:00:00.000Z`,
	}
}

/** Lists YYYY-MM months touched by an inclusive date range. */
export function monthsInRange(from: string, to: string): string[] {
	const months: string[] = []
	let current = from.slice(0, 7)
	const last = to.slice(0, 7)
	while (current <= last) {
		months.push(current)
		current = addMonths(current, 1)
	}
	return months
}

/** Number of days in an inclusive range. */
export function daysInRange(from: string, to: string): number {
	const ms = new Date(`${to}T00:00:00.000Z`).getTime() - new Date(`${from}T00:00:00.000Z`).getTime()
	return Math.round(ms / 86_400_000) + 1
}
