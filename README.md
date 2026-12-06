# paidmcp/template

A forkable template for paid MCP servers: give each tool a price, and AI agents pay per call in stablecoins over [x402](https://www.x402.org). No signup, no API keys and no billing system to run. Payments go straight to your wallet.

You write the tools in one file. The template serves them as a native Streamable HTTP MCP endpoint and handles the rest:

- an x402 payment check on every tool call, in USDC on Base or USDT0 on Plasma
- no charge when a tool fails, when the tool is unknown or when the input is invalid
- free trial calls per client
- a log of every paid and trial call in SQLite
- configs for Fly.io, Railway and Docker
- tests for payment enforcement that need no chain and no network

Callers can pay from Claude Desktop, Cursor or Claude Code with [paidmcp-client](https://github.com/paidmcp/client). When your server is live, list it in the directory at [paidmcp.dev](https://paidmcp.dev/submit) so agents can find it.

> [!WARNING]
> **Security notice (2026-11-18): forks made before commit `c87bc07` let anyone call paid tools for free.** If your server is based on this template, check whether you're affected and update. See [SECURITY.md](SECURITY.md#2026-11-18-payment-enforcement-could-be-bypassed).

## Quickstart

Requires Node.js 22 or newer.

```bash
npm install
npm run setup
npm run dev
```

Default setup is `NETWORK_MODE=test` so you can start with Base Sepolia before switching to live mode.

## Commands

| Command                      | What it does                                                    |
| ---------------------------- | --------------------------------------------------------------- |
| `npm run setup`              | creates `.env`, generates `SEED_PHRASE` (never overwrites one)  |
| `npm run wallet:create`      | prints a new receiver seed phrase                               |
| `npm run wallet:info`        | shows receiver address plus Base/Plasma balances                |
| `npm run calls:recent`       | shows recent paid/trial calls from SQLite                       |
| `npm run dev`                | starts the native MCP server at `/mcp`                          |
| `npm run build && npm start` | runs compiled server                                            |
| `npm test`                   | runs the payment-enforcement tests (no chain or network needed) |
| `npm run check`              | lint, typecheck, build and test                                 |

## Endpoints

- Native MCP endpoint: `POST/GET/DELETE /mcp`
- Compatibility listing endpoint: `GET /mcp/tools`
- Health check: `GET /health`

Tool authoring stays in `src/tools.ts`. The server automatically exposes those tools over MCP and enforces x402 for `tools/call`.

## Payment behavior

- Every `tools/call` for a listed tool needs an x402 payment, unless the caller still has free trial calls.
- Each POST must be a single JSON-RPC message with `Content-Type: application/json`. Batch requests are rejected.
- Calls with unknown tools or invalid arguments are rejected before any tool code runs, and are never charged.
- If a paid tool fails, the payment is not settled, so the caller is not charged.
- A payment signature can only be used by one request at a time.

## Pricing your tools

Each tool has a `priceUsdt` in US dollars per call.

- **Avoid prices under $0.005 in live mode.** The Coinbase facilitator, the live default on Base, settles the first 1,000 payments each month for free and charges $0.001 for each one after that ([Coinbase's x402 FAQ](https://docs.cdp.coinbase.com/x402/support/faq)). At a price of $0.001 the fee takes the whole payment. The server prints a warning at startup for every tool priced below $0.005 when that facilitator is in use.
- **Keep everyday tools under $0.05.** paidmcp-client pays amounts below $0.05 without asking. From $0.05 it asks the user to approve, and it refuses anything above $0.25 unless the user has raised their cap.
- **Prices are public.** `GET /mcp/tools` lists every tool with its price, so callers can compare them with their caps before they connect.

## Free trial

- `FREE_TRIAL_CALLS` sets the free calls per client IP: 10 by default in test mode, 0 in live mode.
- Trial calls are reserved before the tool runs, so concurrent requests cannot exceed the quota. A failed trial call is given back.
- Behind a proxy (Fly.io, Railway), set `TRUST_PROXY=1` so the real client IP is used. `deploy/fly.toml` already does this.
- IP limits can be bypassed by clients with many addresses. Keep live-mode trials low for expensive tools.

## Key files

- `src/tools.ts` - define paid tools (`name`, `description`, `priceUsdt`, schema, handler)
- `src/server.ts` - MCP transport + per-tool x402 enforcement + trial handling
- `src/config.ts` - env validation
- `src/log.ts` - SQLite call logging
- `src/payments.ts` - facilitator + x402 scheme wiring

## Environment

See `.env.example` for all variables.

- `NETWORK_MODE=test|live` picks the defaults: Base Sepolia USDC with the x402.org facilitator in test mode; Base mainnet USDC with the Coinbase CDP facilitator, plus Plasma USDT0, in live mode.
- Leave `BASE_RPC_URL`, `USDC_ADDRESS` and `BASE_FACILITATOR_URL` empty to use those defaults.
- For the live Coinbase facilitator, set `CDP_API_KEY_ID` + `CDP_API_KEY_SECRET`.

## Deployment

- Fly.io config: `deploy/fly.toml`
- Railway config: `deploy/railway.json`
- Dockerfile: `deploy/Dockerfile`

`deploy/fly.toml` sets `DB_PATH=/app/data/paidmcp.db` so SQLite persists on the mounted volume, and `TRUST_PROXY=1`. On Railway, set `TRUST_PROXY=1` in the service variables.

## License

MIT. See `LICENSE`.
