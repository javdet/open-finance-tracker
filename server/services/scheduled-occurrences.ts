/**
 * Computes the due dates of a recurring (scheduled) transaction inside a
 * date range. Server-side, UTC counterpart of getOccurrencesForMonth in
 * src/components/scheduled-transaction-calendar: day-based periods step
 * from start_date; month-based periods keep start_date's day of month,
 * clamped to the month's last day.
 */
import type { RecurrencePeriod } from '../repositories/scheduled-transactions.js'
import { addDays } from './report-dates.js'

const DAY_STEPS: Partial<Record<RecurrencePeriod, number>> = {
	daily: 1,
	weekly: 7,
	biweekly: 14,
}

const MONTH_STEPS: Partial<Record<RecurrencePeriod, number>> = {
	monthly: 1,
	quarterly: 3,
	yearly: 12,
}

/** Safety cap so a daily schedule over a huge range cannot explode. */
export const MAX_OCCURRENCES = 400

function dayDiff(a: string, b: string): number {
	return Math.round(
		(new Date(`${b}T00:00:00.000Z`).getTime() - new Date(`${a}T00:00:00.000Z`).getTime()) /
			86_400_000,
	)
}

/**
 * Returns due dates (YYYY-MM-DD, ascending) of a schedule that starts on
 * `startDate` and repeats every `period`, within [from, to] inclusive.
 */
export function listOccurrences(
	startDate: string,
	period: RecurrencePeriod,
	from: string,
	to: string,
): string[] {
	const start = startDate.slice(0, 10)
	const rangeStart = start > from ? start : from
	if (rangeStart > to) return []

	const result: string[] = []

	const dayStep = DAY_STEPS[period]
	if (dayStep) {
		const offset = dayDiff(start, rangeStart)
		const firstIndex = Math.ceil(offset / dayStep)
		let current = addDays(start, firstIndex * dayStep)
		while (current <= to && result.length < MAX_OCCURRENCES) {
			result.push(current)
			current = addDays(current, dayStep)
		}
		return result
	}

	const monthStep = MONTH_STEPS[period]
	if (!monthStep) return result

	const startYear = Number(start.slice(0, 4))
	const startMonth = Number(start.slice(5, 7)) - 1
	const startDay = Number(start.slice(8, 10))

	for (let i = 0; result.length < MAX_OCCURRENCES; i += monthStep) {
		const monthIndex = startMonth + i
		const lastDay = new Date(Date.UTC(startYear, monthIndex + 1, 0)).getUTCDate()
		const date = new Date(Date.UTC(startYear, monthIndex, Math.min(startDay, lastDay)))
			.toISOString()
			.slice(0, 10)
		if (date > to) break
		if (date >= rangeStart) result.push(date)
	}
	return result
}
