import {
  CDP_FEE_PER_SETTLEMENT_USD,
  CDP_FREE_SETTLEMENTS_PER_MONTH,
} from "./pricing.js";

/** One tool's calls on one UTC day, as the calls table sums them. */
export type DailyCalls = {
  /** YYYY-MM-DD, UTC. */
  day: string;
  toolName: string;
  /** Settled payments. */
  paidCalls: number;
  /** What those payments were worth, in US dollars. */
  revenueUsd: number;
  /** Free trial calls that ran. */
  trialCalls: number;
  /** Paid calls whose tool failed: the payment was never settled. */
  failedCalls: number;
};

export const usd = (value: number) =>
  value >= 1 || value === 0 ? `$${value.toFixed(2)}` : `$${value.toFixed(4)}`;

const calls = (count: number) =>
  `${count.toLocaleString("en-US")} ${count === 1 ? "call" : "calls"}`;

/** The UTC day `days` days before `day`, both YYYY-MM-DD. */
export const dayBefore = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) - days * 86_400_000)
    .toISOString()
    .slice(0, 10);

/** This month's settlements and what Coinbase's facilitator bills for them. */
export type FeeEstimate = {
  /** YYYY-MM, UTC. */
  month: string;
  settled: number;
  /** Settlements past the free ones. */
  billed: number;
  feeUsd: number;
};

/**
 * Estimates this month's Coinbase facilitator fees. It counts every payment
 * in the log, on any chain, so it is an upper estimate. Undefined with
 * another facilitator, because others set their own fees.
 */
export function cdpFeeEstimate(
  rows: readonly DailyCalls[],
  today: string,
  baseFacilitatorUrl: string | undefined,
): FeeEstimate | undefined {
  if (!baseFacilitatorUrl?.includes("api.cdp.coinbase.com")) return undefined;
  const month = today.slice(0, 7);
  const settled = rows
    .filter((row) => row.day.startsWith(month))
    .reduce((total, row) => total + row.paidCalls, 0);
  const billed = Math.max(0, settled - CDP_FREE_SETTLEMENTS_PER_MONTH);
  return {
    month,
    settled,
    billed,
    feeUsd: billed * CDP_FEE_PER_SETTLEMENT_USD,
  };
}

/** The estimate as one sentence, for the report and the dashboard. */
export function feeSentence(fee: FeeEstimate): string {
  const free = CDP_FREE_SETTLEMENTS_PER_MONTH.toLocaleString("en-US");
  const cost =
    fee.billed === 0
      ? `inside the ${free} free ones`
      : `about ${usd(fee.feeUsd)} in fees for the ${fee.billed.toLocaleString("en-US")} past the free ${free}`;
  return `Coinbase facilitator this month (${fee.month}): ${fee.settled.toLocaleString("en-US")} settled payments, ${cost}. This counts every payment in the log, on any chain, so it is an upper estimate.`;
}

/**
 * What the server has earned, as lines to print: paid calls and revenue for
 * today, the last 7 and 30 days and all time, then a line per tool. With the
 * Coinbase facilitator it also estimates this month's settlement fees.
 */
export function earningsReport(
  rows: readonly DailyCalls[],
  opts: {
    now?: Date;
    /** Distinct addresses that have paid at least once. */
    payers?: number;
    baseFacilitatorUrl?: string;
  } = {},
): string[] {
  const today = (opts.now ?? new Date()).toISOString().slice(0, 10);
  const paid = rows.filter((row) => row.paidCalls > 0);
  const sum = (list: readonly DailyCalls[]) => ({
    count: list.reduce((total, row) => total + row.paidCalls, 0),
    revenue: list.reduce((total, row) => total + row.revenueUsd, 0),
  });
  const since = (days: number) =>
    sum(paid.filter((row) => row.day > dayBefore(today, days)));

  const trialCalls = rows.reduce((total, row) => total + row.trialCalls, 0);
  const failedCalls = rows.reduce((total, row) => total + row.failedCalls, 0);
  const all = sum(paid);
  if (all.count === 0) {
    return [
      "No paid calls settled yet.",
      ...(trialCalls > 0 ? [`Free trial calls so far: ${trialCalls}.`] : []),
    ];
  }

  const periods: Array<[string, ReturnType<typeof sum>]> = [
    [`Today (${today}, UTC)`, since(1)],
    ["Last 7 days", since(7)],
    ["Last 30 days", since(30)],
    ["All time", all],
  ];
  const width = Math.max(...periods.map(([label]) => label.length));
  const lines = periods.map(
    ([label, total]) =>
      `${label.padEnd(width)}  ${usd(total.revenue).padStart(10)}  ${calls(total.count)}`,
  );

  const byTool = new Map<string, DailyCalls[]>();
  for (const row of paid) {
    byTool.set(row.toolName, [...(byTool.get(row.toolName) ?? []), row]);
  }
  const tools = [...byTool]
    .map(([name, list]) => ({ name, ...sum(list) }))
    .sort((a, b) => b.revenue - a.revenue);
  const nameWidth = Math.max(...tools.map((tool) => tool.name.length));
  lines.push("", "By tool, all time:");
  for (const tool of tools) {
    lines.push(
      `  ${tool.name.padEnd(nameWidth)}  ${usd(tool.revenue).padStart(10)}  ${calls(tool.count)}`,
    );
  }

  lines.push("");
  if (opts.payers !== undefined) {
    lines.push(`Paying addresses: ${opts.payers.toLocaleString("en-US")}`);
  }
  if (trialCalls > 0) lines.push(`Free trial calls: ${trialCalls}`);
  if (failedCalls > 0) {
    lines.push(
      `Paid calls whose tool failed: ${failedCalls} (not settled, so the caller was not charged)`,
    );
  }

  const fee = cdpFeeEstimate(rows, today, opts.baseFacilitatorUrl);
  if (fee) lines.push(feeSentence(fee));
  lines.push(
    "Revenue is each call's listed price at the time it settled, from the local call log.",
  );
  return lines;
}
