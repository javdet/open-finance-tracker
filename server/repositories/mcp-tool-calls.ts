/**
 * Data access for mcp_tool_calls: an audit log of every MCP tool invocation
 * (who called which tool with which arguments, and whether it failed).
 */
import type { Pool } from 'pg'
import { getPool } from '../db/client.js'

export interface McpToolCallRow {
	id: string
	user_id: string
	client_id: string
	tool_name: string
	arguments: unknown
	is_error: boolean
	duration_ms: number | null
	created_at: Date
}

export interface CreateMcpToolCall {
	userId: string
	clientId: string
	toolName: string
	arguments: unknown
	isError: boolean
	durationMs: number
}

export async function logToolCall(
	data: CreateMcpToolCall,
	pool?: Pool,
): Promise<void> {
	const client = pool ?? getPool()
	await client.query(
		`INSERT INTO mcp_tool_calls (user_id, client_id, tool_name, arguments, is_error, duration_ms)
		 VALUES ($1, $2, $3, $4, $5, $6)`,
		[
			data.userId,
			data.clientId,
			data.toolName,
			data.arguments === undefined ? null : JSON.stringify(data.arguments),
			data.isError,
			Math.round(data.durationMs),
		],
	)
}

/** Most recent tool calls for a user, newest first. */
export async function listRecentToolCalls(
	userId: string,
	limit = 50,
	pool?: Pool,
) {
	const client = pool ?? getPool()
	const result = await client.query<McpToolCallRow>(
		`SELECT id, user_id, client_id, tool_name, arguments, is_error, duration_ms, created_at
		 FROM mcp_tool_calls
		 WHERE user_id = $1
		 ORDER BY created_at DESC
		 LIMIT $2`,
		[userId, Math.min(Math.max(limit, 1), 200)],
	)
	return result.rows.map((row) => ({
		id: String(row.id),
		clientId: row.client_id,
		toolName: row.tool_name,
		arguments: row.arguments,
		isError: row.is_error,
		durationMs: row.duration_ms,
		createdAt: row.created_at.toISOString(),
	}))
}
