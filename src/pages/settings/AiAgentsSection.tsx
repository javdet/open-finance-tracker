/**
 * Settings section for AI agents (MCP): how to connect Claude Code or a
 * claude.ai connector to this tracker, the list of connected OAuth
 * applications with a disconnect button, and the recent tool-call log.
 */
import { useState, useEffect, useCallback } from 'react'
import {
	fetchMcpToolCalls,
	fetchOAuthGrants,
	revokeOAuthGrant,
	type McpToolCall,
	type OAuthGrant,
} from '@/api'
import { CopyButton } from './ApiKeysSection'

const SCOPE_LABELS: Record<string, string> = {
	'mcp:read': 'read',
	'mcp:write': 'edit',
}

function formatDateTime(iso: string): string {
	return new Date(iso).toLocaleString('en-US', {
		month: 'short',
		day: 'numeric',
		hour: '2-digit',
		minute: '2-digit',
	})
}

function CodeLine({ text }: { text: string }) {
	return (
		<div className="flex items-start gap-2 rounded-md border bg-surface-alt px-3 py-2">
			<code className="flex-1 text-xs font-mono text-primary break-all select-all">
				{text}
			</code>
			<CopyButton text={text} />
		</div>
	)
}

export function AiAgentsSection() {
	const mcpUrl = `${window.location.origin}/mcp`
	const claudeCodeCommand =
		`claude mcp add --transport http finance ${mcpUrl} ` +
		'--header "Authorization: Bearer <API key with AI agent access>"'

	const [grants, setGrants] = useState<OAuthGrant[]>([])
	const [toolCalls, setToolCalls] = useState<McpToolCall[]>([])
	const [isLoading, setIsLoading] = useState(true)
	const [error, setError] = useState<string | null>(null)
	const [revokingId, setRevokingId] = useState<string | null>(null)

	const loadData = useCallback(async () => {
		try {
			const [grantList, calls] = await Promise.all([
				fetchOAuthGrants(),
				fetchMcpToolCalls(20),
			])
			setGrants(grantList)
			setToolCalls(calls)
			setError(null)
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Failed to load AI agent data')
		} finally {
			setIsLoading(false)
		}
	}, [])

	useEffect(() => {
		loadData()
	}, [loadData])

	async function handleRevoke(clientId: string) {
		setRevokingId(clientId)
		setError(null)
		try {
			await revokeOAuthGrant(clientId)
			await loadData()
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Failed to disconnect')
		} finally {
			setRevokingId(null)
		}
	}

	return (
		<section aria-labelledby="ai-agents-heading" className="space-y-5">
			<div>
				<h3 id="ai-agents-heading" className="text-base font-semibold text-primary">
					AI agents (MCP)
				</h3>
				<p className="text-sm text-muted mt-0.5">
					Let Claude read your accounts, spending, budgets and scheduled payments so you can
					talk about your finances. Read-only unless you grant edit access.
				</p>
			</div>

			{error && (
				<div className="rounded-lg border border-negative/40 bg-negative/10 px-4 py-3 text-sm text-negative">
					{error}
				</div>
			)}

			<div className="space-y-2">
				<p className="text-sm font-medium text-secondary">MCP server URL</p>
				<CodeLine text={mcpUrl} />
			</div>

			<div className="space-y-2">
				<p className="text-sm font-medium text-secondary">Claude Code</p>
				<p className="text-sm text-muted">
					Generate an API key above with <em>AI agent: read</em> (and <em>edit</em> if you
					want Claude to record transactions), then run:
				</p>
				<CodeLine text={claudeCodeCommand} />
			</div>

			<div className="space-y-2">
				<p className="text-sm font-medium text-secondary">claude.ai / Claude Desktop</p>
				<p className="text-sm text-muted">
					Settings → Connectors → Add custom connector, paste the MCP server URL. Claude
					will open this app to log in and ask which access to grant. No API key needed.
				</p>
			</div>

			<div className="space-y-2">
				<p className="text-sm font-medium text-secondary">Connected applications</p>
				{isLoading ? (
					<p className="text-sm text-muted">Loading...</p>
				) : grants.length === 0 ? (
					<p className="text-sm text-muted">No connectors authorized yet.</p>
				) : (
					<ul className="divide-y rounded-lg border">
						{grants.map((grant) => (
							<li
								key={grant.clientId}
								className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
							>
								<div>
									<p className="text-sm font-medium text-primary">
										{grant.clientName ?? grant.clientId}
									</p>
									<p className="text-xs text-muted">
										Access: {grant.scopes.map((s) => SCOPE_LABELS[s] ?? s).join(', ')}
										{' · '}last authorized {formatDateTime(grant.lastAuthorizedAt)}
									</p>
								</div>
								<button
									type="button"
									onClick={() => handleRevoke(grant.clientId)}
									disabled={revokingId === grant.clientId}
									className="text-xs font-medium text-negative hover:opacity-80 disabled:opacity-50"
								>
									{revokingId === grant.clientId ? 'Disconnecting...' : 'Disconnect'}
								</button>
							</li>
						))}
					</ul>
				)}
			</div>

			<div className="space-y-2">
				<p className="text-sm font-medium text-secondary">Recent agent activity</p>
				{isLoading ? (
					<p className="text-sm text-muted">Loading...</p>
				) : toolCalls.length === 0 ? (
					<p className="text-sm text-muted">No tool calls yet.</p>
				) : (
					<div className="overflow-x-auto rounded-lg border">
						<table className="min-w-full text-sm">
							<thead className="bg-surface">
								<tr>
									<th className="px-4 py-2 text-left font-medium text-secondary">Time</th>
									<th className="px-4 py-2 text-left font-medium text-secondary">Tool</th>
									<th className="px-4 py-2 text-left font-medium text-secondary">Client</th>
									<th className="px-4 py-2 text-right font-medium text-secondary">Result</th>
								</tr>
							</thead>
							<tbody>
								{toolCalls.map((call) => (
									<tr key={call.id} className="border-t">
										<td className="px-4 py-2 text-muted whitespace-nowrap">
											{formatDateTime(call.createdAt)}
										</td>
										<td className="px-4 py-2 font-mono text-xs text-primary">
											{call.toolName}
										</td>
										<td className="px-4 py-2 text-xs text-muted break-all">
											{call.clientId}
										</td>
										<td
											className={
												call.isError
													? 'px-4 py-2 text-right text-xs text-negative'
													: 'px-4 py-2 text-right text-xs text-positive'
											}
										>
											{call.isError ? 'error' : 'ok'}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</div>
		</section>
	)
}
