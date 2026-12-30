/**
 * Drive the real HTTP endpoint with the MCP SDK rather than invoking tool
 * handlers directly. Tools must advertise their approval annotations, both
 * keys must select only their own books, and a refusal must leave every line
 * unchanged. The loopback server needs neither Stigmer nor a model key.
 */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { after, before, describe, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ACME, GLOBEX } from "../books.js";
import { ledgerServer } from "../server.js";

const ACME_KEY = "test-acme-key-012345";
const GLOBEX_KEY = "test-globex-key-6789";
const DATE = "2026-12-29";
const keys = { acmeKey: ACME_KEY, globexKey: GLOBEX_KEY };

async function listen(server: Server): Promise<URL> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`);
}

async function stop(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

async function connect(url: URL, token?: string): Promise<Client> {
  const client = new Client({ name: "ledger-test", version: "1.0.0" });
  const headers: Record<string, string> = token === undefined ? {} : { Authorization: `Bearer ${token}` };
  try {
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }));
    return client;
  } catch (error) {
    await client.close();
    throw error;
  }
}

function textOf(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const content = result.content as ReadonlyArray<{ type: string; text?: string }>;
  return content.map((block) => block.text ?? "").join("");
}

async function read(client: Client, name: "list_accounts" | "get_ledger"): Promise<unknown> {
  const response = await client.callTool({ name, arguments: {} });
  assert.notEqual(response.isError, true);
  return JSON.parse(textOf(response));
}

async function adjust(client: Client, args: Record<string, unknown>) {
  return client.callTool({ name: "post_adjustment", arguments: args });
}

const correction = { from_account: "Travel", to_account: "Software", amount: 120, reason: "Reclassify Acme subscription" };

describe("the ledger MCP server", () => {
  const log: string[] = [];
  const server = ledgerServer({ ...keys, now: () => new Date(`${DATE}T10:00:00Z`), log: (line) => log.push(line) });
  let url: URL;
  before(async () => { url = await listen(server); });
  after(async () => { await stop(server); });

  test("requires a known key on every request before any tool runs", async () => {
    for (const token of [undefined, "another-customer-key"]) {
      await assert.rejects(connect(url, token), (error: { code?: number }) => error.code === 401);
    }
    for (const authorization of [undefined, "Bearer wrong", "Basic anything", "Bearer"]) {
      const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
      if (authorization !== undefined) headers.Authorization = authorization;
      const refused = await fetch(url, {
        method: "POST", headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "post_adjustment", arguments: correction } }),
      });
      assert.equal(refused.status, 401);
    }
    assert.deepEqual(log, []);
    assert.equal((await fetch(new URL("/not-mcp", url))).status, 404);
  });

  test("lists all tools and their approval annotations for both customers", async () => {
    for (const key of [ACME_KEY, GLOBEX_KEY]) {
      const client = await connect(url, key);
      try {
        const { tools } = await client.listTools();
        assert.deepEqual(tools.map((tool) => tool.name).sort(), ["get_ledger", "list_accounts", "post_adjustment"]);
        for (const tool of tools) {
          if (tool.name === "post_adjustment") {
            assert.equal(tool.annotations?.destructiveHint, true);
            assert.notEqual(tool.annotations?.readOnlyHint, true);
          } else {
            assert.equal(tool.annotations?.readOnlyHint, true);
            assert.notEqual(tool.annotations?.destructiveHint, true);
          }
        }
      } finally {
        await client.close();
      }
    }
  });

  test("each key sees only its own chart and booked lines", async () => {
    const acme = await connect(url, ACME_KEY);
    const globex = await connect(url, GLOBEX_KEY);
    try {
      assert.deepEqual(await read(acme, "list_accounts"), ACME.accounts);
      assert.deepEqual(await read(acme, "get_ledger"), ACME.lines);
      assert.deepEqual(await read(globex, "list_accounts"), GLOBEX.accounts);
      assert.deepEqual(await read(globex, "get_ledger"), GLOBEX.lines);
      assert.ok(log.includes("list_accounts for Acme"));
      assert.ok(log.includes("get_ledger for Globex"));
      assert.ok(!log.some((line) => line.includes(ACME_KEY) || line.includes(GLOBEX_KEY)));
    } finally {
      await acme.close();
      await globex.close();
    }
  });

  test("refuses invalid accounts and amounts without modifying either ledger", async () => {
    const acme = await connect(url, ACME_KEY);
    const globex = await connect(url, GLOBEX_KEY);
    try {
      for (const { client, args, message } of [
        { client: acme, args: { ...correction, from_account: "Warehouse Supplies" }, message: /from_account/ },
        { client: globex, args: { ...correction, to_account: "Office Supplies" }, message: /to_account/ },
        { client: acme, args: { ...correction, from_account: "__proto__" }, message: /from_account/ },
        { client: acme, args: { ...correction, to_account: "Travel" }, message: /to_account/ },
        { client: acme, args: { ...correction, amount: 0 }, message: /amount/ },
        { client: acme, args: { ...correction, amount: -1 }, message: /amount/ },
        { client: acme, args: { ...correction, amount: "120" }, message: /amount/ },
      ]) {
        const reply = await adjust(client, args);
        assert.equal(reply.isError, true);
        assert.match(textOf(reply), message);
      }
      assert.deepEqual(await read(acme, "get_ledger"), ACME.lines);
      assert.deepEqual(await read(globex, "get_ledger"), GLOBEX.lines);
    } finally {
      await acme.close();
      await globex.close();
    }
  });

  test("posts balanced corrections only to the key's ledger and keeps them across requests", async () => {
    const acme = await connect(url, ACME_KEY);
    const globex = await connect(url, GLOBEX_KEY);
    try {
      const lines = [
        { date: DATE, account: "Travel", amount: -120, memo: correction.reason },
        { date: DATE, account: "Software", amount: 120, memo: correction.reason },
      ];
      const reply = await adjust(acme, correction);
      assert.notEqual(reply.isError, true);
      assert.deepEqual(JSON.parse(textOf(reply)), { date: DATE, ...correction, lines });
      assert.deepEqual(await read(acme, "get_ledger"), [...ACME.lines, ...lines]);
      assert.deepEqual(await read(globex, "get_ledger"), GLOBEX.lines);
      const otherCorrection = { ...correction, amount: 95.5, reason: "Reclassify Globex subscription" };
      const otherLines = [
        { date: DATE, account: "Travel", amount: -95.5, memo: otherCorrection.reason },
        { date: DATE, account: "Software", amount: 95.5, memo: otherCorrection.reason },
      ];
      const otherReply = await adjust(globex, otherCorrection);
      assert.notEqual(otherReply.isError, true);
      assert.deepEqual(JSON.parse(textOf(otherReply)), { date: DATE, ...otherCorrection, lines: otherLines });
      assert.deepEqual(await read(globex, "get_ledger"), [...GLOBEX.lines, ...otherLines]);
      assert.deepEqual(await read(acme, "get_ledger"), [...ACME.lines, ...lines]);
    } finally {
      await acme.close();
      await globex.close();
    }
    const returning = await connect(url, ACME_KEY);
    try {
      const lines = await read(returning, "get_ledger");
      assert.ok(Array.isArray(lines));
      assert.equal(lines.length, ACME.lines.length + 2);
    } finally {
      await returning.close();
    }
  });
});

test("a new server starts with the original books, and rejects ambiguous or unusable keys", async () => {
  for (const invalid of [
    { ...keys, acmeKey: "" }, { ...keys, globexKey: "" },
    { ...keys, acmeKey: "with whitespace 123456" }, { ...keys, globexKey: "with whitespace 123456" },
    { ...keys, globexKey: ACME_KEY },
  ]) {
    assert.throws(() => ledgerServer(invalid), /distinct random keys/);
  }
  const server = ledgerServer(keys);
  const url = await listen(server);
  try {
    const client = await connect(url, ACME_KEY);
    try {
      assert.deepEqual(await read(client, "get_ledger"), ACME.lines);
    } finally {
      await client.close();
    }
  } finally {
    await stop(server);
  }
});
