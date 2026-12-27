import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Answers, needsBaseForTests } from "./answers.js";

/**
 * Fills the answers into a freshly downloaded template: its name, its first
 * tool, and an .env in test mode. Throws when the template no longer has the
 * text it replaces, instead of leaving a half-filled project.
 */
export function fillIn(dir: string, answers: Answers, ref: string): void {
  fillPackage(dir, answers.name, ref);
  fillTool(dir, answers);
  const example = readFileSync(join(dir, ".env.example"), "utf8");
  // Only the owner can read it: `npm run setup` adds the seed phrase.
  writeFileSync(join(dir, ".env"), envFile(example, answers), { mode: 0o600 });
}

function fillPackage(dir: string, name: string, ref: string): void {
  const packagePath = join(dir, "package.json");
  const pkg = JSON.parse(readFileSync(packagePath, "utf8"));
  // The version it came from, for when the template has a security notice.
  const description = `Paid MCP server made from paidmcp/template ${pkg.version} (${ref}).`;
  Object.assign(pkg, { name, version: "0.1.0", description });
  writeJson(packagePath, pkg);

  const lockPath = join(dir, "package-lock.json");
  if (!existsSync(lockPath)) return;
  const lock = JSON.parse(readFileSync(lockPath, "utf8"));
  Object.assign(lock, { name, version: "0.1.0" });
  if (lock.packages?.[""]) {
    Object.assign(lock.packages[""], { name, version: "0.1.0" });
  }
  writeJson(lockPath, lock);
}

const writeJson = (path: string, value: unknown) =>
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

function fillTool(dir: string, { toolName, priceUsd }: Answers): void {
  const path = join(dir, "src", "tools.ts");
  let source = readFileSync(path, "utf8");
  const replaceOnce = (pattern: RegExp, text: string) => {
    if (source.match(pattern)?.length !== 1) {
      throw new Error(
        `The template's src/tools.ts is not what this version expects (${pattern.source}). Try npm create paidmcp@latest.`,
      );
    }
    source = source.replace(pattern, () => text);
  };
  replaceOnce(/(?<=^ {4})name: "echo",$/gm, `name: "${toolName}",`);
  replaceOnce(
    /(?<=^ {4})description: "Echoes[^"\n]*",$/gm,
    'description: "TODO: say what this tool does and returns.",',
  );
  replaceOnce(
    /(?<=^ {4})priceUsdt: 0\.001,$/gm,
    `priceUsdt: ${priceUsd.toFixed(6).replace(/\.?0+$/, "")},`,
  );
  writeFileSync(path, source);
}

/** .env.example with the answers, always in test mode. */
export function envFile(example: string, { chains }: Answers): string {
  const onOff = (on: boolean) => (on ? "on" : "off");
  const values = {
    NETWORK_MODE: "test",
    BASE_PAYMENTS: onOff(chains.includes("base") || needsBaseForTests(chains)),
    SOLANA_PAYMENTS: onOff(chains.includes("solana")),
    POLYGON_PAYMENTS: onOff(chains.includes("polygon")),
    ARBITRUM_PAYMENTS: onOff(chains.includes("arbitrum")),
    PLASMA_PAYMENTS: onOff(chains.includes("plasma")),
  };
  let env = example;
  for (const [key, value] of Object.entries(values)) {
    const line = `${key}="${value}"`;
    const pattern = new RegExp(`^${key}=.*$`, "m");
    env = pattern.test(env)
      ? env.replace(pattern, line)
      : `${env.trimEnd()}\n${line}\n`;
  }
  return env;
}
