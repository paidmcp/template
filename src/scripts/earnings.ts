import { openCallLog } from "../call-log.js";
import { config } from "../config.js";
import { earningsReport } from "../earnings.js";

const log = openCallLog(config.DB_PATH);
if (!log) {
  console.log(
    `No call log yet at ${config.DB_PATH}. It is created when the server first runs.`,
  );
  process.exit(0);
}

for (const line of earningsReport(log.daily(), {
  payers: log.wallets().paying,
  baseFacilitatorUrl: config.BASE_FACILITATOR_URL,
})) {
  console.log(line);
}
