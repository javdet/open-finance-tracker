/**
 * Shared plumbing for MCP tools: registers a tool whose handler returns plain
 * data, serializes the result as compact JSON, turns validation errors into
 * readable tool errors (isError: true), and writes every call to the
 * mcp_tool_calls audit log.
 */
import type { CallToolResult, McpServer, ToolAnnotations, ToolCallback } from '@modelcontextprotocol/server'
import type { z } from 'zod'
import type { McpPrincipal } from '../middleware/mcp-auth.js'
import * as mcpToolCallsRepo from '../repositories/mcp-tool-calls.js'
import { OperationValidationError } from '../services/operation-writer.js'
import { ReportInputError } from '../services/report-dates.js'

/** Errors whose message is meant for the agent (bad input, missing records). */
export class ToolInputError extends Error {
	constructor(message: string) {
		super(message)
		this.name = 'ToolInputError'
	}
}

function isUserFacing(err: unknown): err is Error {
	return (
		err instanceof ToolInputError ||
		err instanceof ReportInputError ||
		err instanceof OperationValidationError
	)
}

export interface ToolDefinition<Schema extends z.ZodObject> {
	title: string
	description: string
	inputSchema: Schema
	annotations: ToolAnnotations
}

/** Registers a tool for `principal`; `run` returns JSON-serializable data. */
export function defineTool<Schema extends z.ZodObject>(
	server: McpServer,
	principal: McpPrincipal,
	name: string,
	definition: ToolDefinition<Schema>,
	run: (args: z.output<Schema>) => Promise<unknown>,
): void {
	const callback = async (args: z.output<Schema>): Promise<CallToolResult> => {
		const startedAt = Date.now()
		let isError = false
		try {
			const data = await run(args)
			return { content: [{ type: 'text' as const, text: JSON.stringify(data) }] }
		} catch (err) {
			isError = true
			if (!isUserFacing(err)) console.error(`MCP tool ${name} failed`, err)
			const message = isUserFacing(err)
				? err.message
				: 'Internal error while running the tool. Try again or narrow the request.'
			return { content: [{ type: 'text' as const, text: message }], isError: true }
		} finally {
			mcpToolCallsRepo
				.logToolCall({
					userId: principal.userId,
					clientId: principal.clientId,
					toolName: name,
					arguments: args,
					isError,
					durationMs: Date.now() - startedAt,
				})
				.catch((err) => console.error('MCP audit log failed', err))
		}
	}

	server.registerTool(
		name,
		{
			title: definition.title,
			description: definition.description,
			inputSchema: definition.inputSchema,
			annotations: { title: definition.title, ...definition.annotations },
		},
		// zod's output type and the SDK's StandardSchema inference describe the
		// same args, but TypeScript cannot unify them through the generic.
		callback as unknown as ToolCallback<Schema>,
	)
}
