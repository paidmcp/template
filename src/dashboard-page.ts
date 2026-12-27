import { type Bar, type Dashboard, PERIODS, type Period } from "./dashboard.js";
import { feeSentence, usd } from "./earnings.js";

/**
 * The dashboard as one HTML page. It has no script and loads nothing, so the
 * Content-Security-Policy it is served with can forbid both.
 */

const PERIOD_LABEL: Record<Period, string> = {
  "7": "7 days",
  "30": "30 days",
  all: "All time",
};

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );

const count = (value: number) => value.toLocaleString("en-US");

/** A price as written in src/tools.ts: $0.001, $0.05, $2. */
const price = (value: number) => `$${value.toFixed(6).replace(/\.?0+$/, "")}`;

const dayLabel = (day: string, options: Intl.DateTimeFormatOptions = {}) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    ...options,
  });

/** 0x71C4…9e4A. The whole value is in the title. */
const short = (value: string | null) =>
  value === null
    ? "–"
    : value.length <= 13
      ? escapeHtml(value)
      : `<span title="${escapeHtml(value)}">${escapeHtml(value.slice(0, 6))}…${escapeHtml(value.slice(-4))}</span>`;

/** The top of the chart: the next 1, 2 or 5 times a power of ten. */
export function axisTop(max: number): number {
  if (max <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(max));
  const step = [1, 2, 5, 10].find((s) => s * power >= max * (1 - 1e-9))!;
  return step * power;
}

const barLabel = (bar: Bar) => {
  const year: Intl.DateTimeFormatOptions = { year: "numeric" };
  return bar.from === bar.to
    ? dayLabel(bar.from, year)
    : `${dayLabel(bar.from)} – ${dayLabel(bar.to, year)}`;
};

function chart({ bars, barUnit, today }: Dashboard): string {
  const top = axisTop(Math.max(...bars.map((bar) => bar.earnedUsd)));
  const years = bars[0].from.slice(0, 4) !== today.slice(0, 4);
  const axis = (bar: Bar) =>
    dayLabel(bar.from, years ? { year: "numeric" } : {});
  const middle =
    bars.length > 2 ? [bars[Math.floor((bars.length - 1) / 2)]] : [];
  const ends = bars.length > 1 ? [bars[0], ...middle, bars.at(-1)!] : bars;

  const columns = bars
    .map((bar, i) => {
      const height = (bar.earnedUsd / top) * 100;
      const side =
        i < bars.length / 4
          ? " left"
          : i >= (bars.length * 3) / 4
            ? " right"
            : "";
      return `<div class="slot" tabindex="0" role="img" aria-label="${barLabel(bar)}: ${usd(bar.earnedUsd)}"><i style="height:${height.toFixed(2)}%"></i><span class="tip${side}" aria-hidden="true"><b>${usd(bar.earnedUsd)}</b> ${barLabel(bar)}</span></div>`;
    })
    .join("");

  return `<section>
<h2>Earned per ${barUnit}</h2>
<div class="chart">
<div class="scale" aria-hidden="true"><span>${price(top)}</span><span>${price(top / 2)}</span><span>$0</span></div>
<div class="plot">${columns}</div>
<div class="axis" aria-hidden="true">${ends.map((bar) => `<span>${axis(bar)}</span>`).join("")}</div>
</div>
<details><summary>Show as a table</summary>
<div class="scroll"><table><thead><tr><th>${barUnit === "day" ? "Day" : "Dates"} (UTC)</th><th class="num">Earned</th></tr></thead><tbody>
${[...bars]
  .reverse()
  .map(
    (bar) =>
      `<tr><td>${barLabel(bar)}</td><td class="num">${usd(bar.earnedUsd)}</td></tr>`,
  )
  .join("\n")}
</tbody></table></div></details>
</section>`;
}

const tile = (label: string, value: string, note: string) =>
  `<div class="tile"><span>${label}</span><b>${value}</b><small>${note}</small></div>`;

function toolTable(tools: Dashboard["tools"]): string {
  return `<section>
<h2>By tool</h2>
<div class="scroll"><table><thead><tr><th>Tool</th><th class="num">Earned</th><th class="num">Paid calls</th><th class="num">Price now</th><th class="num">Failed, not charged</th></tr></thead><tbody>
${tools
  .map(
    (tool) =>
      `<tr><td class="mono">${escapeHtml(tool.name)}</td><td class="num">${usd(tool.earnedUsd)}</td><td class="num">${count(tool.paidCalls)}</td><td class="num">${tool.priceUsd === undefined ? "removed" : price(tool.priceUsd)}</td><td class="num">${count(tool.failedCalls)}</td></tr>`,
  )
  .join("\n")}
</tbody></table></div>
</section>`;
}

function paymentTable(payments: Dashboard["payments"]): string {
  return `<section>
<h2>Latest payments</h2>
<div class="scroll"><table><thead><tr><th>When (UTC)</th><th>Tool</th><th class="num">Amount</th><th>From</th><th>Transaction</th></tr></thead><tbody>
${payments
  .map(
    (payment) =>
      `<tr><td>${new Date(payment.timestamp).toISOString().slice(0, 16).replace("T", " ")}</td><td class="mono">${escapeHtml(payment.toolName)}</td><td class="num">${price(payment.amountUsd)}</td><td class="mono">${short(payment.payer)}</td><td class="mono">${short(payment.txHash)}</td></tr>`,
  )
  .join("\n")}
</tbody></table></div>
</section>`;
}

/** `data` is undefined until the server has created its call log. */
export function dashboardPage(
  server: { name: string; mode: "test" | "live" },
  data: Dashboard | undefined,
  period: Period,
): string {
  const name = escapeHtml(server.name);
  const nav = PERIODS.map(
    (p) =>
      `<a href="/?period=${p}"${p === period ? ' aria-current="page"' : ""}>${PERIOD_LABEL[p]}</a>`,
  ).join("");
  const during = period === "all" ? "all time" : `last ${period} days`;

  let body: string;
  if (!data) {
    body = `<p class="empty">No call log yet. It is created when the server first runs: start it with <code>npm run dev</code>, then reload this page.</p>`;
  } else {
    const { paying, returning } = data.wallets;
    body = `<div class="tiles">
${tile("Earned", usd(data.earnedUsd), during)}
${tile("Paid calls", count(data.paidCalls), "settled")}
${tile("Paying wallets", count(paying), `${count(returning)} paid more than once`)}
${tile("Failed calls", count(data.failedCalls), "not charged")}
</div>
${
  data.paidCalls > 0
    ? chart(data)
    : `<p class="empty">No paid calls settled ${period === "all" ? "yet" : `in the ${during}`}.</p>`
}
${data.tools.length > 0 ? toolTable(data.tools) : ""}
${data.payments.length > 0 ? paymentTable(data.payments) : ""}
<footer>
${data.trialCalls > 0 ? `<p>Free trial calls, ${during}: ${count(data.trialCalls)}.</p>` : ""}
${data.fee ? `<p>${feeSentence(data.fee)}</p>` : ""}
<p>Amounts are each call's listed price when it settled, from this server's own call log. Days are UTC. Reload for new calls.</p>
</footer>`;
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name} · dashboard</title>
<style>${CSS}</style>
</head>
<body>
<main>
<header><h1>${name}</h1><span class="pill">${server.mode === "live" ? "Live mode" : "Test mode"}</span><nav aria-label="Period">${nav}</nav></header>
${body}
</main>
</body>
</html>
`;
}

const CSS = `
:root{color-scheme:light;--bg:#f5f6f0;--card:#fff;--soft:#eceee5;--ink:#11130f;--muted:#4d5248;--line:#dde0d4;--edge:#b8bdae;--bar:#4a6400}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#0b0c0a;--card:#121411;--soft:#1a1c18;--ink:#eef0ea;--muted:#a9aea3;--line:#272a24;--edge:#3d4138;--bar:#84a81c}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,sans-serif}
main{max-width:960px;margin:0 auto;padding:24px 16px 48px;display:grid;grid-template-columns:minmax(0,1fr);gap:16px}
header{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px}
h1{margin:0;font-size:22px;overflow-wrap:anywhere}
h2{margin:0 0 12px;font-size:15px}
.pill{padding:2px 10px;border:1px solid var(--edge);border-radius:99px;font-size:13px;color:var(--muted)}
nav{margin-left:auto;display:flex;gap:2px;padding:2px;border:1px solid var(--line);border-radius:9px;background:var(--soft)}
nav a{padding:6px 12px;border-radius:7px;color:var(--muted);text-decoration:none;font-size:14px}
nav a[aria-current]{background:var(--card);color:var(--ink);box-shadow:0 0 0 1px var(--edge)}
section,.tile,.empty{border:1px solid var(--line);border-radius:12px;background:var(--card);padding:16px}
.empty{margin:0;color:var(--muted)}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
.tile{display:grid;gap:2px;align-content:start}
.tile span,.tile small{color:var(--muted);font-size:13px}
.tile b{font-size:26px;line-height:1.2}
.chart{display:grid;grid-template-columns:auto minmax(0,1fr);gap:6px 8px;padding-top:28px}
.scale{display:flex;flex-direction:column;justify-content:space-between;margin:-8px 0;text-align:right}
.scale,.axis{font-size:12px;line-height:16px;color:var(--muted);font-variant-numeric:tabular-nums}
.plot{height:180px;display:flex;border-bottom:1px solid var(--edge);background:linear-gradient(var(--line),var(--line)) 0 0/100% 1px no-repeat,linear-gradient(var(--line),var(--line)) 0 50%/100% 1px no-repeat}
.slot{position:relative;flex:1 1 0;min-width:0;padding:0 1px;display:flex;align-items:flex-end;justify-content:center;outline-offset:-1px}
.slot i{width:100%;max-width:24px;background:var(--bar);border-radius:4px 4px 0 0}
.slot:hover i,.slot:focus i{opacity:.65}
.tip{display:none;position:absolute;bottom:calc(100% + 4px);left:50%;transform:translateX(-50%);z-index:1;padding:2px 8px;border:1px solid var(--edge);border-radius:6px;background:var(--card);color:var(--muted);font-size:13px;white-space:nowrap;pointer-events:none}
.tip.left{left:0;transform:none}
.tip.right{left:auto;right:0;transform:none}
.tip b{color:var(--ink)}
.slot:hover .tip,.slot:focus .tip{display:block}
.axis{grid-column:2;display:flex;justify-content:space-between}
details{margin-top:12px;font-size:14px}
summary{cursor:pointer;color:var(--muted)}
details .scroll{margin-top:8px;max-height:280px}
.scroll{overflow:auto}
table{width:100%;border-collapse:collapse;font-size:14px}
th,td{padding:8px 12px;text-align:left;white-space:nowrap;border-bottom:1px solid var(--line)}
tr:last-child td{border-bottom:0}
th{font-size:13px;font-weight:500;color:var(--muted)}
.num{text-align:right;font-variant-numeric:tabular-nums}
.mono,code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px}
footer{color:var(--muted);font-size:13px}
footer p{margin:0 0 6px}
`;
