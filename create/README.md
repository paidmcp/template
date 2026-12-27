# create-paidmcp

Create a paid MCP server: AI agents pay per tool call in stablecoins over [x402](https://www.x402.org), straight to your wallet.

```bash
npm create paidmcp@latest
```

It asks for a project name, the chains to accept, your first tool's name and price, and whether to create a receiving wallet. Then it:

1. downloads the latest release of [paidmcp/template](https://github.com/paidmcp/template) from GitHub into a new folder
2. fills in your tool, and an `.env` in test mode
3. installs the dependencies
4. creates the receiving wallet, unless you add your own seed phrase

Requires Node.js 22 or newer.

> [!IMPORTANT]
> The seed phrase of a new wallet is only in the project's `.env`. Back it up: whoever has it controls the wallet, and without it the money is lost.

The server starts on free test money. Nothing is set to live mode for you: the project's README explains how to switch. Polygon, Arbitrum and Plasma have no test money, so if you choose only those, Base stays on for testing.

## Without questions

For scripts and coding agents, pass the answers. npm needs `--` before the options:

```bash
npm create paidmcp@latest weather-tools -- --chains base,solana --tool get_forecast --price 0.01 --wallet new
```

| Option            | What it does                                                                  |
| ----------------- | ----------------------------------------------------------------------------- |
| `--chains <list>` | `base`, `solana`, `polygon`, `arbitrum`, `plasma`, comma-separated            |
| `--tool <name>`   | name of your first paid tool                                                  |
| `--price <usd>`   | price per call in dollars, like `0.01`                                        |
| `--wallet <kind>` | `new` creates a receiving wallet, `own` leaves the seed phrase for you to add |
| `--yes`           | uses a default for anything not passed, and asks nothing                      |
| `--no-install`    | does not install dependencies                                                 |
| `--ref <ref>`     | template tag or branch, instead of the latest release                         |

There is no option for a seed phrase, because a command line ends up in your shell history. Put your own in `.env`.

## What it does on your machine

It connects to github.com for the template and to npm for the dependencies. It sends nothing about you or your project. It only writes in the new folder, and stops if that folder already has files in it.

## License

MIT
