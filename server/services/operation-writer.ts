/**
 * Validated create/update/delete of operations for callers that are not the
 * UI (the MCP server's write tools). Mirrors the rules of AddOperationModal:
 *   - amount is entered as a positive number; payments and transfers are
 *     stored negative, incomes positive;
 *   - the operation currency is always the source account's currency;
 *   - expense/income need a category of the matching direction;
 *   - transfers need a different destination account, and a received
 *     amount when the two accounts use different currencies;
 *   - date-only operations are stored at 12:00 UTC.
 * Throws OperationValidationError with a message safe to show the caller.
 */
import * as accountsRepo from '../repositories/accounts.js'
import * as categoriesRepo from '../repositories/categories.js'
import * as operationsRepo from '../repositories/operations.js'
import { isIsoDate } from './report-dates.js'

export class OperationValidationError extends Error {
	constructor(message: string) {
		super(message)
		this.name = 'OperationValidationError'
	}
}

export type OperationKind = 'expense' | 'income' | 'transfer'

const MAX_AMOUNT = 1_000_000_000
const MAX_NOTES_LENGTH = 1000

function toOperationTime(date: string): string {
	if (!isIsoDate(date)) throw new OperationValidationError('date must be a valid YYYY-MM-DD')
	return `${date}T12:00:00.000Z`
}

function checkAmount(amount: number, field = 'amount'): number {
	if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) {
		throw new OperationValidationError(`${field} must be a positive number`)
	}
	return Math.round(amount * 100) / 100
}

function checkNotes(notes: string | null | undefined): string | null {
	if (notes === undefined || notes === null) return null
	const trimmed = notes.trim()
	if (trimmed.length > MAX_NOTES_LENGTH) {
		throw new OperationValidationError(`notes must be at most ${MAX_NOTES_LENGTH} characters`)
	}
	return trimmed || null
}

async function requireAccount(userId: string, accountId: string, label: string) {
	const account = await accountsRepo.getAccountById(accountId, userId)
	if (!account) throw new OperationValidationError(`${label} ${accountId} not found`)
	if (!account.isActive) throw new OperationValidationError(`${label} "${account.name}" is archived`)
	return account
}

async function requireCategory(
	userId: string,
	categoryId: string,
	direction: 'expense' | 'income',
) {
	const category = await categoriesRepo.getCategoryById(categoryId, userId)
	if (!category) throw new OperationValidationError(`Category ${categoryId} not found`)
	if (!category.isActive) {
		throw new OperationValidationError(`Category "${category.name}" is archived`)
	}
	if (category.type !== direction) {
		throw new OperationValidationError(
			`Category "${category.name}" is an ${category.type} category; use an ${direction} category`,
		)
	}
	return category
}

export interface CreateOperationInput {
	userId: string
	kind: OperationKind
	amount: number
	date: string
	accountId: string
	categoryId?: string | null
	transferAccountId?: string | null
	/** Received amount in the destination currency (cross-currency transfers). */
	transferAmount?: number | null
	notes?: string | null
}

export async function createOperationChecked(input: CreateOperationInput) {
	const amount = checkAmount(input.amount)
	const operationTime = toOperationTime(input.date)
	const notes = checkNotes(input.notes)
	const account = await requireAccount(input.userId, input.accountId, 'Account')

	if (input.kind === 'transfer') {
		if (!input.transferAccountId) {
			throw new OperationValidationError('transferAccountId is required for transfers')
		}
		if (input.transferAccountId === input.accountId) {
			throw new OperationValidationError('Source and destination accounts must differ')
		}
		if (input.categoryId) {
			throw new OperationValidationError('Transfers do not take a category')
		}
		const destination = await requireAccount(
			input.userId,
			input.transferAccountId,
			'Destination account',
		)
		const isCrossCurrency = destination.currencyCode !== account.currencyCode
		if (isCrossCurrency && (input.transferAmount === undefined || input.transferAmount === null)) {
			throw new OperationValidationError(
				`Accounts use different currencies (${account.currencyCode} → ${destination.currencyCode}); ` +
					`transferAmount (received ${destination.currencyCode}) is required`,
			)
		}
		return operationsRepo.createOperation({
			user_id: input.userId,
			operation_type: 'transfer',
			operation_time: operationTime,
			account_id: account.id,
			transfer_account_id: destination.id,
			category_id: null,
			amount: -amount,
			currency_code: account.currencyCode,
			transfer_amount: isCrossCurrency
				? checkAmount(input.transferAmount as number, 'transferAmount')
				: null,
			notes,
		})
	}

	if (input.transferAccountId) {
		throw new OperationValidationError('transferAccountId is only valid for transfers')
	}
	if (!input.categoryId) {
		throw new OperationValidationError(`categoryId is required for ${input.kind} operations`)
	}
	const category = await requireCategory(input.userId, input.categoryId, input.kind)

	return operationsRepo.createOperation({
		user_id: input.userId,
		operation_type: input.kind === 'expense' ? 'payment' : 'income',
		operation_time: operationTime,
		account_id: account.id,
		category_id: category.id,
		amount: input.kind === 'income' ? amount : -amount,
		currency_code: account.currencyCode,
		notes,
	})
}

export interface UpdateOperationInput {
	userId: string
	operationId: string
	amount?: number
	date?: string
	categoryId?: string
	notes?: string | null
}

/**
 * Updates amount, date, category or notes. Changing the type or accounts is
 * not supported: delete the operation and create a new one instead.
 */
export async function updateOperationChecked(input: UpdateOperationInput) {
	const existing = await operationsRepo.getOperationById(input.operationId, input.userId)
	if (!existing) throw new OperationValidationError(`Operation ${input.operationId} not found`)

	const data: operationsRepo.UpdateOperationRow = {}
	if (input.amount !== undefined) {
		if (existing.operationType === 'transfer' && existing.transferAmount !== null) {
			throw new OperationValidationError(
				'Cannot change the amount of a cross-currency transfer; delete it and create a new one',
			)
		}
		const amount = checkAmount(input.amount)
		data.amount = existing.operationType === 'income' ? amount : -amount
		// A stored base amount would now be stale; reports fall back to rates.
		data.amount_in_base = null
	}
	if (input.date !== undefined) data.operation_time = toOperationTime(input.date)
	if (input.categoryId !== undefined) {
		if (existing.operationType === 'transfer') {
			throw new OperationValidationError('Transfers do not take a category')
		}
		const direction = existing.operationType === 'income' ? 'income' : 'expense'
		const category = await requireCategory(input.userId, input.categoryId, direction)
		data.category_id = category.id
	}
	if (input.notes !== undefined) data.notes = checkNotes(input.notes)

	if (Object.keys(data).length === 0) {
		throw new OperationValidationError('Nothing to update')
	}
	const updated = await operationsRepo.updateOperation(input.operationId, input.userId, data)
	if (!updated) throw new OperationValidationError(`Operation ${input.operationId} not found`)
	return { before: existing, after: updated }
}

export async function deleteOperationChecked(userId: string, operationId: string) {
	const existing = await operationsRepo.getOperationById(operationId, userId)
	if (!existing) throw new OperationValidationError(`Operation ${operationId} not found`)
	await operationsRepo.deleteOperation(operationId, userId)
	return existing
}
