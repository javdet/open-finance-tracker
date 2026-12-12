import { describe, it, expect } from 'vitest'
import { listOccurrences, MAX_OCCURRENCES } from './scheduled-occurrences.js'

describe('listOccurrences', () => {
	it('returns nothing when the schedule starts after the range', () => {
		expect(listOccurrences('2026-05-01', 'monthly', '2026-01-01', '2026-04-30')).toEqual([])
	})

	it('steps daily from the later of start and range start', () => {
		expect(listOccurrences('2026-01-30', 'daily', '2026-02-01', '2026-02-03')).toEqual([
			'2026-02-01',
			'2026-02-02',
			'2026-02-03',
		])
	})

	it('keeps the weekly cadence anchored to the start date', () => {
		// 2026-01-05 is a Monday; the range starts on a Wednesday.
		expect(listOccurrences('2026-01-05', 'weekly', '2026-01-07', '2026-01-31')).toEqual([
			'2026-01-12',
			'2026-01-19',
			'2026-01-26',
		])
	})

	it('handles biweekly schedules', () => {
		expect(listOccurrences('2026-01-01', 'biweekly', '2026-01-01', '2026-02-15')).toEqual([
			'2026-01-01',
			'2026-01-15',
			'2026-01-29',
			'2026-02-12',
		])
	})

	it('clamps monthly day-of-month to short months', () => {
		expect(listOccurrences('2026-01-31', 'monthly', '2026-01-01', '2026-04-30')).toEqual([
			'2026-01-31',
			'2026-02-28',
			'2026-03-31',
			'2026-04-30',
		])
	})

	it('handles quarterly and yearly schedules', () => {
		expect(listOccurrences('2025-11-15', 'quarterly', '2026-01-01', '2026-12-31')).toEqual([
			'2026-02-15',
			'2026-05-15',
			'2026-08-15',
			'2026-11-15',
		])
		expect(listOccurrences('2024-02-29', 'yearly', '2025-01-01', '2028-12-31')).toEqual([
			'2025-02-28',
			'2026-02-28',
			'2027-02-28',
			'2028-02-29',
		])
	})

	it('caps the number of occurrences', () => {
		expect(listOccurrences('2000-01-01', 'daily', '2000-01-01', '2010-01-01')).toHaveLength(
			MAX_OCCURRENCES,
		)
	})
})
