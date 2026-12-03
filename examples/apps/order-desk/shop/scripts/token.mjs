#!/usr/bin/env node
/**
 * One short-lived token for a customer, from the stand-in sign-in of the
 * tool server ORDER_DESK_TOOLS_URL names (scripts/tools-url.mjs): what that
 * customer's own session would hold, for trying the tools as them. It prints
 * the token alone, so it can be piped straight into what reads it and never
 * shown; any trouble goes to stderr.
 *
 *   npm run --silent token -- dana@example.com | <a command that reads a token on stdin>
 */
import { fileURLToPath } from "node:url";
import { tokenUrl, toolsUrl } from "./tools-url.mjs";

/** The token the identity provider at `mcpUrl`'s origin gives `customer`. */
export async function customerToken(customer, mcpUrl = toolsUrl()) {
  const response = await fetch(tokenUrl(mcpUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ user: customer }),
  });
  if (!response.ok) throw new Error(`${tokenUrl(mcpUrl)} answered ${response.status}: ${(await response.text()).trim()}`);
  const { token } = await response.json();
  if (typeof token !== "string" || token === "") throw new Error(`${tokenUrl(mcpUrl)} gave no token`);
  return token;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const customer = process.argv[2] ?? "";
  if (!/^[^\s@]+@[^\s@]+$/.test(customer)) {
    process.stderr.write("Name the customer by email: npm run --silent token -- dana@example.com\n");
    process.exit(2);
  }
  customerToken(customer).then(
    (token) => process.stdout.write(`${token}\n`),
    (error) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exit(1);
    },
  );
}
