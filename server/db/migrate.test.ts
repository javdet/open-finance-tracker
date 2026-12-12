/**
 * Tests for applySchema: runs the schema under an advisory lock, rolls back and
 * rethrows on failure, and honours AUTO_MIGRATE=false.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'
import type pg from 'pg'
import { applySchema } from './migrate.js'

async function writeSchema(sql: string): Promise<string> {
	const dir = await mkdtemp(path.join(tmpdir(), 'schema-'))
	const file = path.join(dir, 'schema.sql')
	await writeFile(file, sql)
	return file
}

function fakePool(failOn?: string) {
	const queries: string[] = []
	const client = {
		query: vi.fn(async (sql: string) => {
			queries.push(sql)
			if (failOn && sql === failOn) {
				throw new Error('boom')
			}
			return { rows: [] }
		}),
		release: vi.fn(),
	}
	const pool = { connect: vi.fn(async () => client) } as unknown as pg.Pool
	return { pool, client, queries }
}

describe('applySchema', () => {
	afterEach(() => {
		delete process.env.AUTO_MIGRATE
		vi.restoreAllMocks()
	})

	it('runs the schema file between advisory lock and unlock', async () => {
		vi.spyOn(console, 'log').mockImplementation(() => undefined)
		const file = await writeSchema('BEGIN; SELECT 1; COMMIT;')
		const { pool, client, queries } = fakePool()
		await applySchema(pool, file)
		expect(queries).toEqual([
			'SELECT pg_advisory_lock($1)',
			'BEGIN; SELECT 1; COMMIT;',
			'SELECT pg_advisory_unlock($1)',
		])
		expect(client.release).toHaveBeenCalledOnce()
	})

	it('rolls back, unlocks and rethrows when the schema fails', async () => {
		const file = await writeSchema('BAD SQL')
		const { pool, client, queries } = fakePool('BAD SQL')
		await expect(applySchema(pool, file)).rejects.toThrow('boom')
		expect(queries).toEqual([
			'SELECT pg_advisory_lock($1)',
			'BAD SQL',
			'ROLLBACK',
			'SELECT pg_advisory_unlock($1)',
		])
		expect(client.release).toHaveBeenCalledOnce()
	})

	it('does nothing when AUTO_MIGRATE=false', async () => {
		vi.spyOn(console, 'log').mockImplementation(() => undefined)
		process.env.AUTO_MIGRATE = 'false'
		const { pool } = fakePool()
		await applySchema(pool, '/does/not/exist.sql')
		expect(pool.connect).not.toHaveBeenCalled()
	})
})
