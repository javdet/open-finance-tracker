/**
 * POST /api/sms-webhook -- receives raw SMS messages from an iOS Shortcut
 * (or any other source), parses them, resolves the target account + category,
 * and creates a finance-tracker operation.
 *
 * Auth: X-Api-Key header validated by apiKeyAuth middleware.
 *
 * Request body:
 *   { message: string, sender?: string, receivedAt?: string }
 *
 * Response:
 *   201 -- operation created  { smsImport, operation }
 *   200 -- duplicate detected { smsImport, duplicate: true }
 *   200 -- no parser matched  { smsImport, skipped: true }
 *   200 -- card merchant notice { smsImport, cardNotice: true }; its merchant
 *          goes to the notes of the operation created by the debit message,
 *          and the import stays `pending` until that message arrives
 *   422 -- parse or mapping failure { smsImport, error: string }
 *   400 -- bad request
 *   401 -- invalid API key (handled by middleware)
 */
import crypto from 'crypto'
import { Router, type Request, type Response } from 'express'
import { apiKeyAuth } from '../middleware/api-key-auth.js'
import { findParser } from '../services/sms-parsers/index.js'
import * as smsImportsRepo from '../repositories/sms-imports.js'
import * as operationsRepo from '../repositories/operations.js'
import * as smsAccountMapper from '../services/sms-account-mapper.js'

const router = Router()

function getUserId(req: Request): string {
	const id = req.headers['x-user-id'] ?? req.query.userId
	if (typeof id === 'string') return id
	return '1'
}

function hashMessage(text: string): string {
	return crypto.createHash('sha256').update(text).digest('hex')
}

/**
 * Try to complete a two-message card payment. A failure here must not fail
 * the request: the message itself is already stored.
 */
async function tryLinkCardNotice(
	userId: string,
	importId: string,
): Promise<boolean> {
	try {
		return await smsImportsRepo.linkCardNotice(userId, importId)
	} catch (err) {
		console.error('sms-webhook linkCardNotice', err)
		return false
	}
}

router.post('/', apiKeyAuth, async (req: Request, res: Response) => {
	const userId = getUserId(req)

	const { message, sender, receivedAt } = req.body as {
		message?: string
		sender?: string
		receivedAt?: string
	}

	if (!message || typeof message !== 'string') {
		res.status(400).json({ error: 'message is required' })
		return
	}

	const messageHash = hashMessage(message)

	try {
		const existing = await smsImportsRepo.findByHash(userId, messageHash)
		if (existing) {
			res.status(200).json({ smsImport: existing, duplicate: true })
			return
		}

		const senderStr = sender ?? ''
		const parser = findParser(senderStr, message)

		if (!parser) {
			const smsImport = await smsImportsRepo.create({
				user_id: userId,
				raw_message: message,
				sender: senderStr || null,
				received_at: receivedAt ?? null,
				status: 'skipped',
				message_hash: messageHash,
			})
			res.status(200).json({ smsImport, skipped: true })
			return
		}

		const parsed = parser.parse(message)

		if (!parsed) {
			const smsImport = await smsImportsRepo.create({
				user_id: userId,
				raw_message: message,
				sender: senderStr || null,
				received_at: receivedAt ?? null,
				parser_used: parser.name,
				status: 'failed',
				error_message: 'Parser could not extract data from message',
				message_hash: messageHash,
			})
			res.status(422).json({
				smsImport,
				error: 'Parser could not extract data from message',
			})
			return
		}

		if (parsed.cardEvent === 'notice') {
			const smsImport = await smsImportsRepo.create({
				user_id: userId,
				raw_message: message,
				sender: senderStr || null,
				received_at: receivedAt ?? null,
				parser_used: parser.name,
				parsed_data: parsed as unknown as Record<string, unknown>,
				status: 'pending',
				message_hash: messageHash,
			})
			const isLinked = await tryLinkCardNotice(userId, smsImport.id)
			const current = isLinked
				? await smsImportsRepo.findByHash(userId, messageHash)
				: null
			res.status(200).json({
				smsImport: current ?? smsImport,
				cardNotice: true,
			})
			return
		}

		const mapping = await smsAccountMapper.resolve(
			userId,
			senderStr,
			parsed,
		)

		if (!mapping) {
			const smsImport = await smsImportsRepo.create({
				user_id: userId,
				raw_message: message,
				sender: senderStr || null,
				received_at: receivedAt ?? null,
				parser_used: parser.name,
				parsed_data: parsed as unknown as Record<string, unknown>,
				status: 'failed',
				error_message:
					'Could not resolve account (no accounts configured)',
				message_hash: messageHash,
			})
			res.status(422).json({
				smsImport,
				error: 'Could not resolve account',
			})
			return
		}

		const operationTime =
			parsed.transactionDate
			?? receivedAt
			?? new Date().toISOString()

		const notes = parsed.merchant
			? `SMS: ${parsed.merchant}`
			: 'SMS import'

		const signedAmount = parsed.operationType === 'income'
			? Math.abs(parsed.amount)
			: -Math.abs(parsed.amount)

		const operation = await operationsRepo.createOperation({
			user_id: userId,
			operation_type: parsed.operationType,
			operation_time: operationTime,
			account_id: mapping.accountId,
			category_id: mapping.categoryId,
			amount: signedAmount,
			currency_code: mapping.currencyCode,
			notes,
		})

		const smsImport = await smsImportsRepo.create({
			user_id: userId,
			raw_message: message,
			sender: senderStr || null,
			received_at: receivedAt ?? null,
			parser_used: parser.name,
			parsed_data: parsed as unknown as Record<string, unknown>,
			operation_id: operation.id,
			status: 'processed',
			message_hash: messageHash,
		})

		const isLinked = parsed.cardEvent === 'debit'
			&& await tryLinkCardNotice(userId, smsImport.id)
		const current = isLinked
			? await operationsRepo.getOperationById(operation.id, userId)
			: null

		res.status(201).json({ smsImport, operation: current ?? operation })
	} catch (err) {
		console.error('sms-webhook', err)

		try {
			await smsImportsRepo.create({
				user_id: userId,
				raw_message: message,
				sender: sender ?? null,
				received_at: receivedAt ?? null,
				status: 'failed',
				error_message:
					err instanceof Error ? err.message : 'Unknown error',
				message_hash: messageHash,
			})
		} catch {
			// duplicate hash from a concurrent request -- safe to ignore
		}

		res.status(500).json({ error: 'SMS processing failed' })
	}
})

export default router
