import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import Database from "better-sqlite3";
import { openCallLog } from "../src/call-log.js";
import {
  type Dashboard,
  type Period,
  periodStart,
  summarize,
} from "../src/dashboard.js";
import { axisTop, dashboardPage } from "../src/dashboard-page.js";
import { earningsReport } from "../src/earnings.js";
import {
  FakeFacilitator,
  McpClient,
  TestServer,
  fakePayment,
} from "./harness.js";

const root = resolve(import.meta.dirname, "..");
const CDP = "https://api.cdp.coinbase.com/platform/v2/x402";
const now = new Date("2026-12-27T12:00:00Z");
const ALICE = "0x1111111111111111111111111111111111111111";
const BOB = "0x2222222222222222222222222222222222222222";

type Call = {
  at: string;
  tool?: string;
  payer?: string | null;
  amount?: number | null;
  ok?: boolean;
  trial?: boolean;
};

let dir = "";
let files = 0;
before(() => {
  mkdirSync(join(root, "test", ".tmp"), { recursive: true });
  dir = mkdtempSync(join(root, "test", ".tmp", "dashboard-"));
});
after(() => rmSync(dir, { recursive: true, force: true }));

/** A call log with the same table src/log.ts creates. */
function writeLog(calls: Call[]): string {
  const path = join(dir, `${++files}.db`);
  const db = new Database(path);
  db.exec(`CREATE TABLE calls (
    id INTEGER PRIMARY KEY AUTOINCREMENT, tool_name TEXT NOT NULL,
    payer_address TEXT, amount_usdt REAL, tx_hash TEXT,
    timestamp INTEGER NOT NULL, success INTEGER NOT NULL,
    error_message TEXT, is_trial INTEGER NOT NULL DEFAULT 0)`);
  const insert = db.prepare(
    `INSERT INTO calls (tool_name, payer_address, amount_usdt, tx_hash, timestamp, success, is_trial)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  calls.forEach((call, i) =>
    insert.run(
      call.tool ?? "echo",
      call.payer === undefined ? ALICE : call.payer,
      call.amount === undefined ? 0.01 : call.amount,
      call.ok === false || call.trial ? null : `0xhash${i}`,
      Date.parse(call.at),
      call.ok === false ? 0 : 1,
      call.trial ? 1 : 0,
    ),
  );
  db.close();
  return path;
}

function read(path: string, period: Period, facilitator?: string): Dashboard {
  const log = openCallLog(path)!;
  const start = periodStart(period, now);
  try {
    return summarize({
      period,
      now,
      daily: log.daily(),
      wallets: log.wallets(start ? Date.parse(start) : 0),
      payments: log.latestPayments(20),
      tools: [{ name: "echo", priceUsdt: 0.02 }],
      baseFacilitatorUrl: facilitator,
    });
  } finally {
    log.close();
  }
}

const near = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

describe("the dashboard's numbers", () => {
  // The last call before each boundary and the first one after it.
  const calls: Call[] = [
    { at: "2026-11-27T23:59:59Z", amount: 100 },
    { at: "2026-11-28T00:00:00Z", amount: 10, tool: "old" },
    { at: "2026-12-20T23:59:59Z", amount: 1, payer: BOB },
    { at: "2026-12-21T00:00:00Z", amount: 0.1 },
    { at: "2026-12-27T08:00:00Z", amount: 0.01 },
    { at: "2026-12-27T09:00:00Z", ok: false, payer: null, amount: null },
    { at: "2026-12-27T10:00:00Z", trial: true, payer: "ip:1", amount: 0 },
    // A failed trial is neither a trial used nor a failed payment.
    { at: "2026-12-27T11:00:00Z", trial: true, ok: false, payer: "ip:1" },
  ];

  test("cover 7 days, 30 days and all time, including today", () => {
    const path = writeLog(calls);
    const week = read(path, "7");
    near(week.earnedUsd, 0.11);
    assert.equal(week.paidCalls, 2);
    assert.equal(week.failedCalls, 1);
    assert.equal(week.trialCalls, 1);
    assert.deepEqual(week.wallets, { paying: 1, returning: 1 });

    const month = read(path, "30");
    near(month.earnedUsd, 11.11);
    assert.equal(month.paidCalls, 4);
    assert.deepEqual(month.wallets, { paying: 2, returning: 1 });

    const all = read(path, "all");
    near(all.earnedUsd, 111.11);
    assert.equal(all.paidCalls, 5);
  });

  test("agree with npm run earnings", () => {
    const path = writeLog(calls);
    const log = openCallLog(path)!;
    const lines = earningsReport(log.daily(), {
      now,
      payers: log.wallets().paying,
    });
    log.close();
    assert.match(lines[1], /^Last 7 days\s+\$0\.1100 {2}2 calls$/);
    assert.match(lines[2], /^Last 30 days\s+\$11\.11 {2}4 calls$/);
    assert.match(lines[3], /^All time\s+\$111\.11 {2}5 calls$/);
    assert.ok(lines.includes("Paying addresses: 2"));
  });

  test("have a bar for every day, also the ones that earned nothing", () => {
    const { bars, barUnit, earnedUsd } = read(writeLog(calls), "7");
    assert.equal(barUnit, "day");
    assert.deepEqual(
      bars.map((bar) => bar.from),
      [21, 22, 23, 24, 25, 26, 27].map((day) => `2026-12-${day}`),
    );
    near(bars[0].earnedUsd, 0.1);
    assert.equal(bars[1].earnedUsd, 0);
    near(
      bars.reduce((sum, bar) => sum + bar.earnedUsd, 0),
      earnedUsd,
    );
  });

  test("sum long ranges per week, then per month, and lose nothing", () => {
    const weeks = read(
      writeLog([
        { at: "2026-07-01T00:00:00Z", amount: 1 }, // a Wednesday
        { at: "2026-07-05T23:59:59Z", amount: 2 }, // its Sunday
        { at: "2026-07-06T00:00:00Z", amount: 4 }, // the next Monday
        { at: "2026-12-27T00:00:00Z", amount: 8 },
      ]),
      "all",
    );
    assert.equal(weeks.barUnit, "week");
    assert.deepEqual(weeks.bars.slice(0, 2), [
      { from: "2026-07-01", to: "2026-07-05", earnedUsd: 3 },
      { from: "2026-07-06", to: "2026-07-12", earnedUsd: 4 },
    ]);
    assert.equal(weeks.bars.at(-1)?.to, "2026-12-27");
    assert.equal(
      weeks.bars.reduce((sum, bar) => sum + bar.earnedUsd, 0),
      15,
    );

    const months = read(
      writeLog([
        { at: "2024-01-31T00:00:00Z", amount: 1 },
        { at: "2026-12-01T00:00:00Z", amount: 2 },
      ]),
      "all",
    );
    assert.equal(months.barUnit, "month");
    assert.equal(months.bars.length, 36);
    assert.equal(months.bars[0].earnedUsd, 1);
    assert.equal(months.bars.at(-1)?.earnedUsd, 2);
  });

  test("list tools by earnings, with today's price and failed calls", () => {
    const { tools } = read(
      writeLog([
        { at: "2026-12-27T01:00:00Z", amount: 0.01 },
        { at: "2026-12-27T02:00:00Z", ok: false },
        { at: "2026-12-27T03:00:00Z", tool: "gone", amount: 1 },
        { at: "2026-12-27T04:00:00Z", tool: "broken", ok: false },
        { at: "2026-12-27T05:00:00Z", tool: "tried", trial: true, amount: 0 },
      ]),
      "30",
    );
    assert.deepEqual(tools, [
      {
        name: "gone",
        earnedUsd: 1,
        paidCalls: 1,
        failedCalls: 0,
        priceUsd: undefined,
      },
      {
        name: "echo",
        earnedUsd: 0.01,
        paidCalls: 1,
        failedCalls: 1,
        priceUsd: 0.02,
      },
      {
        name: "broken",
        earnedUsd: 0,
        paidCalls: 0,
        failedCalls: 1,
        priceUsd: undefined,
      },
    ]);
  });

  test("show the newest payments first, and only settled ones", () => {
    const { payments } = read(
      writeLog([
        ...Array.from({ length: 25 }, (_, i) => ({
          at: new Date(Date.parse("2026-12-01T00:00:00Z") + i).toISOString(),
        })),
        { at: "2026-12-26T00:00:00Z", ok: false },
        { at: "2026-12-26T00:00:01Z", trial: true },
      ]),
      "7",
    );
    assert.equal(payments.length, 20);
    assert.equal(payments[0].txHash, "0xhash24");
    assert.equal(payments[0].payer, ALICE);
  });

  test("estimate the Coinbase fee for the month, whatever the period", () => {
    const path = writeLog(
      Array.from({ length: 1500 }, () => ({ at: "2026-12-02T00:00:00Z" })),
    );
    for (const period of ["7", "30", "all"] as const) {
      const { fee } = read(path, period, CDP);
      assert.equal(fee?.settled, 1500);
      assert.equal(fee?.billed, 500);
      near(fee!.feeUsd, 0.5);
    }
    assert.equal(
      read(path, "7", "https://x402.org/facilitator").fee,
      undefined,
    );
  });
});

describe("the dashboard and a running server", () => {
  test("a paid, a failed and a trial call show up as such", async () => {
    const facilitator = new FakeFacilitator();
    await facilitator.start();
    const server = new TestServer(facilitator.url, { FREE_TRIAL_CALLS: "1" });
    try {
      await server.start();
      const client = new McpClient(server.url);
      await client.initialize();
      const pay = async (
        tool: string,
        args: Record<string, unknown>,
        nonce: string,
      ) => {
        const unpaid = await client.callTool(tool, args);
        await client.callTool(tool, args, {
          "payment-signature": fakePayment(
            unpaid.headers.get("payment-required")!,
            nonce,
          ),
        });
      };
      await client.callTool("echo", { message: "free" });
      await pay("echo", { message: "paid" }, "e1");
      await pay("fail", {}, "e2");

      const log = openCallLog(server.dbPath)!;
      const at = new Date();
      const data = summarize({
        period: "7",
        now: at,
        daily: log.daily(),
        wallets: log.wallets(),
        payments: log.latestPayments(20),
        tools: [],
      });
      log.close();
      near(data.earnedUsd, 0.001);
      assert.equal(data.paidCalls, 1);
      assert.equal(data.failedCalls, 1);
      assert.equal(data.trialCalls, 1);
      assert.deepEqual(data.wallets, { paying: 1, returning: 0 });
      assert.equal(data.payments.length, 1);
      assert.equal(data.payments[0].toolName, "echo");
      assert.equal(data.payments[0].payer, ALICE);
      assert.match(data.payments[0].txHash!, /^0x(ab){32}$/);
    } finally {
      await server.stop();
      await facilitator.stop();
    }
  });
});

describe("the dashboard page", () => {
  test("escapes what callers and tools can put in the log", () => {
    const evil = `<script>alert("1")</script>`;
    const html = dashboardPage(
      { name: evil, mode: "live" },
      read(
        writeLog([{ at: "2026-12-27T01:00:00Z", tool: evil, payer: evil }]),
        "7",
      ),
      "7",
    );
    assert.doesNotMatch(html, /<script/);
    assert.match(html, /&lt;script&gt;alert\(&quot;1&quot;\)&lt;\/script&gt;/);
  });

  test("says so when nothing was paid in the period, or ever", () => {
    const old = writeLog([{ at: "2026-10-01T00:00:00Z" }]);
    const page = (path: string, period: Period) =>
      dashboardPage({ name: "s", mode: "test" }, read(path, period), period);
    assert.match(page(old, "7"), /No paid calls settled in the last 7 days\./);
    assert.match(page(writeLog([]), "all"), /No paid calls settled yet\./);
    assert.match(
      dashboardPage({ name: "s", mode: "test" }, undefined, "30"),
      /No call log yet/,
    );
  });

  test("ends the scale on a round number above the highest bar", () => {
    for (const [max, top] of [
      [0, 1],
      [0.003, 0.005],
      [0.01, 0.01],
      [1, 1],
      [1.01, 2],
      [7, 10],
      [450, 500],
    ]) {
      near(axisTop(max), top);
    }
  });
});

describe("npm run dashboard", () => {
  let child: ChildProcess;
  let port = 0;
  let output = "";

  before(async () => {
    const path = writeLog([{ at: new Date().toISOString(), amount: 0.25 }]);
    child = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        join(root, "src", "scripts", "dashboard.ts"),
        "--port",
        "0",
      ],
      {
        cwd: root,
        env: {
          PATH: process.env.PATH ?? "",
          SEED_PHRASE: "test test test test test test test test test test junk",
          NETWORK_MODE: "test",
          DB_PATH: path,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    child.stdout?.on("data", (d) => (output += d));
    child.stderr?.on("data", (d) => (output += d));
    const deadline = Date.now() + 30_000;
    while (!port && Date.now() < deadline && child.exitCode === null) {
      port = Number(/http:\/\/localhost:(\d+)/.exec(output)?.[1] ?? 0);
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(port, `the dashboard did not start:\n${output}`);
  });
  after(() => child.kill());

  const get = (path: string, host = `localhost:${port}`, method = "GET") =>
    new Promise<{ status?: number; csp?: string; body: string }>(
      (resolve, reject) => {
        request(
          { host: "127.0.0.1", port, path, method, headers: { host } },
          (res) => {
            let body = "";
            res.on("data", (d) => (body += d));
            res.on("end", () =>
              resolve({
                status: res.statusCode,
                csp: String(res.headers["content-security-policy"]),
                body,
              }),
            );
          },
        )
          .on("error", reject)
          .end();
      },
    );

  test("serves the log, with nothing loaded from elsewhere", async () => {
    for (const path of ["/", "/?period=7", "/?period=all", "/?period=x"]) {
      const page = await get(path);
      assert.equal(page.status, 200);
      assert.match(page.body, /\$0\.2500/);
      assert.match(page.csp!, /default-src 'none'/);
      assert.doesNotMatch(page.body, /<script|https?:\/\//);
    }
    assert.equal((await get("/paidmcp.db")).status, 404);
    assert.equal((await get("/", undefined, "POST")).status, 405);
  });

  test("refuses a website that points its own domain at this machine", async () => {
    const page = await get("/", `evil.example:${port}`);
    assert.equal(page.status, 403);
    assert.doesNotMatch(page.body, /0\.25/);
  });

  test("listens on 127.0.0.1 only", async () => {
    const { networkInterfaces } = await import("node:os");
    const outside = Object.values(networkInterfaces())
      .flat()
      .find((address) => address?.family === "IPv4" && !address.internal);
    if (!outside) return;
    await assert.rejects(fetch(`http://${outside.address}:${port}/`));
  });
});
