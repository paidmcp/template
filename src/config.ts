import dotenv from "dotenv";
import { z } from "zod";

dotenv.config({ quiet: true });

const evmAddress = z
  .string()
  .regex(/^0x[a-fA-F0-9]{40}$/, "must be a 0x EVM address");
const emptyToUndefined = (v: unknown) => (v === "" ? undefined : v);
const optionalUrl = z.preprocess(emptyToUndefined, z.string().url().optional());
const optionalString = z.preprocess(
  emptyToUndefined,
  z.string().min(1).optional(),
);
const optionalInt = z.preprocess(
  emptyToUndefined,
  z.coerce.number().int().nonnegative().optional(),
);
const networkMode = z.enum(["test", "live"]).default("test");

const ConfigSchema = z.object({
  SEED_PHRASE: z.string().min(20, "SEED_PHRASE must be a real mnemonic"),
  NETWORK_MODE: networkMode,
  BASE_RPC_URL: optionalUrl,
  PLASMA_RPC_URL: z.string().url().default("https://rpc.plasma.to"),
  USDC_ADDRESS: z.preprocess(emptyToUndefined, evmAddress.optional()),
  USDT0_ADDRESS: evmAddress.default(
    "0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb",
  ),
  BASE_FACILITATOR_URL: optionalUrl,
  // "off" disables Base payments; empty uses the mode default.
  BASE_PAYMENTS: z.enum(["on", "off"]).default("on"),
  // "off" disables Plasma payments; empty uses the mode default.
  PLASMA_PAYMENTS: z.enum(["on", "off"]).default("on"),
  PLASMA_FACILITATOR_URL: optionalUrl,
  // "on" also accepts USDC on Solana (devnet in test mode, mainnet in live).
  SOLANA_PAYMENTS: z.enum(["on", "off"]).default("off"),
  // Empty uses the same default facilitator as Base for the mode.
  SOLANA_FACILITATOR_URL: optionalUrl,
  SOLANA_RPC_URL: optionalUrl,
  // "on" also accepts USDC on Polygon or Arbitrum, in live mode only, through
  // the same facilitator as Base.
  POLYGON_PAYMENTS: z.enum(["on", "off"]).default("off"),
  ARBITRUM_PAYMENTS: z.enum(["on", "off"]).default("off"),
  POLYGON_RPC_URL: optionalUrl,
  ARBITRUM_RPC_URL: optionalUrl,
  CDP_API_KEY_ID: optionalString,
  CDP_API_KEY_SECRET: optionalString,
  // Unset: 10 in test mode, 0 in live mode.
  FREE_TRIAL_CALLS: optionalInt,
  // Number of reverse proxies in front of the server (1 on Fly.io/Railway).
  // Leave 0 when clients connect directly, or X-Forwarded-For can be spoofed.
  TRUST_PROXY: z.coerce.number().int().nonnegative().default(0),
  // "on" adds x402 Bazaar discovery data to every payment request, so a
  // facilitator that keeps a catalog (Coinbase's does) can list the tools.
  BAZAAR_DISCOVERY: z.enum(["on", "off"]).default("off"),
  // The server's public address, like https://my-server.fly.dev. The catalog
  // lists the tools under it, so it is required when BAZAAR_DISCOVERY is on.
  // When set, /.well-known/x402 also names the MCP endpoint under it.
  PUBLIC_URL: optionalUrl,
  PORT: z.coerce.number().default(4021),
  ANTHROPIC_API_KEY: z.string().optional(),
  DB_PATH: z.string().default("./paidmcp.db"),
});

const parsed = ConfigSchema.parse(process.env);
const isTest = parsed.NETWORK_MODE === "test";

const BASE_DEFAULTS = isTest
  ? {
      rpcUrl: "https://sepolia.base.org",
      usdcAddress: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
      // EIP-712 domain of the USDC contract; must match the token exactly.
      usdcName: "USDC",
      facilitatorUrl: "https://x402.org/facilitator",
    }
  : {
      rpcUrl: "https://mainnet.base.org",
      usdcAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      usdcName: "USD Coin",
      facilitatorUrl: "https://api.cdp.coinbase.com/platform/v2/x402",
    };

const SOLANA_DEFAULTS = isTest
  ? {
      rpcUrl: "https://api.devnet.solana.com",
      usdcMint: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
    }
  : {
      rpcUrl: "https://api.mainnet-beta.solana.com",
      usdcMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    };

/** A chain paid in USDC through the same facilitator as Base. */
export type UsdcChain = {
  /** The chain's id in the PaidMCP directory. */
  key: "polygon" | "arbitrum";
  name: string;
  network: `eip155:${number}`;
  usdcAddress: string;
  rpcUrl: string;
};

// Circle's own USDC on each chain. Both contracts sign as "USD Coin",
// version "2", like USDC on Base mainnet.
const requestedUsdcChains: UsdcChain[] = [
  ...(parsed.POLYGON_PAYMENTS === "on"
    ? [
        {
          key: "polygon" as const,
          name: "Polygon",
          network: "eip155:137" as const,
          usdcAddress: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",
          rpcUrl:
            parsed.POLYGON_RPC_URL ?? "https://polygon-bor-rpc.publicnode.com",
        },
      ]
    : []),
  ...(parsed.ARBITRUM_PAYMENTS === "on"
    ? [
        {
          key: "arbitrum" as const,
          name: "Arbitrum",
          network: "eip155:42161" as const,
          usdcAddress: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
          rpcUrl: parsed.ARBITRUM_RPC_URL ?? "https://arb1.arbitrum.io/rpc",
        },
      ]
    : []),
];
if (isTest && requestedUsdcChains.length > 0) {
  console.warn(
    `[config] ${requestedUsdcChains.map((chain) => chain.name).join(" and ")} payments are used in live mode only: the test facilitator has no test network for them.`,
  );
}

/** The extra USDC chains that are on. Always empty in test mode. */
export const USDC_CHAINS: UsdcChain[] = isTest ? [] : requestedUsdcChains;

export const config = {
  ...parsed,
  BASE_RPC_URL: parsed.BASE_RPC_URL ?? BASE_DEFAULTS.rpcUrl,
  USDC_ADDRESS: parsed.USDC_ADDRESS ?? BASE_DEFAULTS.usdcAddress,
  USDC_EIP712_NAME: BASE_DEFAULTS.usdcName,
  BASE_FACILITATOR_URL:
    parsed.BASE_PAYMENTS === "off"
      ? undefined
      : (parsed.BASE_FACILITATOR_URL ?? BASE_DEFAULTS.facilitatorUrl),
  // Plasma has no testnet here: it is only enabled by default in live mode.
  PLASMA_FACILITATOR_URL:
    parsed.PLASMA_PAYMENTS === "off"
      ? undefined
      : (parsed.PLASMA_FACILITATOR_URL ??
        (isTest ? undefined : "https://x402.semanticpay.io/")),
  // Solana is off unless SOLANA_PAYMENTS is "on".
  SOLANA_FACILITATOR_URL:
    parsed.SOLANA_PAYMENTS === "on"
      ? (parsed.SOLANA_FACILITATOR_URL ?? BASE_DEFAULTS.facilitatorUrl)
      : undefined,
  SOLANA_RPC_URL: parsed.SOLANA_RPC_URL ?? SOLANA_DEFAULTS.rpcUrl,
  // Polygon and Arbitrum settle through Base's facilitator, also when Base
  // payments are off.
  USDC_CHAINS_FACILITATOR_URL:
    !isTest && requestedUsdcChains.length > 0
      ? (parsed.BASE_FACILITATOR_URL ?? BASE_DEFAULTS.facilitatorUrl)
      : undefined,
  SOLANA_USDC_MINT: SOLANA_DEFAULTS.usdcMint,
  FREE_TRIAL_CALLS: parsed.FREE_TRIAL_CALLS ?? (isTest ? 10 : 0),
};

if (
  parsed.USDC_ADDRESS &&
  parsed.USDC_ADDRESS.toLowerCase() !== BASE_DEFAULTS.usdcAddress.toLowerCase()
) {
  console.warn(
    `[config] USDC_ADDRESS is not the ${isTest ? "Base Sepolia" : "Base mainnet"} USDC contract; check NETWORK_MODE.`,
  );
}
if (parsed.BAZAAR_DISCOVERY === "on" && !parsed.PUBLIC_URL) {
  throw new Error(
    "BAZAAR_DISCOVERY is on, so PUBLIC_URL must be set to this server's public address, like https://my-server.fly.dev.",
  );
}
if (isTest && config.PLASMA_FACILITATOR_URL) {
  console.warn(
    "[config] Plasma payments use mainnet USDT0 (real money) even in test mode.",
  );
}

export const BASE_NETWORK: "eip155:84532" | "eip155:8453" = isTest
  ? "eip155:84532"
  : "eip155:8453";
export const PLASMA_NETWORK = "eip155:9745" as const;
export const SOLANA_NETWORK:
  | "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1"
  | "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" = isTest
  ? "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1"
  : "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
