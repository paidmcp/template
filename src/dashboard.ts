import type { Payment, Wallets } from "./call-log.js";
import {
  type DailyCalls,
  type FeeEstimate,
  cdpFeeEstimate,
  dayBefore,
} from "./earnings.js";

/** What the dashboard can show: the last 7 or 30 days, or everything. */
export const PERIODS = ["7", "30", "all"] as const;
export type Period = (typeof PERIODS)[number];

/** One bar of the chart: a day, or the week or month that starts on `from`. */
export type Bar = { from: string; to: string; earnedUsd: number };

export type ToolRow = {
  name: string;
  earnedUsd: number;
  paidCalls: number;
  failedCalls: number;
  /** The price in src/tools.ts now. Undefined when the tool was removed. */
  priceUsd: number | undefined;
};

export type Dashboard = {
  period: Period;
  today: string;
  earnedUsd: number;
  paidCalls: number;
  failedCalls: number;
  trialCalls: number;
  wallets: Wallets;
  barUnit: "day" | "week" | "month";
  bars: Bar[];
  tools: ToolRow[];
  payments: Payment[];
  fee: FeeEstimate | undefined;
};

const utcDay = (date: Date) => date.toISOString().slice(0, 10);

/**
 * The first UTC day of a period that ends today, or undefined for all time.
 * "7" is today and the six days before it, as in `npm run earnings`.
 */
export function periodStart(period: Period, now: Date): string | undefined {
  return period === "all"
    ? undefined
    : dayBefore(utcDay(now), Number(period) - 1);
}

/** The dashboard's numbers, all from the server's own call log. */
export function summarize(input: {
  period: Period;
  now: Date;
  daily: readonly DailyCalls[];
  /** The wallets that paid in the period. */
  wallets: Wallets;
  payments: Payment[];
  tools: ReadonlyArray<{ name: string; priceUsdt: number }>;
  baseFacilitatorUrl?: string;
}): Dashboard {
  const today = utcDay(input.now);
  const start = periodStart(input.period, input.now);
  const rows = input.daily.filter((row) => !start || row.day >= start);
  const total = (key: "paidCalls" | "revenueUsd" | "failedCalls") =>
    rows.reduce((sum, row) => sum + row[key], 0);

  const price = new Map(input.tools.map((t) => [t.name, t.priceUsdt]));
  const byTool = new Map<string, ToolRow>();
  for (const row of rows) {
    if (row.paidCalls === 0 && row.failedCalls === 0) continue;
    const tool = byTool.get(row.toolName) ?? {
      name: row.toolName,
      earnedUsd: 0,
      paidCalls: 0,
      failedCalls: 0,
      priceUsd: price.get(row.toolName),
    };
    tool.earnedUsd += row.revenueUsd;
    tool.paidCalls += row.paidCalls;
    tool.failedCalls += row.failedCalls;
    byTool.set(row.toolName, tool);
  }

  const firstPaidDay = rows
    .filter((row) => row.paidCalls > 0)
    .reduce((first, row) => (row.day < first ? row.day : first), today);

  return {
    period: input.period,
    today,
    earnedUsd: total("revenueUsd"),
    paidCalls: total("paidCalls"),
    failedCalls: total("failedCalls"),
    trialCalls: rows.reduce((sum, row) => sum + row.trialCalls, 0),
    wallets: input.wallets,
    ...earnedBars(rows, start ?? firstPaidDay, today),
    tools: [...byTool.values()].sort(
      (a, b) => b.earnedUsd - a.earnedUsd || b.paidCalls - a.paidCalls,
    ),
    payments: input.payments,
    // The fee is per calendar month, whatever period is shown.
    fee: cdpFeeEstimate(input.daily, today, input.baseFacilitatorUrl),
  };
}

/**
 * Earnings from `start` to `today`, with a bar for days that earned nothing.
 * Long ranges are summed per week (from Monday) or month, so the chart stays
 * readable.
 */
function earnedBars(
  rows: readonly DailyCalls[],
  start: string,
  today: string,
): Pick<Dashboard, "barUnit" | "bars"> {
  const days = (Date.parse(today) - Date.parse(start)) / 86_400_000 + 1;
  const barUnit = days <= 92 ? "day" : days <= 730 ? "week" : "month";

  const barStart = (day: string) => {
    if (barUnit === "day") return day;
    if (barUnit === "month") return `${day.slice(0, 7)}-01`;
    const weekday = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
    return dayBefore(day, weekday);
  };

  const bars = new Map<string, Bar>();
  for (let back = days - 1; back >= 0; back--) {
    const day = dayBefore(today, back);
    const bar = bars.get(barStart(day));
    if (bar) bar.to = day;
    else bars.set(barStart(day), { from: day, to: day, earnedUsd: 0 });
  }
  for (const row of rows) {
    const bar = bars.get(barStart(row.day));
    if (bar) bar.earnedUsd += row.revenueUsd;
  }
  return { barUnit, bars: [...bars.values()] };
}
