/**
 * The shop as it runs: its built app (`npm run build` first) started with
 * `next start` on a free port, asked over HTTP. The stand-in sign-in keeps a
 * customer and shows their orders alone; `POST /host/token` answers
 * `{ token }`, a customer's token and no other field (its README says so), and `/mcp` answers that customer's own orders to it and
 * refuses a caller with no token; with no signing key set, a second copy of
 * the shop accepts the first one's token (the sample's own fixed key), so a
 * restart or a second `next dev` never strands one. The handler's every rule is held in the
 * order desk's own suite (../../__tests__/order-desk.test.ts); this file
 * proves the shop's routes hand it their requests.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const SHOP = fileURLToPath(new URL("..", import.meta.url));
let origin = "";
let app;

/** A port nothing listens on now. */
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/** The built shop started with `next start` on a free port, its signing key and its own key unset; resolves once it answers. */
async function startShop() {
  const port = await freePort();
  const at = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [fileURLToPath(new URL("../node_modules/next/dist/bin/next", import.meta.url)), "start", "-p", String(port), "-H", "127.0.0.1"], {
    cwd: SHOP,
    env: { ...process.env, ORDER_DESK_TOKEN: "", ORDER_DESK_SIGNING_KEY: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      if ((await fetch(at)).ok) break;
    } catch {
      // Not listening yet.
    }
    if (Date.now() > deadline) throw new Error("the shop did not start within a minute; run `npm run build` first");
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return { origin: at, child };
}

/** A token for `user` from the shop at `at`, whose answer is `{ token }` and nothing else. */
async function tokenFrom(at, user) {
  const issued = await fetch(`${at}/host/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ user }),
  });
  assert.equal(issued.status, 200);
  const answer = await issued.json();
  assert.deepEqual(Object.keys(answer), ["token"], "/host/token answers { token } alone, as the shop's README says");
  assert.match(answer.token, /^[\w-]+\.[\w-]+\.[\w-]+$/, "the token is a three-part JWT");
  return answer.token;
}

before(async () => {
  ({ origin, child: app } = await startShop());
});

after(() => {
  app?.kill("SIGTERM");
});

test("the stand-in sign-in keeps a customer, whose page shows their orders alone", async () => {
  const signedIn = await fetch(`${origin}/sign-in?user=dana@example.com`, { redirect: "manual" });
  assert.equal(signedIn.status, 303);
  const cookie = (signedIn.headers.get("set-cookie") ?? "").split(";")[0];
  assert.match(cookie, /^order_desk_customer=/);

  const page = await (await fetch(origin, { headers: { cookie } })).text();
  assert.match(page, /My orders/);
  assert.match(page, /Order <!-- -->1042|Order 1042/);
  assert.doesNotMatch(page, /1044/, "another customer's order is not shown");

  const anonymous = await (await fetch(origin)).text();
  assert.match(anonymous, /Sign in to see your orders/);
});

test("a customer's token from /host/token reaches their own orders over /mcp, and nobody else's", async () => {
  const token = await tokenFrom(origin, "dana@example.com");

  const client = new Client({ name: "shop-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  try {
    const own = await client.callTool({ name: "look_up_order", arguments: { order_id: "1042" } });
    assert.notEqual(own.isError, true);
    assert.equal(JSON.parse(own.content[0].text).customer, "dana@example.com");
    const theirs = await client.callTool({ name: "look_up_order", arguments: { order_id: "1044" } });
    assert.equal(theirs.isError, true);
  } finally {
    await client.close();
  }
});

test("/mcp refuses a caller with no token", async () => {
  const refused = await fetch(`${origin}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  assert.equal(refused.status, 401);
});

test("with no signing key set, a second copy of the shop accepts the first one's token", async () => {
  const token = await tokenFrom(origin, "dana@example.com");
  const second = await startShop();
  try {
    const client = new Client({ name: "shop-test", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${second.origin}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    try {
      const own = await client.callTool({ name: "look_up_order", arguments: { order_id: "1042" } });
      assert.notEqual(own.isError, true);
    } finally {
      await client.close();
    }
  } finally {
    second.child.kill("SIGTERM");
  }
});
