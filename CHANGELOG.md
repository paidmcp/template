# Changelog

## 0.7.0 (2026-12-27)

- `npm run dashboard` shows the call log as a page on `127.0.0.1`: earned, paid calls, paying wallets and failed calls for 7 days, 30 days or all time, earnings per day, a table per tool, the latest payments and the Coinbase fee estimate. It uses the log the server already keeps, has no script and sends nothing anywhere.
- `PLASMA_PAYMENTS="off"` turns Plasma off in live mode, like `BASE_PAYMENTS` does for Base.
- The server's name and version in the MCP handshake and `/.well-known/x402` come from `package.json`, so a fork that renames its package no longer calls itself `paidmcp-template`.
- `npm run listing` asks for a real description when a tool still has a `TODO` one.
- The startup message names only the chains that are on. It used to name Base and Plasma always.

## 0.6.0 (2026-12-13)

- `npm run listing` adds `payTo` to the directory entry, right after `chains`: the wallet each enabled chain pays, by chain id. The addresses come from the same payment options as the server's 402 responses, so the two cannot drift apart.
- The server publishes `GET /.well-known/x402`: its name, the MCP endpoint when `PUBLIC_URL` is set, and one entry per enabled chain with the scheme, CAIP-2 network, token and wallet its payment requests use. It is free, needs no payment and can be cached for five minutes.
- The README explains `payTo`: paidmcp-client 0.9.0 and later refuse to pay a wallet that differs from the listing, so a seller who changes wallet updates the listing first.
- Tests check that `/.well-known/x402` and the directory entry name exactly the wallets in a real 402 challenge, on every chain, in test and live mode.
