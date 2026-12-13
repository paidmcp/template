import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { config } from "../config.js";
import { badgeMarkdown, draftListing, listingProblems } from "../listing.js";
import { paymentOptions, payToByChain } from "../payments.js";
import { tools } from "../tools.js";
import { getReceiverAddress, getSolanaReceiverAddress } from "../wallet.js";

// Prints this server's entry for the PaidMCP directory. Example:
//   npm run listing -- --endpoint https://my-server.example.com \
//     --name "My Server" --tagline "What it does" --author my-team --tags data,crypto
const { values } = parseArgs({
  options: {
    endpoint: { type: "string" },
    id: { type: "string" },
    name: { type: "string" },
    tagline: { type: "string" },
    description: { type: "string" },
    author: { type: "string" },
    github: { type: "string" },
    tags: { type: "string" },
  },
});

type Package = {
  author?: string | { name?: string };
  repository?: string | { url?: string };
};
const pkg = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as Package;
const repository =
  typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
const github = repository
  ?.replace(/^git\+/, "")
  .replace(/\.git$/, "")
  .match(/^https:\/\/github\.com\/.+/)?.[0];
const author = typeof pkg.author === "string" ? pkg.author : pkg.author?.name;

// The same payment options the server's 402 responses are built from, so the
// listed wallets are the ones the server asks to be paid at.
const receivers = {
  evm: await getReceiverAddress(),
  solana: getSolanaReceiverAddress(),
};

const entry = draftListing({
  fields: {
    endpoint: values.endpoint,
    id: values.id,
    name: values.name,
    tagline: values.tagline,
    description: values.description,
    author: values.author ?? author,
    github: values.github ?? github,
    tags: values.tags
      ?.split(",")
      .map((tag) => tag.trim())
      .filter(Boolean),
  },
  tools,
  chains: paymentOptions(receivers).map((option) => option.chain),
  payTo: payToByChain(receivers),
  freeTrialCalls: config.FREE_TRIAL_CALLS,
  today: new Date().toISOString().slice(0, 10),
});

console.log(JSON.stringify(entry, null, 2));

// Everything below goes to stderr, so the entry can be piped to a file.
const note = (line = "") => console.error(line);
const problems = listingProblems(entry);
note();
if (config.NETWORK_MODE === "test") {
  note(
    "This server is in test mode. The directory lists servers that take real payments: set NETWORK_MODE=live and run this again before you submit.",
  );
}
if (problems.length > 0) {
  note("Before you submit:");
  for (const problem of problems) note(`  - ${problem}`);
  note(
    "Pass --endpoint, --name, --tagline, --description, --author, --github and --tags to fill these in.",
  );
}
note(
  "To list the server: add this entry to the mcps array of directory.json in a fork of https://github.com/paidmcp/directory and open a pull request. Its CI checks your live endpoint.",
);
if (!entry.id.includes("<")) {
  note(`Once it is listed, this badge works in your README:`);
  note(`  ${badgeMarkdown(entry.id)}`);
}
