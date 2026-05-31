/**
 * API client for accounts (read/write using backend data access layer).
 */
import type {
	Account,
	CreateAccountInput,
	UpdateAccountInput,
} from '@/types'
import { get, post, patch, del, type ApiOptions } from './client'

export function fetchAccounts(options?: ApiOptions): Promise<Account[]> {
	const query = options?.userId ? `?userId=${encodeURIComponent(options.userId)}` : ''
	return get<Account[]>(`/api/accounts${query}`, options)
}

export function fetchAccountById(
	id: string,
	options?: ApiOptions,
): Promise<Account> {
	const query = options?.userId ? `?userId=${encodeURIComponent(options.userId)}` : ''
	return get<Account>(`/api/accounts/${encodeURIComponent(id)}${query}`, options)
}

export function createAccount(
	data: CreateAccountInput,
	options?: ApiOptions,
): Promise<Account> {
	return post<Account>('/api/accounts', data, options)
}

export function updateAccount(
	id: string,
	data: UpdateAccountInput,
	options?: ApiOptions,
): Promise<Account> {
	return patch<Account>(`/api/accounts/${encodeURIComponent(id)}`, data, options)
}

export function deleteAccount(id: string, options?: ApiOptions): Promise<void> {
	return del(`/api/accounts/${encodeURIComponent(id)}`, options)
}

export function reorderAccounts(
	orderedIds: string[],
	options?: ApiOptions,
): Promise<void> {
	return patch<void>('/api/accounts/reorder', { orderedIds }, options)
}

export interface AccountMeta {
	id: string
	name: string
}

export interface BalanceHistoryPoint {
	date: string
	totalBalance: number
	accountBalances: Record<string, number>
}

export interface BalanceHistoryResponse {
	accounts: AccountMeta[]
	points: BalanceHistoryPoint[]
}

export function fetchBalanceHistory(
	baseCurrency = 'USD',
	days = 30,
	options?: ApiOptions,
): Promise<BalanceHistoryResponse> {
	const params = new URLSearchParams({
		baseCurrency,
		days: String(days),
	})
	return get<BalanceHistoryResponse>(
		`/api/accounts/balance-history?${params}`,
		options,
	)
}
