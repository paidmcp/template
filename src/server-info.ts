import { readFileSync } from "node:fs";

const pkg = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { name: string; version: string };

/**
 * What the MCP handshake, /.well-known/x402 and the dashboard call this
 * server: the name and version in package.json.
 */
export const SERVER_INFO = { name: pkg.name, version: pkg.version };
