/**
 * Data access for sms_imports table.
 * Stores raw SMS messages for auditing, debugging, and deduplication.
 */
import type { Pool } from 'pg'
import { getPool } from '../db/client.js'

export interface SmsImportRow {
	id: string
	user_id: string
	raw_message: string
	sender: string | null
	received_at: Date | null
	parser_used: string | null
	parsed_data: Record<string, unknown> | null
	operation_id: string | null
	status: string
	error_message: string | null
	message_hash: string
	created_at: Date
}

export interface CreateSmsImportRow {
	user_id: string
	raw_message: string
	sender?: string | null
	received_at?: Date | string | null
	parser_used?: string | null
	parsed_data?: Record<string, unknown> | null
	operation_id?: string | null
	status: 'pending' | 'processed' | 'failed' | 'duplicate' | 'skipped'
	error_message?: string | null
	message_hash: string
}

function rowToSmsImport(row: SmsImportRow) {
	return {
		id: String(row.id),
		userId: String(row.user_id),
		rawMessage: row.raw_message,
		sender: row.sender,
		receivedAt: row.received_at?.toISOString() ?? null,
		parserUsed: row.parser_used,
		parsedData: row.parsed_data,
		operationId: row.operation_id ? String(row.operation_id) : null,
		status: row.status,
		errorMessage: row.error_message,
		messageHash: row.message_hash,
		createdAt: row.created_at.toISOString(),
	}
}

export type SmsImport = ReturnType<typeof rowToSmsImport>

const SELECT_COLS = `id, user_id, raw_message, sender, received_at,
	parser_used, parsed_data, operation_id, status, error_message,
	message_hash, created_at`

/**
 * Check whether a message with the given hash already exists for a user.
 * Returns the existing record or null.
 */
export async function findByHash(
	userId: string,
	messageHash: string,
	pool?: Pool,
): Promise<SmsImport | null> {
	const client = pool ?? getPool()
	const result = await client.query<SmsImportRow>(
		`SELECT ${SELECT_COLS}
		 FROM sms_imports
		 WHERE user_id = $1 AND message_hash = $2`,
		[userId, messageHash],
	)
	const row = result.rows[0]
	return row ? rowToSmsImport(row) : null
}

export async function create(
	data: CreateSmsImportRow,
	pool?: Pool,
): Promise<SmsImport> {
	const client = pool ?? getPool()
	const result = await client.query<SmsImportRow>(
		`INSERT INTO sms_imports
		 (user_id, raw_message, sender, received_at, parser_used,
		  parsed_data, operation_id, status, error_message, message_hash)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
		 RETURNING ${SELECT_COLS}`,
		[
			data.user_id,
			data.raw_message,
			data.sender ?? null,
			data.received_at ?? null,
			data.parser_used ?? null,
			data.parsed_data ? JSON.stringify(data.parsed_data) : null,
			data.operation_id ?? null,
			data.status,
			data.error_message ?? null,
			data.message_hash,
		],
	)
	return rowToSmsImport(result.rows[0])
}

/**
 * Pair a card payment's merchant notice with the debit message that created
 * its operation, and write the merchant into that operation's notes. Call it
 * after storing either half: whichever message arrives second completes the pair.
 *
 * Halves match on parser and exact amount. A debit may follow its notice by
 * days (delayed foreign charges); a notice is only expected shortly after its
 * debit. The closest unpaired message wins. Notes the user has already
 * edited are kept and the merchant is appended.
 *
 * Runs as one statement, so the notice is never marked processed without the
 * notes being written.
 *
 * @param importId the sms_imports row that was just stored
 * @returns true when a pair was completed
 */
export async function linkCardNotice(
	userId: string,
	importId: string,
	pool?: Pool,
): Promise<boolean> {
	const client = pool ?? getPool()
	const result = await client.query(
		`WITH pair AS (
			SELECT n.id AS notice_id,
			       d.operation_id,
			       'SMS: ' || (n.parsed_data->>'merchant') AS notice_note,
			       'SMS: ' || (d.parsed_data->>'merchant') AS debit_note
			FROM sms_imports n
			JOIN sms_imports d
			  ON d.user_id = n.user_id
			 AND d.parser_used = n.parser_used
			 AND d.parsed_data->'amount' = n.parsed_data->'amount'
			 AND d.created_at BETWEEN n.created_at - INTERVAL '1 hour'
			                      AND n.created_at + INTERVAL '7 days'
			WHERE n.user_id = $1
			  AND (n.id = $2 OR d.id = $2)
			  AND n.status = 'pending'
			  AND n.parsed_data->>'cardEvent' = 'notice'
			  AND d.status = 'processed'
			  AND d.parsed_data->>'cardEvent' = 'debit'
			  AND d.operation_id IS NOT NULL
			  AND NOT EXISTS (
				SELECT 1 FROM sms_imports other
				WHERE other.user_id = d.user_id
				  AND other.operation_id = d.operation_id
				  AND other.id <> d.id
			  )
			ORDER BY ABS(EXTRACT(EPOCH FROM d.created_at - n.created_at))
			LIMIT 1
		),
		claimed AS (
			UPDATE sms_imports s
			SET status = 'processed', operation_id = pair.operation_id
			FROM pair
			WHERE s.id = pair.notice_id AND s.status = 'pending'
			RETURNING pair.operation_id, pair.notice_note, pair.debit_note
		),
		annotated AS (
			UPDATE operations o
			SET notes = CASE
				WHEN COALESCE(o.notes, '') IN ('', claimed.debit_note)
					THEN claimed.notice_note
				ELSE o.notes || ' (' || claimed.notice_note || ')'
			END
			FROM claimed
			WHERE o.id = claimed.operation_id AND o.user_id = $1
		)
		SELECT operation_id FROM claimed`,
		[userId, importId],
	)
	return result.rows.length > 0
}

export async function listByUser(
	userId: string,
	options?: { limit?: number; offset?: number },
	pool?: Pool,
): Promise<{ rows: SmsImport[]; total: number }> {
	const client = pool ?? getPool()
	const limit = Math.min(options?.limit ?? 50, 200)
	const offset = options?.offset ?? 0

	const countResult = await client.query<{ count: string }>(
		`SELECT COUNT(*)::text AS count
		 FROM sms_imports WHERE user_id = $1`,
		[userId],
	)
	const total = parseInt(countResult.rows[0]?.count ?? '0', 10)

	const result = await client.query<SmsImportRow>(
		`SELECT ${SELECT_COLS}
		 FROM sms_imports
		 WHERE user_id = $1
		 ORDER BY created_at DESC
		 LIMIT $2 OFFSET $3`,
		[userId, limit, offset],
	)

	return { rows: result.rows.map(rowToSmsImport), total }
}
