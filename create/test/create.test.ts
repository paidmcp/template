import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import {
  type Answers,
  chainsProblem,
  nameProblem,
  priceProblem,
  toolNameProblem,
} from "../src/answers.js";
import { createProject, folderProblem } from "../src/create.js";
import { envFile } from "../src/project.js";
import { latestRelease } from "../src/template.js";

const repo = resolve(import.meta.dirname, "..", "..");
const cli = resolve(import.meta.dirname, "..", "src", "cli.ts");

let dir = "";
let archive: Buffer;
before(() => {
  dir = mkdtempSync(join(tmpdir(), "create-paidmcp-"));
  archive = pack(join(dir, "pack"), (top) => {
    // The template in this checkout, so a change that breaks the command
    // fails here. Tracked and new files, as a GitHub archive would have them.
    const files = execFileSync(
      "git",
      ["ls-files", "--cached", "--others", "--exclude-standard"],
      { cwd: repo, encoding: "utf8" },
    );
    for (const file of files.trim().split("\n")) {
      if (existsSync(join(repo, file))) {
        cpSync(join(repo, file), join(top, file), { recursive: true });
      }
    }
  });
});
after(() => rmSync(dir, { recursive: true, force: true }));

/** A .tar.gz with one top folder, like the ones GitHub serves. */
function pack(work: string, fill: (top: string) => void): Buffer {
  mkdirSync(join(work, "template-0.7.0"), { recursive: true });
  fill(join(work, "template-0.7.0"));
  execFileSync("tar", ["-czf", "out.tgz", "template-0.7.0"], { cwd: work });
  return readFileSync(join(work, "out.tgz"));
}

const answers = (over: Partial<Answers> = {}): Answers => ({
  name: "weather-tools",
  chains: ["base", "solana"],
  toolName: "get_forecast",
  priceUsd: 0.01,
  wallet: "new",
  ...over,
});

/** Stands in for GitHub: serves `body` and records what was asked for. */
function github(body: Buffer | null, status = 200) {
  const asked: string[] = [];
  const fetcher = (async (url: string) => {
    asked.push(url);
    return new Response(body ? new Uint8Array(body) : null, { status });
  }) as unknown as typeof fetch;
  return { asked, fetcher };
}

const folder = (name: string) => {
  mkdirSync(join(dir, name));
  return join(dir, name);
};

const envOf = (project: string) => readFileSync(join(project, ".env"), "utf8");

describe("a new project", () => {
  let project = "";
  let asked: string[] = [];
  before(async () => {
    const hub = github(archive);
    asked = hub.asked;
    project = await createProject(answers(), "v0.7.0", {
      parent: folder("new"),
      fetcher: hub.fetcher,
    });
  });

  test("is the template at the asked version, without its own paperwork", () => {
    assert.deepEqual(asked, [
      "https://codeload.github.com/paidmcp/template/tar.gz/v0.7.0",
    ]);
    for (const file of [
      "src/server.ts",
      ".gitignore",
      "LICENSE",
      "README.md",
    ]) {
      assert.ok(existsSync(join(project, file)), file);
    }
    for (const file of ["create", "CHANGELOG.md", "CONTRIBUTING.md"]) {
      assert.ok(!existsSync(join(project, file)), file);
    }
    assert.deepEqual(readdirSync(join(project, ".github", "workflows")), [
      "ci.yml",
    ]);
    // Nothing else is left next to it.
    assert.deepEqual(readdirSync(join(dir, "new")), ["weather-tools"]);
  });

  test("has the chosen name, tool and price", () => {
    const read = (file: string) =>
      JSON.parse(readFileSync(join(project, file), "utf8"));
    const pkg = read("package.json");
    const lock = read("package-lock.json");
    assert.equal(pkg.name, "weather-tools");
    assert.equal(pkg.version, "0.1.0");
    assert.match(
      pkg.description,
      /paidmcp\/template \d+\.\d+\.\d+ \(v0\.7\.0\)/,
    );
    assert.equal(lock.name, "weather-tools");
    assert.equal(lock.packages[""].name, "weather-tools");
    assert.deepEqual(lock.packages[""].dependencies, pkg.dependencies);

    const tools = readFileSync(join(project, "src", "tools.ts"), "utf8");
    assert.match(tools, /^ {4}name: "get_forecast",$/m);
    assert.match(tools, /^ {4}priceUsdt: 0\.01,$/m);
    assert.match(tools, /^ {4}description: "TODO: /m);
    assert.doesNotMatch(tools, /name: "echo"/);
  });

  test("is in test mode, with the chosen chains and no seed phrase yet", () => {
    const env = envOf(project);
    assert.match(env, /^NETWORK_MODE="test"$/m);
    assert.match(env, /^SEED_PHRASE=""$/m);
    assert.match(env, /^BASE_PAYMENTS="on"$/m);
    assert.match(env, /^SOLANA_PAYMENTS="on"$/m);
    for (const chain of ["POLYGON", "ARBITRUM", "PLASMA"]) {
      assert.match(env, new RegExp(`^${chain}_PAYMENTS="off"$`, "m"));
    }
    if (process.platform !== "win32") {
      assert.equal(statSync(join(project, ".env")).mode & 0o777, 0o600);
    }
    // The template's .gitignore keeps it out of git.
    assert.match(readFileSync(join(project, ".gitignore"), "utf8"), /^\.env$/m);
  });
});

describe("what goes wrong", () => {
  test("a failed download leaves nothing behind", async () => {
    const parent = folder("failed");
    await assert.rejects(
      createProject(answers(), "v9", {
        parent,
        fetcher: github(null, 404).fetcher,
      }),
      /HTTP 404/,
    );
    await assert.rejects(
      createProject(answers(), "v0.7.0", {
        parent,
        fetcher: github(archive.subarray(0, archive.length / 2)).fetcher,
      }),
    );
    assert.deepEqual(readdirSync(parent), []);
  });

  test("a template it cannot fill in is refused, not half-filled", async () => {
    const parent = folder("changed");
    const changed = pack(join(dir, "changed-pack"), (top) => {
      mkdirSync(join(top, "src"));
      writeFileSync(join(top, "package.json"), `{"version":"9.0.0"}`);
      writeFileSync(join(top, ".env.example"), "");
      writeFileSync(join(top, "src", "tools.ts"), "export const tools = [];\n");
    });
    await assert.rejects(
      createProject(answers(), "v9", {
        parent,
        fetcher: github(changed).fetcher,
      }),
      /src\/tools\.ts is not what this version expects/,
    );
    assert.deepEqual(readdirSync(parent), []);
  });

  test("links in an archive are not created", async () => {
    const parent = folder("links");
    const linked = pack(join(dir, "links-pack"), (top) => {
      for (const file of ["package.json", ".env.example", "src/tools.ts"]) {
        cpSync(join(repo, file), join(top, file));
      }
      symlinkSync("/etc", join(top, "outside"));
    });
    const project = await createProject(answers(), "x", {
      parent,
      fetcher: github(linked).fetcher,
    });
    assert.deepEqual(readdirSync(project).sort(), [
      ".env",
      ".env.example",
      "package.json",
      "src",
    ]);
  });

  test("a folder with files in it is never touched", async () => {
    const parent = folder("taken");
    mkdirSync(join(parent, "weather-tools"));
    assert.equal(folderProblem("weather-tools", parent), undefined);
    writeFileSync(join(parent, "weather-tools", "mine.txt"), "keep");
    const hub = github(archive);
    await assert.rejects(
      createProject(answers(), "v0.7.0", { parent, fetcher: hub.fetcher }),
      /already exists and is not empty/,
    );
    assert.deepEqual(hub.asked, []);
    assert.deepEqual(readdirSync(join(parent, "weather-tools")), ["mine.txt"]);
  });
});

describe("the .env", () => {
  test("keeps Base on for testing when no chosen chain has test money", () => {
    const env = (chains: Answers["chains"]) =>
      envFile('BASE_PAYMENTS="on"\n', answers({ chains }));
    assert.match(env(["polygon", "plasma"]), /^BASE_PAYMENTS="on"$/m);
    assert.match(env(["solana"]), /^BASE_PAYMENTS="off"$/m);
    // A setting the template's example does not have yet is added.
    assert.match(env(["solana"]), /^PLASMA_PAYMENTS="off"$/m);
  });

  test("is in test mode even if the example is not", () => {
    assert.match(
      envFile('NETWORK_MODE="live"\n', answers()),
      /^NETWORK_MODE="test"$/m,
    );
  });
});

describe("the latest release", () => {
  const redirect = (location: string, status = 302) =>
    latestRelease(
      (async () =>
        new Response(null, {
          status,
          headers: location ? { location } : {},
        })) as unknown as typeof fetch,
    );
  const releases = "https://github.com/paidmcp/template/releases";

  test("is read from where GitHub redirects", async () => {
    assert.equal(await redirect(`${releases}/tag/v0.7.0`), "v0.7.0");
    // GitHub sends a repository without releases to the empty list.
    assert.equal(await redirect(releases), undefined);
    await assert.rejects(redirect("", 503), /HTTP 503/);
  });
});

describe("the checks on answers", () => {
  test("accept what the template can use and refuse the rest", () => {
    for (const name of ["weather-tools", "a", "x402.server_2"]) {
      assert.equal(nameProblem(name), undefined, name);
    }
    for (const name of ["", ".", "..", "../up", "a/b", "Upper", "-x", "a b"]) {
      assert.ok(nameProblem(name), name);
    }
    assert.equal(toolNameProblem("get_forecast"), undefined);
    for (const name of ["", "1st", "a b", 'x",evil:"', "a".repeat(65)]) {
      assert.ok(toolNameProblem(name), name);
    }
    for (const price of ["0.01", "1", "10", "0.000001"]) {
      assert.equal(priceProblem(price), undefined, price);
    }
    for (const price of [
      "",
      "0",
      "0.0",
      "-1",
      "1e3",
      "0.0000001",
      "11",
      "$1",
    ]) {
      assert.ok(priceProblem(price), price);
    }
    assert.equal(chainsProblem(["base", "plasma"]), undefined);
    assert.ok(chainsProblem([]));
    assert.match(chainsProblem(["base", "doge"])!, /Unknown chain: doge/);
  });
});

describe("the command", () => {
  const run = (...args: string[]) =>
    spawnSync(
      process.execPath,
      ["--import", import.meta.resolve("tsx"), cli, ...args],
      { cwd: dir, encoding: "utf8", input: "" },
    );

  test("without a terminal, names what is missing instead of hanging", () => {
    const { status, stderr } = run("my-server", "--chains", "base");
    assert.equal(status, 1);
    assert.match(stderr, /Pass --tool, --price, --wallet, or --yes/);
  });

  test("refuses a bad option before it downloads anything", () => {
    for (const [args, message] of [
      [["../up", "--yes"], /Project name: /],
      [["x", "--yes", "--price", "0"], /--price: /],
      [["x", "--yes", "--chains", "doge"], /--chains: Unknown chain/],
      [["x", "--yes", "--wallet", "mine"], /--wallet: /],
      [["x", "--live"], /Unknown option '--live'/],
    ] as const) {
      const { status, stderr } = run(...args);
      assert.equal(status, 1);
      assert.match(stderr, message);
      assert.doesNotMatch(stderr, /\n\s+at /);
    }
    assert.ok(!existsSync(join(dir, "x")));
  });

  test("prints its help and version", () => {
    assert.match(run("--help").stdout, /npm create paidmcp@latest \[name\]/);
    assert.match(run("--version").stdout, /^\d+\.\d+\.\d+\n$/);
  });
});
