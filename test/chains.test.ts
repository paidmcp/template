import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import {
  FakeFacilitator,
  LIVE_EVM_NETWORKS,
  McpClient,
  TestServer,
  fakePayment,
  toolRan,
} from "./harness.js";

type Option = {
  network: string;
  asset: string;
  payTo: string;
  amount: string;
  extra?: { name?: string; version?: string };
};

const accepts = (res: { headers: Headers }) =>
  JSON.parse(
    Buffer.from(res.headers.get("payment-required")!, "base64").toString(),
  ).accepts as Option[];

describe("Polygon and Arbitrum payments in live mode", () => {
  const facilitator = new FakeFacilitator();
  let server: TestServer;
  let client: McpClient;

  before(async () => {
    await facilitator.start();
    server = new TestServer(facilitator.url, {
      NETWORK_MODE: "live",
      PLASMA_FACILITATOR_URL: facilitator.url,
      POLYGON_PAYMENTS: "on",
      ARBITRUM_PAYMENTS: "on",
    });
    await server.start();
    client = new McpClient(server.url);
    await client.initialize();
  });
  after(async () => {
    await server.stop();
    await facilitator.stop();
  });

  test("a payment request offers USDC on both, at the same address as Base", async () => {
    const res = await client.callTool("echo", { message: "hi" });
    assert.equal(res.status, 402);
    const options = accepts(res);
    assert.deepEqual(
      options.map((option) => option.network),
      LIVE_EVM_NETWORKS,
    );
    const [base, polygon, arbitrum] = options;
    assert.equal(polygon.asset, "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359");
    assert.equal(arbitrum.asset, "0xaf88d065e77c8cC2239327C5EDb3A432268e5831");
    for (const option of [polygon, arbitrum]) {
      assert.equal(option.payTo, base.payTo);
      assert.equal(option.amount, "1000");
      assert.equal(option.extra?.name, "USD Coin");
      assert.equal(option.extra?.version, "2");
    }
    assert.match(
      server.output,
      /Receiver \(Base \+ Polygon \+ Arbitrum \+ Plasma\)/,
    );
  });

  for (const network of ["eip155:137", "eip155:42161"]) {
    test(`a call paid on ${network} runs and settles once`, async () => {
      const unpaid = await client.callTool("echo", { message: network });
      const before = facilitator.settleCalls;
      const res = await client.callTool(
        "echo",
        { message: network },
        {
          "payment-signature": fakePayment(
            unpaid.headers.get("payment-required")!,
            network === "eip155:137" ? "c1" : "c2",
            network,
          ),
        },
      );
      assert.equal(res.status, 200);
      assert.equal(toolRan(res), true);
      assert.equal(facilitator.settleCalls, before + 1);
    });
  }
});

describe("Polygon and Arbitrum payments in test mode", () => {
  test("are left out, and the server says so", async () => {
    const facilitator = new FakeFacilitator();
    await facilitator.start();
    const server = new TestServer(facilitator.url, {
      POLYGON_PAYMENTS: "on",
      ARBITRUM_PAYMENTS: "on",
    });
    await server.start();
    try {
      const client = new McpClient(server.url);
      await client.initialize();
      const res = await client.callTool("echo", { message: "hi" });
      assert.deepEqual(
        accepts(res).map((option) => option.network),
        ["eip155:84532"],
      );
      assert.match(
        server.output,
        /Polygon and Arbitrum payments are used in live mode only/,
      );
    } finally {
      await server.stop();
      await facilitator.stop();
    }
  });
});

describe("PLASMA_PAYMENTS=off", () => {
  test("leaves Plasma out of payment requests, also with a facilitator set", async () => {
    const facilitator = new FakeFacilitator();
    await facilitator.start();
    const server = new TestServer(facilitator.url, {
      NETWORK_MODE: "live",
      PLASMA_PAYMENTS: "off",
      PLASMA_FACILITATOR_URL: facilitator.url,
    });
    try {
      await server.start();
      const client = new McpClient(server.url);
      await client.initialize();
      const res = await client.callTool("echo", { message: "hi" });
      assert.equal(res.status, 402);
      assert.deepEqual(
        accepts(res).map((option) => option.network),
        ["eip155:8453"],
      );
      assert.match(server.output, /Receiver \(Base\): 0x/);
    } finally {
      await server.stop();
      await facilitator.stop();
    }
  });
});
