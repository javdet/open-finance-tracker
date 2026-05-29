/**
 * Data access for sms_account_mappings table.
 * Maps SMS sender identifiers to finance-tracker accounts and default
 * expense categories so the SMS webhook can auto-resolve where to book
 * incoming transactions.
 */
import type { Pool } from 'pg'
import { getPool } from '../db/client.js'

export interface SmsAccountMappingRow {
	id: string
	user_id: string
	sender_key: string
	account_id: string
	default_category_id: string | null
}

export interface CreateMappingRow {
	user_id: string
	sender_key: string
	account_id: string
	default_category_id?: string | null
}

export interface UpdateMappingRow {
	sender_key?: string
	account_id?: string
	default_category_id?: string | null
}

export function normalizeSender(sender: string): string {
	return sender.trim().toLowerCase()
}

function rowToMapping(row: SmsAccountMappingRow) {
	return {
		id: String(row.id),
		userId: String(row.user_id),
		senderKey: String(row.sender_key),
		accountId: String(row.account_id),
		defaultCategoryId: row.default_category_id
			? String(row.default_category_id)
			: null,
	}
}

export type SmsAccountMapping = ReturnType<typeof rowToMapping>

const SELECT_COLS = `id, user_id, sender_key,
	account_id, default_category_id`

export async function listByUser(
	userId: string,
	pool?: Pool,
): Promise<SmsAccountMapping[]> {
	const client = pool ?? getPool()
	const result = await client.query<SmsAccountMappingRow>(
		`SELECT ${SELECT_COLS}
		 FROM sms_account_mappings
		 WHERE user_id = $1
		 ORDER BY id`,
		[userId],
	)
	return result.rows.map(rowToMapping)
}

export async function getById(
	id: string,
	userId: string,
	pool?: Pool,
): Promise<SmsAccountMapping | null> {
	const client = pool ?? getPool()
	const result = await client.query<SmsAccountMappingRow>(
		`SELECT ${SELECT_COLS}
		 FROM sms_account_mappings
		 WHERE id = $1 AND user_id = $2`,
		[id, userId],
	)
	const row = result.rows[0]
	return row ? rowToMapping(row) : null
}

export async function findBySender(
	userId: string,
	senderKey: string,
	pool?: Pool,
): Promise<SmsAccountMapping | null> {
	const client = pool ?? getPool()
	const result = await client.query<SmsAccountMappingRow>(
		`SELECT ${SELECT_COLS}
		 FROM sms_account_mappings
		 WHERE user_id = $1 AND sender_key = $2
		 LIMIT 1`,
		[userId, senderKey],
	)
	const row = result.rows[0]
	return row ? rowToMapping(row) : null
}

export async function createMapping(
	data: CreateMappingRow,
	pool?: Pool,
): Promise<SmsAccountMapping> {
	const client = pool ?? getPool()
	const result = await client.query<SmsAccountMappingRow>(
		`INSERT INTO sms_account_mappings
		 (user_id, sender_key, account_id, default_category_id)
		 VALUES ($1, $2, $3, $4)
		 RETURNING ${SELECT_COLS}`,
		[
			data.user_id,
			data.sender_key,
			data.account_id,
			data.default_category_id ?? null,
		],
	)
	return rowToMapping(result.rows[0])
}

export async function updateMapping(
	id: string,
	userId: string,
	data: UpdateMappingRow,
	pool?: Pool,
): Promise<SmsAccountMapping | null> {
	const client = pool ?? getPool()
	const result = await client.query<SmsAccountMappingRow>(
		`UPDATE sms_account_mappings SET
		 sender_key = COALESCE($3, sender_key),
		 account_id = COALESCE($4, account_id),
		 default_category_id = $5
		 WHERE id = $1 AND user_id = $2
		 RETURNING ${SELECT_COLS}`,
		[
			id,
			userId,
			data.sender_key,
			data.account_id,
			data.default_category_id,
		],
	)
	const row = result.rows[0]
	return row ? rowToMapping(row) : null
}

export async function deleteMapping(
	id: string,
	userId: string,
	pool?: Pool,
): Promise<boolean> {
	const client = pool ?? getPool()
	const result = await client.query(
		`DELETE FROM sms_account_mappings
		 WHERE id = $1 AND user_id = $2`,
		[id, userId],
	)
	return (result.rowCount ?? 0) > 0
}
