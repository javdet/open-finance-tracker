import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../repositories/accounts.js', () => ({
	getAccountById: vi.fn(),
}))

vi.mock('../repositories/categories.js', () => ({
	getCategoryById: vi.fn(),
}))

vi.mock('../repositories/operations.js', () => ({
	createOperation: vi.fn(async (data: Record<string, unknown>) => ({ id: '100', ...data })),
	getOperationById: vi.fn(),
	updateOperation: vi.fn(async () => ({ id: '100' })),
	deleteOperation: vi.fn(async () => true),
}))

import * as accountsRepo from '../repositories/accounts.js'
import * as categoriesRepo from '../repositories/categories.js'
import * as operationsRepo from '../repositories/operations.js'
import {
	OperationValidationError,
	createOperationChecked,
	updateOperationChecked,
} from './operation-writer.js'

const mockGetAccount = accountsRepo.getAccountById as ReturnType<typeof vi.fn>
const mockGetCategory = categoriesRepo.getCategoryById as ReturnType<typeof vi.fn>
const mockCreate = operationsRepo.createOperation as ReturnType<typeof vi.fn>
const mockGetOperation = operationsRepo.getOperationById as ReturnType<typeof vi.fn>
const mockUpdate = operationsRepo.updateOperation as ReturnType<typeof vi.fn>

const ACCOUNTS: Record<string, { id: string; name: string; currencyCode: string; isActive: boolean }> = {
	'1': { id: '1', name: 'Card THB', currencyCode: 'THB', isActive: true },
	'2': { id: '2', name: 'Cash THB', currencyCode: 'THB', isActive: true },
	'3': { id: '3', name: 'Wallet USDT', currencyCode: 'USDT', isActive: true },
	'9': { id: '9', name: 'Old', currencyCode: 'THB', isActive: false },
}

const CATEGORIES: Record<string, { id: string; name: string; type: string; isActive: boolean }> = {
	'10': { id: '10', name: 'Food', type: 'expense', isActive: true },
	'20': { id: '20', name: 'Salary', type: 'income', isActive: true },
}

beforeEach(() => {
	vi.clearAllMocks()
	mockGetAccount.mockImplementation(async (id: string) => ACCOUNTS[id] ?? null)
	mockGetCategory.mockImplementation(async (id: string) => CATEGORIES[id] ?? null)
})

describe('createOperationChecked', () => {
	it('stores expenses as negative amounts in the account currency at noon UTC', async () => {
		await createOperationChecked({
			userId: '1',
			kind: 'expense',
			amount: 250.456,
			date: '2026-12-10',
			accountId: '1',
			categoryId: '10',
			notes: '  lunch ',
		})
		expect(mockCreate).toHaveBeenCalledWith(
			expect.objectContaining({
				operation_type: 'payment',
				operation_time: '2026-12-10T12:00:00.000Z',
				amount: -250.46,
				currency_code: 'THB',
				category_id: '10',
				notes: 'lunch',
			}),
		)
	})

	it('stores incomes as positive amounts', async () => {
		await createOperationChecked({
			userId: '1', kind: 'income', amount: 1000, date: '2026-12-01', accountId: '1', categoryId: '20',
		})
		expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ operation_type: 'income', amount: 1000 }))
	})

	it('rejects a category of the wrong direction', async () => {
		await expect(
			createOperationChecked({
				userId: '1', kind: 'expense', amount: 5, date: '2026-12-01', accountId: '1', categoryId: '20',
			}),
		).rejects.toThrow(/income category/)
	})

	it('rejects archived accounts, bad dates and non-positive amounts', async () => {
		const base = { userId: '1', kind: 'expense' as const, amount: 5, date: '2026-12-01', accountId: '1', categoryId: '10' }
		await expect(createOperationChecked({ ...base, accountId: '9' })).rejects.toThrow(/archived/)
		await expect(createOperationChecked({ ...base, date: '2026-02-30' })).rejects.toThrow(OperationValidationError)
		await expect(createOperationChecked({ ...base, amount: 0 })).rejects.toThrow(/positive/)
	})

	it('requires transferAmount for cross-currency transfers', async () => {
		const base = { userId: '1', kind: 'transfer' as const, amount: 3500, date: '2026-12-01', accountId: '1' }
		await expect(createOperationChecked({ ...base, transferAccountId: '3' })).rejects.toThrow(/transferAmount/)
		await createOperationChecked({ ...base, transferAccountId: '3', transferAmount: 100 })
		expect(mockCreate).toHaveBeenLastCalledWith(
			expect.objectContaining({
				operation_type: 'transfer',
				amount: -3500,
				transfer_account_id: '3',
				transfer_amount: 100,
				category_id: null,
			}),
		)
	})

	it('ignores transferAmount for same-currency transfers and rejects self-transfers', async () => {
		const base = { userId: '1', kind: 'transfer' as const, amount: 100, date: '2026-12-01', accountId: '1' }
		await createOperationChecked({ ...base, transferAccountId: '2', transferAmount: 999 })
		expect(mockCreate).toHaveBeenLastCalledWith(expect.objectContaining({ transfer_amount: null }))
		await expect(createOperationChecked({ ...base, transferAccountId: '1' })).rejects.toThrow(/differ/)
	})
})

describe('updateOperationChecked', () => {
	it('keeps the sign of the existing operation and clears the stale base amount', async () => {
		mockGetOperation.mockResolvedValue({ id: '100', operationType: 'payment', transferAmount: null })
		await updateOperationChecked({ userId: '1', operationId: '100', amount: 42 })
		expect(mockUpdate).toHaveBeenCalledWith('100', '1', { amount: -42, amount_in_base: null })
	})

	it('refuses categories on transfers and empty updates', async () => {
		mockGetOperation.mockResolvedValue({ id: '100', operationType: 'transfer', transferAmount: null })
		await expect(
			updateOperationChecked({ userId: '1', operationId: '100', categoryId: '10' }),
		).rejects.toThrow(/Transfers/)
		await expect(updateOperationChecked({ userId: '1', operationId: '100' })).rejects.toThrow(/Nothing/)
	})

	it('reports missing operations', async () => {
		mockGetOperation.mockResolvedValue(null)
		await expect(
			updateOperationChecked({ userId: '1', operationId: '5', notes: 'x' }),
		).rejects.toThrow(/not found/)
	})
})
