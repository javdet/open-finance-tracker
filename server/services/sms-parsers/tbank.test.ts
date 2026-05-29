import { describe, it, expect } from 'vitest'
import { tbankParser } from './tbank.js'

describe('tbankParser.canParse', () => {
	it('matches real Покупка SMS (sender irrelevant)', () => {
		expect(tbankParser.canParse(
			'T-Bank',
			'Покупка, счет карты *5765. 2990 ₽. YANDEX*481. Доступно 73728,43 ₽',
		)).toBe(true)
	})

	it('matches Покупка without T-Bank sender', () => {
		expect(tbankParser.canParse(
			'UNKNOWN',
			'Покупка, счет карты *5765. 2990 ₽. YANDEX*481. Доступно 73728,43 ₽',
		)).toBe(true)
	})

	it('matches Платеж and Пополнение prefixes', () => {
		expect(tbankParser.canParse(
			'',
			'Платеж. Счет RUB. 200 ₽. МТС - автоплатеж. Баланс 41028,43 ₽',
		)).toBe(true)
		expect(tbankParser.canParse(
			'',
			'Пополнение, счет RUB. 45000 RUB. Алексей А. Доступно 45630,35 RUB',
		)).toBe(true)
	})

	it('rejects OTP SMS (same bank, not a completed operation)', () => {
		expect(tbankParser.canParse(
			'T-Bank',
			'Никому не говорите код 9783! Перевод юридическому лицу 41450.00 RUB',
		)).toBe(false)
		expect(tbankParser.canParse(
			'T-Bank',
			'Никому не говорите код 0020! MD.*Gosuslugi. Сумма 6 000 RUB',
		)).toBe(false)
	})

	it('rejects failed autopay notification', () => {
		expect(tbankParser.canParse(
			'T-Bank',
			'Автоплатеж для номера +7982***8233 не сработал. Оплатить: t.tb.ru/mobPay',
		)).toBe(false)
	})

	it('rejects unrelated SMS', () => {
		expect(tbankParser.canParse('T-Bank', 'Ваш счет активен')).toBe(false)
	})
})

describe('tbankParser.parse – Покупка', () => {
	it('parses card purchase with merchant and balance', () => {
		const msg =
			'Покупка, счет карты *5765. 2990 ₽. YANDEX*481. Доступно 73728,43 ₽'
		expect(tbankParser.parse(msg)).toEqual({
			operationType: 'payment',
			amount: 2990,
			currencyCode: 'RUB',
			cardLast4: '5765',
			merchant: 'YANDEX*481',
			balance: 73728.43,
		})
	})

	it('parses second card sample (merchant with dots)', () => {
		const msg =
			'Покупка, счет карты *5893. 6000 ₽. MD.*Gosusl. Доступно 35028,43 ₽'
		expect(tbankParser.parse(msg)).toEqual({
			operationType: 'payment',
			amount: 6000,
			currencyCode: 'RUB',
			cardLast4: '5893',
			merchant: 'MD.*Gosusl',
			balance: 35028.43,
		})
	})
})

describe('tbankParser.parse – Платеж', () => {
	it('parses RUB account payment (autopay)', () => {
		const msg =
			'Платеж. Счет RUB. 200 ₽. МТС - автоплатеж. Баланс 41028,43 ₽'
		expect(tbankParser.parse(msg)).toEqual({
			operationType: 'payment',
			amount: 200,
			currencyCode: 'RUB',
			merchant: 'МТС - автоплатеж',
			balance: 41028.43,
		})
	})
})

describe('tbankParser.parse – Пополнение', () => {
	it('parses incoming transfer with counterparty as merchant', () => {
		const msg =
			'Пополнение, счет RUB. 45000 RUB. Алексей А. Доступно 45630,35 RUB'
		expect(tbankParser.parse(msg)).toEqual({
			operationType: 'income',
			amount: 45000,
			currencyCode: 'RUB',
			merchant: 'Алексей А',
			balance: 45630.35,
		})
	})
})

describe('tbankParser.parse – skip / no match', () => {
	it('returns null for OTP body', () => {
		expect(tbankParser.parse(
			'Никому не говорите код 9783! Перевод юридическому лицу 41450.00 RUB',
		)).toBeNull()
	})

	it('returns null when canParse is false for autopay fail', () => {
		expect(tbankParser.parse(
			'Автоплатеж для номера +7982***8233 не сработал. Оплатить: t.tb.ru/mobPay',
		)).toBeNull()
	})

	it('returns null for empty string', () => {
		expect(tbankParser.parse('')).toBeNull()
	})
})
