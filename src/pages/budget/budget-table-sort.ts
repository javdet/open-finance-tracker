import type { BudgetVsActualRow } from '@/types'

export type BudgetSortColumn =
	| 'category'
	| 'planned'
	| 'actual'
	| 'difference'

export type SortOrder = 'asc' | 'desc' | null

export type CategoryDirection = 'income' | 'expense'

export function cycleSortOrder(current: SortOrder): SortOrder {
	if (current === null) return 'asc'
	if (current === 'asc') return 'desc'
	return null
}

/** Display difference: expense plan−actual, income actual−plan. */
export function getRowDifference(
	row: BudgetVsActualRow,
	categoryDirection: CategoryDirection,
): number {
	return categoryDirection === 'income'
		? row.actualAmount - row.plannedAmount
		: row.plannedAmount - row.actualAmount
}

function compareValues(a: number | string, b: number | string): number {
	if (typeof a === 'string' && typeof b === 'string') {
		return a.localeCompare(b)
	}
	return (a as number) - (b as number)
}

function getSortValue(
	row: BudgetVsActualRow,
	column: BudgetSortColumn,
	categoryDirection: CategoryDirection,
): number | string {
	switch (column) {
		case 'category':
			return row.categoryName
		case 'planned':
			return row.plannedAmount
		case 'actual':
			return row.actualAmount
		case 'difference':
			return getRowDifference(row, categoryDirection)
	}
}

export function sortBudgetRows(
	rows: BudgetVsActualRow[],
	sortBy: BudgetSortColumn | null,
	sortOrder: SortOrder,
	categoryDirection: CategoryDirection,
): BudgetVsActualRow[] {
	if (!sortBy || !sortOrder) return rows

	const direction = sortOrder === 'asc' ? 1 : -1

	return [...rows].sort((a, b) => {
		const aVal = getSortValue(a, sortBy, categoryDirection)
		const bVal = getSortValue(b, sortBy, categoryDirection)
		const cmp = compareValues(aVal, bVal)
		return cmp * direction
	})
}
