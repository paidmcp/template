import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type DailyCalls, earningsReport } from "../src/earnings.js";
import {
  badgeMarkdown,
  draftListing,
  listingProblems,
  slugify,
} from "../src/listing.js";

const CDP = "https://api.cdp.coinbase.com/platform/v2/x402";
const now = new Date("2026-12-06T12:00:00Z");

const row = (over: Partial<DailyCalls>): DailyCalls => ({
  day: "2026-12-06",
  toolName: "echo",
  paidCalls: 0,
  revenueUsd: 0,
  trialCalls: 0,
  failedCalls: 0,
  ...over,
});

describe("the earnings report", () => {
  test("says so when nothing has been paid yet", () => {
    assert.deepEqual(earningsReport([], { now }), [
      "No paid calls settled yet.",
    ]);
    assert.deepEqual(earningsReport([row({ trialCalls: 3 })], { now }), [
      "No paid calls settled yet.",
      "Free trial calls so far: 3.",
    ]);
  });

  test("totals today, 7 days, 30 days and all time", () => {
    const lines = earningsReport(
      [
        row({ paidCalls: 2, revenueUsd: 0.02 }),
        row({ day: "2026-11-30", paidCalls: 10, revenueUsd: 0.1 }),
        row({ day: "2026-11-29", paidCalls: 100, revenueUsd: 1 }),
        row({ day: "2026-11-06", paidCalls: 1000, revenueUsd: 10 }),
      ],
      { now },
    );
    assert.match(
      lines[0],
      /^Today \(2026-12-06, UTC\)\s+\$0\.0200 {2}2 calls$/,
    );
    // Seven days including today reach back to 30 November.
    assert.match(lines[1], /^Last 7 days\s+\$0\.1200 {2}12 calls$/);
    assert.match(lines[2], /^Last 30 days\s+\$1\.12 {2}112 calls$/);
    assert.match(lines[3], /^All time\s+\$11\.12 {2}1,112 calls$/);
  });

  test("lists tools by revenue, with payers, trials and failed calls", () => {
    const lines = earningsReport(
      [
        row({ paidCalls: 1, revenueUsd: 0.001, trialCalls: 4 }),
        row({
          toolName: "report",
          paidCalls: 1,
          revenueUsd: 1,
          failedCalls: 2,
        }),
      ],
      { now, payers: 2 },
    );
    const tools = lines.filter((line) => line.startsWith("  "));
    assert.match(tools[0], /^ {2}report\s+\$1\.00 {2}1 call$/);
    assert.match(tools[1], /^ {2}echo\s+\$0\.0010 {2}1 call$/);
    assert.ok(lines.includes("Paying addresses: 2"));
    assert.ok(lines.includes("Free trial calls: 4"));
    assert.ok(
      lines.some((line) =>
        line.startsWith("Paid calls whose tool failed: 2 (not settled"),
      ),
    );
  });

  test("estimates Coinbase fees past the free settlements of the month", () => {
    const month = (paidCalls: number) =>
      earningsReport(
        [
          row({ paidCalls, revenueUsd: paidCalls * 0.01 }),
          // Last month's payments do not count toward this month's fees.
          row({ day: "2026-11-30", paidCalls: 5000, revenueUsd: 50 }),
        ],
        { now, baseFacilitatorUrl: CDP },
      ).find((line) => line.startsWith("Coinbase facilitator"));
    assert.match(
      month(400) ?? "",
      /this month \(2026-12\): 400 settled payments, inside the 1,000 free ones/,
    );
    assert.match(
      month(3500) ?? "",
      /3,500 settled payments, about \$2\.50 in fees for the 2,500 past the free 1,000/,
    );
  });

  test("says nothing about Coinbase fees with another facilitator", () => {
    const lines = earningsReport([row({ paidCalls: 1, revenueUsd: 1 })], {
      now,
      baseFacilitatorUrl: "https://x402.org/facilitator",
    });
    assert.ok(!lines.some((line) => line.includes("Coinbase")));
  });
});

const EVM_WALLET = "0x9858EfFD232B4033E47d90003D41EC34EcaEda94";

describe("the directory entry", () => {
  const tools = [
    { name: "echo", description: "Echoes input", priceUsdt: 0.001 },
    { name: "ping", description: "Free health check", priceUsdt: 0 },
  ];
  const input = {
    tools,
    chains: ["base", "plasma"],
    payTo: { base: EVM_WALLET, plasma: EVM_WALLET },
    freeTrialCalls: 0,
    today: "2026-12-06",
  };

  test("is built from the tools, with placeholders for what is missing", () => {
    const entry = draftListing({ ...input, fields: {} });
    // Only paid tools are listed.
    assert.deepEqual(entry.tools, [tools[0]]);
    assert.equal(entry.listingType, "live");
    assert.equal(entry.trialSupported, false);
    assert.deepEqual(entry.chains, ["base", "plasma"]);
    assert.deepEqual(entry.payTo, { base: EVM_WALLET, plasma: EVM_WALLET });
    // payTo comes right after chains, where the directory expects it.
    const keys = Object.keys(entry);
    assert.equal(keys[keys.indexOf("chains") + 1], "payTo");
    assert.equal(entry.addedAt, "2026-12-06");
    assert.deepEqual(listingProblems(entry), [
      "fill in: id, name, tagline, description, author, github, endpoint, tags",
    ]);
  });

  test("a complete entry has nothing left to fix", () => {
    const entry = draftListing({
      ...input,
      freeTrialCalls: 5,
      fields: {
        name: "My Server!",
        tagline: "Echo for agents",
        description: "Echoes input back.",
        author: "me",
        github: "https://github.com/me/server",
        endpoint: "https://server.example.com/mcp/",
        tags: ["developer-tools"],
      },
    });
    assert.equal(entry.id, "my-server");
    // The directory wants the base URL: clients add /mcp themselves.
    assert.equal(entry.endpoint, "https://server.example.com");
    assert.equal(entry.trialSupported, true);
    assert.deepEqual(listingProblems(entry), []);
  });

  test("names what the directory would reject", () => {
    const entry = draftListing({
      ...input,
      chains: [],
      tools: [{ name: "big", description: "x".repeat(201), priceUsdt: 11 }],
      fields: {
        id: "Not A Slug",
        name: "n".repeat(61),
        tagline: "t".repeat(121),
        description: "d",
        author: "me",
        github: "https://github.com/me/server",
        endpoint: "http://server.example.com",
        tags: ["Bad Tag"],
      },
    });
    assert.deepEqual(listingProblems(entry), [
      "name is 61 characters (max 60)",
      "tagline is 121 characters (max 120)",
      "id must be lowercase letters, digits and single hyphens, at most 48 characters",
      "endpoint must be the public https:// base URL",
      'tag "Bad Tag" must be a lowercase slug like developer-tools',
      "no payment chain is enabled on this server",
      "tool big: description is 201 characters (max 200)",
      "tool big: $11 per call (max $10)",
    ]);
    assert.deepEqual(
      listingProblems(
        draftListing({ ...input, tools: [tools[1]], fields: {} }),
      ).slice(1),
      ["no paid tool: set a priceUsdt above 0 in src/tools.ts"],
    );
  });

  test("asks for a description in place of a TODO", () => {
    const entry = draftListing({
      ...input,
      tools: [{ name: "new", description: "TODO: say what", priceUsdt: 1 }],
      fields: {},
    });
    assert.deepEqual(listingProblems(entry).slice(1), [
      "tool new: write its description in src/tools.ts",
    ]);
  });

  test("lists a wallet for every chain, and only for those chains", () => {
    const entry = draftListing({
      ...input,
      payTo: { base: EVM_WALLET, solana: "SoLAddress" },
      fields: {},
    });
    assert.deepEqual(entry.payTo, { base: EVM_WALLET });
    assert.deepEqual(listingProblems(entry).slice(1), [
      "no payTo wallet for plasma",
    ]);
  });

  test("makes ids and the badge", () => {
    assert.equal(slugify("  Crypto Prices (v2) "), "crypto-prices-v2");
    assert.equal(
      badgeMarkdown("my-server"),
      "[![Listed on PaidMCP](https://paidmcp.dev/badge/my-server.svg)](https://paidmcp.dev/mcp/my-server)",
    );
  });
});
