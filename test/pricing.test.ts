import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { lowPriceWarnings } from "../src/pricing.js";

const CDP = "https://api.cdp.coinbase.com/platform/v2/x402";

describe("low price warnings", () => {
  test("a price at the facilitator fee is flagged as fully eaten by it", () => {
    const [warning, ...rest] = lowPriceWarnings(
      [{ name: "echo", priceUsdt: 0.001 }],
      CDP,
    );
    assert.equal(rest.length, 0);
    assert.match(warning, /"echo" costs \$0\.001 per call/);
    assert.match(warning, /the fee takes all of it/);
  });

  test("a price just above the fee says how much the fee takes", () => {
    const [warning] = lowPriceWarnings(
      [{ name: "lookup", priceUsdt: 0.002 }],
      CDP,
    );
    assert.match(warning, /about 50% of it/);
  });

  test("prices of $0.005 or more, and free tools, are not flagged", () => {
    assert.deepEqual(
      lowPriceWarnings(
        [
          { name: "a", priceUsdt: 0.005 },
          { name: "b", priceUsdt: 0.05 },
          { name: "free", priceUsdt: 0 },
        ],
        CDP,
      ),
      [],
    );
  });

  test("other facilitators, and Base turned off, give no warning", () => {
    const cheap = [{ name: "echo", priceUsdt: 0.001 }];
    assert.deepEqual(
      lowPriceWarnings(cheap, "https://x402.org/facilitator"),
      [],
    );
    assert.deepEqual(lowPriceWarnings(cheap, undefined), []);
  });
});
