import { useState, useEffect, useMemo, useCallback } from 'react'
import type { BudgetItem, Category, BudgetVsActualReport } from '@/types'
import { fetchBudgetItems } from '@/api/budgets'
import { fetchCategories } from '@/api'
import { BudgetItemRow } from './BudgetItemRow'
import { ActualsOnlyBudgetRow } from './ActualsOnlyBudgetRow'
import { AddExpenseItemModal } from './AddExpenseItemModal'
import { BudgetSortableHeader } from './BudgetSortableHeader'
import {
	sortBudgetRows,
	cycleSortOrder,
	type BudgetSortColumn,
	type SortOrder,
} from './budget-table-sort'

import { clsx } from '@/lib/clsx'

interface ExpenseSectionProps {
	budgetId: string
	report: BudgetVsActualReport | null
	onRefresh: () => void
}

function formatMoney(amount: number, currencyCode: string): string {
	try {
		return new Intl.NumberFormat('en-US', {
			style: 'currency',
			currency: currencyCode,
			minimumFractionDigits: 0,
			maximumFractionDigits: 2,
		}).format(amount)
	} catch {
		const formatted = new Intl.NumberFormat('en-US', {
			minimumFractionDigits: 0,
			maximumFractionDigits: 2,
		}).format(amount)
		return `${formatted} ${currencyCode}`
	}
}

export function ExpenseSection({
	budgetId,
	report,
	onRefresh,
}: ExpenseSectionProps) {
	const [budgetItems, setBudgetItems] = useState<BudgetItem[]>([])
	const [categories, setCategories] = useState<Category[]>([])
	const [isAddModalOpen, setIsAddModalOpen] = useState(false)
	const [sortBy, setSortBy] = useState<BudgetSortColumn | null>(null)
	const [sortOrder, setSortOrder] = useState<SortOrder>(null)

	const [isLoading, setIsLoading] = useState(true)

	useEffect(() => {
		Promise.all([
			fetchBudgetItems(budgetId),
			fetchCategories(),
		])
			.then(([items, cats]) => {
				setBudgetItems(items)
				setCategories(cats)
			})
			.catch(() => {
				setBudgetItems([])
				setCategories([])
			})
			.finally(() => setIsLoading(false))
	}, [budgetId])

	// Use report rows for expenses so we show categories with actuals even without a budget item
	const expenseRows = report?.rows.filter((r) => r.categoryDirection === 'expense') ?? []
	const displayRows = useMemo(
		() => sortBudgetRows(expenseRows, sortBy, sortOrder, 'expense'),
		[expenseRows, sortBy, sortOrder],
	)
	const budgetItemsByCategory = new Map(
		budgetItems.map((item) => [item.categoryId, item]),
	)

	// Totals from report when available
	const totalPlanned = report
		? report.expenseTotalPlanned
		: expenseRows.reduce((sum, r) => sum + r.plannedAmount, 0)
	const totalActual = report
		? report.expenseTotalActual
		: expenseRows.reduce((sum, r) => sum + r.actualAmount, 0)
	const totalDifference = totalPlanned - totalActual

	const currencyCode = report?.baseCurrencyCode ?? 'USD'

	function handleAddSuccess() {
		setIsAddModalOpen(false)
		// Refresh budget items
		fetchBudgetItems(budgetId)
			.then(setBudgetItems)
			.catch(() => setBudgetItems([]))
		onRefresh()
	}

	function handleItemUpdate() {
		fetchBudgetItems(budgetId)
			.then(setBudgetItems)
			.catch(() => setBudgetItems([]))
		onRefresh()
	}

	const handleSortHeaderClick = useCallback((column: BudgetSortColumn) => {
		setSortBy((prevBy) => {
			if (prevBy !== column) {
				setSortOrder('asc')
				return column
			}
			setSortOrder((prevOrder) => cycleSortOrder(prevOrder))
			return prevBy
		})
	}, [])

	if (isLoading) {
		return (
			<div className="text-sm text-muted py-4">
				Loading expense data...
			</div>
		)
	}

	return (
		<div className="space-y-4">
			<div className="flex items-center justify-between">
				<h3 className="text-base font-semibold text-primary">
					Expenses
				</h3>
				<button
					type="button"
					onClick={() => setIsAddModalOpen(true)}
					className="px-3 py-1.5 text-sm font-medium text-white bg-rose-600 rounded-md hover:bg-rose-700 active:scale-95 transition-all duration-150 shadow-sm hover:shadow"
				>
					+ Add Expense
				</button>
			</div>
			<div className="rounded-md border bg-surface-card overflow-hidden">
				<div className="overflow-x-auto">
					<table className="w-full table-fixed border-collapse text-sm">
						<colgroup>
							<col className="w-[40%]" />
							<col className="w-[17%]" />
							<col className="w-[17%]" />
							<col className="w-[17%]" />
							<col className="w-[48px]" />
						</colgroup>
						<thead className="bg-surface">
							<tr className="text-left text-secondary">
								<BudgetSortableHeader
									label="Category"
									column="category"
									sortBy={sortBy}
									sortOrder={sortOrder}
									onSort={handleSortHeaderClick}
								/>
								<BudgetSortableHeader
									label="Planned, $"
									column="planned"
									align="right"
									sortBy={sortBy}
									sortOrder={sortOrder}
									onSort={handleSortHeaderClick}
								/>
								<BudgetSortableHeader
									label="Actual, $"
									column="actual"
									align="right"
									sortBy={sortBy}
									sortOrder={sortOrder}
									onSort={handleSortHeaderClick}
								/>
								<BudgetSortableHeader
									label="Difference, $"
									column="difference"
									align="right"
									sortBy={sortBy}
									sortOrder={sortOrder}
									onSort={handleSortHeaderClick}
								/>
								<th className="border-b px-4 py-2"></th>
							</tr>
						</thead>
						<tbody>
							{expenseRows.length === 0 ? (
								<tr>
									<td
										colSpan={5}
										className="px-4 py-8 text-center text-muted"
									>
										No expense items yet. Click &quot;+ Add
										Expense&quot; to get started.
									</td>
								</tr>
							) : (
								displayRows.map((row) => {
									const item = budgetItemsByCategory.get(row.categoryId)
									const category = categories.find((c) => c.id === row.categoryId)
									if (item && category) {
										return (
											<BudgetItemRow
												key={item.id}
												item={item}
												category={category}
												actualAmount={row.actualAmount}
												currencyCode={currencyCode}
												scheduledAmount={row.scheduledAmount}
												categoryDirection="expense"
												onUpdate={handleItemUpdate}
												onDelete={handleItemUpdate}
											/>
										)
									}
									// Actuals-only row (no budget item): allow setting a plan
									return (
										<ActualsOnlyBudgetRow
											key={row.categoryId}
											row={row}
											budgetId={budgetId}
											categoryDirection="expense"
											onSuccess={handleItemUpdate}
										/>
									)
								})
							)}
						</tbody>
						{expenseRows.length > 0 && (
							<tfoot className="bg-surface font-medium">
								<tr className="border-t-2">
									<td className="px-4 py-2 text-primary">
										Total
									</td>
									<td className="px-4 py-2 text-right text-primary">
										{formatMoney(
											totalPlanned,
											currencyCode,
										)}
									</td>
									<td className="px-4 py-2 text-right text-primary">
										{formatMoney(
											totalActual,
											currencyCode,
										)}
									</td>
									<td
										className={clsx(
											'px-4 py-2 text-right',
											totalDifference > 0
												? 'text-positive'
												: totalDifference < 0
													? 'text-negative'
													: 'text-primary',
										)}
									>
										{formatMoney(
											totalDifference,
											currencyCode,
										)}
									</td>
									<td className="px-4 py-2"></td>
								</tr>
							</tfoot>
						)}
					</table>
				</div>
			</div>
			<AddExpenseItemModal
				isOpen={isAddModalOpen}
				onClose={() => setIsAddModalOpen(false)}
				onSuccess={handleAddSuccess}
				budgetId={budgetId}
				excludeCategoryIds={budgetItems
					.filter((item) =>
						categories.some(
							(c) =>
								c.id === item.categoryId &&
								c.type === 'expense',
						),
					)
					.map((i) => i.categoryId)}
			/>
		</div>
	)
}
