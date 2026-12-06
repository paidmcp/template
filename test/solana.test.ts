import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import Database from "better-sqlite3";
import { base58, solanaAddress, solanaUsdcBalance } from "../src/solana.js";
import {
  FEE_PAYER,
  FakeFacilitator,
  McpClient,
  SOLANA_DEVNET,
  TestServer,
  fakePayment,
  toolRan,
} from "./harness.js";

// The well-known test phrase and its Solana account in Phantom and Solflare.
const SEED =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const SOL_ADDRESS = "HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk";
const DEVNET_USDC = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";

/** A Solana RPC that answers getTokenAccountsByOwner with `accounts`. */
async function fakeRpc(accounts: unknown[]) {
  const asked: { params: unknown[] }[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      asked.push(JSON.parse(body));
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({ jsonrpc: "2.0", id: 1, result: { value: accounts } }),
      );
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    asked,
    stop: () => new Promise((done) => server.close(done)),
  };
}

const tokenAccount = (amount: string) => ({
  account: {
    data: { parsed: { info: { tokenAmount: { uiAmountString: amount } } } },
  },
});

describe("the Solana receiving address", () => {
  test("is the one Phantom and Solflare show for the same seed phrase", () => {
    assert.equal(solanaAddress(SEED), SOL_ADDRESS);
  });

  test("base58 keeps leading zero bytes", () => {
    assert.equal(base58(new Uint8Array([0, 0, 1])), "112");
    assert.equal(base58(new Uint8Array(32)), "1".repeat(32));
  });

  test("its USDC balance is read, or null without a token account", async () => {
    const funded = await fakeRpc([tokenAccount("12.5")]);
    const empty = await fakeRpc([]);
    try {
      assert.equal(
        await solanaUsdcBalance(funded.url, SOL_ADDRESS, DEVNET_USDC),
        "12.5",
      );
      assert.deepEqual(funded.asked[0].params.slice(0, 2), [
        SOL_ADDRESS,
        { mint: DEVNET_USDC },
      ]);
      assert.equal(
        await solanaUsdcBalance(empty.url, SOL_ADDRESS, DEVNET_USDC),
        null,
      );
    } finally {
      await funded.stop();
      await empty.stop();
    }
  });
});

describe("Solana payments (SOLANA_PAYMENTS=on)", () => {
  const facilitator = new FakeFacilitator();
  let rpc: Awaited<ReturnType<typeof fakeRpc>>;
  let server: TestServer;
  let client: McpClient;

  before(async () => {
    await facilitator.start();
    rpc = await fakeRpc([]);
    server = new TestServer(facilitator.url, {
      FREE_TRIAL_CALLS: "0",
      SEED_PHRASE: SEED,
      SOLANA_PAYMENTS: "on",
      SOLANA_FACILITATOR_URL: facilitator.url,
      SOLANA_RPC_URL: rpc.url,
    });
    await server.start();
    client = new McpClient(server.url);
    await client.initialize();
  });
  after(async () => {
    await server.stop();
    await rpc.stop();
    await facilitator.stop();
  });

  const accepts = (res: { headers: Headers }) =>
    JSON.parse(
      Buffer.from(res.headers.get("payment-required")!, "base64").toString(),
    ).accepts as {
      network: string;
      asset: string;
      payTo: string;
      amount: string;
      extra?: { feePayer?: string };
    }[];

  test("a payment request offers USDC on Solana next to Base", async () => {
    const res = await client.callTool("echo", { message: "hi" });
    assert.equal(res.status, 402);
    const options = accepts(res);
    assert.deepEqual(
      options.map((option) => option.network),
      ["eip155:84532", SOLANA_DEVNET],
    );
    const solana = options[1];
    assert.equal(solana.asset, DEVNET_USDC);
    assert.equal(solana.payTo, SOL_ADDRESS);
    assert.equal(solana.amount, "1000");
    assert.equal(solana.extra?.feePayer, FEE_PAYER);
  });

  test("a call paid on Solana runs, settles once and is logged", async () => {
    const unpaid = await client.callTool("echo", { message: "sol" });
    const before = facilitator.settleCalls;
    const res = await client.callTool(
      "echo",
      { message: "sol" },
      {
        "payment-signature": fakePayment(
          unpaid.headers.get("payment-required")!,
          "e1",
          SOLANA_DEVNET,
        ),
      },
    );
    assert.equal(res.status, 200);
    assert.equal(toolRan(res), true);
    assert.equal(facilitator.settleCalls, before + 1);
    const db = new Database(server.dbPath, { readonly: true });
    try {
      assert.deepEqual(
        db
          .prepare(
            "SELECT tool_name, amount_usdt FROM calls WHERE tx_hash IS NOT NULL",
          )
          .all(),
        [{ tool_name: "echo", amount_usdt: 0.001 }],
      );
    } finally {
      db.close();
    }
  });

  test("the server warns at startup when the address has no USDC token account", () => {
    assert.match(
      server.output,
      new RegExp(`Receiver \\(Solana\\): ${SOL_ADDRESS}`),
    );
    assert.match(server.output, /has no USDC token account yet/);
  });
});

describe("Solana payments are off by default", () => {
  test("a payment request offers no Solana option", async () => {
    const facilitator = new FakeFacilitator();
    await facilitator.start();
    const server = new TestServer(facilitator.url, { FREE_TRIAL_CALLS: "0" });
    await server.start();
    try {
      const client = new McpClient(server.url);
      await client.initialize();
      const res = await client.callTool("echo", { message: "hi" });
      const required = JSON.parse(
        Buffer.from(res.headers.get("payment-required")!, "base64").toString(),
      );
      assert.deepEqual(
        required.accepts.map((option: { network: string }) => option.network),
        ["eip155:84532"],
      );
      assert.doesNotMatch(server.output, /Solana/);
    } finally {
      await server.stop();
      await facilitator.stop();
    }
  });
});
