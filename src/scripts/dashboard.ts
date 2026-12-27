import { type IncomingMessage, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { parseArgs } from "node:util";
import { openCallLog } from "../call-log.js";
import { config } from "../config.js";
import { PERIODS, type Period, periodStart, summarize } from "../dashboard.js";
import { dashboardPage } from "../dashboard-page.js";
import { SERVER_INFO } from "../server-info.js";
import { tools } from "../tools.js";

// Serves the call log as a page on this machine only. Example:
//   npm run dashboard -- --port 5000
const { values } = parseArgs({
  options: { port: { type: "string", default: "4022" } },
});
const requestedPort = Number(values.port);
if (
  !Number.isInteger(requestedPort) ||
  requestedPort < 0 ||
  requestedPort > 65535
) {
  console.error(`--port must be a number from 0 to 65535, not ${values.port}`);
  process.exit(1);
}

// The page is income data: no script, nothing loaded, no framing, no cache.
const HEADERS = {
  "cache-control": "no-store",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

const server = createServer((req, res) => {
  const send = (status: number, type: string, body: string) => {
    res.writeHead(status, { ...HEADERS, "content-type": type });
    res.end(req.method === "HEAD" ? undefined : body);
  };
  try {
    if (!isLocalHost(req)) {
      return send(403, "text/plain", "Open the dashboard on localhost.\n");
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      return send(405, "text/plain", "Method not allowed\n");
    }
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname !== "/") return send(404, "text/plain", "Not found\n");
    const asked = url.searchParams.get("period");
    const period = PERIODS.find((p) => p === asked) ?? "30";
    send(200, "text/html; charset=utf-8", render(period));
  } catch (error) {
    console.error("Dashboard error:", error);
    if (!res.headersSent) {
      send(500, "text/plain", "Could not read the call log.\n");
    }
  }
});

/**
 * Only answers requests addressed to this machine by name, so a website
 * whose domain is pointed at 127.0.0.1 cannot read the page from a browser.
 */
function isLocalHost(req: IncomingMessage): boolean {
  const { port } = server.address() as AddressInfo;
  return [`localhost:${port}`, `127.0.0.1:${port}`].includes(
    req.headers.host ?? "",
  );
}

/** Reads the log again for every request, so a reload shows new calls. */
function render(period: Period): string {
  const about = { name: SERVER_INFO.name, mode: config.NETWORK_MODE };
  const log = openCallLog(config.DB_PATH);
  if (!log) return dashboardPage(about, undefined, period);
  try {
    const now = new Date();
    const start = periodStart(period, now);
    return dashboardPage(
      about,
      summarize({
        period,
        now,
        daily: log.daily(),
        wallets: log.wallets(start ? Date.parse(start) : 0),
        payments: log.latestPayments(20),
        tools,
        baseFacilitatorUrl: config.BASE_FACILITATOR_URL,
      }),
      period,
    );
  } finally {
    log.close();
  }
}

server.on("error", (error) => {
  console.error(
    `Could not open the dashboard on port ${requestedPort}: ${error.message}`,
  );
  process.exit(1);
});
// 127.0.0.1, never 0.0.0.0: other machines cannot reach it.
server.listen(requestedPort, "127.0.0.1", () => {
  const { port } = server.address() as AddressInfo;
  console.log(`Dashboard: http://localhost:${port}`);
  console.log(
    `It reads ${config.DB_PATH} and is reachable from this machine only. Stop it with Ctrl+C.`,
  );
});
