#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import * as p from "@clack/prompts";
import {
  type Answers,
  CHAINS,
  type Chain,
  chainsProblem,
  nameProblem,
  needsBaseForTests,
  priceProblem,
  toolNameProblem,
} from "./answers.js";
import { createProject, folderProblem, npm } from "./create.js";
import { latestRelease } from "./template.js";

const HELP = `Create a paid MCP server from https://github.com/paidmcp/template, in test mode.

  npm create paidmcp@latest [name]

It asks for whatever you do not pass. After npm create, options need a -- first:

  npm create paidmcp@latest weather-tools -- --chains base,solana --tool get_forecast --price 0.01 --wallet new

  --chains <list>   ${CHAINS.join(", ")} (comma-separated)
  --tool <name>     name of your first paid tool
  --price <usd>     price per call in dollars, like 0.01
  --wallet <kind>   new: create a receiving wallet
                    own: you add your own seed phrase to .env
  --yes             use a default for anything not passed, and ask nothing
  --no-install      do not install dependencies
  --ref <ref>       template tag or branch (default: the latest release)
  --help, --version`;

const DEFAULTS = {
  name: "my-paid-mcp",
  chains: ["base"] as Chain[],
  tool: "my_tool",
  price: "0.01",
  wallet: "new" as const,
};

/** An expected problem: printed as one line, without a stack trace. */
class Stop extends Error {}

const CHAIN_LABEL: Record<Chain, { label: string; hint?: string }> = {
  base: { label: "Base" },
  solana: { label: "Solana" },
  polygon: { label: "Polygon", hint: "live mode only" },
  arbitrum: { label: "Arbitrum", hint: "live mode only" },
  plasma: { label: "Plasma", hint: "live mode only" },
};

function readArgs() {
  try {
    return parseArgs({
      allowPositionals: true,
      allowNegative: true,
      options: {
        chains: { type: "string" },
        tool: { type: "string" },
        price: { type: "string" },
        wallet: { type: "string" },
        yes: { type: "boolean", short: "y", default: false },
        install: { type: "boolean", default: true },
        ref: { type: "string" },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false },
      },
    });
  } catch (error) {
    throw new Stop(`${(error as Error).message}\nSee --help.`);
  }
}

/** The answer to a question, or a clean exit when the user cancels. */
async function answer<T>(question: Promise<T | symbol>): Promise<T> {
  const value = await question;
  if (p.isCancel(value)) {
    p.cancel("Cancelled. Nothing was created.");
    process.exit(1);
  }
  return value as T;
}

async function askForAnswers(
  args: ReturnType<typeof readArgs>,
): Promise<Answers> {
  const { values, positionals } = args;
  if (positionals.length > 1) {
    throw new Stop(`One project name, not ${positionals.length}. See --help.`);
  }
  const chainList = values.chains
    ?.split(",")
    .map((chain) => chain.trim().toLowerCase())
    .filter(Boolean);
  const projectProblem = (name: string) =>
    nameProblem(name) ?? folderProblem(name);

  // Check everything that was passed before asking for the rest.
  const check = (label: string, problem: string | undefined) => {
    if (problem) throw new Stop(`${label}: ${problem}`);
  };
  if (positionals[0]) check("Project name", projectProblem(positionals[0]));
  if (chainList) check("--chains", chainsProblem(chainList));
  if (values.tool) check("--tool", toolNameProblem(values.tool));
  if (values.price) check("--price", priceProblem(values.price));
  if (values.wallet && !["new", "own"].includes(values.wallet)) {
    throw new Stop("--wallet: use new or own.");
  }

  const missing = [
    ...(positionals[0] ? [] : ["a project name"]),
    ...(["chains", "tool", "price", "wallet"] as const)
      .filter((key) => !values[key])
      .map((key) => `--${key}`),
  ];
  const ask = !values.yes;
  if (ask && missing.length > 0 && !process.stdin.isTTY) {
    throw new Stop(
      `There is no terminal to ask questions in. Pass ${missing.join(", ")}, or --yes to use defaults.`,
    );
  }

  const text = (
    message: string,
    placeholder: string,
    problem: (value: string) => string | undefined,
  ) =>
    answer<string>(
      p.text({
        message,
        placeholder,
        validate: (value) => problem((value ?? "").trim()),
      }),
    ).then((value) => value.trim());

  const name =
    positionals[0] ??
    (ask
      ? await text("Project name", "weather-tools", projectProblem)
      : DEFAULTS.name);
  check("Project name", projectProblem(name));

  const chains =
    (chainList as Chain[] | undefined) ??
    (ask
      ? await answer<Chain[]>(
          p.multiselect({
            message:
              "Which chains will you accept payment on? (space to select)",
            options: CHAINS.map((value) => ({ value, ...CHAIN_LABEL[value] })),
            initialValues: DEFAULTS.chains,
            required: true,
          }),
        )
      : DEFAULTS.chains);
  const toolName =
    values.tool ??
    (ask
      ? await text(
          "Name of your first paid tool",
          "get_forecast",
          toolNameProblem,
        )
      : DEFAULTS.tool);
  const price =
    values.price ??
    (ask
      ? await text("Price per call, in dollars", "0.01", priceProblem)
      : DEFAULTS.price);
  const wallet =
    (values.wallet as Answers["wallet"] | undefined) ??
    (ask
      ? await answer<Answers["wallet"]>(
          p.select({
            message: "Receiving wallet",
            options: [
              { value: "new", label: "Create a new one" },
              { value: "own", label: "I will add my own seed phrase" },
            ],
          }),
        )
      : DEFAULTS.wallet);

  return { name, chains, toolName, priceUsd: Number(price), wallet };
}

/** Runs one step behind a spinner that says how it went. */
async function step<T>(
  doing: string,
  done: string,
  run: () => Promise<T>,
): Promise<T> {
  const spinner = p.spinner();
  spinner.start(doing);
  try {
    const result = await run();
    spinner.stop(done);
    return result;
  } catch (error) {
    spinner.error(`${doing}: failed`);
    throw error;
  }
}

async function main(): Promise<void> {
  const args = readArgs();
  if (args.values.help) return console.log(HELP);
  if (args.values.version) {
    const pkg = readFileSync(new URL("../package.json", import.meta.url));
    return console.log(JSON.parse(pkg.toString()).version);
  }

  p.intro("Create a paid MCP server");
  const answers = await askForAnswers(args);
  const { name, chains } = answers;

  let ref = args.values.ref;
  if (!ref) {
    ref = await latestRelease();
    if (!ref) {
      ref = "main";
      p.log.info(
        "The template has no release yet, so this uses its main branch.",
      );
    }
  }
  const dir = await step(
    `Downloading the template (${ref})`,
    `Copied the template (${ref}) into ./${name}`,
    () => createProject(answers, ref, {}),
  );

  // From here the project exists, so a failure says how to go on by hand.
  const todo: string[] = [];
  if (!args.values.install) {
    todo.push("npm install");
  } else {
    try {
      await step("Installing dependencies", "Installed dependencies", () =>
        // The dev dependencies run the scripts, also under NODE_ENV=production.
        npm(["install", "--include=dev", "--no-fund", "--no-audit"], dir),
      );
    } catch (error) {
      p.log.error((error as Error).message);
      todo.push("npm install");
    }
  }

  if (answers.wallet === "own") {
    p.log.warn(
      `Created .env in test mode. Put your seed phrase in it, as SEED_PHRASE, before you start the server.`,
    );
  } else if (todo.length > 0) {
    todo.push("npm run setup");
  } else {
    try {
      await step(
        "Creating a receiving wallet",
        "Created .env in test mode with a new receiving wallet",
        () => npm(["run", "setup"], dir),
      );
      p.log.warn(
        `The seed phrase is in ${name}/.env. Back it up: whoever has it controls the wallet, and without it the money is lost.`,
      );
    } catch (error) {
      p.log.error((error as Error).message);
      todo.push("npm run setup");
    }
  }
  if (needsBaseForTests(chains)) {
    p.log.info(
      `${chains.map((chain) => CHAIN_LABEL[chain].label).join(", ")}: no test money there, so Base is on for testing. Set BASE_PAYMENTS="off" in .env when you go live.`,
    );
  }

  const next = [
    [`cd ${name}`, ""],
    ...todo.map((command) => [
      command,
      command === "npm run setup" ? "creates the receiving wallet" : "",
    ]),
    ["npm run dev", "starts the server at /mcp"],
    ["npm run listing", "prints your entry for paidmcp.dev"],
  ];
  const width = Math.max(...next.map(([command]) => command.length));
  p.note(
    next
      .map(([command, about]) =>
        about ? `${command.padEnd(width)}  # ${about}` : command,
      )
      .join("\n"),
    "Next",
  );
  p.outro(
    `Write what ${answers.toolName} does in ${name}/src/tools.ts. The README covers the rest.`,
  );
  if (todo.length > 0 && args.values.install) process.exitCode = 1;
}

main().catch((error: unknown) => {
  if (error instanceof Stop) console.error(error.message);
  else {
    const message = error instanceof Error ? error.message : String(error);
    const cause = error instanceof Error && error.cause;
    console.error(
      cause instanceof Error ? `${message}: ${cause.message}` : message,
    );
  }
  process.exitCode = 1;
});
