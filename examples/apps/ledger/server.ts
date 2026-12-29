/**
 * A small Streamable HTTP MCP server for the approvals guide, on node:http.
 * Bearer keys identify one of two fictional customers before a fresh MCP
 * transport is made for a request. The books, unlike the transport, live for
 * the server's lifetime: an adjustment posts a balanced pair of lines only
 * in the selected customer's copy. Stigmer, not the MCP server, interprets
 * destructiveHint and asks for approval before calling the tool.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type Server } from "node:http";
import { pathToFileURL } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { ACME, GLOBEX, type LedgerLine, type SampleBook } from "./books.js";

export interface LedgerServerOptions {
  readonly acmeKey: string;
  readonly globexKey: string;
  readonly log?: (line: string) => void;
  readonly now?: () => Date;
}

interface Book {
  readonly accounts: readonly string[];
  readonly lines: LedgerLine[];
}

/** Each instance starts with its own copies of the sample books. */
function bookFrom(sample: SampleBook): Book {
  return { accounts: [...sample.accounts], lines: [...sample.lines] };
}

function digest(key: string): Buffer {
  return createHash("sha256").update(key).digest();
}

/** The HTTP server, not yet listening. Keys must identify customers uniquely. */
export function ledgerServer(options: LedgerServerOptions): Server {
  const { acmeKey, globexKey } = options;
  if (acmeKey.length < 16 || globexKey.length < 16 || /\s/.test(acmeKey) || /\s/.test(globexKey) || acmeKey === globexKey) {
    throw new Error("LEDGER_KEY_ACME and LEDGER_KEY_GLOBEX must be distinct random keys (at least 16 characters, with no whitespace).");
  }
  const tenants = [
    { name: "Acme", key: digest(acmeKey), book: bookFrom(ACME) },
    { name: "Globex", key: digest(globexKey), book: bookFrom(GLOBEX) },
  ];
  const log = options.log ?? (() => {});
  const now = options.now ?? (() => new Date());

  return createServer(async (req, res) => {
    if (req.url?.split("?", 1)[0] !== "/mcp") {
      res.writeHead(404).end();
      return;
    }
    const bearer = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
    const presented = bearer === undefined ? undefined : digest(bearer);
    const caller = presented === undefined ? undefined : tenants.find((tenant) => timingSafeEqual(tenant.key, presented));
    if (caller === undefined) {
      res.writeHead(401, { "Content-Type": "text/plain", "WWW-Authenticate": "Bearer" }).end("This server needs a customer's key.\n");
      return;
    }

    const mcp = tools(caller.book, () => now().toISOString().slice(0, 10), (name) => log(`${name} for ${caller.name}`));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    try {
      await mcp.connect(transport);
      await transport.handleRequest(req, res);
    } catch {
      log("A ledger MCP request failed.");
      if (!res.headersSent) res.writeHead(500);
      res.end();
    } finally {
      await mcp.close();
    }
  });
}

/** All three tools close over one customer's book, not a caller-supplied ID. */
function tools(book: Book, date: () => string, log: (name: string) => void): McpServer {
  const mcp = new McpServer({ name: "ledger", version: "1.0.0" });
  mcp.registerTool("list_accounts", {
    description: "Returns the customer's chart of accounts.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, () => {
    log("list_accounts");
    return result(book.accounts);
  });
  mcp.registerTool("get_ledger", {
    description: "Returns the customer's booked lines for the sample quarter and any posted corrections.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, () => {
    log("get_ledger");
    return result(book.lines);
  });
  mcp.registerTool("post_adjustment", {
    description: "Books a correcting entry moving a positive amount from one account to another, with a reason.",
    inputSchema: {
      from_account: z.string(),
      to_account: z.string(),
      amount: z.number(),
      reason: z.string(),
    },
    annotations: { destructiveHint: true },
  }, ({ from_account, to_account, amount, reason }) => {
    log("post_adjustment");
    if (!book.accounts.includes(from_account)) return refusal(`Unknown from_account: ${from_account}.`);
    if (!book.accounts.includes(to_account)) return refusal(`Unknown to_account: ${to_account}.`);
    if (from_account === to_account) return refusal("to_account must differ from from_account.");
    if (!Number.isFinite(amount) || amount <= 0) return refusal("amount must be a positive number.");
    const bookedOn = date();
    const lines: LedgerLine[] = [
      { date: bookedOn, account: from_account, amount: -amount, memo: reason },
      { date: bookedOn, account: to_account, amount, memo: reason },
    ];
    book.lines.push(...lines);
    return result({ date: bookedOn, from_account, to_account, amount, reason, lines });
  });
  return mcp;
}

function result(value: readonly unknown[] | Record<string, unknown>) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }] };
}

function refusal(text: string) {
  return { isError: true, content: [{ type: "text" as const, text }] };
}

function main(): void {
  const port = Number(process.env.PORT ?? 8788);
  const server = ledgerServer({
    acmeKey: process.env.LEDGER_KEY_ACME ?? "",
    globexKey: process.env.LEDGER_KEY_GLOBEX ?? "",
    log: console.log,
  });
  server.listen(port, () => console.log(`Ledger tools at http://localhost:${port}/mcp.`));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main();
}
