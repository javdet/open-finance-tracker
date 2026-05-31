import { clsx } from '@/lib/clsx'
import type { BudgetSortColumn, SortOrder } from './budget-table-sort'

interface BudgetSortableHeaderProps {
	label: string
	column: BudgetSortColumn
	align?: 'left' | 'right'
	sortBy: BudgetSortColumn | null
	sortOrder: SortOrder
	onSort: (column: BudgetSortColumn) => void
}

function getSortTitle(
	column: BudgetSortColumn,
	label: string,
	sortBy: BudgetSortColumn | null,
	sortOrder: SortOrder,
): string {
	if (sortBy !== column || sortOrder === null) {
		return `Click to sort by ${label.replace(/,\s*\$$/, '').toLowerCase()}`
	}
	if (column === 'category') {
		const direction = sortOrder === 'asc' ? 'A → Z' : 'Z → A'
		return `Sorted by category (${direction}). Click to change.`
	}
	const direction = sortOrder === 'asc' ? 'low → high' : 'high → low'
	const name = column === 'difference' ? 'difference' : column
	return `Sorted by ${name} (${direction}). Click to change.`
}

export function BudgetSortableHeader({
	label,
	column,
	align = 'left',
	sortBy,
	sortOrder,
	onSort,
}: BudgetSortableHeaderProps) {
	const isActive = sortBy === column && sortOrder != null
	const ariaSort =
		sortBy === column && sortOrder === 'asc'
			? 'ascending'
			: sortBy === column && sortOrder === 'desc'
				? 'descending'
				: 'none'

	return (
		<th
			className={clsx(
				'border-b px-4 py-2',
				align === 'right' && 'text-right',
			)}
			aria-sort={ariaSort}
		>
			<button
				type="button"
				onClick={() => onSort(column)}
				className={clsx(
					'inline-flex items-center gap-1 font-medium outline-none',
					'focus:ring-2 focus:ring-emerald-500 focus:ring-offset-1 rounded',
					align === 'right' && 'w-full justify-end',
					isActive && 'text-emerald-700',
				)}
				title={getSortTitle(column, label, sortBy, sortOrder)}
			>
				{label}
				{sortBy === column && sortOrder === 'asc' && (
					<span className="text-emerald-600" aria-hidden>
						↑
					</span>
				)}
				{sortBy === column && sortOrder === 'desc' && (
					<span className="text-emerald-600" aria-hidden>
						↓
					</span>
				)}
			</button>
		</th>
	)
}
