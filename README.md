# Finance Tracker

React-based web app for tracking finances: multi-currency accounts, transactions, categories, and monthly budget.

## Screenshots

![Dashboard](images/dashboard.png)

![Transactions](images/transactions.png)

## License

MIT. See [LICENSE](LICENSE). Use and redistribution are allowed; if you publish or distribute this project (or a derivative), you must keep the license and copyright notice, which includes a link to this repository.

## Tech stack

- **React 18** + **TypeScript** (Vite)
- **React Router** for SPA routing
- **Tailwind CSS** for styling
- Responsive layout (desktop and mobile)

## Project structure

```
src/
  app/           # App root and routing (App.tsx)
  components/    # Reusable UI (e.g. app-layout)
  lib/           # Utilities (clsx, future API client)
  pages/         # Route-level pages (dashboard, transactions, budget, etc.)
  types/         # Shared TypeScript types (Account, Category, Transaction)
  index.css      # Global Tailwind styles
  main.tsx       # Entry point
```

## Commands

- `npm run dev` — start dev server (default http://localhost:5173)
- `npm run server` — start API server (default http://localhost:3001)
- `npm run build` — type-check and production build
- `npm run preview` — serve production build locally
- `npm run lint` — run ESLint

## Docker

Run the app and Postgres with Docker Compose:

```bash
docker compose up -d
```

- **Postgres**: user `tracker`, database `tracker`, data in `./data`
- **App**: http://localhost:3001 (API + built frontend)
- Schema is applied on every start: by the `db-init` service (from `./db/schema.sql` on the host) and again by the app itself from the copy in its image, so a pull-only deploy still brings schema changes. `schema.sql` is idempotent; set `AUTO_MIGRATE=false` to turn off the app-side run.

### Authentication

The app uses login/password authentication. Set these environment variables (or use `.env`):

- `INITIAL_LOGIN` — initial email/login (e.g. `admin@example.com`)
- `INITIAL_PASSWORD` — initial password
- `SESSION_SECRET` — secret for session cookies (required in production)
- `RESET_CREDENTIALS` — set to `true` to force-reset login and password to initial values on startup (useful for recovery)

On first run, the app creates or migrates the single user with these credentials. You can change login and password later in Settings.

Rebuild the app image after code changes:

```bash
docker compose up -d --build app
```

## AI agents (MCP server)

The app exposes a [Model Context Protocol](https://modelcontextprotocol.io) server at `https://<your-domain>/mcp`
(Streamable HTTP, same port as the app), so Claude can read your accounts, spending, cash flow, budgets and
scheduled payments and talk about your finances. All amounts are pre-aggregated and converted to USD.

| Tool | Purpose |
|---|---|
| `get_financial_overview` | Net worth, liquid money, last 3 months income/expenses, this month so far, next 30 days of scheduled payments, runway |
| `get_accounts`, `get_categories` | Accounts with balances (native + USD); category tree with ids |
| `get_spending_summary` | Expenses or incomes for a period grouped by category / account / month |
| `get_cashflow` | Monthly income, expenses, net and savings rate |
| `list_operations` | Individual transactions with filters, search and pagination |
| `get_budget`, `get_scheduled_transactions`, `get_balance_history` | Plan vs actual, recurring payments, balance trend |
| `create_operation`, `update_operation`, `delete_operation` | Only with the `mcp:write` scope |

Prompts `monthly_review` and `affordability_check` are available as slash commands in MCP clients.

**Claude Code** — create an API key in Settings → API Keys with *AI agent: read* (and *edit* if wanted), then:

```bash
claude mcp add --transport http finance https://<your-domain>/mcp \
  --header "Authorization: Bearer ftk_..."
```

**claude.ai / Claude Desktop** — Settings → Connectors → Add custom connector → `https://<your-domain>/mcp`.
Claude registers itself via OAuth, you log in to the tracker and choose read or read+edit access.
Connected apps and recent tool calls are listed (and can be disconnected) in Settings → AI agents.
`APP_URL` must be the public HTTPS URL — it is used as the OAuth issuer and MCP resource identifier.

API keys carry scopes: `sms` (SMS webhook), `mcp:read`, `mcp:write`. Keys created before scopes existed keep `sms` only.
Every tool call is logged to `mcp_tool_calls`.

No manual migration is needed: the app applies the `db/schema.sql` baked into its image on every start (see below).
[db/scripts/add-mcp-access.sql](db/scripts/add-mcp-access.sql) holds the same changes for applying by hand.

## Cloudflare Tunnel (optional)

The SMS auto-import webhook (`POST /api/sms-webhook`) requires the server to be reachable from the internet. **Cloudflare Tunnel** provides a free, secure way to expose it without opening firewall ports or configuring a reverse proxy.

### Quick start (temporary URL)

```bash
# Requires cloudflared installed on the host
cloudflared tunnel --url http://localhost:3001
```

This prints a public `https://*.trycloudflare.com` URL you can use immediately. The URL changes every time you restart.

### Persistent setup via Docker Compose

1. Sign in to the [Cloudflare Zero Trust dashboard](https://one.dash.cloudflare.com) and go to **Networks → Tunnels**.
2. Create a new tunnel and copy the tunnel token.
3. Add the token to your `.env` file:

```bash
CLOUDFLARE_TUNNEL_TOKEN=eyJhIjoi...
```

4. Start everything (including the tunnel):

```bash
docker compose --profile tunnel up -d
```

The `cloudflared` service starts alongside the app and automatically reconnects if the container restarts. To stop only the tunnel, run `docker compose --profile tunnel stop cloudflared`.

### Custom domain

In the Cloudflare dashboard, add a **Public Hostname** to your tunnel (e.g. `finance.example.com`) and point it to `http://app:3001`. The tunnel container shares the Docker network with the app, so it can reach it by service name.

## CI/CD & Auto-Deploy

Pushing to `main` triggers a GitHub Actions workflow that:

1. Builds the Docker image and pushes it to Docker Hub (`javdet/finance-tracker:latest`).
2. SSHes into the production host and runs `docker compose pull && docker compose up -d`.

The deploy step only runs when the repository owner pushes. All connection details are stored as **GitHub repository secrets** (encrypted, never exposed in logs).

### Required secrets

Add these in **Settings → Secrets and variables → Actions**:

| Secret | Description |
|---|---|
| `DOCKERHUB_USERNAME` | Docker Hub username |
| `DOCKERHUB_TOKEN` | Docker Hub access token |

## Next steps

- Implement dashboard balance panel, transaction forms, category CRUD, budget plan/fact views
