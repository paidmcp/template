import { AsyncLocalStorage } from "node:async_hooks";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import type { ReadableStream } from "node:stream/web";
import express, { type Request, type Response } from "express";
import {
  Server,
  type Tool,
  createMcpHandler,
} from "@modelcontextprotocol/server";
import { paymentMiddleware } from "@x402/express";
import { z } from "zod";
import { USDC_CHAINS, config } from "./config.js";
import {
  getTrialCallsUsedByPayer,
  logCall,
  refundTrialCall,
  reserveTrialCall,
} from "./log.js";
import { buildResourceServer, buildRoutes, wellKnownX402 } from "./payments.js";
import { lowPriceWarnings } from "./pricing.js";
import { tools, type PaidTool } from "./tools.js";
import { SERVER_INFO } from "./server-info.js";
import { solanaUsdcBalance } from "./solana.js";
import { getReceiverAddress, getSolanaReceiverAddress } from "./wallet.js";

const app = express();
app.disable("x-powered-by");
// Needed for a correct req.ip (used for trial limits) behind Fly/Railway.
app.set("trust proxy", config.TRUST_PROXY);

// Only a real application/json body is parsed. Anything else leaves req.body
// undefined and is rejected below, so the payment check and the MCP transport
// always see the same single, size-limited message.
const jsonBody = express.json({ limit: "1mb", type: "application/json" });

const toolByName = new Map(tools.map((tool) => [tool.name, tool]));
const sellerAddress = await getReceiverAddress();
const solanaReceiver = getSolanaReceiverAddress();
const receivers = { evm: sellerAddress, solana: solanaReceiver };
const resourceServer = buildResourceServer(tools);
const toolPaymentMiddleware = paymentMiddleware(
  buildRoutes(tools, receivers),
  resourceServer,
);
// Built from the same payment options as every 402, so the wallets match.
const wellKnown = wellKnownX402(SERVER_INFO.name, receivers);

/**
 * Serves MCP revision 2026-07-28 and, statelessly, the older revisions that
 * start with an initialize handshake. No sessions are kept either way.
 */
const mcpHandler = createMcpHandler(createMcpServer, {
  onerror: (error) => console.error("MCP error:", error.message),
});

/**
 * Per-request state shared with the tool handler. It lives in server memory
 * (AsyncLocalStorage), never in request headers, so clients cannot forge it.
 */
type CallContext = {
  res: Response;
  trialCallId: number | null;
  paid: boolean;
};
const callContext = new AsyncLocalStorage<CallContext>();

/** Payment signatures currently in use, so one payment runs one call. */
const inFlightPayments = new Set<string>();

type JsonRpcMessage = {
  jsonrpc?: string;
  method?: string;
  params?: { name?: unknown; arguments?: unknown };
};

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

// Where this server is paid on each chain. Public and free, so clients can
// check a payment request against it before they pay.
app.get("/.well-known/x402", (_req, res) => {
  res.setHeader("cache-control", "public, max-age=300");
  res.setHeader("access-control-allow-origin", "*");
  res.json(wellKnown);
});

app.post("/mcp", jsonBody, async (req, res) => {
  try {
    const body: unknown = req.body;
    if (body === undefined || body === null || typeof body !== "object") {
      res
        .status(415)
        .json(
          rpcError(
            -32700,
            "Expected a JSON-RPC message with Content-Type: application/json",
          ),
        );
      return;
    }
    if (Array.isArray(body)) {
      res
        .status(400)
        .json(rpcError(-32600, "Batch requests are not supported"));
      return;
    }
    const message = body as JsonRpcMessage;

    const ctx: CallContext = { res, trialCallId: null, paid: false };
    const isToolCall = message.method === "tools/call";
    if (isToolCall) {
      const proceed = await gateToolCall(req, res, message, ctx);
      if (!proceed) return;
    }

    const response = await callContext.run(ctx, () =>
      mcpHandler.fetch(webRequest(req), { parsedBody: body }),
    );
    await sendResponse(res, response, { whole: isToolCall });
  } catch (error) {
    console.error("MCP POST error:", error);
    if (!res.headersSent) {
      res.status(500).json(rpcError(-32603, "Internal server error"));
    }
  }
});

// The server keeps no sessions, so there is no stream to open or close here.
// The MCP handler answers both with 405, as the specification asks.
app.all("/mcp", async (req, res) => {
  try {
    await sendResponse(res, await mcpHandler.fetch(webRequest(req)), {
      whole: false,
    });
  } catch (error) {
    console.error(`MCP ${req.method} error:`, error);
    if (!res.headersSent) res.status(500).end();
  }
});

app.get("/mcp/tools", (_req, res) => {
  res.json({
    tools: tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: z.toJSONSchema(tool.inputSchema),
      priceUsdt: tool.priceUsdt,
    })),
  });
});

// Express 5 also calls this when listening fails (for example when the port
// is already in use), so stop with the reason instead of printing a start-up
// message for a server that is not running.
const server = app.listen(config.PORT, (error?: Error) => {
  if (error) {
    console.error(`Could not listen on port ${config.PORT}: ${error.message}`);
    process.exit(1);
  }
  // PORT=0 asks the system for a free port; print the one it gave.
  const { port } = server.address() as AddressInfo;
  console.log(`PaidMCP template running on http://localhost:${port}`);
  console.log(
    `Mode: ${config.NETWORK_MODE} | free trial calls per client IP: ${config.FREE_TRIAL_CALLS}`,
  );
  const evmChains = [
    ...(config.BASE_FACILITATOR_URL ? ["Base"] : []),
    ...USDC_CHAINS.map((chain) => chain.name),
    ...(config.PLASMA_FACILITATOR_URL ? ["Plasma"] : []),
  ];
  if (evmChains.length > 0) {
    console.log(`Receiver (${evmChains.join(" + ")}): ${sellerAddress}`);
  }
  if (solanaReceiver) {
    console.log(`Receiver (Solana): ${solanaReceiver}`);
    void warnWithoutSolanaTokenAccount(solanaReceiver);
  }
  for (const warning of lowPriceWarnings(
    tools,
    config.BASE_FACILITATOR_URL ?? config.USDC_CHAINS_FACILITATOR_URL,
  )) {
    console.warn(`[pricing] ${warning}`);
  }
});

/**
 * On Solana a payment is refused when the receiving address has no USDC
 * token account yet. The address gets one the first time it receives USDC.
 */
async function warnWithoutSolanaTokenAccount(address: string): Promise<void> {
  try {
    const balance = await solanaUsdcBalance(
      config.SOLANA_RPC_URL,
      address,
      config.SOLANA_USDC_MINT,
    );
    if (balance === null) {
      console.warn(
        `[solana] ${address} has no USDC token account yet, so payments on Solana will be refused. Send any amount of USDC to it once to create the account.`,
      );
    }
  } catch (error) {
    console.warn(
      `[solana] could not check the USDC token account of ${address}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/**
 * Decides how a tools/call is paid for. Returns true when the call may run
 * (free trial, valid payment, or a call that will be rejected without running
 * a tool), or false when a response (402, 409, ...) was already sent.
 */
async function gateToolCall(
  req: Request,
  res: Response,
  message: JsonRpcMessage,
  ctx: CallContext,
): Promise<boolean> {
  const name = message.params?.name;
  const tool = typeof name === "string" ? toolByName.get(name) : undefined;
  // Unknown tools and invalid input are rejected by the handler before any
  // tool code runs, so they are never charged and never use a trial call.
  if (!tool) return true;
  if (!tool.inputSchema.safeParse(message.params?.arguments ?? {}).success) {
    return true;
  }

  const paymentHeader = req.get("payment-signature") ?? req.get("x-payment");

  if (!paymentHeader) {
    const trialKey = `ip:${req.ip ?? "unknown"}`;
    const trialCallId = reserveTrialCall(
      trialKey,
      tool.name,
      config.FREE_TRIAL_CALLS,
    );
    if (trialCallId !== null) {
      ctx.trialCallId = trialCallId;
      res.setHeader(
        "x-paidmcp-trial-remaining",
        String(config.FREE_TRIAL_CALLS - getTrialCallsUsedByPayer(trialKey)),
      );
      return true;
    }
  } else {
    if (inFlightPayments.has(paymentHeader)) {
      res
        .status(409)
        .json(
          rpcError(-32000, "This payment is already in use by another request"),
        );
      return false;
    }
    inFlightPayments.add(paymentHeader);
    res.on("close", () => inFlightPayments.delete(paymentHeader));
  }

  const proceed = await runPaymentMiddleware(req, res, tool);
  ctx.paid = proceed && Boolean(paymentHeader);
  return proceed;
}

/**
 * Runs the x402 middleware against the tool's virtual route. Resolves true
 * once the payment is verified (settlement happens after the response is
 * written, and only if its status is below 400), or false if the middleware
 * answered the request itself, e.g. with 402 Payment Required.
 */
function runPaymentMiddleware(
  req: Request,
  res: Response,
  tool: PaidTool,
): Promise<boolean> {
  const originalUrl = req.url;
  req.url = `/tools/${tool.name}`;
  return new Promise<boolean>((resolve, reject) => {
    let nextCalled = false;
    const result = toolPaymentMiddleware(req, res, (err?: unknown) => {
      nextCalled = true;
      req.url = originalUrl;
      if (err) reject(err);
      else resolve(true);
    });
    Promise.resolve(result).then(
      () => {
        req.url = originalUrl;
        if (!nextCalled) resolve(false);
      },
      (err: unknown) => {
        req.url = originalUrl;
        reject(err);
      },
    );
  });
}

/** The Express request as a web-standard one, without its body. */
function webRequest(req: Request): globalThis.Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) value.forEach((v) => headers.append(name, v));
    else if (value !== undefined) headers.set(name, value);
  }
  return new globalThis.Request(
    `${req.protocol}://${req.get("host") ?? "localhost"}${req.originalUrl}`,
    { method: req.method, headers },
  );
}

/**
 * Writes the MCP handler's answer to the Express response. A tool call is
 * sent whole, once the tool has finished: only then is it known whether a
 * paid call failed, and that decides the status the x402 middleware reads
 * before it settles. Anything else is passed on as it arrives.
 */
async function sendResponse(
  res: Response,
  response: globalThis.Response,
  options: { whole: boolean },
): Promise<void> {
  response.headers.forEach((value, name) => res.setHeader(name, value));
  if (!options.whole) {
    res.status(response.status);
    if (response.body) {
      Readable.fromWeb(response.body as ReadableStream).pipe(res);
    } else res.end();
    return;
  }
  const body = Buffer.from(await response.arrayBuffer());
  // A status the tool handler set (502 for a failed paid call) wins.
  if (res.statusCode < 400) res.status(response.status);
  res.removeHeader("content-length");
  res.end(body);
}

function rpcError(code: number, message: string) {
  return { jsonrpc: "2.0", error: { code, message }, id: null };
}

/**
 * One MCP server per request: the MCP handler asks for a fresh one each time
 * and nothing is kept between requests.
 */
function createMcpServer(): Server {
  const mcp = new Server(SERVER_INFO, { capabilities: { tools: {} } });

  mcp.setRequestHandler("tools/list", async () => {
    return {
      tools: tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: z.toJSONSchema(tool.inputSchema) as Tool["inputSchema"],
        _meta: { priceUsdt: tool.priceUsdt },
      })),
    };
  });

  mcp.setRequestHandler("tools/call", async (request) => {
    const tool = toolByName.get(request.params.name);
    if (!tool) {
      return {
        isError: true,
        content: [
          { type: "text", text: `Unknown tool: ${request.params.name}` },
        ],
      };
    }

    const ctx = callContext.getStore();
    try {
      const input = tool.inputSchema.parse(request.params.arguments ?? {});
      const result = await tool.handler(input);
      return {
        structuredContent: result as Record<string, unknown>,
        content: [{ type: "text", text: JSON.stringify(result) }],
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      if (ctx?.trialCallId != null) {
        refundTrialCall(ctx.trialCallId, message);
      }
      if (ctx?.paid) {
        // A status of 400+ makes the x402 middleware cancel settlement, so
        // the caller is not charged for a failed call. The client still
        // receives the tool error below.
        ctx.res.statusCode = 502;
        logCall({ toolName: tool.name, success: false, errorMessage: message });
      }
      return { isError: true, content: [{ type: "text", text: message }] };
    }
  });

  return mcp;
}
