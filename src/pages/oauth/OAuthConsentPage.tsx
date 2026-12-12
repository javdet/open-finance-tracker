/**
 * OAuth consent screen for MCP connectors (e.g. claude.ai). The server's
 * /oauth/authorize validates the request and redirects here with the same
 * query string; the AuthGuard makes sure the user is logged in. The user
 * picks which access to grant, and the browser is sent back to the client
 * with an authorization code (or access_denied).
 */
import { useEffect, useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import {
	decideAuthorization,
	fetchAuthorizationRequest,
	type AuthorizationRequestInfo,
} from '@/api'

const SCOPE_TITLES: Record<string, string> = {
	'mcp:read': 'Read your finances',
	'mcp:write': 'Edit transactions',
}

export function OAuthConsentPage() {
	const location = useLocation()
	const params = useMemo(
		() => Object.fromEntries(new URLSearchParams(location.search)),
		[location.search],
	)

	const [info, setInfo] = useState<AuthorizationRequestInfo | null>(null)
	const [selected, setSelected] = useState<string[]>([])
	const [error, setError] = useState<string | null>(null)
	const [isSubmitting, setIsSubmitting] = useState(false)

	useEffect(() => {
		let isCancelled = false
		fetchAuthorizationRequest(location.search)
			.then((data) => {
				if (isCancelled) return
				setInfo(data)
				// Read access is preselected; edit access must be ticked explicitly.
				setSelected(data.scopes.map((s) => s.scope).filter((s) => s !== 'mcp:write'))
			})
			.catch((err) => {
				if (!isCancelled) setError(err instanceof Error ? err.message : 'Invalid request')
			})
		return () => {
			isCancelled = true
		}
	}, [location.search])

	function handleToggle(scope: string) {
		setSelected((current) => {
			if (current.includes(scope)) {
				return current.filter(
					(s) => s !== scope && !(scope === 'mcp:read' && s === 'mcp:write'),
				)
			}
			const next = [...current, scope]
			if (scope === 'mcp:write' && !next.includes('mcp:read')) next.push('mcp:read')
			return next
		})
	}

	async function handleDecision(isApproved: boolean) {
		setIsSubmitting(true)
		setError(null)
		try {
			const { redirectTo } = await decideAuthorization(params, isApproved, selected)
			window.location.assign(redirectTo)
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Authorization failed')
			setIsSubmitting(false)
		}
	}

	const appName = info?.clientName ?? 'An application'

	return (
		<div className="min-h-screen flex items-center justify-center bg-surface px-4">
			<div className="w-full max-w-md bg-surface-card rounded-lg border shadow-sm p-6 space-y-5">
				<h1 className="text-lg font-semibold text-primary">Connect to Finance Tracker</h1>

				{error && (
					<div className="rounded-md border border-negative/40 bg-negative/10 px-3 py-2 text-sm text-negative">
						{error}
					</div>
				)}

				{!info && !error && <p className="text-sm text-muted">Checking the request...</p>}

				{info && (
					<>
						<p className="text-sm text-secondary">
							<span className="font-medium text-primary">{appName}</span> wants to access
							your finance data. After you decide you will be sent back to{' '}
							<span className="font-medium text-primary">{info.redirectHost}</span>.
						</p>

						<fieldset className="space-y-3">
							<legend className="text-sm font-medium text-secondary mb-1">
								Access to grant
							</legend>
							{info.scopes.map((s) => (
								<label key={s.scope} className="flex items-start gap-3 cursor-pointer">
									<input
										type="checkbox"
										className="mt-1"
										checked={selected.includes(s.scope)}
										onChange={() => handleToggle(s.scope)}
									/>
									<span>
										<span className="block text-sm font-medium text-primary">
											{SCOPE_TITLES[s.scope] ?? s.scope}
										</span>
										<span className="block text-xs text-muted">{s.description}</span>
									</span>
								</label>
							))}
						</fieldset>

						{selected.includes('mcp:write') && (
							<p className="text-xs text-warning">
								The application will be able to change your records. You can disconnect it
								any time in Settings → AI agents.
							</p>
						)}

						<div className="flex gap-3 justify-end">
							<button
								type="button"
								onClick={() => handleDecision(false)}
								disabled={isSubmitting}
								className="rounded-lg border border-strong px-4 py-2 text-sm font-medium text-secondary hover:bg-surface-hover disabled:opacity-50"
							>
								Deny
							</button>
							<button
								type="button"
								onClick={() => handleDecision(true)}
								disabled={isSubmitting || selected.length === 0}
								className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
							>
								{isSubmitting ? 'Redirecting...' : 'Allow'}
							</button>
						</div>
					</>
				)}
			</div>
		</div>
	)
}
