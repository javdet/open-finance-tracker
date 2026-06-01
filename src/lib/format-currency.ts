const CURRENCY_SUFFIX: Record<string, string> = {
	USD: '$',
	EUR: '€',
	GBP: '£',
	THB: '฿',
	RUB: '₽',
	USDT: 'USDT',
	USDC: 'USDC',
}

function getCurrencySuffix(currencyCode: string): string {
	return CURRENCY_SUFFIX[currencyCode] ?? currencyCode
}

/**
 * Formats an amount with the currency symbol or code after the number
 * (e.g. `32,057 ฿`, `-15,400 ₽`, `175 USDC`).
 */
export function formatAmountWithCurrencySuffix(
	amount: number,
	currencyCode: string,
): string {
	const formatted = new Intl.NumberFormat('en-US', {
		maximumFractionDigits: 0,
	}).format(amount)
	const suffix = getCurrencySuffix(currencyCode)
	return `${formatted} ${suffix}`
}
