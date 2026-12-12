import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../db/client.js', () => ({ getPool: vi.fn(() => ({})) }))
vi.mock('./exchange-rate-cache.js', () => ({ ensureRatesForDate: vi.fn(async () => {}) }))
vi.mock('../repositories/operations.js', () => ({ sumInBaseGrouped: vi.fn() }))
vi.mock('../repositories/categories.js', () => ({
	listAllCategoriesByUser: vi.fn(async () => [
		{ id: '1', name: 'Food', type: 'expense', parentCategoryId: null, isActive: true },
		{ id: '2', name: 'Restaurants', type: 'expense', parentCategoryId: '1', isActive: true },
		{ id: '3', name: 'Groceries', type: 'expense', parentCategoryId: '1', isActive: true },
		{ id: '4', name: 'Rent', type: 'expense', parentCategoryId: null, isActive: true },
	]),
}))
vi.mock('../repositories/accounts.js', () => ({ listAccountsByUser: vi.fn(async () => []) }))

import * as operationsRepo from '../repositories/operations.js'
import { getCashflow, getSpendingSummary, isOccurrencePaid } from './finance-reports.js'

const mockGrouped = operationsRepo.sumInBaseGrouped as ReturnType<typeof vi.fn>

beforeEach(() => {
	vi.clearAllMocks()
})

describe('getSpendingSummary', () => {
	const rows = [
		{ groupKey: '2', operationType: 'payment', total: 150, operationCount: 5, unconvertedCount: 0 },
		{ groupKey: '3', operationType: 'payment', total: 50, operationCount: 3, unconvertedCount: 1 },
		{ groupKey: '4', operationType: 'payment', total: 800, operationCount: 1, unconvertedCount: 0 },
	]

	it('names categories, sorts by total and computes shares', async () => {
		mockGrouped.mockResolvedValue(rows)
		const result = await getSpendingSummary({
			userId: '1', from: '2026-11-01', to: '2026-11-30', groupBy: 'category', operationType: 'payment',
		})
		expect(result.totalUsd).toBe(1000)
		expect(result.operationCount).toBe(9)
		expect(result.rows.map((r) => r.name)).toEqual(['Rent', 'Restaurants', 'Groceries'])
		expect(result.rows[1]).toMatchObject({ parentCategory: 'Food', sharePct: 15 })
		expect(result.averagePerMonthUsd).toBeCloseTo(1014.67, 1)
		expect(result.warnings[0]).toMatch(/1 operation/)
	})

	it('rolls subcategories up into their parent when asked', async () => {
		mockGrouped.mockResolvedValue(rows)
		const result = await getSpendingSummary({
			userId: '1', from: '2026-11-01', to: '2026-11-30', groupBy: 'category', operationType: 'payment',
			rollUpSubcategories: true,
		})
		expect(result.rows).toEqual([
			expect.objectContaining({ id: '4', name: 'Rent', totalUsd: 800 }),
			expect.objectContaining({ id: '1', name: 'Food', totalUsd: 200, operationCount: 8, sharePct: 20 }),
		])
	})

	it('rejects inverted ranges', async () => {
		await expect(
			getSpendingSummary({
				userId: '1', from: '2026-12-01', to: '2026-11-01', groupBy: 'month', operationType: 'payment',
			}),
		).rejects.toThrow(/must not be after/)
	})
})

describe('getCashflow', () => {
	it('fills empty months and averages complete months only', async () => {
		mockGrouped.mockResolvedValue([
			{ groupKey: '2026-01', operationType: 'income', total: 3000, operationCount: 1, unconvertedCount: 0 },
			{ groupKey: '2026-01', operationType: 'payment', total: 2000, operationCount: 30, unconvertedCount: 0 },
			{ groupKey: '2026-03', operationType: 'payment', total: 500, operationCount: 5, unconvertedCount: 0 },
		])
		const result = await getCashflow('1', '2026-01-01', '2026-03-15')
		expect(result.months.map((m) => m.month)).toEqual(['2026-01', '2026-02', '2026-03'])
		expect(result.months[0]).toMatchObject({ netUsd: 1000, savingsRatePct: 33.3, isPartial: false })
		expect(result.months[1]).toMatchObject({ incomeUsd: 0, expensesUsd: 0, savingsRatePct: null })
		expect(result.months[2].isPartial).toBe(true)
		expect(result.averagesOverCompleteMonths).toMatchObject({ monthCount: 2, incomeUsd: 1500, expensesUsd: 1000 })
		expect(result.totals).toMatchObject({ incomeUsd: 3000, expensesUsd: 2500, netUsd: 500 })
	})
})

describe('isOccurrencePaid', () => {
	it('matches monthly occurrences by calendar month', () => {
		expect(isOccurrencePaid('2026-12-05', 'monthly', ['2026-12-28'])).toBe(true)
		expect(isOccurrencePaid('2026-12-05', 'monthly', ['2026-11-30'])).toBe(false)
	})

	it('allows a few days of slack for weekly occurrences', () => {
		expect(isOccurrencePaid('2026-12-07', 'weekly', ['2026-12-09'])).toBe(true)
		expect(isOccurrencePaid('2026-12-07', 'weekly', ['2026-12-12'])).toBe(false)
	})
})
