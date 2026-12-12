/**
 * MCP tools that change data (scope mcp:write). Registered only for
 * credentials that carry mcp:write. Validation lives in
 * server/services/operation-writer.ts.
 */
import type { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import type { McpPrincipal } from '../middleware/mcp-auth.js'
import * as accountsRepo from '../repositories/accounts.js'
import * as categoriesRepo from '../repositories/categories.js'
import {
	createOperationChecked,
	deleteOperationChecked,
	updateOperationChecked,
} from '../services/operation-writer.js'
import { todayUtc } from '../services/report-dates.js'
import { defineTool } from './tool-runner.js'
import { entityId, isoDate } from './schemas.js'

type StoredOperation = Awaited<ReturnType<typeof createOperationChecked>>

/** Adds account/category names so the agent can confirm the result to the user. */
async function describeOperation(userId: string, op: StoredOperation) {
	const [account, transferAccount, category] = await Promise.all([
		accountsRepo.getAccountById(op.accountId, userId),
		op.transferAccountId ? accountsRepo.getAccountById(op.transferAccountId, userId) : null,
		op.categoryId ? categoriesRepo.getCategoryById(op.categoryId, userId) : null,
	])
	return {
		id: op.id,
		type: op.operationType,
		date: op.operationTime.slice(0, 10),
		amount: op.amount,
		currencyCode: op.currencyCode,
		account: account?.name ?? op.accountId,
		transferAccount: transferAccount?.name ?? null,
		transferAmount: op.transferAmount,
		category: category?.name ?? null,
		notes: op.notes,
	}
}

export function registerWriteTools(server: McpServer, principal: McpPrincipal): void {
	const { userId } = principal

	defineTool(
		server,
		principal,
		'create_operation',
		{
			title: 'Create transaction',
			description:
				'Records a new expense, income or transfer between own accounts. Pass `amount` as a positive number ' +
				'in the currency of `accountId` (the sign is applied automatically). Expense/income need a categoryId ' +
				'of the matching direction (see get_categories); transfers need transferAccountId, plus transferAmount ' +
				'(received, in the destination currency) when the accounts use different currencies. ' +
				'Confirm the details with the user before calling.',
			inputSchema: z.object({
				type: z.enum(['expense', 'income', 'transfer']),
				amount: z.number().positive().describe('Positive amount in the account currency'),
				date: isoDate.optional().describe('Operation date (YYYY-MM-DD); defaults to today'),
				accountId: entityId.describe('Account the money leaves (expense/transfer) or enters (income)'),
				categoryId: entityId.optional().describe('Required for expense and income'),
				transferAccountId: entityId.optional().describe('Destination account, transfers only'),
				transferAmount: z
					.number()
					.positive()
					.optional()
					.describe('Received amount in the destination currency, cross-currency transfers only'),
				notes: z.string().max(1000).optional(),
			}),
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async (args) => {
			const op = await createOperationChecked({
				userId,
				kind: args.type,
				amount: args.amount,
				date: args.date ?? todayUtc(),
				accountId: args.accountId,
				categoryId: args.categoryId,
				transferAccountId: args.transferAccountId,
				transferAmount: args.transferAmount,
				notes: args.notes,
			})
			return { created: await describeOperation(userId, op) }
		},
	)

	defineTool(
		server,
		principal,
		'update_operation',
		{
			title: 'Edit transaction',
			description:
				'Changes the amount (positive number; sign is kept), date, category or notes of an existing ' +
				'transaction found with list_operations. Changing the type or accounts is not supported: ' +
				'delete and re-create instead. Pass notes as null to clear them. Confirm with the user before calling.',
			inputSchema: z.object({
				operationId: entityId,
				amount: z.number().positive().optional(),
				date: isoDate.optional(),
				categoryId: entityId.optional(),
				notes: z.string().max(1000).nullable().optional(),
			}),
			annotations: {
				readOnlyHint: false,
				destructiveHint: true,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async (args) => {
			const { before, after } = await updateOperationChecked({
				userId,
				operationId: args.operationId,
				amount: args.amount,
				date: args.date,
				categoryId: args.categoryId,
				notes: args.notes,
			})
			return {
				before: await describeOperation(userId, before),
				after: await describeOperation(userId, after),
			}
		},
	)

	defineTool(
		server,
		principal,
		'delete_operation',
		{
			title: 'Delete transaction',
			description:
				'Permanently deletes a transaction found with list_operations. This cannot be undone: ' +
				'always confirm with the user first.',
			inputSchema: z.object({ operationId: entityId }),
			annotations: {
				readOnlyHint: false,
				destructiveHint: true,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async (args) => {
			const deleted = await deleteOperationChecked(userId, args.operationId)
			return { deleted: await describeOperation(userId, deleted) }
		},
	)
}
