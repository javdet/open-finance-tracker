/**
 * T-Bank (Tinkoff) personal card SMS parser for Russian retail notifications.
 *
 * Supports:
 * - Покупка (card debit)
 * - Платеж (RUB account payment)
 * - Пополнение (incoming transfer)
 *
 * OTP and failed-autopay SMS are ignored via canParse (no transaction prefix).
 */

import type { ParsedSms, SmsParser } from './index.js'

const EXCLUDE_PREFIX = /^Никому не говорите код/i
const EXCLUDE_AUTOPAY_FAIL = /^Автоплатеж/i

/** Transaction lines start with one of these, then comma or dot. */
const TRANSACTION_START =
	/^(?:Покупка|Платеж|Пополнение)\s*[,.]/i

/** Card purchase — amount in ₽ before merchant / balance. */
const POKUPKA_RE =
	/^Покупка,\s*счет карты\s*\*(\d{4})\.\s*([\d\s]+)\s*₽\.\s*(.+?)\.\s+Доступно\s+([\d\s,]+(?:[,.]\d+)?)\s*₽\s*$/i

/** RUB account payment — "Баланс" suffix. */
const PLATEZH_RE =
	/^Платеж\.\s*Счет\s+RUB\.\s*([\d\s]+(?:[.,]\d+)?)\s*₽\.\s*(.+?)\.\s+Баланс\s+([\d\s,]+(?:[,.]\d+)?)\s*₽\s*$/i

/** Incoming top-up — amounts as "NNN RUB". */
const POPOLNENIE_RE =
	/^Пополнение,\s*счет\s+RUB\.\s*([\d\s]+(?:[.,]\d+)?)\s+RUB\.\s*(.+?)\.\s+Доступно\s+([\d\s,]+(?:[,.]\d+)?)\s+RUB\s*$/i

/**
 * Normalize Russian-style numeric strings: strip spaces, comma decimals → dot.
 */
function parseRuAmount(raw: string): number {
	const compact = raw.replace(/\s/g, '').replace(',', '.')
	return parseFloat(compact)
}

function tryParsePokupka(message: string): ParsedSms | null {
	const m = message.match(POKUPKA_RE)
	if (!m) return null

	return {
		operationType: 'payment',
		amount: parseRuAmount(m[2]),
		currencyCode: 'RUB',
		cardLast4: m[1],
		merchant: m[3].trim(),
		balance: parseRuAmount(m[4]),
	}
}

function tryParsePlatezh(message: string): ParsedSms | null {
	const m = message.match(PLATEZH_RE)
	if (!m) return null

	return {
		operationType: 'payment',
		amount: parseRuAmount(m[1]),
		currencyCode: 'RUB',
		merchant: m[2].trim(),
		balance: parseRuAmount(m[3]),
	}
}

function tryParsePopolnenie(message: string): ParsedSms | null {
	const m = message.match(POPOLNENIE_RE)
	if (!m) return null

	return {
		operationType: 'income',
		amount: parseRuAmount(m[1]),
		currencyCode: 'RUB',
		merchant: m[2].trim(),
		balance: parseRuAmount(m[3]),
	}
}

export const tbankParser: SmsParser = {
	name: 'tbank',

	canParse(_sender: string, message: string): boolean {
		const trimmed = message.trim()
		if (EXCLUDE_PREFIX.test(trimmed)) return false
		if (EXCLUDE_AUTOPAY_FAIL.test(trimmed)) return false

		if (!TRANSACTION_START.test(trimmed)) return false

		return true
	},

	parse(message: string): ParsedSms | null {
		const body = message.trim()
		return (
			tryParsePokupka(body)
			?? tryParsePlatezh(body)
			?? tryParsePopolnenie(body)
		)
	},
}
