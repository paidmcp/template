/**
 * Coinbase's CDP facilitator, the live-mode default on Base, bills each
 * settled payment after the first 1,000 in a month. A tool priced near that
 * fee earns little or nothing once the free settlements are used up.
 * https://docs.cdp.coinbase.com/x402/support/faq
 */
export const CDP_FEE_PER_SETTLEMENT_USD = 0.001;
export const CDP_FREE_SETTLEMENTS_PER_MONTH = 1000;
/** Below this price, the fee takes more than a fifth of each paid call. */
export const LOW_PRICE_USD = 0.005;

/**
 * Warnings for tools whose price is close to the facilitator's fee, one per
 * tool. Empty unless the Coinbase facilitator settles Base payments, because
 * other facilitators set their own fees.
 */
export function lowPriceWarnings(
  tools: ReadonlyArray<{ name: string; priceUsdt: number }>,
  baseFacilitatorUrl: string | undefined,
): string[] {
  if (!baseFacilitatorUrl?.includes("api.cdp.coinbase.com")) return [];
  return tools
    .filter((tool) => tool.priceUsdt > 0 && tool.priceUsdt < LOW_PRICE_USD)
    .map((tool) => {
      const share = Math.round(
        (CDP_FEE_PER_SETTLEMENT_USD / tool.priceUsdt) * 100,
      );
      const kept =
        share >= 100
          ? "the fee takes all of it"
          : `the fee takes about ${share}% of it`;
      return `"${tool.name}" costs $${tool.priceUsdt} per call. The Coinbase facilitator charges $${CDP_FEE_PER_SETTLEMENT_USD} per settled payment after the first ${CDP_FREE_SETTLEMENTS_PER_MONTH.toLocaleString("en-US")} each month, so past that ${kept}. Consider $${LOW_PRICE_USD} or more.`;
    });
}
