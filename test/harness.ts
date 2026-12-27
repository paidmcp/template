import { spawn, type ChildProcess } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { generateMnemonic } from "bip39";

const root = resolve(import.meta.dirname, "..");

/** Base, Polygon, Arbitrum and Plasma mainnet. */
export const LIVE_EVM_NETWORKS = [
  "eip155:8453",
  "eip155:137",
  "eip155:42161",
  "eip155:9745",
];
export const SOLANA_DEVNET = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";
export const SOLANA_MAINNET = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
/** The address the fake facilitator says it pays Solana network fees from. */
export const FEE_PAYER = "2wmVCSfPxGPjrnMMn7rchp4uaeoTqN39mXFC2zhPdri9";

/**
 * Minimal x402 facilitator: advertises "exact" on every chain the template
 * can use, accepts every
 * payment on /verify, and counts /settle calls. Nothing touches a chain.
 */
export class FakeFacilitator {
  settleCalls = 0;
  private server: Server;
  url = "";

  constructor() {
    this.server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        res.setHeader("content-type", "application/json");
        const payer = "0x1111111111111111111111111111111111111111";
        if (req.url?.startsWith("/supported")) {
          res.end(
            JSON.stringify({
              kinds: [
                { x402Version: 2, scheme: "exact", network: "eip155:84532" },
                ...LIVE_EVM_NETWORKS.map((network) => ({
                  x402Version: 2,
                  scheme: "exact",
                  network,
                })),
                ...[SOLANA_DEVNET, SOLANA_MAINNET].map((network) => ({
                  x402Version: 2,
                  scheme: "exact",
                  network,
                  extra: { feePayer: FEE_PAYER },
                })),
              ],
              extensions: [],
              signers: {},
            }),
          );
        } else if (req.url?.startsWith("/verify")) {
          res.end(JSON.stringify({ isValid: true, payer }));
        } else if (req.url?.startsWith("/settle")) {
          this.settleCalls += 1;
          res.end(
            JSON.stringify({
              success: true,
              transaction: `0x${"ab".repeat(32)}`,
              network: "eip155:84532",
              payer,
            }),
          );
        } else {
          res.statusCode = 404;
          res.end("{}");
        }
      });
    });
  }

  async start(): Promise<void> {
    await new Promise<void>((r) => this.server.listen(0, "127.0.0.1", r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((r) => this.server.close(() => r()));
  }
}

/** Runs src/server.ts with the test tools from test/fixtures/tools.ts. */
export class TestServer {
  url = "";
  private child?: ChildProcess;
  private dir = "";

  constructor(
    private facilitatorUrl: string,
    private env: Record<string, string> = {},
  ) {}

  async start(): Promise<void> {
    mkdirSync(join(root, "test", ".tmp"), { recursive: true });
    this.dir = mkdtempSync(join(root, "test", ".tmp", "run-"));
    cpSync(join(root, "src"), join(this.dir, "src"), { recursive: true });
    cpSync(
      join(root, "test", "fixtures", "tools.ts"),
      join(this.dir, "src", "tools.ts"),
    );
    cpSync(join(root, "package.json"), join(this.dir, "package.json"));
    this.child = spawn(
      process.execPath,
      ["--import", "tsx", join(this.dir, "src", "server.ts")],
      {
        cwd: this.dir,
        env: {
          PATH: process.env.PATH ?? "",
          SEED_PHRASE: generateMnemonic(128),
          NETWORK_MODE: "test",
          BASE_FACILITATOR_URL: this.facilitatorUrl,
          FREE_TRIAL_CALLS: "0",
          // Let the system pick a free port; the server prints the one it got.
          PORT: "0",
          DB_PATH: join(this.dir, "test.db"),
          ...this.env,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    this.child.stdout?.on("data", (d) => (this.output += d));
    this.child.stderr?.on("data", (d) => (this.output += d));
    // "close" fires once the process has exited and its output is all read.
    const closed = new Promise<void>((r) =>
      this.child?.once("close", () => r()),
    );
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      if (this.child.exitCode !== null) {
        await closed;
        throw new Error(`server exited early:\n${this.output}`);
      }
      const port = /running on http:\/\/localhost:(\d+)/.exec(this.output)?.[1];
      if (!port) {
        await new Promise((r) => setTimeout(r, 200));
        continue;
      }
      this.url = `http://127.0.0.1:${port}`;
      try {
        if ((await fetch(`${this.url}/health`)).ok) return;
      } catch {
        // not listening yet
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`server did not start:\n${this.output}`);
  }

  /** Everything the server has printed so far. */
  output = "";

  /** The SQLite file the server logs its calls to. */
  get dbPath(): string {
    return join(this.dir, "test.db");
  }

  async stop(): Promise<void> {
    this.child?.kill();
    rmSync(this.dir, { recursive: true, force: true });
  }
}

/**
 * Runs `npm run listing` (src/scripts/listing.ts) with the test tools and
 * `env`, from an empty folder so no .env is read, and returns the entry it
 * prints.
 */
export async function runListing(
  env: Record<string, string>,
): Promise<Record<string, any>> {
  mkdirSync(join(root, "test", ".tmp"), { recursive: true });
  const dir = mkdtempSync(join(root, "test", ".tmp", "listing-"));
  try {
    cpSync(join(root, "src"), join(dir, "src"), { recursive: true });
    cpSync(
      join(root, "test", "fixtures", "tools.ts"),
      join(dir, "src", "tools.ts"),
    );
    cpSync(join(root, "package.json"), join(dir, "package.json"));
    const child = spawn(
      process.execPath,
      ["--import", "tsx", join(dir, "src", "scripts", "listing.ts")],
      {
        cwd: dir,
        env: { PATH: process.env.PATH ?? "", NETWORK_MODE: "test", ...env },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (d) => (stdout += d));
    child.stderr?.on("data", (d) => (stderr += d));
    const code = await new Promise<number | null>((r) => child.on("close", r));
    if (code !== 0) throw new Error(`listing failed (${code}):\n${stderr}`);
    return JSON.parse(stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export type RpcResponse = {
  status: number;
  headers: Headers;
  body: any;
  text: string;
};

/**
 * How a client talks to the server. "legacy" is the 2025 revisions, which
 * open with an initialize handshake. "modern" is revision 2026-07-28, where
 * every request stands alone and says who sent it.
 */
export type Era = "legacy" | "modern";
export const ERAS: Era[] = ["legacy", "modern"];

const MODERN = "2026-07-28";
const envelope = {
  "io.modelcontextprotocol/protocolVersion": MODERN,
  "io.modelcontextprotocol/clientInfo": { name: "test", version: "0" },
  "io.modelcontextprotocol/clientCapabilities": {},
};

/** Minimal MCP-over-HTTP client for the tests. */
export class McpClient {
  private nextId = 1;

  constructor(
    private url: string,
    private era: Era = "legacy",
  ) {}

  /**
   * Sends one message. In the modern era a request gets what the official
   * client adds: the revision and method headers, the tool name header and
   * the `_meta` envelope. `headers` are applied last, so a test can send
   * headers that disagree with the body.
   */
  async post(
    body: unknown,
    headers: Record<string, string> = {},
    contentType = "application/json",
  ): Promise<RpcResponse> {
    let sent = body;
    const eraHeaders: Record<string, string> = {};
    if (this.era === "modern" && isRequest(body)) {
      sent = { ...body, params: { ...body.params, _meta: envelope } };
      eraHeaders["mcp-protocol-version"] = MODERN;
      eraHeaders["mcp-method"] = body.method;
      if (typeof body.params?.name === "string") {
        eraHeaders["mcp-name"] = body.params.name;
      }
    }
    const res = await fetch(`${this.url}/mcp`, {
      method: "POST",
      headers: {
        "content-type": contentType,
        accept: "application/json, text/event-stream",
        ...eraHeaders,
        ...headers,
      },
      body: typeof sent === "string" ? sent : JSON.stringify(sent),
    });
    const text = await res.text();
    return {
      status: res.status,
      headers: res.headers,
      body: parse(text),
      text,
    };
  }

  /** Opens the way a real client does: a handshake, or a discover call. */
  async initialize(): Promise<void> {
    if (this.era === "modern") {
      const res = await this.post({
        jsonrpc: "2.0",
        id: this.nextId++,
        method: "server/discover",
      });
      if (!res.body?.result?.supportedVersions?.includes(MODERN)) {
        throw new Error(`server/discover failed: ${res.text}`);
      }
      return;
    }
    const res = await this.post({
      jsonrpc: "2.0",
      id: this.nextId++,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test", version: "0" },
      },
    });
    if (!res.body?.result?.serverInfo) {
      throw new Error(`initialize failed: ${res.text}`);
    }
    await this.post({ jsonrpc: "2.0", method: "notifications/initialized" });
  }

  callMessage(name: string, args: Record<string, unknown>) {
    return {
      jsonrpc: "2.0",
      id: this.nextId++,
      method: "tools/call",
      params: { name, arguments: args },
    };
  }

  callTool(
    name: string,
    args: Record<string, unknown>,
    headers: Record<string, string> = {},
  ): Promise<RpcResponse> {
    return this.post(this.callMessage(name, args), headers);
  }
}

/**
 * Builds a PAYMENT-SIGNATURE header for one requirement of a 402: the first
 * one, or the one on `network`. A Solana payment is a transaction; here it is
 * random bytes, which the fake facilitator accepts like any other payment.
 */
export function fakePayment(
  paymentRequired: string,
  nonce = "01",
  network?: string,
): string {
  const required = JSON.parse(
    Buffer.from(paymentRequired, "base64").toString("utf8"),
  );
  const accepted = network
    ? required.accepts.find((a: { network: string }) => a.network === network)
    : required.accepts[0];
  if (String(accepted.network).startsWith("solana:")) {
    return Buffer.from(
      JSON.stringify({
        x402Version: 2,
        resource: required.resource,
        accepted,
        payload: {
          transaction: Buffer.from(nonce.repeat(200)).toString("base64"),
        },
      }),
    ).toString("base64");
  }
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    x402Version: 2,
    resource: required.resource,
    accepted,
    payload: {
      signature: `0x${"11".repeat(65)}`,
      authorization: {
        from: "0x1111111111111111111111111111111111111111",
        to: accepted.payTo,
        value: accepted.amount,
        validAfter: String(now - 60),
        validBefore: String(now + 600),
        nonce: `0x${nonce.padStart(64, "0")}`,
      },
    },
  };
  return Buffer.from(JSON.stringify(payload)).toString("base64");
}

function isRequest(
  body: unknown,
): body is { method: string; params?: Record<string, unknown> } {
  return (
    typeof body === "object" &&
    body !== null &&
    !Array.isArray(body) &&
    typeof (body as { method?: unknown }).method === "string"
  );
}

function parse(text: string): any {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return JSON.parse(trimmed);
  }
  for (const line of trimmed.split(/\r?\n/)) {
    if (line.startsWith("data:")) {
      const data = line.slice(5).trim();
      if (data.startsWith("{")) return JSON.parse(data);
    }
  }
  return null;
}

/** True when a tools/call response carries a successful tool result. */
export function toolRan(res: RpcResponse): boolean {
  return Boolean(res.body?.result && !res.body.result.isError);
}
