import { useEffect, useRef, useState } from 'react'
import type { Account } from '@/types'
import { clsx } from '@/lib/clsx'

function getAccountTypeLabel(accountType: Account['accountType']): string {
	const labels: Record<Account['accountType'], string> = {
		cash: 'Cash',
		card: 'Card',
		bank: 'Bank',
		investment: 'Investment',
		loan: 'Loan',
		credit_card: 'Credit Card',
		mortgage: 'Mortgage',
		crypto: 'Crypto',
		other: 'Other',
	}
	return labels[accountType] ?? accountType
}

function formatCurrency(amount: number, currencyCode: string): string {
	try {
		return new Intl.NumberFormat('en-US', {
			style: 'currency',
			currency: currencyCode,
			maximumFractionDigits: 0,
		}).format(amount)
	} catch {
		const formatted = new Intl.NumberFormat('en-US', {
			maximumFractionDigits: 0,
		}).format(amount)
		return `${currencyCode} ${formatted}`
	}
}

function GripIcon() {
	return (
		<svg
			className="w-3.5 h-3.5 text-muted"
			viewBox="0 0 10 16"
			fill="currentColor"
			xmlns="http://www.w3.org/2000/svg"
			aria-hidden
		>
			<circle cx="2.5" cy="2.5" r="1.25" />
			<circle cx="7.5" cy="2.5" r="1.25" />
			<circle cx="2.5" cy="8" r="1.25" />
			<circle cx="7.5" cy="8" r="1.25" />
			<circle cx="2.5" cy="13.5" r="1.25" />
			<circle cx="7.5" cy="13.5" r="1.25" />
		</svg>
	)
}

function PencilIcon() {
	return (
		<svg
			className="w-4 h-4"
			fill="none"
			stroke="currentColor"
			viewBox="0 0 24 24"
			xmlns="http://www.w3.org/2000/svg"
		>
			<path
				strokeLinecap="round"
				strokeLinejoin="round"
				strokeWidth={2}
				d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"
			/>
		</svg>
	)
}

function reorderList<T extends { id: string }>(
	list: T[],
	fromIndex: number,
	toIndex: number,
): T[] {
	if (fromIndex === toIndex || fromIndex < 0) {
		return list
	}
	const next = [...list]
	const [removed] = next.splice(fromIndex, 1)
	next.splice(toIndex, 0, removed)
	return next
}

function findDropIndex(
	list: Account[],
	pointerY: number,
	rowElements: Map<string, HTMLLIElement>,
): number {
	for (let i = 0; i < list.length; i++) {
		const el = rowElements.get(list[i].id)
		if (!el) {
			continue
		}
		const rect = el.getBoundingClientRect()
		const mid = rect.top + rect.height / 2
		if (pointerY < mid) {
			return i
		}
	}
	return list.length - 1
}

export interface AccountsListProps {
	accounts: Account[]
	getBalance: (account: Account) => number
	onEdit: (account: Account) => void
	onReorder: (orderedIds: string[]) => void | Promise<void>
}

export function AccountsList({
	accounts,
	getBalance,
	onEdit,
	onReorder,
}: AccountsListProps) {
	const [items, setItems] = useState(accounts)
	const [draggingId, setDraggingId] = useState<string | null>(null)
	const [hoveredId, setHoveredId] = useState<string | null>(null)
	const rowRefs = useRef<Map<string, HTMLLIElement>>(new Map())
	const startOrderRef = useRef<string[]>([])
	const draggingIdRef = useRef<string | null>(null)
	const itemsRef = useRef(accounts)

	itemsRef.current = items

	useEffect(() => {
		if (!draggingIdRef.current) {
			setItems(accounts)
		}
	}, [accounts])

	function setRowRef(id: string, el: HTMLLIElement | null) {
		if (el) {
			rowRefs.current.set(id, el)
		} else {
			rowRefs.current.delete(id)
		}
	}

	function handleGripPointerDown(
		e: React.PointerEvent<HTMLButtonElement>,
		accountId: string,
	) {
		e.preventDefault()
		e.stopPropagation()
		e.currentTarget.setPointerCapture(e.pointerId)
		draggingIdRef.current = accountId
		setDraggingId(accountId)
		startOrderRef.current = items.map((a) => a.id)
	}

	function handleGripPointerMove(e: React.PointerEvent<HTMLButtonElement>) {
		const activeId = draggingIdRef.current
		if (!activeId || !e.currentTarget.hasPointerCapture(e.pointerId)) {
			return
		}

		setItems((prev) => {
			const fromIndex = prev.findIndex((a) => a.id === activeId)
			if (fromIndex < 0) {
				return prev
			}
			const toIndex = findDropIndex(prev, e.clientY, rowRefs.current)
			return reorderList(prev, fromIndex, toIndex)
		})
	}

	function finishDrag(
		e: React.PointerEvent<HTMLButtonElement>,
		shouldPersist: boolean,
	) {
		const activeId = draggingIdRef.current
		if (!activeId) {
			return
		}

		if (e.currentTarget.hasPointerCapture(e.pointerId)) {
			e.currentTarget.releasePointerCapture(e.pointerId)
		}

		draggingIdRef.current = null
		setDraggingId(null)

		const orderedIds = itemsRef.current.map((a) => a.id)
		const startIds = startOrderRef.current
		const changed =
			orderedIds.length !== startIds.length ||
			orderedIds.some((id, index) => id !== startIds[index])

		if (shouldPersist && changed) {
			void Promise.resolve(onReorder(orderedIds))
		} else if (!shouldPersist) {
			setItems(accounts)
		}
	}

	function handleGripPointerUp(e: React.PointerEvent<HTMLButtonElement>) {
		finishDrag(e, true)
	}

	function handleGripPointerCancel(e: React.PointerEvent<HTMLButtonElement>) {
		finishDrag(e, false)
	}

	return (
		<ul className="mt-4 space-y-2">
			{items.map((account) => {
				const isHovered = hoveredId === account.id
				const isDragging = draggingId === account.id
				const balance = getBalance(account)

				return (
					<li
						key={account.id}
						ref={(el) => setRowRef(account.id, el)}
						className={clsx(
							'group flex items-center gap-1 text-sm rounded-md py-1 -mx-1 px-1',
							isDragging && 'bg-surface-hover shadow-sm z-10 relative',
						)}
						onMouseEnter={() => setHoveredId(account.id)}
						onMouseLeave={() => setHoveredId(null)}
					>
						<button
							type="button"
							className={clsx(
								'flex-shrink-0 inline-flex items-center justify-center w-5 h-6 rounded cursor-grab touch-none active:cursor-grabbing text-muted hover:text-secondary',
								isHovered || isDragging
									? 'opacity-100'
									: 'opacity-0 group-hover:opacity-100',
							)}
							aria-label={`Reorder ${account.name}`}
							onPointerDown={(e) =>
								handleGripPointerDown(e, account.id)
							}
							onPointerMove={handleGripPointerMove}
							onPointerUp={handleGripPointerUp}
							onPointerCancel={handleGripPointerCancel}
						>
							<GripIcon />
						</button>
						<div className="flex flex-col min-w-0 flex-1">
							<span className="font-medium text-primary truncate">
								{account.name}
							</span>
							<span className="text-xs text-muted">
								{getAccountTypeLabel(account.accountType)}
							</span>
						</div>
						<div className="flex items-center gap-1 flex-shrink-0">
							<span
								className={clsx(
									'font-medium',
									balance < 0 ? 'text-negative' : 'text-positive',
								)}
							>
								{formatCurrency(balance, account.currencyCode)}
							</span>
							<button
								type="button"
								onClick={() => onEdit(account)}
								className={clsx(
									'inline-flex items-center justify-center w-6 h-6 rounded border border-emerald-600 text-emerald-600 transition-opacity hover:bg-emerald-50 dark:hover:bg-emerald-950',
									isHovered ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
								)}
								aria-label="Edit account"
							>
								<PencilIcon />
							</button>
						</div>
					</li>
				)
			})}
		</ul>
	)
}
