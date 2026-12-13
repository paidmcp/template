# Changelog

## 0.6.0 (2026-12-13)

- `npm run listing` adds `payTo` to the directory entry, right after `chains`: the wallet each enabled chain pays, by chain id. The addresses come from the same payment options as the server's 402 responses, so the two cannot drift apart.
- The server publishes `GET /.well-known/x402`: its name, the MCP endpoint when `PUBLIC_URL` is set, and one entry per enabled chain with the scheme, CAIP-2 network, token and wallet its payment requests use. It is free, needs no payment and can be cached for five minutes.
- The README explains `payTo`: paidmcp-client 0.9.0 and later refuse to pay a wallet that differs from the listing, so a seller who changes wallet updates the listing first.
- Tests check that `/.well-known/x402` and the directory entry name exactly the wallets in a real 402 challenge, on every chain, in test and live mode.
