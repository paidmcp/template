/** What the questions ask, and the checks on each answer. */

export const CHAINS = [
  "base",
  "solana",
  "polygon",
  "arbitrum",
  "plasma",
] as const;
export type Chain = (typeof CHAINS)[number];

export type Answers = {
  /** The new folder, and the package's name. */
  name: string;
  chains: Chain[];
  toolName: string;
  priceUsd: number;
  /** "new" makes a receiving wallet; "own" leaves SEED_PHRASE to fill in. */
  wallet: "new" | "own";
};

/** The directory lists tools up to this price. */
const MAX_PRICE_USD = 10;

// Each check returns what is wrong, or undefined when the answer is fine.

export function nameProblem(name: string): string | undefined {
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(name) || name.length > 100) {
    return "Use lowercase letters, digits, dots, hyphens and underscores, starting with a letter or digit.";
  }
  if (name === "node_modules") return "npm does not allow this name.";
  return undefined;
}

export function toolNameProblem(name: string): string | undefined {
  return /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(name)
    ? undefined
    : "Use letters, digits, underscores and hyphens, starting with a letter, at most 64 characters.";
}

export function priceProblem(price: string): string | undefined {
  // USDC and USDT0 have six decimals, so nothing smaller can be paid.
  if (!/^\d+(\.\d{1,6})?$/.test(price) || Number(price) === 0) {
    return "Use dollars above 0 with at most 6 decimals, like 0.01.";
  }
  if (Number(price) > MAX_PRICE_USD) {
    return `The most the PaidMCP directory lists is $${MAX_PRICE_USD} per call.`;
  }
  return undefined;
}

export function chainsProblem(chains: readonly string[]): string | undefined {
  if (chains.length === 0) return "Choose at least one chain.";
  const unknown = chains.filter(
    (chain) => !(CHAINS as readonly string[]).includes(chain),
  );
  return unknown.length > 0
    ? `Unknown chain: ${unknown.join(", ")}. Choose from ${CHAINS.join(", ")}.`
    : undefined;
}

/**
 * Test money exists on Base and Solana only. A server for other chains alone
 * keeps Base on, or it could take no payment at all in test mode.
 */
export const needsBaseForTests = (chains: readonly Chain[]): boolean =>
  !chains.includes("base") && !chains.includes("solana");
