import { extract } from "tar";

const REPO = "paidmcp/template";

/**
 * Files about the template itself, not about a server made from it. `create`
 * is this package.
 */
const LEFT_OUT = [
  "create",
  ".github/workflows/create.yml",
  "CHANGELOG.md",
  "CODE_OF_CONDUCT.md",
  "CONTRIBUTING.md",
];

type Fetch = typeof fetch;

/**
 * The tag of the template's latest release, or undefined when it has none.
 * It reads where github.com redirects to, because GitHub's API refuses
 * callers without an account after 60 requests an hour.
 */
export async function latestRelease(
  fetcher: Fetch = fetch,
): Promise<string | undefined> {
  const url = `https://github.com/${REPO}/releases/latest`;
  const res = await fetcher(url, { method: "HEAD", redirect: "manual" });
  const location = res.headers.get("location") ?? "";
  const tag = /\/releases\/tag\/([^/?#]+)$/.exec(location)?.[1];
  if (tag) return decodeURIComponent(tag);
  if (/\/releases\/?$/.test(location)) return undefined;
  throw new Error(
    `Could not find the template's latest release: ${url} answered HTTP ${res.status}.`,
  );
}

/** Downloads the template at a tag or branch into `dir`, which must exist. */
export async function downloadTemplate(
  ref: string,
  dir: string,
  fetcher: Fetch = fetch,
): Promise<void> {
  const url = `https://codeload.github.com/${REPO}/tar.gz/${ref.split("/").map(encodeURIComponent).join("/")}`;
  const res = await fetcher(url);
  if (!res.ok || !res.body) {
    throw new Error(
      `Could not download the template: ${url} answered HTTP ${res.status}.`,
    );
  }
  // GitHub puts everything in one top folder, which strip removes. tar
  // refuses paths that leave `dir`; strict also refuses a damaged download.
  await extract({
    input: res.body,
    cwd: dir,
    strip: 1,
    strict: true,
    filter: (path, entry) =>
      !isLeftOut(path) && "type" in entry && isPlain(entry.type),
  });
}

/** Files and folders only: the template has no links. */
const isPlain = (type: unknown) => type === "File" || type === "Directory";

function isLeftOut(path: string): boolean {
  const inside = path.split("/").slice(1).join("/").replace(/\/$/, "");
  return LEFT_OUT.some(
    (left) => inside === left || inside.startsWith(`${left}/`),
  );
}
