import { spawn } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  rmdirSync,
} from "node:fs";
import { join, resolve } from "node:path";
import type { Answers } from "./answers.js";
import { fillIn } from "./project.js";
import { downloadTemplate } from "./template.js";

/** Why a project cannot be created at `name` in `parent`, or undefined. */
export function folderProblem(
  name: string,
  parent = process.cwd(),
): string | undefined {
  const target = resolve(parent, name);
  if (!existsSync(target)) return undefined;
  try {
    if (readdirSync(target).length === 0) return undefined;
  } catch {
    return `${name} exists and is not a folder.`;
  }
  return `The folder ${name} already exists and is not empty.`;
}

/**
 * Downloads and fills in the template next to the target, then moves it into
 * place, so a failed download leaves nothing behind. Returns the new folder.
 */
export async function createProject(
  answers: Answers,
  ref: string,
  options: { parent?: string; fetcher?: typeof fetch } = {},
): Promise<string> {
  const parent = options.parent ?? process.cwd();
  const problem = folderProblem(answers.name, parent);
  if (problem) throw new Error(problem);
  const target = resolve(parent, answers.name);
  const work = mkdtempSync(join(parent, `.${answers.name}-`));
  try {
    await downloadTemplate(ref, work, options.fetcher);
    fillIn(work, answers, ref);
    if (existsSync(target)) rmdirSync(target); // only ever an empty folder
    renameSync(work, target);
  } catch (error) {
    rmSync(work, { recursive: true, force: true });
    throw error;
  }
  return target;
}

/** Runs npm in the project. Rejects with the end of its output if it fails. */
export function npm(args: string[], cwd: string): Promise<void> {
  return new Promise((done, fail) => {
    // On Windows npm is a .cmd file, which needs a shell. The arguments are
    // fixed in cli.ts, never an answer.
    const child = spawn("npm", args, {
      cwd,
      shell: process.platform === "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const keep = (data: Buffer) => (output = (output + data).slice(-2000));
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("error", fail);
    child.on("close", (code) =>
      code === 0
        ? done()
        : fail(new Error(`npm ${args.join(" ")} failed:\n${output.trim()}`)),
    );
  });
}
