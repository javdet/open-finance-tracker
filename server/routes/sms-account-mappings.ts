/**
 * REST routes for SMS account mappings CRUD.
 * Mounted at /api/sms-account-mappings.
 */
import { Router, type Request, type Response } from 'express'
import * as mappingsRepo from '../repositories/sms-account-mappings.js'

const router = Router()

function getUserId(req: Request): string {
	const id = req.headers['x-user-id'] ?? req.query.userId
	if (typeof id === 'string') return id
	return '1'
}

function validateSender(sender: unknown): string | null {
	if (typeof sender !== 'string' || !sender.trim()) {
		return 'sender is required'
	}
	return null
}

router.get('/', async (req: Request, res: Response) => {
	try {
		const userId = getUserId(req)
		const mappings = await mappingsRepo.listByUser(userId)
		res.json(mappings)
	} catch (err) {
		console.error('listSmsMappings', err)
		res.status(500).json({ error: 'Failed to list SMS account mappings' })
	}
})

router.get('/:id', async (req: Request, res: Response) => {
	try {
		const userId = getUserId(req)
		const mapping = await mappingsRepo.getById(req.params.id, userId)
		if (!mapping) {
			res.status(404).json({ error: 'SMS account mapping not found' })
			return
		}
		res.json(mapping)
	} catch (err) {
		console.error('getSmsMappingById', err)
		res.status(500).json({ error: 'Failed to get SMS account mapping' })
	}
})

router.post('/', async (req: Request, res: Response) => {
	try {
		const userId = getUserId(req)
		const body = req.body as {
			sender?: string
			accountId: string
			defaultCategoryId?: string | null
		}

		if (!body.accountId) {
			res.status(400).json({ error: 'accountId is required' })
			return
		}

		const validationError = validateSender(body.sender)
		if (validationError) {
			res.status(400).json({ error: validationError })
			return
		}

		const mapping = await mappingsRepo.createMapping({
			user_id: userId,
			sender_key: mappingsRepo.normalizeSender(body.sender!),
			account_id: body.accountId,
			default_category_id: body.defaultCategoryId ?? null,
		})
		res.status(201).json(mapping)
	} catch (err: unknown) {
		console.error('createSmsMapping', err)
		const pgErr = err as { code?: string }
		if (pgErr.code === '23505') {
			res.status(409).json({
				error: 'A mapping for this sender already exists',
			})
			return
		}
		res.status(500).json({ error: 'Failed to create SMS account mapping' })
	}
})

router.patch('/:id', async (req: Request, res: Response) => {
	try {
		const userId = getUserId(req)
		const body = req.body as {
			sender?: string
			accountId?: string
			defaultCategoryId?: string | null
		}

		if (body.sender !== undefined) {
			const validationError = validateSender(body.sender)
			if (validationError) {
				res.status(400).json({ error: validationError })
				return
			}
		}

		const mapping = await mappingsRepo.updateMapping(
			req.params.id,
			userId,
			{
				sender_key:
					body.sender !== undefined
						? mappingsRepo.normalizeSender(body.sender)
						: undefined,
				account_id: body.accountId,
				default_category_id: body.defaultCategoryId,
			},
		)
		if (!mapping) {
			res.status(404).json({ error: 'SMS account mapping not found' })
			return
		}
		res.json(mapping)
	} catch (err: unknown) {
		console.error('updateSmsMapping', err)
		const pgErr = err as { code?: string }
		if (pgErr.code === '23505') {
			res.status(409).json({
				error: 'A mapping for this sender already exists',
			})
			return
		}
		res.status(500).json({ error: 'Failed to update SMS account mapping' })
	}
})

router.delete('/:id', async (req: Request, res: Response) => {
	try {
		const userId = getUserId(req)
		const deleted = await mappingsRepo.deleteMapping(req.params.id, userId)
		if (!deleted) {
			res.status(404).json({ error: 'SMS account mapping not found' })
			return
		}
		res.status(204).send()
	} catch (err) {
		console.error('deleteSmsMapping', err)
		res.status(500).json({ error: 'Failed to delete SMS account mapping' })
	}
})

export default router
