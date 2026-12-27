import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, test } from "node:test";
import {
  FakeFacilitator,
  LIVE_EVM_NETWORKS,
  McpClient,
  SOLANA_DEVNET,
  SOLANA_MAINNET,
  TestServer,
  runListing,
} from "./harness.js";

// The well-known test phrase, and its EVM and Solana addresses in common
// wallets. The EVM one is EIP-55 checksummed, as the directory wants it.
const SEED =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const EVM_ADDRESS = "0x9858EfFD232B4033E47d90003D41EC34EcaEda94";
const SOL_ADDRESS = "HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk";

const { name: packageName } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { name: string };

type Option = { scheme: string; network: string; asset: string; payTo: string };

/** What a client compares: scheme, network, asset and wallet. */
const pairs = (options: Option[]) =>
  options.map(({ scheme, network, asset, payTo }) => ({
    scheme,
    network,
    asset,
    payTo,
  }));

const challenge = (res: { headers: Headers }) =>
  JSON.parse(
    Buffer.from(res.headers.get("payment-required")!, "base64").toString(),
  ).accepts as Option[];

/** Every chain the mode can use, all through the fake facilitator. */
function allChains(facilitatorUrl: string, mode: "test" | "live") {
  return {
    NETWORK_MODE: mode,
    SEED_PHRASE: SEED,
    PLASMA_FACILITATOR_URL: facilitatorUrl,
    SOLANA_PAYMENTS: "on",
    SOLANA_FACILITATOR_URL: facilitatorUrl,
    // Nothing listens here: the startup token account check just warns.
    SOLANA_RPC_URL: "http://127.0.0.1:9",
    POLYGON_PAYMENTS: "on",
    ARBITRUM_PAYMENTS: "on",
  };
}

const facilitator = new FakeFacilitator();
before(() => facilitator.start());
after(() => facilitator.stop());

const cases = [
  {
    mode: "test" as const,
    networks: ["eip155:84532", "eip155:9745", SOLANA_DEVNET],
    chains: ["base", "plasma", "solana"],
  },
  {
    mode: "live" as const,
    networks: [...LIVE_EVM_NETWORKS, SOLANA_MAINNET],
    chains: ["base", "polygon", "arbitrum", "plasma", "solana"],
  },
];

for (const { mode, networks, chains } of cases) {
  describe(`the seller's wallets, every chain on, ${mode} mode`, () => {
    let server: TestServer;
    let client: McpClient;

    before(async () => {
      server = new TestServer(
        facilitator.url,
        allChains(facilitator.url, mode),
      );
      await server.start();
      client = new McpClient(server.url);
      await client.initialize();
    });
    after(() => server.stop());

    test("/.well-known/x402 is public, cacheable and needs no payment", async () => {
      const res = await fetch(`${server.url}/.well-known/x402`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get("content-type") ?? "", /application\/json/);
      assert.equal(res.headers.get("cache-control"), "public, max-age=300");
      assert.equal(res.headers.get("access-control-allow-origin"), "*");
      assert.equal(res.headers.get("payment-required"), null);
      const doc = await res.json();
      assert.equal(doc.version, 1);
      assert.equal(doc.name, packageName);
      // No PUBLIC_URL, so no URLs.
      assert.equal(doc.mcp, undefined);
      assert.deepEqual(doc.resources, []);
    });

    test("/.well-known/x402 names exactly the wallets a 402 asks to be paid at", async () => {
      const doc = await (await fetch(`${server.url}/.well-known/x402`)).json();
      assert.deepEqual(
        doc.accepts.map((option: Option) => option.network),
        networks,
      );
      for (const tool of ["echo", "fail"]) {
        const res = await client.callTool(
          tool,
          tool === "echo" ? { message: "hi" } : {},
        );
        assert.equal(res.status, 402);
        assert.deepEqual(pairs(doc.accepts), pairs(challenge(res)));
      }
      for (const option of doc.accepts as Option[]) {
        assert.equal(
          option.payTo,
          option.network.startsWith("solana:") ? SOL_ADDRESS : EVM_ADDRESS,
        );
      }
    });

    test("npm run listing lists the same wallet per chain as the 402", async () => {
      const entry = await runListing(allChains(facilitator.url, mode));
      const res = await client.callTool("echo", { message: "hi" });
      const accepts = challenge(res);
      assert.deepEqual(entry.chains, chains);
      assert.deepEqual(
        Object.entries(entry.payTo),
        chains.map((chain, i) => [chain, accepts[i].payTo]),
      );
      assert.equal(entry.payTo.base, EVM_ADDRESS);
      assert.equal(entry.payTo.solana, SOL_ADDRESS);
      const keys = Object.keys(entry);
      assert.equal(keys[keys.indexOf("chains") + 1], "payTo");
    });
  });
}

describe("/.well-known/x402 with PUBLIC_URL set", () => {
  test("names the MCP endpoint", async () => {
    const server = new TestServer(facilitator.url, {
      PUBLIC_URL: "https://server.example.com/",
    });
    await server.start();
    try {
      const doc = await (await fetch(`${server.url}/.well-known/x402`)).json();
      assert.equal(doc.mcp, "https://server.example.com/mcp");
      assert.deepEqual(doc.resources, ["https://server.example.com/mcp"]);
      assert.deepEqual(
        doc.accepts.map((option: Option) => option.network),
        ["eip155:84532"],
      );
    } finally {
      await server.stop();
    }
  });
});
