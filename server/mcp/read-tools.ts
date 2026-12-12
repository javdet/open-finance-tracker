/**
 * Read-only MCP tools (scope mcp:read). Each tool is a thin adapter over
 * server/services/finance-reports.ts; descriptions are written for the
 * agent and state units, sign conventions and defaults explicitly.
 */
import type { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import type { McpPrincipal } from '../middleware/mcp-auth.js'
import * as reports from '../services/finance-reports.js'
import {
	addDays,
	addMonths,
	firstDayOfMonth,
	todayUtc,
} from '../services/report-dates.js'
import { defineTool } from './tool-runner.js'
import { entityIds, isoDate, isoMonth, readOnlyAnnotations } from './schemas.js'

const MAX_LIST_LIMIT = 200

export function registerReadTools(server: McpServer, principal: McpPrincipal): void {
	const { userId } = principal

	defineTool(
		server,
		principal,
		'get_financial_overview',
		{
			title: 'Financial overview',
			description:
				'Start here for questions about overall financial situation or affordability. ' +
				'Returns, in USD: net worth, assets, liabilities and liquid money (cash/card/bank/crypto); ' +
				'income, expenses and net for each of the last 3 complete months with averages and savings rate; ' +
				'spending so far this month with top categories; scheduled (recurring) payments and income due in ' +
				'the next 30 days and the liquid balance left after them; runway in months (liquid / average monthly expenses).',
			inputSchema: z.object({}),
			annotations: readOnlyAnnotations,
		},
		() => reports.getFinancialOverview(userId),
	)

	defineTool(
		server,
		principal,
		'get_accounts',
		{
			title: 'Accounts and balances',
			description:
				'Lists accounts with id, name, type (cash, card, bank, investment, crypto, credit_card, loan, mortgage, other), ' +
				'currency, current balance in the account currency and in USD, and whether it is a liability. ' +
				'Also returns totals (assets, liabilities, net worth, per account type) in USD. ' +
				'Use the returned ids to filter other tools by account.',
			inputSchema: z.object({
				includeInactive: z
					.boolean()
					.default(false)
					.describe('Include archived accounts (default false)'),
			}),
			annotations: readOnlyAnnotations,
		},
		(args) => reports.getAccountsOverview(userId, args.includeInactive),
	)

	defineTool(
		server,
		principal,
		'get_categories',
		{
			title: 'Categories',
			description:
				'Returns the expense and income category trees (top-level categories with subcategories) with ids. ' +
				'Use the ids to filter get_spending_summary / list_operations, or when creating operations.',
			inputSchema: z.object({
				includeInactive: z
					.boolean()
					.default(false)
					.describe('Include archived categories (default false)'),
			}),
			annotations: readOnlyAnnotations,
		},
		(args) => reports.getCategoryTree(userId, args.includeInactive),
	)

	defineTool(
		server,
		principal,
		'get_spending_summary',
		{
			title: 'Spending or income summary',
			description:
				'Totals of expenses (or incomes) in USD for a date range, grouped by category, account or month, ' +
				'sorted by amount (months chronologically), with operation counts, share of total in %, and ' +
				'average per day/month. Foreign-currency operations are converted at the historical rate. ' +
				'Transfers between own accounts are never counted. Filtering by a parent category includes its subcategories.',
			inputSchema: z.object({
				from: isoDate.describe('Start date, inclusive (YYYY-MM-DD)'),
				to: isoDate.describe('End date, inclusive (YYYY-MM-DD)'),
				groupBy: z
					.enum(['category', 'account', 'month'])
					.default('category')
					.describe('How to group totals (default category)'),
				type: z
					.enum(['expense', 'income'])
					.default('expense')
					.describe('Summarize expenses (default) or incomes'),
				accountIds: entityIds.optional().describe('Only operations on these accounts'),
				categoryIds: entityIds
					.optional()
					.describe('Only these categories (and their subcategories)'),
				rollUpSubcategories: z
					.boolean()
					.default(false)
					.describe('With groupBy=category, merge subcategories into their parent category'),
			}),
			annotations: readOnlyAnnotations,
		},
		(args) =>
			reports.getSpendingSummary({
				userId,
				from: args.from,
				to: args.to,
				groupBy: args.groupBy,
				operationType: args.type === 'income' ? 'income' : 'payment',
				accountIds: args.accountIds,
				categoryIds: args.categoryIds,
				rollUpSubcategories: args.rollUpSubcategories,
			}),
	)

	defineTool(
		server,
		principal,
		'get_cashflow',
		{
			title: 'Monthly cash flow',
			description:
				'Income, expenses, net (income − expenses) and savings rate per calendar month in USD, with totals and ' +
				'averages over complete months. Months cut by the range or not yet finished are flagged isPartial. ' +
				'Either pass from/to, or `months` for the last N months including the current one (default 6).',
			inputSchema: z.object({
				from: isoDate.optional().describe('Start date, inclusive (YYYY-MM-DD)'),
				to: isoDate.optional().describe('End date, inclusive (YYYY-MM-DD); defaults to today'),
				months: z
					.number()
					.int()
					.min(1)
					.max(36)
					.default(6)
					.describe('Used when `from` is omitted: number of months back, including the current month'),
			}),
			annotations: readOnlyAnnotations,
		},
		(args) => {
			const today = todayUtc()
			const to = args.to ?? today
			const from =
				args.from ?? firstDayOfMonth(addMonths(to.slice(0, 7), -(args.months - 1)))
			return reports.getCashflow(userId, from, to)
		},
	)

	defineTool(
		server,
		principal,
		'list_operations',
		{
			title: 'List transactions',
			description:
				'Individual transactions (newest first) with date, type (payment = expense, income, transfer), ' +
				'signed amount in the account currency (negative = money out), amountUsd (positive magnitude), ' +
				'account, category (and its parent) and notes. Use to explain what is behind a total. ' +
				'Paginate with limit/offset; `hasMore` tells whether more rows exist.',
			inputSchema: z.object({
				from: isoDate.describe('Start date, inclusive (YYYY-MM-DD)'),
				to: isoDate.describe('End date, inclusive (YYYY-MM-DD)'),
				type: z.enum(['expense', 'income', 'transfer']).optional().describe('Only this operation type'),
				accountIds: entityIds.optional().describe('Only operations on these accounts'),
				categoryIds: entityIds
					.optional()
					.describe('Only these categories (and their subcategories)'),
				search: z
					.string()
					.max(100)
					.optional()
					.describe('Case-insensitive text match on notes, category or account name'),
				limit: z.number().int().min(1).max(MAX_LIST_LIMIT).default(50),
				offset: z.number().int().min(0).default(0),
			}),
			annotations: readOnlyAnnotations,
		},
		(args) =>
			reports.listOperations({
				userId,
				from: args.from,
				to: args.to,
				operationType:
					args.type === 'expense' ? 'payment' : args.type,
				accountIds: args.accountIds,
				categoryIds: args.categoryIds,
				search: args.search,
				limit: args.limit,
				offset: args.offset,
			}),
	)

	defineTool(
		server,
		principal,
		'get_budget',
		{
			title: 'Budget vs actual',
			description:
				"Plan-vs-actual for a month's budget: per category planned amount, actual amount, monthly amount of " +
				'scheduled payments and variance, plus income/expense totals, in the budget currency (USD). ' +
				'Returns hasBudget=false when no budget was set up for that month.',
			inputSchema: z.object({
				month: isoMonth.optional().describe('Month as YYYY-MM; defaults to the current month'),
			}),
			annotations: readOnlyAnnotations,
		},
		(args) => reports.getMonthlyBudgetReport(userId, args.month ?? todayUtc().slice(0, 7)),
	)

	defineTool(
		server,
		principal,
		'get_scheduled_transactions',
		{
			title: 'Scheduled (recurring) transactions',
			description:
				'Active recurring payments, incomes and transfers (rent, subscriptions, salary…) with amount in their ' +
				'currency and USD, recurrence, monthly equivalent, and each due date in the range marked isPaid when a ' +
				'linked transaction was recorded. Totals give unpaid expected expenses/income in the range and total ' +
				'monthly commitments. Defaults to the next 30 days.',
			inputSchema: z.object({
				from: isoDate.optional().describe('Start date, inclusive; defaults to today'),
				to: isoDate.optional().describe('End date, inclusive; defaults to 30 days after `from`'),
			}),
			annotations: readOnlyAnnotations,
		},
		(args) => {
			const from = args.from ?? todayUtc()
			const to = args.to ?? addDays(from, 30)
			return reports.getScheduledOverview(userId, from, to)
		},
	)

	defineTool(
		server,
		principal,
		'get_balance_history',
		{
			title: 'Balance history',
			description:
				'Total balance of active accounts in USD over the last N days (daily points up to 92 days, weekly ' +
				'beyond), with start/end/min/max and the change per account.',
			inputSchema: z.object({
				days: z.number().int().min(7).max(365).default(90).describe('How many days back (default 90)'),
			}),
			annotations: readOnlyAnnotations,
		},
		(args) => reports.getBalanceTrend(userId, args.days),
	)
}
