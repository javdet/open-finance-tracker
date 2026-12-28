/**
 * Bangkok Bank (BBL) SMS parser.
 *
 * Handles common BBL notification formats:
 *
 * Card spending (debit):
 *   "BBL: card *1234 used THB 1,500.00 at CENTRAL DEPT STORE on 23/02/26 14:30"
 *   "BBL *1234 THB1,500.00 CENTRAL DEPT STORE 23/02/26 14:30"
 *
 * Account debit:
 *   "BBL: Acct *5678 debit THB 25,000.00 on 23/02/26 Bal THB 150,000.00"
 *
 * Account credit:
 *   "BBL: Acct *5678 credit THB 50,000.00 on 23/02/26 Bal THB 200,000.00"
 *
 * "Transfer to/from your account" notifications (the BBL mobile-banking
 * format, which uses "Bt" for Baht and an "Xnnnn" masked account number):
 *   "Transfer to your account X0481 of Bt 1,059.46 via AUTO system;
 *    the available balance is Bt 93,663.96@10:01."
 *   "Transfer from your account X0481 of Bt 500.00 via mobile banking;
 *    the available balance is Bt 9,500.00@14:32."
 *   "Transfer/payment from your account X0481 of Bt 30.00 via AUTO system; …"
 *   "Withdrawal/transfer/payment from your account X0481 of Bt 220.00 via MOBILE; …"
 *
 * Be1st debit card payments arrive as two separate messages, in either order
 * and sometimes many hours apart (see `ParsedSms.cardEvent`):
 *   "24/12 09:54 You used Be1st No. x’9425 at WWW.GRAB.COM Amt 263.00 bt"
 *   "Withdrawal/transfer/payment from your account X0481 of Bt 263.00 via DBCARD; …"
 *
 * Note the trailing "@HH:MM" time is appended directly to the balance with
 * no separating space — the parser tolerates and discards it.
 *
 * The regexes are intentionally lenient with whitespace and optional keywords
 * so they survive minor carrier reformatting. Patterns will be refined as real
 * samples are collected.
 */

import type { ParsedSms, SmsParser } from './index.js'

const SENDER_PATTERNS = [
	/bangkok\s*bank/i,
	/\bBBL\b/i,
	/\bBBKB\b/i,
]

const CURRENCY = '(THB|Bt|USD|EUR|GBP|JPY|CNY|SGD|AUD|HKD)'
const AMOUNT = '([\\d,]+\\.\\d{2})'

/**
 * Normalise a currency token to an ISO 4217 code.
 * Bangkok Bank writes Thai Baht as "Bt" in some notification formats.
 */
function normalizeCurrency(raw: string): string {
	const code = raw.toUpperCase()
	return code === 'BT' ? 'THB' : code
}

/**
 * Card spending pattern.
 * Captures: [1] card last 4, [2] currency, [3] amount,
 *           [4] merchant (optional), [5] date (optional)
 *
 * Examples:
 *   "card *1234 used THB 1,500.00 at CENTRAL on 23/02/26"
 *   "*1234 THB1,500.00 CENTRAL 23/02/26 14:30"
 */
const CARD_USED_RE = new RegExp(
	'(?:card\\s+)?'
	+ '\\*(\\d{4})\\s+'
	+ '(?:(?:used|spent|charged)\\s+)?'
	+ `${CURRENCY}\\s*${AMOUNT}`
	+ '(?:\\s+(?:at\\s+)?(.+?))?'
	+ '(?:\\s+(?:on\\s+)?(\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4})(?:\\s+\\d{1,2}:\\d{2})?)?'
	+ '\\s*$',
	'i',
)

/**
 * Account debit/credit pattern.
 * Captures: [1] acct last 4, [2] direction (debit|withdraw|credit|deposit|transfer),
 *           [3] currency, [4] amount, [5] date (optional),
 *           [6] balance currency (optional), [7] balance (optional)
 */
const ACCT_RE = new RegExp(
	'(?:Acct|A/?C|Account)\\s*'
	+ '\\*(\\d{4})\\s+'
	+ '(debit|withdraw|credit|deposit|transfer(?:\\s+in)?|transfer(?:\\s+out)?)\\s+'
	+ `${CURRENCY}\\s*${AMOUNT}`
	+ '(?:\\s+(?:on\\s+)?(\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4})(?:\\s+\\d{1,2}:\\d{2})?)?'
	+ `(?:\\s+Bal(?:ance)?\\s*${CURRENCY}\\s*${AMOUNT})?`
	+ '\\s*$',
	'i',
)

/**
 * "Transfer to/from your account" pattern (BBL mobile-banking format).
 * Captures: [1] direction (to|from), [2] acct last 4, [3] currency,
 *           [4] amount, [5] method/merchant (optional),
 *           [6] balance currency (optional), [7] balance (optional)
 *
 * Example:
 *   "Transfer to your account X0481 of Bt 1,059.46 via AUTO system;
 *    the available balance is Bt 93,663.96@10:01."
 *
 * The trailing "@HH:MM" time (no leading space) and final period are
 * tolerated and discarded.
 */
const TRANSFER_PREFIX =
	'(?:Withdrawal/transfer/payment|Transfer/payment|Deposit/transfer|Transfer)'

const TRANSFER_RE = new RegExp(
	TRANSFER_PREFIX + '\\s+'
	+ '(to|from)\\s+your\\s+account\\s+'
	+ '[X*]?(\\d{4})\\s+'
	+ 'of\\s+'
	+ `${CURRENCY}\\s*${AMOUNT}`
	+ '(?:\\s+via\\s+(.+?))?'
	+ '(?:[;,]?\\s*(?:the\\s+)?available\\s+balance\\s+is\\s+'
	+ `${CURRENCY}\\s*${AMOUNT})?`
	+ '(?:\\s*@\\d{1,2}:\\d{2})?'
	+ '\\s*\\.?\\s*$',
	'i',
)

/**
 * Be1st debit card usage notice.
 * Captures: [1] card last 4, [2] merchant, [3] amount
 *
 * The mask before the digits varies ("x’9425", "x'9425"), so any
 * non-digit characters are accepted there.
 */
const BE1ST_NOTICE_RE = new RegExp(
	'\\bYou\\s+used\\s+Be1st\\s+No\\.?\\s*[^\\d\\s]*(\\d{4})\\s+'
	+ 'at\\s+(.+?)\\s+'
	+ `Amt\\s*${AMOUNT}\\s*(?:bt|baht|thb)`
	+ '\\s*\\.?\\s*$',
	'i',
)

/** The "via" method Bangkok Bank uses for debit card charges. */
const DEBIT_CARD_METHOD_RE = /^DBCARD$/i

function parseAmount(raw: string): number {
	return parseFloat(raw.replace(/,/g, ''))
}

/**
 * Parse DD/MM/YY or DD/MM/YYYY into an ISO-8601 date string.
 * Returns undefined when the format is unrecognised.
 */
function parseDate(raw: string): string | undefined {
	const parts = raw.split(/[/.-]/)
	if (parts.length !== 3) return undefined

	const day = parseInt(parts[0], 10)
	const month = parseInt(parts[1], 10)
	let year = parseInt(parts[2], 10)

	if (year < 100) {
		year += year < 70 ? 2000 : 1900
	}
	// Buddhist calendar years (e.g. 2569 instead of 2026)
	if (year > 2400) {
		year -= 543
	}

	const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
	return iso
}

const DEBIT_DIRECTIONS = new Set([
	'debit',
	'withdraw',
	'transfer out',
])

function isDebit(direction: string): boolean {
	return DEBIT_DIRECTIONS.has(direction.trim().toLowerCase())
}

function tryParseCardUsed(body: string): ParsedSms | null {
	const m = body.match(CARD_USED_RE)
	if (!m) return null

	return {
		operationType: 'payment',
		cardLast4: m[1],
		currencyCode: normalizeCurrency(m[2]),
		amount: parseAmount(m[3]),
		merchant: m[4]?.trim() || undefined,
		transactionDate: m[5] ? parseDate(m[5]) : undefined,
	}
}

function tryParseAccount(body: string): ParsedSms | null {
	const m = body.match(ACCT_RE)
	if (!m) return null

	const direction = m[2]
	const debit = isDebit(direction)

	return {
		operationType: debit ? 'payment' : 'income',
		accountLast4: m[1],
		currencyCode: normalizeCurrency(m[3]),
		amount: parseAmount(m[4]),
		transactionDate: m[5] ? parseDate(m[5]) : undefined,
		balance: m[7] ? parseAmount(m[7]) : undefined,
	}
}

/**
 * Parse the "Transfer to/from your account" mobile-banking format.
 * "Transfer to your account"   → money coming in  (income)
 * "Transfer from your account" → money going out  (payment)
 */
function tryParseTransfer(body: string): ParsedSms | null {
	const m = body.match(TRANSFER_RE)
	if (!m) return null

	const debit = m[1].trim().toLowerCase() === 'from'
	const method = m[5]?.trim() || undefined
	const isCardDebit = debit && method !== undefined
		&& DEBIT_CARD_METHOD_RE.test(method)

	return {
		operationType: debit ? 'payment' : 'income',
		accountLast4: m[2],
		currencyCode: normalizeCurrency(m[3]),
		amount: parseAmount(m[4]),
		merchant: method,
		balance: m[7] ? parseAmount(m[7]) : undefined,
		...(isCardDebit ? { cardEvent: 'debit' as const } : {}),
	}
}

/** Parse the "You used Be1st ..." message that names the merchant. */
function tryParseBe1stNotice(body: string): ParsedSms | null {
	const m = body.match(BE1ST_NOTICE_RE)
	if (!m) return null

	return {
		operationType: 'payment',
		cardLast4: m[1],
		currencyCode: 'THB',
		amount: parseAmount(m[3]),
		merchant: m[2].trim(),
		cardEvent: 'notice',
	}
}

/** Strip the common "BBL:" / "BANGKOKBANK:" prefix and leading whitespace. */
function stripPrefix(message: string): string {
	return message
		.replace(/^(?:BBL|BANGKOKBANK|Bangkok\s*Bank)\s*:?\s*/i, '')
		.trim()
}

export const bangkokBankParser: SmsParser = {
	name: 'bangkok-bank',

	canParse(sender: string, message: string): boolean {
		if (SENDER_PATTERNS.some((re) => re.test(sender))) {
			return true
		}
		if (/^(?:BBL|BANGKOKBANK|Bangkok\s*Bank)\s*:/i.test(message)) {
			return true
		}
		if (/\bYou\s+used\s+Be1st\b/i.test(message)) {
			return true
		}
		// "Transfer to/from your account ... Bt ..." mobile-banking format,
		// which carries no bank prefix in the body.
		return new RegExp(
			TRANSFER_PREFIX + '\\s+(?:to|from)\\s+your\\s+account\\b',
			'i',
		).test(message) && /\bBt\b/i.test(message)
	},

	parse(message: string): ParsedSms | null {
		const body = stripPrefix(message)
		return tryParseCardUsed(body)
			?? tryParseAccount(body)
			?? tryParseTransfer(body)
			?? tryParseBe1stNotice(body)
	},
}
