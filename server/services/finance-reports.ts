/**
 * Read-only finance reports shaped for AI agents (served by the MCP server).
 * Everything is pre-aggregated and converted to USD so an agent never has
 * to sum raw rows or convert currencies itself.
 *
 * Conventions: amounts are positive magnitudes; transfers between own
 * accounts are never counted as spending or income; periods are inclusive
 * UTC dates (see report-dates.ts).
 */
import { getPool } from '../db/client.js'
import * as accountsRepo from '../repositories/accounts.js'
import * as budgetsRepo from '../repositories/budgets.js'
import * as categoriesRepo from '../repositories/categories.js'
import * as operationsRepo from '../repositories/operations.js'
import * as scheduledTxRepo from '../repositories/scheduled-transactions.js'
import type { RecurrencePeriod } from '../repositories/scheduled-transactions.js'
import { getBudgetVsActualReport } from './budget-vs-actual.js'
import { getBalanceHistory } from './balance-history.js'
import { convertAccountBalancesInBase } from './currency-conversion.js'
import { ensureRatesForDate } from './exchange-rate-cache.js'
import { listOccurrences } from './scheduled-occurrences.js'
import {
	ReportInputError,
	addDays,
	addMonths,
	daysInRange,
	firstDayOfMonth,
	isIsoMonth,
	lastDayOfMonth,
	monthsInRange,
	toReportRange,
	todayUtc,
} from './report-dates.js'

export const BASE_CURRENCY = 'USD'

const LIABILITY_ACCOUNT_TYPES = new Set(['credit_card', 'loan', 'mortgage'])
const STABLE_USD = new Set(['USD', 'USDT', 'USDC'])
const AVERAGE_DAYS_PER_MONTH = 30.44

function round2(value: number): number {
	return Math.round(value * 100) / 100
}

/** Caches exchange rates for the given dates (skipping future dates). */
async function ensureRates(dates: string[]): Promise<void> {
	const today = todayUtc()
	const unique = [...new Set(dates.map((d) => (d > today ? today : d)))]
	await Promise.all(unique.map((d) => ensureRatesForDate(BASE_CURRENCY, d)))
}

/** Rate-cache dates for a range: the first day of every month it touches. */
function rateDatesForRange(from: string, to: string): string[] {
	return monthsInRange(from, to).map((m) => {
		const first = firstDayOfMonth(m)
		return first < from ? from : first
	})
}

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------

export async function getAccountsOverview(userId: string, includeInactive = false) {
	const pool = getPool()
	const today = todayUtc()
	await ensureRates([today])

	const all = await accountsRepo.listAccountsByUser(userId)
	const accounts = includeInactive ? all : all.filter((a) => a.isActive)
	const converted = await convertAccountBalancesInBase(
		accounts.map((a) => ({ id: a.id, currencyCode: a.currencyCode, balance: a.balance })),
		BASE_CURRENCY,
		today,
		pool,
	)

	const missingRates = new Set<string>()
	const rows = accounts.map((a) => {
		let balanceUsd: number | null = converted.get(a.id) ?? 0
		if (balanceUsd === 0 && a.balance !== 0 && !STABLE_USD.has(a.currencyCode)) {
			balanceUsd = null
			missingRates.add(a.currencyCode)
		}
		return {
			id: a.id,
			name: a.name,
			type: a.accountType,
			currencyCode: a.currencyCode,
			balance: round2(a.balance),
			balanceUsd,
			isLiability: LIABILITY_ACCOUNT_TYPES.has(a.accountType) || a.balance < 0,
			isActive: a.isActive,
			description: a.description,
		}
	})

	let assetsUsd = 0
	let liabilitiesUsd = 0
	const byType: Record<string, number> = {}
	for (const row of rows) {
		if (row.balanceUsd === null) continue
		if (row.balanceUsd >= 0) assetsUsd += row.balanceUsd
		else liabilitiesUsd += row.balanceUsd
		byType[row.type] = round2((byType[row.type] ?? 0) + row.balanceUsd)
	}

	return {
		asOf: today,
		baseCurrency: BASE_CURRENCY,
		accounts: rows,
		totals: {
			assetsUsd: round2(assetsUsd),
			liabilitiesUsd: round2(liabilitiesUsd),
			netWorthUsd: round2(assetsUsd + liabilitiesUsd),
			byAccountTypeUsd: byType,
		},
		warnings:
			missingRates.size > 0
				? [`No exchange rate for ${[...missingRates].join(', ')}; those balances are excluded from totals`]
				: [],
	}
}

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

/** Category tree (top-level categories with their subcategories), by direction. */
export async function getCategoryTree(userId: string, includeInactive = false) {
	const [all, groups] = await Promise.all([
		categoriesRepo.listAllCategoriesByUser(userId),
		categoriesRepo.listCategoryGroupsByUser(userId),
	])
	const categories = includeInactive ? all : all.filter((c) => c.isActive)
	const groupNames = new Map(groups.map((g) => [g.id, g.name]))
	const topLevel = categories.filter(
		(c) => !c.parentCategoryId || !categories.some((p) => p.id === c.parentCategoryId),
	)
	const toNode = (c: (typeof categories)[number]) => ({
		id: c.id,
		name: c.name,
		group: c.groupId ? (groupNames.get(c.groupId) ?? null) : null,
		isActive: c.isActive,
		description: c.description,
	})
	const build = (direction: 'income' | 'expense') =>
		topLevel
			.filter((c) => c.type === direction)
			.map((c) => ({
				...toNode(c),
				subcategories: categories
					.filter((s) => s.parentCategoryId === c.id)
					.map(toNode),
			}))
	return { expense: build('expense'), income: build('income') }
}

// ---------------------------------------------------------------------------
// Spending / income summary
// ---------------------------------------------------------------------------

export interface SpendingSummaryParams {
	userId: string
	from: string
	to: string
	groupBy: operationsRepo.ReportGroupBy
	operationType: 'payment' | 'income'
	accountIds?: string[]
	categoryIds?: string[]
	/** With groupBy=category, fold subcategories into their parent. */
	rollUpSubcategories?: boolean
}

export async function getSpendingSummary(params: SpendingSummaryParams) {
	const range = toReportRange(params.from, params.to)
	await ensureRates(rateDatesForRange(range.from, range.to))

	const [rows, categories, accounts] = await Promise.all([
		operationsRepo.sumInBaseGrouped({
			userId: params.userId,
			fromTime: range.fromTime,
			toTimeExclusive: range.toTimeExclusive,
			operationTypes: [params.operationType],
			groupBy: params.groupBy,
			baseCurrencyCode: BASE_CURRENCY,
			accountIds: params.accountIds,
			categoryIds: params.categoryIds,
		}),
		params.groupBy === 'category'
			? categoriesRepo.listAllCategoriesByUser(params.userId)
			: Promise.resolve([]),
		params.groupBy === 'account'
			? accountsRepo.listAccountsByUser(params.userId)
			: Promise.resolve([]),
	])

	const categoryById = new Map(categories.map((c) => [c.id, c]))
	const accountById = new Map(accounts.map((a) => [a.id, a]))

	const groups = new Map<
		string,
		{ key: string | null; name: string; parentName: string | null; total: number; count: number }
	>()
	let unconvertedCount = 0

	for (const row of rows) {
		unconvertedCount += row.unconvertedCount
		let key = row.groupKey
		let name = key ?? 'Uncategorized'
		let parentName: string | null = null

		if (params.groupBy === 'category' && key) {
			let category = categoryById.get(key)
			if (params.rollUpSubcategories && category?.parentCategoryId) {
				const parent = categoryById.get(category.parentCategoryId)
				if (parent) {
					category = parent
					key = parent.id
				}
			}
			name = category?.name ?? `Category ${key}`
			const parent = category?.parentCategoryId
				? categoryById.get(category.parentCategoryId)
				: undefined
			parentName = parent?.name ?? null
		} else if (params.groupBy === 'account' && key) {
			const account = accountById.get(key)
			name = account ? `${account.name} (${account.currencyCode})` : `Account ${key}`
		}

		const mapKey = key ?? '__none__'
		const existing = groups.get(mapKey)
		if (existing) {
			existing.total += row.total
			existing.count += row.operationCount
		} else {
			groups.set(mapKey, { key, name, parentName, total: row.total, count: row.operationCount })
		}
	}

	const total = [...groups.values()].reduce((sum, g) => sum + g.total, 0)
	const operationCount = [...groups.values()].reduce((sum, g) => sum + g.count, 0)
	const days = daysInRange(range.from, range.to)

	const sorted = [...groups.values()].sort((a, b) =>
		params.groupBy === 'month'
			? String(a.key).localeCompare(String(b.key))
			: b.total - a.total,
	)

	return {
		period: { from: range.from, to: range.to, days },
		operationType: params.operationType,
		groupBy: params.groupBy,
		baseCurrency: BASE_CURRENCY,
		totalUsd: round2(total),
		operationCount,
		averagePerDayUsd: round2(total / days),
		averagePerMonthUsd: days >= 28 ? round2((total / days) * AVERAGE_DAYS_PER_MONTH) : null,
		rows: sorted.map((g) => ({
			id: g.key,
			name: g.name,
			...(params.groupBy === 'category' ? { parentCategory: g.parentName } : {}),
			totalUsd: round2(g.total),
			operationCount: g.count,
			sharePct: total > 0 ? Math.round((g.total / total) * 1000) / 10 : 0,
		})),
		warnings:
			unconvertedCount > 0
				? [`${unconvertedCount} operation(s) had no exchange rate and are excluded from totals`]
				: [],
	}
}

// ---------------------------------------------------------------------------
// Cash flow
// ---------------------------------------------------------------------------

export async function getCashflow(userId: string, from: string, to: string) {
	const range = toReportRange(from, to)
	await ensureRates(rateDatesForRange(range.from, range.to))

	const rows = await operationsRepo.sumInBaseGrouped({
		userId,
		fromTime: range.fromTime,
		toTimeExclusive: range.toTimeExclusive,
		operationTypes: ['payment', 'income'],
		groupBy: 'month',
		baseCurrencyCode: BASE_CURRENCY,
	})

	const today = todayUtc()
	let unconvertedCount = 0
	const months = monthsInRange(range.from, range.to).map((month) => {
		const income = rows
			.filter((r) => r.groupKey === month && r.operationType === 'income')
			.reduce((sum, r) => sum + r.total, 0)
		const expenses = rows
			.filter((r) => r.groupKey === month && r.operationType === 'payment')
			.reduce((sum, r) => sum + r.total, 0)
		const isPartial =
			firstDayOfMonth(month) < range.from ||
			lastDayOfMonth(month) > range.to ||
			lastDayOfMonth(month) >= today
		return {
			month,
			incomeUsd: round2(income),
			expensesUsd: round2(expenses),
			netUsd: round2(income - expenses),
			savingsRatePct: income > 0 ? Math.round(((income - expenses) / income) * 1000) / 10 : null,
			isPartial,
		}
	})
	for (const r of rows) unconvertedCount += r.unconvertedCount

	const totalIncome = months.reduce((s, m) => s + m.incomeUsd, 0)
	const totalExpenses = months.reduce((s, m) => s + m.expensesUsd, 0)
	const complete = months.filter((m) => !m.isPartial)
	const avg = (values: number[]) =>
		values.length > 0 ? round2(values.reduce((s, v) => s + v, 0) / values.length) : null

	return {
		period: { from: range.from, to: range.to },
		baseCurrency: BASE_CURRENCY,
		months,
		totals: {
			incomeUsd: round2(totalIncome),
			expensesUsd: round2(totalExpenses),
			netUsd: round2(totalIncome - totalExpenses),
			savingsRatePct:
				totalIncome > 0
					? Math.round(((totalIncome - totalExpenses) / totalIncome) * 1000) / 10
					: null,
		},
		averagesOverCompleteMonths: {
			monthCount: complete.length,
			incomeUsd: avg(complete.map((m) => m.incomeUsd)),
			expensesUsd: avg(complete.map((m) => m.expensesUsd)),
			netUsd: avg(complete.map((m) => m.netUsd)),
		},
		warnings:
			unconvertedCount > 0
				? [`${unconvertedCount} operation(s) had no exchange rate and are excluded from totals`]
				: [],
	}
}

// ---------------------------------------------------------------------------
// Operations list
// ---------------------------------------------------------------------------

export interface OperationsQuery {
	userId: string
	from: string
	to: string
	operationType?: 'payment' | 'income' | 'transfer'
	accountIds?: string[]
	categoryIds?: string[]
	search?: string
	limit: number
	offset: number
}

export async function listOperations(query: OperationsQuery) {
	const range = toReportRange(query.from, query.to)
	await ensureRates(rateDatesForRange(range.from, range.to))
	const { rows, total } = await operationsRepo.listOperationsDetailed({
		userId: query.userId,
		fromTime: range.fromTime,
		toTimeExclusive: range.toTimeExclusive,
		baseCurrencyCode: BASE_CURRENCY,
		operationType: query.operationType,
		accountIds: query.accountIds,
		categoryIds: query.categoryIds,
		search: query.search,
		limit: query.limit,
		offset: query.offset,
	})
	return {
		period: { from: range.from, to: range.to },
		total,
		offset: query.offset,
		hasMore: query.offset + rows.length < total,
		operations: rows,
	}
}

// ---------------------------------------------------------------------------
// Budget vs actual
// ---------------------------------------------------------------------------

/** Plan-vs-actual for a month (YYYY-MM). Never creates a budget. */
export async function getMonthlyBudgetReport(userId: string, month: string) {
	if (!isIsoMonth(month)) throw new ReportInputError('month must be YYYY-MM')
	const year = Number(month.slice(0, 4))
	const monthNumber = Number(month.slice(5, 7))
	const budget = await budgetsRepo.findMonthlyBudget(userId, monthNumber, year)
	if (!budget) {
		return {
			month,
			hasBudget: false,
			message: 'No budget exists for this month. Use get_spending_summary for actual spending.',
		}
	}
	const report = await getBudgetVsActualReport(budget.id, userId)
	if (!report) return { month, hasBudget: false }
	return {
		month,
		hasBudget: true,
		baseCurrency: report.baseCurrencyCode,
		expense: {
			plannedTotal: round2(report.expenseTotalPlanned),
			actualTotal: round2(report.expenseTotalActual),
			scheduledTotal: round2(report.expenseScheduledTotal),
		},
		income: {
			plannedTotal: round2(report.incomeTotalPlanned),
			actualTotal: round2(report.incomeTotalActual),
			scheduledTotal: round2(report.incomeScheduledTotal),
		},
		accountBalanceAtPeriodStart: round2(report.accountBalanceAtPeriodStart),
		rows: report.rows.map((r) => ({
			categoryId: r.categoryId,
			category: r.categoryName,
			direction: r.categoryDirection,
			planned: round2(r.plannedAmount),
			actual: round2(r.actualAmount),
			scheduledMonthly: round2(r.scheduledAmount),
			variance: round2(r.variance),
		})),
	}
}

// ---------------------------------------------------------------------------
// Scheduled (recurring) transactions
// ---------------------------------------------------------------------------

/** Whether a scheduled occurrence has a linked operation close enough to it. */
export function isOccurrencePaid(
	occurrence: string,
	period: RecurrencePeriod,
	paidDates: string[],
): boolean {
	if (period === 'daily') return paidDates.includes(occurrence)
	if (period === 'weekly' || period === 'biweekly') {
		const tolerance = period === 'weekly' ? 3 : 6
		const lo = addDays(occurrence, -tolerance)
		const hi = addDays(occurrence, tolerance)
		return paidDates.some((d) => d >= lo && d <= hi)
	}
	return paidDates.some((d) => d.slice(0, 7) === occurrence.slice(0, 7))
}

export async function getScheduledOverview(userId: string, from: string, to: string) {
	const range = toReportRange(from, to)
	const pool = getPool()
	const today = todayUtc()
	await ensureRates([today])

	const [items, accounts, categories, paid] = await Promise.all([
		scheduledTxRepo.listByUser(userId),
		accountsRepo.listAccountsByUser(userId),
		categoriesRepo.listAllCategoriesByUser(userId),
		operationsRepo.getScheduledPaymentDates(userId, range.fromTime, range.toTimeExclusive),
	])
	const accountNames = new Map(accounts.map((a) => [a.id, a.name]))
	const categoryNames = new Map(categories.map((c) => [c.id, c.name]))
	const converted = await convertAccountBalancesInBase(
		items.map((t) => ({ id: t.id, currencyCode: t.currencyCode, balance: Math.abs(t.amount) })),
		BASE_CURRENCY,
		today,
		pool,
	)

	let expectedExpenses = 0
	let expectedIncome = 0
	let paidExpenses = 0
	let paidIncome = 0
	let monthlyExpenses = 0
	let monthlyIncome = 0

	const rows = items.map((t) => {
		const amountUsd = converted.get(t.id) ?? 0
		const paidDates = paid
			.filter((p) => p.scheduledTransactionId === t.id)
			.map((p) => p.date)
		const occurrences = listOccurrences(t.startDate, t.recurrencePeriod, range.from, range.to).map(
			(date) => ({ date, isPaid: isOccurrencePaid(date, t.recurrencePeriod, paidDates) }),
		)
		const monthlyEquivalentUsd = round2(
			scheduledTxRepo.getMonthlyEquivalent(amountUsd, t.recurrencePeriod),
		)
		for (const o of occurrences) {
			if (t.operationType === 'payment') {
				if (o.isPaid) paidExpenses += amountUsd
				else expectedExpenses += amountUsd
			} else if (t.operationType === 'income') {
				if (o.isPaid) paidIncome += amountUsd
				else expectedIncome += amountUsd
			}
		}
		if (t.operationType === 'payment') monthlyExpenses += monthlyEquivalentUsd
		if (t.operationType === 'income') monthlyIncome += monthlyEquivalentUsd

		return {
			id: t.id,
			name: t.name,
			type: t.operationType,
			category: t.categoryId ? (categoryNames.get(t.categoryId) ?? null) : null,
			account: accountNames.get(t.accountId) ?? null,
			transferAccount: t.transferAccountId ? (accountNames.get(t.transferAccountId) ?? null) : null,
			amount: Math.abs(t.amount),
			currencyCode: t.currencyCode,
			amountUsd: round2(amountUsd),
			recurrence: t.recurrencePeriod,
			startDate: t.startDate,
			monthlyEquivalentUsd,
			notes: t.notes,
			occurrences,
		}
	})

	return {
		period: { from: range.from, to: range.to },
		baseCurrency: BASE_CURRENCY,
		totalsInPeriod: {
			expectedUnpaidExpensesUsd: round2(expectedExpenses),
			expectedUnpaidIncomeUsd: round2(expectedIncome),
			paidExpensesUsd: round2(paidExpenses),
			receivedIncomeUsd: round2(paidIncome),
		},
		monthlyCommitments: {
			expensesUsd: round2(monthlyExpenses),
			incomeUsd: round2(monthlyIncome),
		},
		scheduled: rows,
	}
}

// ---------------------------------------------------------------------------
// Balance trend
// ---------------------------------------------------------------------------

export async function getBalanceTrend(userId: string, days: number) {
	const history = await getBalanceHistory(userId, BASE_CURRENCY, days)
	const points = history.points
	if (points.length === 0) {
		return { baseCurrency: BASE_CURRENCY, points: [], accounts: [] }
	}
	// Keep responses compact: daily points up to ~3 months, weekly beyond.
	const step = days > 92 ? 7 : 1
	const sampled = points.filter((_, i) => i % step === 0 || i === points.length - 1)
	const first = points[0]
	const last = points[points.length - 1]

	return {
		baseCurrency: BASE_CURRENCY,
		from: first.date,
		to: last.date,
		startTotalUsd: round2(first.totalBalance),
		endTotalUsd: round2(last.totalBalance),
		changeUsd: round2(last.totalBalance - first.totalBalance),
		minTotalUsd: round2(Math.min(...points.map((p) => p.totalBalance))),
		maxTotalUsd: round2(Math.max(...points.map((p) => p.totalBalance))),
		pointInterval: step === 1 ? 'day' : 'week',
		points: sampled.map((p) => ({ date: p.date, totalUsd: round2(p.totalBalance) })),
		accounts: history.accounts.map((a) => {
			const start = first.accountBalances[a.id] ?? 0
			const end = last.accountBalances[a.id] ?? 0
			return {
				id: a.id,
				name: a.name,
				startUsd: round2(start),
				endUsd: round2(end),
				changeUsd: round2(end - start),
			}
		}),
	}
}

// ---------------------------------------------------------------------------
// One-call financial snapshot
// ---------------------------------------------------------------------------

const LIQUID_ACCOUNT_TYPES = new Set(['cash', 'card', 'bank', 'crypto'])
const OVERVIEW_HISTORY_MONTHS = 3
const OVERVIEW_LOOKAHEAD_DAYS = 30

/**
 * Headline numbers for "what can I afford?" conversations: net worth and
 * liquid money now, typical monthly income/spending over the last complete
 * months, spending so far this month, and committed scheduled payments over
 * the next 30 days.
 */
export async function getFinancialOverview(userId: string) {
	const today = todayUtc()
	const currentMonth = today.slice(0, 7)
	const historyFrom = firstDayOfMonth(addMonths(currentMonth, -OVERVIEW_HISTORY_MONTHS))
	const historyTo = lastDayOfMonth(addMonths(currentMonth, -1))
	const lookaheadTo = addDays(today, OVERVIEW_LOOKAHEAD_DAYS)

	const [accounts, history, monthToDate, upcoming] = await Promise.all([
		getAccountsOverview(userId),
		getCashflow(userId, historyFrom, historyTo),
		getSpendingSummary({
			userId,
			from: firstDayOfMonth(currentMonth),
			to: today,
			groupBy: 'category',
			operationType: 'payment',
			rollUpSubcategories: true,
		}),
		getScheduledOverview(userId, addDays(today, 1), lookaheadTo),
	])

	const liquidUsd = accounts.accounts
		.filter((a) => LIQUID_ACCOUNT_TYPES.has(a.type) && a.balanceUsd !== null && a.balanceUsd > 0)
		.reduce((sum, a) => sum + (a.balanceUsd ?? 0), 0)
	const avgExpenses = history.averagesOverCompleteMonths.expensesUsd
	const committed = upcoming.totalsInPeriod.expectedUnpaidExpensesUsd
	const expectedIncome = upcoming.totalsInPeriod.expectedUnpaidIncomeUsd

	return {
		asOf: today,
		baseCurrency: BASE_CURRENCY,
		balances: {
			netWorthUsd: accounts.totals.netWorthUsd,
			assetsUsd: accounts.totals.assetsUsd,
			liabilitiesUsd: accounts.totals.liabilitiesUsd,
			liquidUsd: round2(liquidUsd),
		},
		lastCompleteMonths: {
			from: historyFrom,
			to: historyTo,
			months: history.months.map((m) => ({
				month: m.month,
				incomeUsd: m.incomeUsd,
				expensesUsd: m.expensesUsd,
				netUsd: m.netUsd,
			})),
			averageIncomeUsd: history.averagesOverCompleteMonths.incomeUsd,
			averageExpensesUsd: avgExpenses,
			averageNetUsd: history.averagesOverCompleteMonths.netUsd,
			savingsRatePct: history.totals.savingsRatePct,
		},
		currentMonthToDate: {
			from: firstDayOfMonth(currentMonth),
			to: today,
			expensesUsd: monthToDate.totalUsd,
			topCategories: monthToDate.rows.slice(0, 5).map((r) => ({
				name: r.name,
				totalUsd: r.totalUsd,
			})),
		},
		next30Days: {
			from: addDays(today, 1),
			to: lookaheadTo,
			scheduledExpensesUsd: committed,
			scheduledIncomeUsd: expectedIncome,
			liquidAfterScheduledUsd: round2(liquidUsd - committed + expectedIncome),
		},
		runwayMonths:
			avgExpenses && avgExpenses > 0 ? Math.round((liquidUsd / avgExpenses) * 10) / 10 : null,
		warnings: [...accounts.warnings, ...history.warnings, ...monthToDate.warnings],
	}
}
