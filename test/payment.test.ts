import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { validateDiscoveryExtension } from "@x402/extensions/bazaar";
import Database from "better-sqlite3";
import {
  ERAS,
  FakeFacilitator,
  McpClient,
  TestServer,
  fakePayment,
  toolRan,
} from "./harness.js";

const facilitator = new FakeFacilitator();
before(() => facilitator.start());
after(() => facilitator.stop());

// Every check runs twice: once as a client on the 2025 revisions and once
// as a client on revision 2026-07-28.
for (const era of ERAS) {
  describe(`payment is required (no free trial), ${era} client`, () => {
    let server: TestServer;
    let client: McpClient;

    before(async () => {
      server = new TestServer(facilitator.url, { FREE_TRIAL_CALLS: "0" });
      await server.start();
      client = new McpClient(server.url, era);
      await client.initialize();
    });
    after(() => server.stop());

    test("an unpaid call gets 402 and the tool does not run", async () => {
      const res = await client.callTool("echo", { message: "hi" });
      assert.equal(res.status, 402);
      assert.ok(res.headers.get("payment-required"));
      assert.equal(toolRan(res), false);
    });

    test("a batch request is rejected instead of skipping payment", async () => {
      const res = await client.post([
        client.callMessage("echo", { message: "batch" }),
      ]);
      assert.equal(res.status, 400);
      assert.doesNotMatch(res.text, /"echoed"/);
    });

    test("a non-JSON content type is rejected instead of skipping payment", async () => {
      const res = await client.post(
        client.callMessage("echo", { message: "ct" }),
        {},
        "text/plain; x=application/json",
      );
      assert.equal(res.status, 415);
      assert.doesNotMatch(res.text, /"echoed"/);
    });

    test("a session id from before an upgrade does not skip payment", async () => {
      // The server keeps no sessions. A client that still sends an id it got
      // from an older version is served like any other.
      const res = await client.callTool(
        "echo",
        { message: "hi" },
        { "mcp-session-id": "from-an-older-version" },
      );
      assert.equal(res.status, 402);
      assert.equal(toolRan(res), false);
    });

    test("a paid call runs the tool and settles once", async () => {
      const unpaid = await client.callTool("echo", { message: "paid" });
      const before = facilitator.settleCalls;
      const res = await client.callTool(
        "echo",
        { message: "paid" },
        {
          "payment-signature": fakePayment(
            unpaid.headers.get("payment-required")!,
            "a1",
          ),
        },
      );
      assert.equal(res.status, 200);
      assert.equal(toolRan(res), true);
      assert.equal(facilitator.settleCalls, before + 1);
    });

    test("a paid call whose tool fails is not settled", async () => {
      const unpaid = await client.callTool("fail", {});
      assert.equal(unpaid.status, 402);
      const before = facilitator.settleCalls;
      const res = await client.callTool(
        "fail",
        {},
        {
          "payment-signature": fakePayment(
            unpaid.headers.get("payment-required")!,
            "a2",
          ),
        },
      );
      assert.equal(res.body?.result?.isError, true);
      assert.match(res.text, /upstream unavailable/);
      assert.equal(facilitator.settleCalls, before);
    });

    test("one payment cannot run two calls at the same time", async () => {
      const unpaid = await client.callTool("slow", { message: "x" });
      const payment = fakePayment(
        unpaid.headers.get("payment-required")!,
        "a3",
      );
      const [first, second] = await Promise.all([
        client.callTool(
          "slow",
          { message: "x" },
          { "payment-signature": payment },
        ),
        client.callTool(
          "slow",
          { message: "x" },
          { "payment-signature": payment },
        ),
      ]);
      const statuses = [first.status, second.status].sort();
      assert.deepEqual(statuses, [200, 409]);
    });
  });

  describe(`free trial, ${era} client`, () => {
    let server: TestServer;
    let client: McpClient;

    before(async () => {
      server = new TestServer(facilitator.url, { FREE_TRIAL_CALLS: "2" });
      await server.start();
      client = new McpClient(server.url, era);
      await client.initialize();
    });
    after(() => server.stop());

    test("invalid input and failed tools do not use up trial calls", async () => {
      const invalid = await client.callTool("echo", { message: 42 });
      assert.equal(invalid.body?.result?.isError, true);
      const failed = await client.callTool("fail", {});
      assert.equal(failed.body?.result?.isError, true);
    });

    test("the trial allows exactly FREE_TRIAL_CALLS calls", async () => {
      const first = await client.callTool("echo", { message: "1" });
      assert.equal(toolRan(first), true);
      assert.equal(first.headers.get("x-paidmcp-trial-remaining"), "1");
      const second = await client.callTool("echo", { message: "2" });
      assert.equal(toolRan(second), true);
      assert.equal(second.headers.get("x-paidmcp-trial-remaining"), "0");
      const third = await client.callTool("echo", { message: "3" });
      assert.equal(third.status, 402);
    });

    test("client-chosen identity headers do not reset the trial", async () => {
      for (const header of [
        "x402-payer",
        "x-payment-payer",
        "x-paidmcp-trial",
      ]) {
        const res = await client.callTool(
          "echo",
          { message: "spoof" },
          { [header]: `spoofed-${Math.random()}` },
        );
        assert.equal(res.status, 402, `${header} reset the trial`);
      }
    });

    test("X-Forwarded-For is ignored unless TRUST_PROXY is set", async () => {
      const res = await client.callTool(
        "echo",
        { message: "xff" },
        { "x-forwarded-for": "203.0.113.7" },
      );
      assert.equal(res.status, 402);
    });
  });
}

describe("a server without sessions", () => {
  let server: TestServer;

  before(async () => {
    server = new TestServer(facilitator.url, { FREE_TRIAL_CALLS: "0" });
    await server.start();
  });
  after(() => server.stop());

  test("opening or closing a session stream gets 405", async () => {
    for (const method of ["GET", "DELETE"]) {
      const res = await fetch(`${server.url}/mcp`, {
        method,
        headers: { accept: "text/event-stream" },
      });
      assert.equal(res.status, 405, method);
    }
  });

  test("headers that disagree with the body do not skip payment", async () => {
    // Revision 2026-07-28 repeats the method and the tool name in headers.
    // What is charged and what runs both follow the body.
    const client = new McpClient(server.url, "modern");
    const disagreeing: Record<string, string>[] = [
      { "mcp-name": "slow" },
      { "mcp-method": "tools/list" },
      { "mcp-method": "server/discover", "mcp-name": "" },
    ];
    for (const headers of disagreeing) {
      const res = await client.callTool("echo", { message: "hi" }, headers);
      assert.equal(res.status, 402, JSON.stringify(headers));
      assert.equal(toolRan(res), false);
    }
  });

  test("a paid call whose headers name another tool is refused and not settled", async () => {
    const client = new McpClient(server.url, "modern");
    const unpaid = await client.callTool("echo", { message: "hi" });
    const before = facilitator.settleCalls;
    const res = await client.callTool(
      "echo",
      { message: "hi" },
      {
        "mcp-name": "slow",
        "payment-signature": fakePayment(
          unpaid.headers.get("payment-required")!,
          "b1",
        ),
      },
    );
    assert.equal(res.status, 400);
    assert.equal(toolRan(res), false);
    assert.equal(facilitator.settleCalls, before);
  });
});

describe("Bazaar discovery data (BAZAAR_DISCOVERY=on)", () => {
  let server: TestServer;
  let client: McpClient;

  before(async () => {
    server = new TestServer(facilitator.url, {
      FREE_TRIAL_CALLS: "0",
      BAZAAR_DISCOVERY: "on",
      PUBLIC_URL: "https://tools.example.com/",
    });
    await server.start();
    client = new McpClient(server.url);
    await client.initialize();
  });
  after(() => server.stop());

  const challenge = (res: { headers: Headers }) =>
    JSON.parse(
      Buffer.from(res.headers.get("payment-required")!, "base64").toString(),
    );

  test("a payment request names the MCP endpoint and describes the tool", async () => {
    const res = await client.callTool("echo", { message: "hi" });
    assert.equal(res.status, 402);
    const required = challenge(res);
    assert.equal(required.resource.url, "https://tools.example.com/mcp");
    const bazaar = required.extensions.bazaar;
    assert.deepEqual(validateDiscoveryExtension(bazaar), { valid: true });
    assert.equal(bazaar.info.input.type, "mcp");
    assert.equal(bazaar.info.input.toolName, "echo");
    assert.equal(bazaar.info.input.transport, "streamable-http");
    assert.deepEqual(bazaar.info.input.inputSchema.required, ["message"]);
  });

  test("a paid call still settles and is logged under its tool", async () => {
    const unpaid = await client.callTool("slow", { message: "paid" });
    const before = facilitator.settleCalls;
    const res = await client.callTool(
      "slow",
      { message: "paid" },
      {
        "payment-signature": fakePayment(
          unpaid.headers.get("payment-required")!,
          "d1",
        ),
      },
    );
    assert.equal(toolRan(res), true);
    assert.equal(facilitator.settleCalls, before + 1);
    const db = new Database(server.dbPath, { readonly: true });
    try {
      const paid = db
        .prepare("SELECT tool_name FROM calls WHERE tx_hash IS NOT NULL")
        .all();
      assert.deepEqual(paid, [{ tool_name: "slow" }]);
    } finally {
      db.close();
    }
  });
});

describe("Bazaar discovery data is off by default", () => {
  test("a payment request carries no discovery data", async () => {
    const server = new TestServer(facilitator.url, { FREE_TRIAL_CALLS: "0" });
    await server.start();
    try {
      const client = new McpClient(server.url);
      await client.initialize();
      const res = await client.callTool("echo", { message: "hi" });
      const required = JSON.parse(
        Buffer.from(res.headers.get("payment-required")!, "base64").toString(),
      );
      assert.equal(required.extensions?.bazaar, undefined);
      assert.equal(required.resource.url, `${server.url}/mcp`);
    } finally {
      await server.stop();
    }
  });

  test("turning it on without PUBLIC_URL stops the server at startup", async () => {
    const server = new TestServer(facilitator.url, { BAZAAR_DISCOVERY: "on" });
    await assert.rejects(server.start(), /PUBLIC_URL must be set/);
    await server.stop();
  });
});
