/**
 * Data access for operations table (partitioned by operation_time).
 */
import type { Pool } from 'pg'
import { getPool } from '../db/client.js'

export interface OperationRow {
	id: string
	user_id: string
	operation_type: string
	operation_time: Date
	account_id: string
	transfer_account_id: string | null
	category_id: string | null
	amount: string
	currency_code: string
	amount_in_base: string | null
	transfer_amount: string | null
	notes: string | null
	scheduled_transaction_id: string | null
	created_at: Date
}

export interface CreateOperationRow {
	user_id: string
	operation_type: string
	operation_time: Date | string
	account_id: string
	transfer_account_id?: string | null
	category_id?: string | null
	amount: number
	currency_code: string
	amount_in_base?: number | null
	transfer_amount?: number | null
	notes?: string | null
	scheduled_transaction_id?: string | null
}

export interface UpdateOperationRow {
	operation_type?: string
	operation_time?: Date | string
	account_id?: string
	transfer_account_id?: string | null
	category_id?: string | null
	amount?: number
	currency_code?: string
	amount_in_base?: number | null
	transfer_amount?: number | null
	notes?: string | null
	scheduled_transaction_id?: string | null
}

export interface ListOperationsOptions {
	userId: string
	fromTime?: string
	toTime?: string
	accountId?: string
	categoryId?: string
	operationType?: string
	limit?: number
	offset?: number
}

function rowToOperation(row: OperationRow) {
	return {
		id: String(row.id),
		userId: String(row.user_id),
		operationType: row.operation_type,
		operationTime: row.operation_time.toISOString(),
		accountId: String(row.account_id),
		transferAccountId: row.transfer_account_id
			? String(row.transfer_account_id)
			: null,
		categoryId: row.category_id ? String(row.category_id) : null,
		amount: Number(row.amount),
		currencyCode: row.currency_code,
		amountInBase: row.amount_in_base ? Number(row.amount_in_base) : null,
		transferAmount: row.transfer_amount ? Number(row.transfer_amount) : null,
		notes: row.notes,
		scheduledTransactionId: row.scheduled_transaction_id
			? String(row.scheduled_transaction_id)
			: null,
		createdAt: row.created_at.toISOString(),
	}
}

export async function listOperations(
	options: ListOperationsOptions,
	pool?: Pool,
): Promise<{ rows: ReturnType<typeof rowToOperation>[]; total: number }> {
	const client = pool ?? getPool()
	const conditions: string[] = ['user_id = $1']
	const params: (string | number)[] = [options.userId]
	let paramIndex = 2

	if (options.fromTime) {
		conditions.push(`operation_time >= $${paramIndex}`)
		params.push(options.fromTime)
		paramIndex += 1
	}
	if (options.toTime) {
		conditions.push(`operation_time <= $${paramIndex}`)
		params.push(options.toTime)
		paramIndex += 1
	}
	if (options.accountId) {
		conditions.push(`(account_id = $${paramIndex} OR transfer_account_id = $${paramIndex})`)
		params.push(options.accountId)
		paramIndex += 1
	}
	if (options.categoryId) {
		// Selecting a parent category also matches its direct subcategories
		conditions.push(
			`category_id IN (SELECT id FROM categories WHERE id = $${paramIndex} OR parent_category_id = $${paramIndex})`,
		)
		params.push(options.categoryId)
		paramIndex += 1
	}
	if (options.operationType) {
		conditions.push(`operation_type = $${paramIndex}`)
		params.push(options.operationType)
		paramIndex += 1
	}

	const whereClause = conditions.join(' AND ')
	const limit = Math.min(options.limit ?? 100, 500)
	const offset = options.offset ?? 0

	const countResult = await client.query<{ count: string }>(
		`SELECT COUNT(*)::text AS count FROM operations WHERE ${whereClause}`,
		params,
	)
	const total = parseInt(countResult.rows[0]?.count ?? '0', 10)

	params.push(limit, offset)
	const result = await client.query<OperationRow>(
		`SELECT id, user_id, operation_type, operation_time, account_id, transfer_account_id,
		 category_id, amount, currency_code, amount_in_base, transfer_amount, notes,
		 scheduled_transaction_id, created_at
		 FROM operations WHERE ${whereClause}
		 ORDER BY operation_time DESC, id DESC LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`,
		params,
	)

	return { rows: result.rows.map(rowToOperation), total }
}

export async function getOperationById(
	id: string,
	userId: string,
	pool?: Pool,
): Promise<ReturnType<typeof rowToOperation> | null> {
	const client = pool ?? getPool()
	const result = await client.query<OperationRow>(
		`SELECT id, user_id, operation_type, operation_time, account_id, transfer_account_id,
		 category_id, amount, currency_code, amount_in_base, transfer_amount, notes,
		 scheduled_transaction_id, created_at
		 FROM operations WHERE id = $1 AND user_id = $2`,
		[id, userId],
	)
	const row = result.rows[0]
	return row ? rowToOperation(row) : null
}

export async function createOperation(
	data: CreateOperationRow,
	pool?: Pool,
): Promise<ReturnType<typeof rowToOperation>> {
	const client = pool ?? getPool()
	const opTime =
		typeof data.operation_time === 'string'
			? new Date(data.operation_time)
			: data.operation_time
	const result = await client.query<OperationRow>(
		`INSERT INTO operations (user_id, operation_type, operation_time, account_id, transfer_account_id, category_id, amount, currency_code, amount_in_base, transfer_amount, notes, scheduled_transaction_id)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
		 RETURNING id, user_id, operation_type, operation_time, account_id, transfer_account_id,
		 category_id, amount, currency_code, amount_in_base, transfer_amount, notes,
		 scheduled_transaction_id, created_at`,
		[
			data.user_id,
			data.operation_type,
			opTime,
			data.account_id,
			data.transfer_account_id ?? null,
			data.category_id ?? null,
			data.amount,
			data.currency_code,
			data.amount_in_base ?? null,
			data.transfer_amount ?? null,
			data.notes ?? null,
			data.scheduled_transaction_id ?? null,
		],
	)
	return rowToOperation(result.rows[0])
}

export async function updateOperation(
	id: string,
	userId: string,
	data: UpdateOperationRow,
	pool?: Pool,
): Promise<ReturnType<typeof rowToOperation> | null> {
	const client = pool ?? getPool()

	const setClauses: string[] = []
	const params: unknown[] = [id, userId]
	let idx = 3

	function addField(column: string, value: unknown) {
		setClauses.push(`${column} = $${idx}`)
		params.push(value)
		idx += 1
	}

	if (data.operation_type !== undefined)
		addField('operation_type', data.operation_type)
	if (data.operation_time !== undefined) {
		const opTime =
			typeof data.operation_time === 'string'
				? new Date(data.operation_time)
				: data.operation_time
		addField('operation_time', opTime)
	}
	if (data.account_id !== undefined) addField('account_id', data.account_id)
	if (data.transfer_account_id !== undefined)
		addField('transfer_account_id', data.transfer_account_id)
	if (data.category_id !== undefined) addField('category_id', data.category_id)
	if (data.amount !== undefined) addField('amount', data.amount)
	if (data.currency_code !== undefined)
		addField('currency_code', data.currency_code)
	if (data.amount_in_base !== undefined)
		addField('amount_in_base', data.amount_in_base)
	if (data.transfer_amount !== undefined)
		addField('transfer_amount', data.transfer_amount)
	if (data.notes !== undefined) addField('notes', data.notes)
	if (data.scheduled_transaction_id !== undefined)
		addField('scheduled_transaction_id', data.scheduled_transaction_id)

	if (setClauses.length === 0) {
		return getOperationById(id, userId, pool)
	}

	const result = await client.query<OperationRow>(
		`UPDATE operations SET ${setClauses.join(', ')}
		 WHERE id = $1 AND user_id = $2
		 RETURNING id, user_id, operation_type, operation_time, account_id,
		 transfer_account_id, category_id, amount, currency_code, amount_in_base,
		 transfer_amount, notes, scheduled_transaction_id, created_at`,
		params,
	)
	const row = result.rows[0]
	return row ? rowToOperation(row) : null
}

export async function deleteOperation(
	id: string,
	userId: string,
	pool?: Pool,
): Promise<boolean> {
	const client = pool ?? getPool()
	const result = await client.query(
		'DELETE FROM operations WHERE id = $1 AND user_id = $2',
		[id, userId],
	)
	return (result.rowCount ?? 0) > 0
}

/**
 * Sum actual amounts for operations in a date range, grouped by category.
 * Converts to the budget base currency using exchange_rates when
 * amount_in_base is NULL.
 *
 * Conversion logic per row:
 *   1. Use amount_in_base when present (already in base currency).
 *   2. If the operation currency matches baseCurrencyCode → ABS(amount).
 *   3. USD-pegged stablecoins (USDC, USDT) are treated as 1:1 with USD.
 *   4. Otherwise divide ABS(amount) by the exchange rate
 *      (base→counter, e.g. 1 USD = 33.5 THB → THB/33.5 = USD).
 *      Falls back to NULL (excluded from SUM) when no rate is found.
 */
export async function sumAmountInBaseByCategory(
	userId: string,
	fromTime: string,
	toTime: string,
	operationType: 'payment' | 'income',
	baseCurrencyCode: string,
	pool?: Pool,
): Promise<{ category_id: string; actual_amount: string }[]> {
	const client = pool ?? getPool()
	const result = await client.query<{
		category_id: string
		actual_amount: string
	}>(
		`SELECT o.category_id::text AS category_id,
		        COALESCE(SUM(
		          COALESCE(
		            o.amount_in_base,
		            CASE
		              WHEN o.currency_code = $5 THEN ABS(o.amount)
		              WHEN $5 = 'USD' AND o.currency_code IN ('USDC', 'USDT')
		                THEN ABS(o.amount)
		              WHEN $5 IN ('USDC', 'USDT') AND o.currency_code = 'USD'
		                THEN ABS(o.amount)
		              WHEN $5 IN ('USDC', 'USDT') AND o.currency_code IN ('USDC', 'USDT')
		                THEN ABS(o.amount)
		              ELSE ABS(o.amount) / NULLIF(
		                (SELECT er.rate
		                 FROM exchange_rates er
		                 WHERE er.base_currency_code = $5
		                   AND er.counter_currency_code = o.currency_code
		                   AND er.rate_date <= o.operation_time::date
		                 ORDER BY er.rate_date DESC
		                 LIMIT 1), 0)
		            END
		          )
		        ), 0)::text AS actual_amount
		 FROM operations o
		 WHERE o.user_id = $1
		   AND o.operation_time >= $2
		   AND o.operation_time < $3
		   AND o.operation_type = $4
		   AND o.category_id IS NOT NULL
		 GROUP BY o.category_id`,
		[userId, fromTime, toTime, operationType, baseCurrencyCode],
	)
	return result.rows
}

/**
 * Same as sumAmountInBaseByCategory but includes uncategorized operations
 * (category_id IS NULL). For use in dashboard charts. Returns amounts
 * in base currency (converted via exchange_rates when amount_in_base is null).
 */
export async function getCategoryTotalsInBase(
	userId: string,
	fromTime: string,
	toTime: string,
	operationType: 'payment' | 'income',
	baseCurrencyCode: string,
	pool?: Pool,
): Promise<{ category_id: string | null; actual_amount: string }[]> {
	const client = pool ?? getPool()
	const result = await client.query<{
		category_id: string | null
		actual_amount: string
	}>(
		`SELECT o.category_id::text AS category_id,
		        COALESCE(SUM(
		          COALESCE(
		            o.amount_in_base,
		            CASE
		              WHEN o.currency_code = $5 THEN ABS(o.amount)
		              WHEN $5 = 'USD' AND o.currency_code IN ('USDC', 'USDT')
		                THEN ABS(o.amount)
		              WHEN $5 IN ('USDC', 'USDT') AND o.currency_code = 'USD'
		                THEN ABS(o.amount)
		              WHEN $5 IN ('USDC', 'USDT') AND o.currency_code IN ('USDC', 'USDT')
		                THEN ABS(o.amount)
		              ELSE ABS(o.amount) / NULLIF(
		                (SELECT er.rate
		                 FROM exchange_rates er
		                 WHERE er.base_currency_code = $5
		                   AND er.counter_currency_code = o.currency_code
		                   AND er.rate_date <= o.operation_time::date
		                 ORDER BY er.rate_date DESC
		                 LIMIT 1), 0)
		            END
		          )
		        ), 0)::text AS actual_amount
		 FROM operations o
		 WHERE o.user_id = $1
		   AND o.operation_time >= $2
		   AND o.operation_time <= $3
		   AND o.operation_type = $4
		 GROUP BY o.category_id`,
		[userId, fromTime, toTime, operationType, baseCurrencyCode],
	)
	return result.rows
}

export interface ExportOperationRow {
	id: string
	operation_type: string
	operation_time: Date
	amount: string
	currency_code: string
	amount_in_base: string | null
	account_id: string
	account_name: string | null
	account_currency: string | null
	transfer_account_id: string | null
	transfer_account_name: string | null
	transfer_amount: string | null
	category_id: string | null
	category_name: string | null
	notes: string | null
}

export interface ListOperationsForExportOptions {
	userId: string
	fromTime?: string
	toTime?: string
}

/**
 * Fetches all operations for CSV export with resolved account/category names.
 * No limit/offset — returns every row matching the filter.
 */
export async function listOperationsForExport(
	options: ListOperationsForExportOptions,
	pool?: Pool,
): Promise<ExportOperationRow[]> {
	const client = pool ?? getPool()
	const conditions: string[] = ['o.user_id = $1']
	const params: string[] = [options.userId]
	let paramIndex = 2

	if (options.fromTime) {
		conditions.push(`o.operation_time >= $${paramIndex}`)
		params.push(options.fromTime)
		paramIndex += 1
	}
	if (options.toTime) {
		conditions.push(`o.operation_time <= $${paramIndex}`)
		params.push(options.toTime)
		paramIndex += 1
	}

	const whereClause = conditions.join(' AND ')

	const result = await client.query<ExportOperationRow>(
		`SELECT o.id, o.operation_type, o.operation_time, o.amount,
		        o.currency_code, o.amount_in_base,
		        o.account_id, a.name AS account_name,
		        a.currency_code AS account_currency,
		        o.transfer_account_id, ta.name AS transfer_account_name,
		        o.transfer_amount,
		        o.category_id, c.name AS category_name,
		        o.notes
		 FROM operations o
		 LEFT JOIN accounts a ON a.id = o.account_id
		 LEFT JOIN accounts ta ON ta.id = o.transfer_account_id
		 LEFT JOIN categories c ON c.id = o.category_id
		 WHERE ${whereClause}
		 ORDER BY o.operation_time DESC, o.id DESC`,
		params,
	)

	return result.rows
}

/** Category usage counts for the last N months (payment or income only). */
const POPULAR_CATEGORIES_MONTHS = 3
const POPULAR_CATEGORIES_LIMIT = 10

export async function getCategoryUsageCounts(
	userId: string,
	operationType: 'payment' | 'income',
	pool?: Pool,
): Promise<{ category_id: string }[]> {
	const client = pool ?? getPool()
	const fromTime = new Date()
	fromTime.setMonth(fromTime.getMonth() - POPULAR_CATEGORIES_MONTHS)
	const result = await client.query<{ category_id: string }>(
		`SELECT category_id::text AS category_id
		 FROM operations
		 WHERE user_id = $1
		   AND operation_type = $2
		   AND operation_time >= $3
		   AND category_id IS NOT NULL
		 GROUP BY category_id
		 ORDER BY COUNT(*) DESC
		 LIMIT $4`,
		[userId, operationType, fromTime.toISOString(), POPULAR_CATEGORIES_LIMIT],
	)
	return result.rows
}

/**
 * Get paid dates for scheduled transactions within a given month.
 * Returns rows mapping scheduled_transaction_id to an operation date.
 */
export async function getPaidDatesForMonth(
	userId: string,
	year: number,
	month: number,
	pool?: Pool,
): Promise<{ scheduled_transaction_id: string; operation_date: string }[]> {
	const client = pool ?? getPool()
	const fromTime = new Date(year, month - 1, 1).toISOString()
	const toTime = new Date(year, month, 1).toISOString()
	const result = await client.query<{
		scheduled_transaction_id: string
		operation_date: string
	}>(
		`SELECT scheduled_transaction_id::text AS scheduled_transaction_id,
		        operation_time::date::text AS operation_date
		 FROM operations
		 WHERE user_id = $1
		   AND scheduled_transaction_id IS NOT NULL
		   AND operation_time >= $2
		   AND operation_time < $3`,
		[userId, fromTime, toTime],
	)
	return result.rows
}

// ---------------------------------------------------------------------------
// Reporting queries used by the MCP server (server/services/spending-report.ts)
// ---------------------------------------------------------------------------

/**
 * SQL expression converting one operation row (alias `o`) to a positive
 * amount in the base currency given by parameter `$<baseParam>`, using the
 * same COALESCE ladder as sumAmountInBaseByCategory. NULL when no rate exists.
 */
function amountInBaseSql(baseParam: number): string {
	const base = `$${baseParam}`
	return `COALESCE(
		ABS(o.amount_in_base),
		CASE
			WHEN o.currency_code = ${base} THEN ABS(o.amount)
			WHEN ${base} = 'USD' AND o.currency_code IN ('USDC', 'USDT') THEN ABS(o.amount)
			WHEN ${base} IN ('USDC', 'USDT') AND o.currency_code = 'USD' THEN ABS(o.amount)
			WHEN ${base} IN ('USDC', 'USDT') AND o.currency_code IN ('USDC', 'USDT') THEN ABS(o.amount)
			ELSE ABS(o.amount) / NULLIF(
				(SELECT er.rate
				 FROM exchange_rates er
				 WHERE er.base_currency_code = ${base}
				   AND er.counter_currency_code = o.currency_code
				   AND er.rate_date <= o.operation_time::date
				 ORDER BY er.rate_date DESC
				 LIMIT 1), 0)
		END
	)`
}

/**
 * Appends account/category filters shared by the reporting queries.
 * Category filters also match direct subcategories of the given ids.
 */
function appendReportFilters(
	conditions: string[],
	params: unknown[],
	filters: { accountIds?: string[]; categoryIds?: string[] },
): void {
	if (filters.accountIds && filters.accountIds.length > 0) {
		params.push(filters.accountIds)
		const idx = params.length
		conditions.push(
			`(o.account_id = ANY($${idx}::bigint[]) OR o.transfer_account_id = ANY($${idx}::bigint[]))`,
		)
	}
	if (filters.categoryIds && filters.categoryIds.length > 0) {
		params.push(filters.categoryIds)
		const idx = params.length
		conditions.push(
			`o.category_id IN (
				SELECT c.id FROM categories c
				WHERE c.user_id = $1
				  AND (c.id = ANY($${idx}::bigint[]) OR c.parent_category_id = ANY($${idx}::bigint[]))
			)`,
		)
	}
}

export type ReportGroupBy = 'category' | 'account' | 'month'

export interface GroupedTotalsOptions {
	userId: string
	/** Inclusive lower bound (ISO timestamp). */
	fromTime: string
	/** Exclusive upper bound (ISO timestamp). */
	toTimeExclusive: string
	operationTypes: ('payment' | 'income')[]
	groupBy: ReportGroupBy
	baseCurrencyCode: string
	accountIds?: string[]
	categoryIds?: string[]
}

export interface GroupedTotalRow {
	groupKey: string | null
	operationType: 'payment' | 'income'
	total: number
	operationCount: number
	/** Operations left out of `total` because no exchange rate was found. */
	unconvertedCount: number
}

/**
 * Sums payments and/or incomes in the base currency, grouped by category,
 * account or calendar month (UTC). Transfers are never included.
 */
export async function sumInBaseGrouped(
	options: GroupedTotalsOptions,
	pool?: Pool,
): Promise<GroupedTotalRow[]> {
	const client = pool ?? getPool()
	const params: unknown[] = [
		options.userId,
		options.fromTime,
		options.toTimeExclusive,
		options.operationTypes,
		options.baseCurrencyCode,
	]
	const conditions = [
		'o.user_id = $1',
		'o.operation_time >= $2',
		'o.operation_time < $3',
		'o.operation_type::text = ANY($4::text[])',
	]
	appendReportFilters(conditions, params, options)

	const groupExpr = {
		category: 'o.category_id::text',
		account: 'o.account_id::text',
		month: `to_char(date_trunc('month', o.operation_time AT TIME ZONE 'UTC'), 'YYYY-MM')`,
	}[options.groupBy]
	const amountExpr = amountInBaseSql(5)

	const result = await client.query<{
		group_key: string | null
		operation_type: 'payment' | 'income'
		total: string
		op_count: string
		unconverted_count: string
	}>(
		`SELECT ${groupExpr} AS group_key,
		        o.operation_type::text AS operation_type,
		        COALESCE(SUM(${amountExpr}), 0)::text AS total,
		        COUNT(*)::text AS op_count,
		        COUNT(*) FILTER (WHERE ${amountExpr} IS NULL)::text AS unconverted_count
		 FROM operations o
		 WHERE ${conditions.join(' AND ')}
		 GROUP BY 1, 2`,
		params,
	)
	return result.rows.map((r) => ({
		groupKey: r.group_key,
		operationType: r.operation_type,
		total: Number(r.total),
		operationCount: Number(r.op_count),
		unconvertedCount: Number(r.unconverted_count),
	}))
}

export interface DetailedOperationsOptions {
	userId: string
	fromTime: string
	toTimeExclusive: string
	baseCurrencyCode: string
	operationType?: 'payment' | 'income' | 'transfer'
	accountIds?: string[]
	categoryIds?: string[]
	/** Case-insensitive match on notes, category name or account name. */
	search?: string
	limit: number
	offset: number
}

export interface DetailedOperationRow {
	id: string
	operation_type: string
	operation_time: Date
	amount: string
	currency_code: string
	amount_in_base: string | null
	account_id: string
	account_name: string
	transfer_account_id: string | null
	transfer_account_name: string | null
	transfer_amount: string | null
	category_id: string | null
	category_name: string | null
	parent_category_name: string | null
	notes: string | null
}

function rowToDetailedOperation(row: DetailedOperationRow) {
	return {
		id: String(row.id),
		type: row.operation_type,
		date: row.operation_time.toISOString().slice(0, 10),
		amount: Number(row.amount),
		currencyCode: row.currency_code,
		amountUsd: row.amount_in_base !== null ? Math.round(Number(row.amount_in_base) * 100) / 100 : null,
		accountId: String(row.account_id),
		accountName: row.account_name,
		transferAccountId: row.transfer_account_id ? String(row.transfer_account_id) : null,
		transferAccountName: row.transfer_account_name,
		transferAmount: row.transfer_amount !== null ? Number(row.transfer_amount) : null,
		categoryId: row.category_id ? String(row.category_id) : null,
		categoryName: row.category_name,
		parentCategoryName: row.parent_category_name,
		notes: row.notes,
	}
}

export type DetailedOperation = ReturnType<typeof rowToDetailedOperation>

/**
 * Lists operations with resolved account/category names and a computed
 * base-currency amount (`amountUsd` when the base is USD), newest first.
 */
export async function listOperationsDetailed(
	options: DetailedOperationsOptions,
	pool?: Pool,
): Promise<{ rows: DetailedOperation[]; total: number }> {
	const client = pool ?? getPool()
	const params: unknown[] = [
		options.userId,
		options.fromTime,
		options.toTimeExclusive,
		options.baseCurrencyCode,
	]
	const conditions = [
		'o.user_id = $1',
		'o.operation_time >= $2',
		'o.operation_time < $3',
	]
	if (options.operationType) {
		params.push(options.operationType)
		conditions.push(`o.operation_type::text = $${params.length}`)
	}
	appendReportFilters(conditions, params, options)
	if (options.search && options.search.trim()) {
		params.push(`%${options.search.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`)
		const idx = params.length
		conditions.push(
			`(o.notes ILIKE $${idx} OR c.name ILIKE $${idx} OR a.name ILIKE $${idx} OR ta.name ILIKE $${idx})`,
		)
	}

	const fromClause = `FROM operations o
		 JOIN accounts a ON a.id = o.account_id
		 LEFT JOIN accounts ta ON ta.id = o.transfer_account_id
		 LEFT JOIN categories c ON c.id = o.category_id
		 LEFT JOIN categories pc ON pc.id = c.parent_category_id
		 WHERE ${conditions.join(' AND ')}`

	// $4 (base currency) is only used by the row query; reference it here too
	// so Postgres can infer its type when both queries share `params`.
	const countResult = await client.query<{ count: string }>(
		`SELECT COUNT(*)::text AS count ${fromClause} AND $4::text IS NOT NULL`,
		params,
	)

	params.push(options.limit, options.offset)
	const result = await client.query<DetailedOperationRow>(
		`SELECT o.id, o.operation_type::text AS operation_type, o.operation_time,
		        o.amount, o.currency_code,
		        ${amountInBaseSql(4)}::text AS amount_in_base,
		        o.account_id, a.name AS account_name,
		        o.transfer_account_id, ta.name AS transfer_account_name, o.transfer_amount,
		        o.category_id, c.name AS category_name, pc.name AS parent_category_name,
		        o.notes
		 ${fromClause}
		 ORDER BY o.operation_time DESC, o.id DESC
		 LIMIT $${params.length - 1} OFFSET $${params.length}`,
		params,
	)
	return {
		rows: result.rows.map(rowToDetailedOperation),
		total: Number(countResult.rows[0]?.count ?? 0),
	}
}

/**
 * Dates of operations linked to scheduled transactions in a range, used to
 * tell which scheduled occurrences were already paid.
 */
export async function getScheduledPaymentDates(
	userId: string,
	fromTime: string,
	toTimeExclusive: string,
	pool?: Pool,
): Promise<{ scheduledTransactionId: string; date: string }[]> {
	const client = pool ?? getPool()
	const result = await client.query<{
		scheduled_transaction_id: string
		operation_date: string
	}>(
		`SELECT scheduled_transaction_id::text AS scheduled_transaction_id,
		        to_char(operation_time AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS operation_date
		 FROM operations
		 WHERE user_id = $1
		   AND scheduled_transaction_id IS NOT NULL
		   AND operation_time >= $2
		   AND operation_time < $3`,
		[userId, fromTime, toTimeExclusive],
	)
	return result.rows.map((r) => ({
		scheduledTransactionId: r.scheduled_transaction_id,
		date: r.operation_date,
	}))
}
