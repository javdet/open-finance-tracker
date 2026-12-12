/**
 * End-to-end test of the /mcp route over real HTTP: Express + mcpAuth +
 * the MCP SDK handler, driven by the official MCP client. Repositories and
 * report services are mocked; the protocol path is real.
 */
import type { AddressInfo } from 'net'
import type { Server } from 'http'
import express from 'express'
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'

vi.mock('../repositories/api-keys.js', () => ({
	findByRawKey: vi.fn(),
}))

vi.mock('../services/oauth.js', () => ({
	verifyAccessToken: vi.fn(async () => null),
}))

vi.mock('../repositories/mcp-tool-calls.js', () => ({
	logToolCall: vi.fn(async () => {}),
}))

vi.mock('../services/finance-reports.js', () => ({
	getFinancialOverview: vi.fn(async () => ({ balances: { netWorthUsd: 1234.5 } })),
	getAccountsOverview: vi.fn(async () => ({ accounts: [] })),
	getCategoryTree: vi.fn(async () => ({ expense: [], income: [] })),
	getSpendingSummary: vi.fn(async (params: Record<string, unknown>) => ({ echo: params })),
	getCashflow: vi.fn(async () => ({ months: [] })),
	listOperations: vi.fn(async () => ({ operations: [] })),
	getMonthlyBudgetReport: vi.fn(async () => ({ hasBudget: false })),
	getScheduledOverview: vi.fn(async () => ({ scheduled: [] })),
	getBalanceTrend: vi.fn(async () => ({ points: [] })),
}))

vi.mock('../services/operation-writer.js', async () => {
	class OperationValidationError extends Error {}
	return {
		OperationValidationError,
		createOperationChecked: vi.fn(async () => {
			throw new OperationValidationError('Category 99 not found')
		}),
		updateOperationChecked: vi.fn(),
		deleteOperationChecked: vi.fn(),
	}
})

import * as apiKeysRepo from '../repositories/api-keys.js'
import * as mcpToolCallsRepo from '../repositories/mcp-tool-calls.js'
import * as reports from '../services/finance-reports.js'
import mcpRoutes from './mcp.js'

const mockFindByRawKey = apiKeysRepo.findByRawKey as ReturnType<typeof vi.fn>

let server: Server
let baseUrl: string

beforeAll(async () => {
	const app = express()
	app.use(express.json())
	app.use('/mcp', mcpRoutes)
	await new Promise<void>((resolve) => {
		server = app.listen(0, '127.0.0.1', () => resolve())
	})
	baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
	await new Promise((resolve) => server.close(resolve))
})

beforeEach(() => {
	vi.clearAllMocks()
})

function keyWithScopes(scopes: string[]) {
	return {
		id: '7',
		userId: '42',
		label: 'test',
		isActive: true,
		scopes,
		createdAt: new Date().toISOString(),
	}
}

async function connect(token: string) {
	const client = new Client({ name: 'test-client', version: '1.0.0' })
	const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
		requestInit: { headers: { Authorization: `Bearer ${token}` } },
	})
	await client.connect(transport)
	return client
}

describe('/mcp authentication', () => {
	it('answers 401 with a resource_metadata challenge when no token is sent', async () => {
		const res = await fetch(`${baseUrl}/mcp`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
		})
		expect(res.status).toBe(401)
		expect(res.headers.get('www-authenticate')).toContain(
			'resource_metadata="http://127.0.0.1',
		)
		expect(res.headers.get('www-authenticate')).toContain('/.well-known/oauth-protected-resource/mcp')
	})

	it('answers 401 invalid_token for an unknown token', async () => {
		mockFindByRawKey.mockResolvedValue(null)
		const res = await fetch(`${baseUrl}/mcp`, {
			method: 'POST',
			headers: { Authorization: 'Bearer ftk_nope', 'Content-Type': 'application/json' },
			body: '{}',
		})
		expect(res.status).toBe(401)
		expect(res.headers.get('www-authenticate')).toContain('error="invalid_token"')
	})

	it('answers 403 for an SMS-only key', async () => {
		mockFindByRawKey.mockResolvedValue(keyWithScopes(['sms']))
		const res = await fetch(`${baseUrl}/mcp`, {
			method: 'POST',
			headers: { Authorization: 'Bearer ftk_sms', 'Content-Type': 'application/json' },
			body: '{}',
		})
		expect(res.status).toBe(403)
		expect(res.headers.get('www-authenticate')).toContain('insufficient_scope')
	})
})

describe('/mcp tools', () => {
	it('lists only read tools for a read-only key', async () => {
		mockFindByRawKey.mockResolvedValue(keyWithScopes(['mcp:read']))
		const client = await connect('ftk_read')
		const { tools } = await client.listTools()
		const names = tools.map((t) => t.name)
		expect(names).toContain('get_financial_overview')
		expect(names).toContain('get_spending_summary')
		expect(names).not.toContain('create_operation')
		expect(tools.find((t) => t.name === 'get_accounts')?.annotations?.readOnlyHint).toBe(true)
		await client.close()
	})

	it('adds write tools for a key with mcp:write', async () => {
		mockFindByRawKey.mockResolvedValue(keyWithScopes(['mcp:read', 'mcp:write']))
		const client = await connect('ftk_write')
		const names = (await client.listTools()).tools.map((t) => t.name)
		expect(names).toEqual(expect.arrayContaining(['create_operation', 'update_operation', 'delete_operation']))
		await client.close()
	})

	it('calls a tool for the key owner, applies defaults and audits the call', async () => {
		mockFindByRawKey.mockResolvedValue(keyWithScopes(['mcp:read']))
		const client = await connect('ftk_read')
		const result = await client.callTool({
			name: 'get_spending_summary',
			arguments: { from: '2026-11-01', to: '2026-11-30' },
		})
		expect(result.isError).toBeFalsy()
		const content = result.content as { type: string; text: string }[]
		const payload = JSON.parse(content[0].text)
		expect(payload.echo).toMatchObject({
			userId: '42',
			from: '2026-11-01',
			to: '2026-11-30',
			groupBy: 'category',
			operationType: 'payment',
		})
		expect(reports.getSpendingSummary).toHaveBeenCalledOnce()
		await vi.waitFor(() =>
			expect(mcpToolCallsRepo.logToolCall).toHaveBeenCalledWith(
				expect.objectContaining({
					userId: '42',
					clientId: 'api-key:7',
					toolName: 'get_spending_summary',
					isError: false,
				}),
			),
		)
		await client.close()
	})

	it('rejects invalid arguments before reaching the service', async () => {
		mockFindByRawKey.mockResolvedValue(keyWithScopes(['mcp:read']))
		const client = await connect('ftk_read')
		const result = await client
			.callTool({ name: 'get_spending_summary', arguments: { from: '2026-13-01', to: '2026-11-30' } })
			.catch((err: Error) => ({ isError: true, content: [{ type: 'text', text: err.message }] }))
		expect(result.isError).toBe(true)
		expect(reports.getSpendingSummary).not.toHaveBeenCalled()
		await client.close()
	})

	it('returns validation errors from write tools as readable tool errors', async () => {
		mockFindByRawKey.mockResolvedValue(keyWithScopes(['mcp:read', 'mcp:write']))
		const client = await connect('ftk_write')
		const result = await client.callTool({
			name: 'create_operation',
			arguments: { type: 'expense', amount: 10, accountId: '1', categoryId: '99' },
		})
		expect(result.isError).toBe(true)
		expect((result.content as { text: string }[])[0].text).toBe('Category 99 not found')
		await client.close()
	})
})
