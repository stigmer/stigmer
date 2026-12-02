#!/usr/bin/env node
/**
 * The order desk's tool server, as an agent is given it: ORDER_DESK_TOOLS_URL,
 * read from the process environment first, then `.env.local`, then `.env`
 * (the files Next.js reads too), else the public copy Stigmer runs. The same
 * setting names the customers' identity provider: tokens come from
 * `<its origin>/host/token`. When it points at this shop (say
 * `http://localhost:3000/mcp`), the shop's own routes serve both, so the
 * shop must be running.
 *
 *   npm run --silent tools-url        # prints the MCP address, one line
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The public copy of this tool server that Stigmer runs. */
export const PUBLIC_TOOLS_URL = "https://order-desk.stigmer.ai/mcp";

/** `KEY=value` lines of an env file, comments and blank lines skipped, quotes taken off. */
export function readEnvFile(path) {
  if (!existsSync(path)) return {};
  const values = {};
  for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const at = line.indexOf("=");
    if (at <= 0) continue;
    const value = line.slice(at + 1).trim().replace(/^(['"])(.*)\1$/, "$2");
    values[line.slice(0, at).trim()] = value;
  }
  return values;
}

/** The MCP address ORDER_DESK_TOOLS_URL resolves to for the shop at `dir`. */
export function toolsUrl(env = process.env, dir = process.cwd()) {
  for (const value of [env.ORDER_DESK_TOOLS_URL, readEnvFile(join(dir, ".env.local")).ORDER_DESK_TOOLS_URL, readEnvFile(join(dir, ".env")).ORDER_DESK_TOOLS_URL]) {
    if (typeof value === "string" && value !== "") return value;
  }
  return PUBLIC_TOOLS_URL;
}

/** Where a customer's token comes from: the tool server's own origin. */
export function tokenUrl(mcpUrl) {
  return new URL("/host/token", mcpUrl).href;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.stdout.write(`${toolsUrl()}\n`);
}
