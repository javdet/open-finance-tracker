/**
 * Applies db/schema.sql at server startup so a deploy of a new image brings its
 * schema with it (the compose db-init service reads schema.sql from the host,
 * which a pull-only deploy does not update). schema.sql is fully idempotent and
 * wraps itself in BEGIN/COMMIT; an advisory lock serialises concurrent starts.
 * Set AUTO_MIGRATE=false to skip.
 */
import { readFile } from 'fs/promises'
import path from 'path'
import type pg from 'pg'

/** Arbitrary constant key for pg_advisory_lock, shared by every app instance. */
const SCHEMA_LOCK_KEY = 7342001

/** Default location of the schema file: <cwd>/db/schema.sql (true in the image and in dev). */
export function defaultSchemaPath(): string {
	return path.join(process.cwd(), 'db', 'schema.sql')
}

/**
 * Runs the schema file against the database. Throws when it fails, leaving the
 * database unchanged (schema.sql runs in one transaction).
 */
export async function applySchema(
	pool: pg.Pool,
	schemaPath: string = defaultSchemaPath(),
): Promise<void> {
	if (process.env.AUTO_MIGRATE === 'false') {
		console.log('AUTO_MIGRATE=false: skipping schema migration')
		return
	}
	const sql = await readFile(schemaPath, 'utf8')
	const client = await pool.connect()
	try {
		await client.query('SELECT pg_advisory_lock($1)', [SCHEMA_LOCK_KEY])
		try {
			await client.query(sql)
		} catch (error) {
			await client.query('ROLLBACK').catch(() => undefined)
			throw error
		} finally {
			await client.query('SELECT pg_advisory_unlock($1)', [SCHEMA_LOCK_KEY])
		}
		console.log(`Schema applied from ${schemaPath}`)
	} finally {
		client.release()
	}
}
