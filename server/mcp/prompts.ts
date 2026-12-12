/**
 * MCP prompts: reusable conversation starters that clients surface as
 * slash commands (e.g. /mcp__finance__monthly_review in Claude Code).
 */
import type { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { todayUtc } from '../services/report-dates.js'

function userText(text: string) {
	return {
		messages: [{ role: 'user' as const, content: { type: 'text' as const, text } }],
	}
}

export function registerPrompts(server: McpServer): void {
	server.registerPrompt(
		'monthly_review',
		{
			title: 'Monthly spending review',
			description: 'Review income, spending and budget for a month and suggest where to cut back',
			argsSchema: z.object({
				month: z.string().optional().describe('Month as YYYY-MM; defaults to the previous month'),
			}),
		},
		(args) => {
			const month = args.month ?? previousMonth()
			return userText(
				`Review my finances for ${month}.\n` +
					'1. Call get_cashflow for that month and the 3 months before it to compare.\n' +
					'2. Call get_spending_summary (groupBy=category, rollUpSubcategories=true) for the month.\n' +
					'3. Call get_budget for the month, if a budget exists.\n' +
					'4. Drill into the 2–3 categories that grew the most with list_operations.\n' +
					'Then summarize: income vs expenses and savings rate, biggest categories and changes versus ' +
					'previous months, budget overruns, unusual or one-off transactions, and 3 concrete suggestions. ' +
					'All amounts are in USD.',
			)
		},
	)

	server.registerPrompt(
		'affordability_check',
		{
			title: 'Can I afford it?',
			description: 'Assess whether a planned purchase or expense fits current finances',
			argsSchema: z.object({
				amount: z.string().describe('Approximate cost, e.g. "1200 USD" or "40000 THB"'),
				description: z.string().optional().describe('What it is for'),
			}),
		},
		(args) =>
			userText(
				`I am considering spending ${args.amount}${args.description ? ` on ${args.description}` : ''}.\n` +
					'Call get_financial_overview and get_scheduled_transactions for the next 60 days. ' +
					'Assess whether I can afford it: compare it to liquid money after scheduled payments, ' +
					'my average monthly surplus and runway. Say how many months of surplus it represents, ' +
					'what it would do to my runway, and whether to pay at once, save up first, or skip it.',
			),
	)
}

function previousMonth(): string {
	const today = todayUtc()
	const d = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 1))
	return d.toISOString().slice(0, 7)
}
