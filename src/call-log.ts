import { existsSync } from "node:fs";
import Database from "better-sqlite3";
import type { DailyCalls } from "./earnings.js";

/** One settled payment, as the calls table recorded it. */
export type Payment = {
  /** Milliseconds since the epoch. */
  timestamp: number;
  toolName: string;
  amountUsd: number;
  payer: string | null;
  txHash: string | null;
};

export type Wallets = {
  /** Distinct addresses that paid. */
  paying: number;
  /** Those that paid more than once. */
  returning: number;
};

/**
 * Reads the call log the server writes (src/log.ts) without changing it, for
 * `npm run earnings` and `npm run dashboard`. Undefined until the server has
 * run once and created the file.
 */
export function openCallLog(path: string): CallLogReader | undefined {
  return existsSync(path) ? new CallLogReader(path) : undefined;
}

export class CallLogReader {
  private db: Database.Database;

  constructor(path: string) {
    this.db = new Database(path, { readonly: true });
  }

  /** Summed in SQLite, so a long log costs one row per tool and UTC day. */
  daily(): DailyCalls[] {
    return this.db
      .prepare(
        `SELECT date(timestamp / 1000, 'unixepoch') AS day,
                tool_name AS toolName,
                SUM(success = 1 AND is_trial = 0) AS paidCalls,
                COALESCE(SUM(CASE WHEN success = 1 AND is_trial = 0 THEN amount_usdt END), 0) AS revenueUsd,
                SUM(success = 1 AND is_trial = 1) AS trialCalls,
                SUM(success = 0 AND is_trial = 0) AS failedCalls
         FROM calls
         GROUP BY day, tool_name
         ORDER BY day`,
      )
      .all() as DailyCalls[];
  }

  /** The wallets that paid since `since` (milliseconds), or ever. */
  wallets(since = 0): Wallets {
    return this.db
      .prepare(
        `SELECT COUNT(*) AS paying, COALESCE(SUM(payments > 1), 0) AS "returning"
         FROM (SELECT COUNT(*) AS payments
               FROM calls
               WHERE success = 1 AND is_trial = 0
                 AND payer_address IS NOT NULL AND timestamp >= ?
               GROUP BY payer_address)`,
      )
      .get(since) as Wallets;
  }

  /** The latest settled payments, newest first. */
  latestPayments(limit: number): Payment[] {
    return this.db
      .prepare(
        `SELECT timestamp, tool_name AS toolName,
                COALESCE(amount_usdt, 0) AS amountUsd,
                payer_address AS payer, tx_hash AS txHash
         FROM calls
         WHERE success = 1 AND is_trial = 0
         ORDER BY timestamp DESC, id DESC
         LIMIT ?`,
      )
      .all(limit) as Payment[];
  }

  close(): void {
    this.db.close();
  }
}
