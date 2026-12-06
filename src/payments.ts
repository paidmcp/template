import { createFacilitatorConfig } from "@coinbase/x402";
import { HTTPFacilitatorClient } from "@x402/core/server";
import type { RouteConfig } from "@x402/core/server";

type Accepts = RouteConfig["accepts"];
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { x402ResourceServer } from "@x402/express";
import {
  bazaarResourceServerExtension,
  declareDiscoveryExtension,
} from "@x402/extensions/bazaar";
import { z } from "zod";
import { ExactSvmScheme } from "@x402/svm/exact/server";
import {
  BASE_NETWORK,
  PLASMA_NETWORK,
  SOLANA_NETWORK,
  USDC_CHAINS,
  config,
} from "./config.js";
import { logCall } from "./log.js";
import type { PaidTool } from "./tools.js";

function atomic(priceUsdt: number): string {
  // USDC and USDT0 both use 6 decimals.
  return Math.round(priceUsdt * 1_000_000).toString();
}

const NO_PAYMENTS =
  "No payments enabled. Turn on Base, Polygon, Arbitrum, Plasma or Solana in the environment.";

/** Where payments arrive: one address on the EVM chains, one on Solana. */
export type Receivers = { evm: string; solana?: string };

/**
 * One payment option per enabled chain: USDC on Base, Polygon and Arbitrum,
 * USDT0 on Plasma and USDC on Solana. The asset/amount are bound explicitly so the requirement
 * never depends on a facilitator-side USD->token registry (which does not
 * know Plasma USDT0).
 */
function acceptsFor(tool: PaidTool, receivers: Receivers): Accepts {
  const payTo = receivers.evm;
  const amount = atomic(tool.priceUsdt);
  const accepts: Accepts = [];
  if (config.BASE_FACILITATOR_URL) {
    accepts.push({
      scheme: "exact",
      network: BASE_NETWORK,
      payTo,
      price: {
        asset: config.USDC_ADDRESS,
        amount,
        extra: { name: config.USDC_EIP712_NAME, version: "2", decimals: 6 },
      },
    });
  }
  for (const chain of USDC_CHAINS) {
    accepts.push({
      scheme: "exact",
      network: chain.network,
      payTo,
      price: {
        asset: chain.usdcAddress,
        amount,
        extra: { name: "USD Coin", version: "2", decimals: 6 },
      },
    });
  }
  if (config.PLASMA_FACILITATOR_URL) {
    accepts.push({
      scheme: "exact",
      network: PLASMA_NETWORK,
      payTo,
      price: {
        asset: config.USDT0_ADDRESS,
        amount,
        extra: { name: "USDT0", version: "1", decimals: 6 },
      },
    });
  }
  if (config.SOLANA_FACILITATOR_URL && receivers.solana) {
    accepts.push({
      scheme: "exact",
      network: SOLANA_NETWORK,
      payTo: receivers.solana,
      // The facilitator's fee payer is added to `extra` by the Solana scheme.
      price: { asset: config.SOLANA_USDC_MINT, amount, extra: {} },
    });
  }
  if (accepts.length === 0) {
    throw new Error(NO_PAYMENTS);
  }
  return accepts;
}

/**
 * What a catalog needs to list a tool, in the x402 Bazaar format: the MCP
 * endpoint as the resource, and the tool's name, description and input
 * schema. The endpoint and the tool name together identify the tool.
 * Empty unless BAZAAR_DISCOVERY is on.
 */
export function discoveryFor(
  tool: PaidTool,
): Pick<RouteConfig, "resource" | "extensions"> {
  if (config.BAZAAR_DISCOVERY !== "on" || !config.PUBLIC_URL) return {};
  return {
    resource: `${config.PUBLIC_URL.replace(/\/+$/, "")}/mcp`,
    extensions: declareDiscoveryExtension({
      toolName: tool.name,
      description: tool.description,
      transport: "streamable-http",
      inputSchema: z.toJSONSchema(tool.inputSchema) as Record<string, unknown>,
    }),
  };
}

export function buildRoutes(
  tools: PaidTool[],
  receivers: Receivers,
): Record<string, RouteConfig> {
  const routes: Record<string, RouteConfig> = {};
  for (const tool of tools) {
    routes[`POST /tools/${tool.name}`] = {
      accepts: acceptsFor(tool, receivers),
      description: tool.description,
      mimeType: "application/json",
      ...discoveryFor(tool),
    };
  }
  return routes;
}

function toolNameFromContext(ctx: {
  transportContext?: unknown;
  paymentPayload?: { resource?: { url?: string } };
}): string {
  const tc = ctx.transportContext as
    { request?: { path?: string }; path?: string } | undefined;
  const path = tc?.request?.path ?? tc?.path;
  if (path?.startsWith("/tools/")) return path.slice("/tools/".length);

  const url = ctx.paymentPayload?.resource?.url;
  if (url) {
    try {
      const pathname = new URL(url).pathname;
      if (pathname.startsWith("/tools/"))
        return pathname.slice("/tools/".length);
    } catch {
      // ignore malformed resource url
    }
  }
  return "unknown";
}

/**
 * One resource server for every facilitator in use. The server routes each
 * network to the facilitator that advertises support for it.
 * Successful settlements are logged here so the SQLite row carries the tx hash and payer.
 */
export function buildResourceServer(tools: PaidTool[]): x402ResourceServer {
  // One client per facilitator, even when two chains share it.
  const urls = new Set(
    [
      config.BASE_FACILITATOR_URL,
      config.USDC_CHAINS_FACILITATOR_URL,
      config.PLASMA_FACILITATOR_URL,
      config.SOLANA_FACILITATOR_URL,
    ].filter((url): url is string => Boolean(url)),
  );
  if (urls.size === 0) {
    throw new Error(NO_PAYMENTS);
  }
  const facilitators = [...urls].map((url) => {
    if (!url.includes("api.cdp.coinbase.com")) {
      return new HTTPFacilitatorClient({ url });
    }
    if (!config.CDP_API_KEY_ID || !config.CDP_API_KEY_SECRET) {
      throw new Error(
        "CDP_API_KEY_ID and CDP_API_KEY_SECRET are required for Coinbase facilitator.",
      );
    }
    return new HTTPFacilitatorClient(
      createFacilitatorConfig(config.CDP_API_KEY_ID, config.CDP_API_KEY_SECRET),
    );
  });

  const priceByTool = new Map(tools.map((t) => [t.name, t.priceUsdt]));

  const server = new x402ResourceServer(facilitators);
  if (config.BAZAAR_DISCOVERY === "on") {
    server.registerExtension(bazaarResourceServerExtension);
  }
  if (config.BASE_FACILITATOR_URL) {
    server.register(BASE_NETWORK, new ExactEvmScheme());
  }
  for (const chain of USDC_CHAINS) {
    server.register(chain.network, new ExactEvmScheme());
  }
  if (config.PLASMA_FACILITATOR_URL) {
    server.register(PLASMA_NETWORK, new ExactEvmScheme());
  }
  if (config.SOLANA_FACILITATOR_URL) {
    server.register(SOLANA_NETWORK, new ExactSvmScheme());
  }

  server.onAfterSettle(async (ctx) => {
    if (!ctx.result.success) return;
    const toolName = toolNameFromContext(ctx);
    logCall({
      toolName,
      payerAddress: ctx.result.payer,
      amountUsdt: priceByTool.get(toolName),
      txHash: ctx.result.transaction,
      success: true,
    });
    console.log(
      `[x402] settled ${toolName}: ${ctx.result.transaction} from ${ctx.result.payer}`,
    );
  });

  server.onSettleFailure(async (ctx) => {
    const toolName = toolNameFromContext(ctx);
    console.error(
      `[x402] settlement failed${toolName ? ` for ${toolName}` : ""}:`,
      ctx.error,
    );
  });

  return server;
}
