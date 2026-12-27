# paidmcp/template

A forkable template for paid MCP servers: give each tool a price, and AI agents pay per call in stablecoins over [x402](https://www.x402.org). No signup, no API keys and no billing system to run. Payments go straight to your wallet.

You write the tools in one file. The template serves them as a native Streamable HTTP MCP endpoint and handles the rest:

- an x402 payment check on every tool call, in USDC on Base or USDT0 on Plasma, and in USDC on Solana, Polygon or Arbitrum if you turn them on
- MCP revision 2026-07-28 and the older revisions on one endpoint, with no sessions to keep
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
npm create paidmcp@latest
```

It asks for a project name, chains, your first tool and its price, then sets up a server from this template's latest release, in test mode with a new receiving wallet. Start it with `npm run dev` in the new folder. For scripts and coding agents, [every question has an option](https://www.npmjs.com/package/create-paidmcp).

Or fork or clone this repository, and in it:

```bash
npm install
npm run setup
npm run dev
```

Default setup is `NETWORK_MODE=test` so you can start with Base Sepolia before switching to live mode.

## Commands

| Command                      | What it does                                                                     |
| ---------------------------- | -------------------------------------------------------------------------------- |
| `npm run setup`              | creates `.env`, generates `SEED_PHRASE` (never overwrites one)                   |
| `npm run wallet:create`      | prints a new receiver seed phrase                                                |
| `npm run wallet:info`        | shows receiver addresses and their balances                                      |
| `npm run calls:recent`       | shows recent paid/trial calls from SQLite                                        |
| `npm run earnings`           | shows revenue and paid calls for today, 7 days, 30 days and all time, per tool   |
| `npm run dashboard`          | the same numbers as a page on this machine, with a chart and the latest payments |
| `npm run listing`            | prints this server's entry for the PaidMCP directory, from your tools and prices |
| `npm run dev`                | starts the native MCP server at `/mcp`                                           |
| `npm run build && npm start` | runs compiled server                                                             |
| `npm test`                   | runs the payment-enforcement tests (no chain or network needed)                  |
| `npm run check`              | lint, typecheck, build and test                                                  |

## Earnings

```bash
npm run earnings
```

Reads the local call log (`DB_PATH`, `./paidmcp.db` by default) and prints revenue and settled calls for today, the last 7 and 30 days and all time, then a line per tool, the number of paying addresses, free trial calls, and paid calls whose tool failed (those are never settled, so the caller was not charged). With the Coinbase facilitator it also estimates this month's settlement fees. Nothing is sent anywhere.

### Dashboard

```bash
npm run dashboard
```

Opens the same log as a page at `http://localhost:4022` (`-- --port 5000` picks another port), for the last 7 days, the last 30 days or all time:

- what you earned, paid calls, paying wallets, and paid calls whose tool failed
- earnings per day (per week or month once the log covers more than three months)
- each tool's earnings, calls, current price and failures
- the 20 latest payments, with the payer and the transaction
- this month's Coinbase facilitator fees, with that facilitator

The page listens on `127.0.0.1`, so other machines cannot reach it. It has no script, loads nothing and only reads the log. The log does not record which chain a payment used, so the page does not show it.

It reads the log on the machine it runs on. For a deployed server, copy its database file to your machine and point `DB_PATH` at the copy:

```bash
DB_PATH=./live-copy.db NETWORK_MODE=live npm run dashboard
```

## List your server

When the server is live, one command writes its entry for the directory at [paidmcp.dev](https://paidmcp.dev), with every paid tool and price taken from `src/tools.ts`:

```bash
npm run listing -- --endpoint https://your-server.example.com \
  --name "Your Server" --tagline "What it does, in one line" \
  --author your-team --tags data,crypto
```

It prints the JSON entry, then anything the directory would reject (a missing field, a tagline that is too long, a price above the limit). Add the entry to `directory.json` in a fork of [paidmcp/directory](https://github.com/paidmcp/directory) and open a pull request; its CI connects to your endpoint and checks every listed tool. Once listed, the command also gives you a badge for your README that shows your lowest price per call.

The entry includes `payTo`, the wallet each chain pays, right after `chains`:

```json
"chains": ["base", "solana"],
"payTo": {
  "base": "0x9858EfFD232B4033E47d90003D41EC34EcaEda94",
  "solana": "HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk"
},
```

The addresses come from the same code that builds the server's payment requests, so they are the wallets your 402 responses name (EVM addresses in their checksummed form). Run the command with the same `SEED_PHRASE` and chain settings as the deployed server.

**paidmcp-client (from 0.9.0) refuses to pay a wallet that differs from your listing.** A changed listing is how a client tells a real wallet change from a server that was taken over. If you change `SEED_PHRASE` or move to another wallet, update the listing first: run `npm run listing` with the new settings, open a pull request that changes `payTo` in `directory.json`, and deploy the new wallet only once it is merged. If you switch before the listing changes, callers who use paidmcp-client cannot pay you.

The server also publishes the same wallets at `GET /.well-known/x402`, free and without a payment, for clients that check a server that is not listed yet:

```json
{
  "version": 1,
  "name": "paidmcp-template",
  "mcp": "https://your-server.example.com/mcp",
  "resources": ["https://your-server.example.com/mcp"],
  "accepts": [
    {
      "scheme": "exact",
      "network": "eip155:8453",
      "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      "payTo": "0x9858EfFD232B4033E47d90003D41EC34EcaEda94"
    }
  ]
}
```

There is one entry in `accepts` per enabled chain, with the same network (in CAIP-2 form), token and wallet as every payment request. `mcp` and `resources` name your endpoint when `PUBLIC_URL` is set; without it they are left out and `resources` is empty. Tool prices are not part of it: they are in `GET /mcp/tools`.

## Polygon and Arbitrum payments

Off by default. To also accept USDC on Polygon, on Arbitrum, or on both:

```
POLYGON_PAYMENTS="on"
ARBITRUM_PAYMENTS="on"
```

- They work in live mode only. The test facilitator has no test network for them, so in test mode the server leaves them out and says so at startup.
- Payments arrive at the same address as on Base, in Circle's own USDC on each chain.
- They go through the same facilitator as Base (`BASE_FACILITATOR_URL`, by default Coinbase's, which settles on both chains), also when `BASE_PAYMENTS` is `"off"`.
- `npm run wallet:info` shows the balance on each chain, and `npm run listing` adds `polygon` and `arbitrum` to your directory entry's chains.

Checked with a stand-in facilitator and with `paidmcp-client`, which accepts both payment requests. A payment settled on Polygon or Arbitrum has not been tested, because that needs real USDC. Make one small payment on each chain before you rely on it.

## Solana payments

Off by default. To also accept USDC on Solana (devnet in test mode, mainnet in live mode):

```bash
SOLANA_PAYMENTS="on"
```

- The receiving address is derived from `SEED_PHRASE` at `m/44'/501'/0'/0'`, the path Phantom, Solflare and Tether WDK use, so the same phrase opens the same account there. `npm run wallet:info` prints it with its USDC balance.
- **The address must have received USDC once before it can be paid.** A payment to an address with no USDC token account is refused. The server warns about this at startup; send any amount of USDC to the address to fix it.
- Payments go through the same facilitator as Base unless you set `SOLANA_FACILITATOR_URL`. The test default (x402.org) and the live default (Coinbase) both support Solana. The facilitator pays the network fee.
- `npm run listing` adds `solana` to your directory entry's chains.

Checked against the public test facilitator and Solana devnet: the payment request, the refusal of an invalid payment and the startup warning. A payment settled on Solana has not been tested yet, so make one test payment on devnet before you rely on it.

## Get found through the x402 Bazaar

The [x402 Bazaar](https://docs.x402.org/extensions/bazaar) is a discovery format: a server describes its paid tools inside each payment request, and a facilitator that keeps a catalog can list them once a client has paid. Coinbase's facilitator, the live default on Base, keeps one. It is off by default. To turn it on:

```bash
BAZAAR_DISCOVERY="on"
PUBLIC_URL="https://your-server.example.com"
```

Each payment request then names `PUBLIC_URL/mcp` as the resource and carries the tool's name, description and input schema. Things to know:

- The paying client has to send the discovery data back with its payment, which x402 clients do. Whether and when a tool appears is the facilitator's decision; a settled payment does not guarantee it.
- The data is checked in this template's tests with the extension's own validator. It has not been checked against Coinbase's live catalog.
- It makes each payment request, and each payment, larger by the size of the tool's input schema.

## Endpoints

- Native MCP endpoint: `POST /mcp`
- Compatibility listing endpoint: `GET /mcp/tools`
- Payment wallets per chain: `GET /.well-known/x402`
- Health check: `GET /health`

Tool authoring stays in `src/tools.ts`. The server automatically exposes those tools over MCP and enforces x402 for `tools/call`.

## MCP revisions

The endpoint answers two kinds of client, and the same payment check covers both:

- Clients on MCP revision 2026-07-28, where every request stands alone and there is no handshake.
- Clients on the 2025 revisions, which open with `initialize`. They are served without a session: no `Mcp-Session-Id` is issued, and one sent by a client is ignored.

The server keeps nothing between requests, so a restart or a deploy does not disconnect anyone. `GET /mcp` and `DELETE /mcp` answer 405, because there is no session stream to open or close. The answer to a tool call is sent in one piece when the tool has finished, so a tool cannot stream progress.

If your fork is older: `MAX_SESSIONS` and `SESSION_IDLE_MINUTES` are no longer read and can be removed from your environment.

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
- `src/payments.ts` - facilitator + x402 scheme wiring + Bazaar discovery data + the payment options per chain, which the 402s, `/.well-known/x402` and `npm run listing` share
- `src/solana.ts` - the Solana receiving address and its USDC balance

## Environment

See `.env.example` for all variables.

- `NETWORK_MODE=test|live` picks the defaults: Base Sepolia USDC with the x402.org facilitator in test mode; Base mainnet USDC with the Coinbase CDP facilitator, plus Plasma USDT0, in live mode.
- Leave `BASE_RPC_URL`, `USDC_ADDRESS` and `BASE_FACILITATOR_URL` empty to use those defaults.
- `BASE_PAYMENTS="off"` and `PLASMA_PAYMENTS="off"` stop accepting payments on those chains. At least one chain must stay on.
- The server's name and version, in the MCP handshake and `/.well-known/x402`, come from `package.json`.
- For the live Coinbase facilitator, set `CDP_API_KEY_ID` + `CDP_API_KEY_SECRET`.

## Deployment

- Fly.io config: `deploy/fly.toml`
- Railway config: `deploy/railway.json`
- Dockerfile: `deploy/Dockerfile`

`deploy/fly.toml` sets `DB_PATH=/app/data/paidmcp.db` so SQLite persists on the mounted volume, and `TRUST_PROXY=1`. On Railway, set `TRUST_PROXY=1` in the service variables.

## License

MIT. See `LICENSE`.
