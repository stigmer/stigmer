/**
 * The shop's two scripts a developer pipes from. `tools-url` resolves
 * ORDER_DESK_TOOLS_URL from the process environment, then `.env.local`, then
 * `.env`, then the public copy, and prints that one line. `token` asks the
 * same server's stand-in sign-in for a customer's token and prints the token
 * alone, so it pipes into whatever reads it without ever being shown.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PUBLIC_TOOLS_URL, tokenUrl, toolsUrl } from "../scripts/tools-url.mjs";

const SCRIPTS = fileURLToPath(new URL("../scripts/", import.meta.url));

function folder(files) {
  const dir = mkdtempSync(join(tmpdir(), "order-desk-shop-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

test("ORDER_DESK_TOOLS_URL is read from the environment, then .env.local, then .env, else the public copy", () => {
  const both = folder({ ".env.local": "ORDER_DESK_TOOLS_URL=http://localhost:3000/mcp\n", ".env": "ORDER_DESK_TOOLS_URL=https://env.example/mcp\n" });
  const envOnly = folder({ ".env": "# a comment\nORDER_DESK_TOOLS_URL=\"https://env.example/mcp\"\n" });
  const none = folder({});
  try {
    assert.equal(toolsUrl({ ORDER_DESK_TOOLS_URL: "https://process.example/mcp" }, both), "https://process.example/mcp");
    assert.equal(toolsUrl({}, both), "http://localhost:3000/mcp");
    assert.equal(toolsUrl({}, envOnly), "https://env.example/mcp");
    assert.equal(toolsUrl({}, none), PUBLIC_TOOLS_URL);
    assert.equal(PUBLIC_TOOLS_URL, "https://order-desk.stigmer.ai/mcp");
  } finally {
    for (const dir of [both, envOnly, none]) rmSync(dir, { recursive: true, force: true });
  }
});

test("a customer's token comes from the tool server's own origin", () => {
  assert.equal(tokenUrl("http://localhost:3000/mcp"), "http://localhost:3000/host/token");
  assert.equal(tokenUrl(PUBLIC_TOOLS_URL), "https://order-desk.stigmer.ai/host/token");
});

test("tools-url prints the resolved address and nothing else", () => {
  const dir = folder({ ".env.local": "ORDER_DESK_TOOLS_URL=http://localhost:3000/mcp\n" });
  try {
    const out = execFileSync(process.execPath, [join(SCRIPTS, "tools-url.mjs")], { cwd: dir, env: { PATH: process.env.PATH }, encoding: "utf8" });
    assert.equal(out, "http://localhost:3000/mcp\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("token prints one customer's token on one line, asked of the configured server, and nothing else", async () => {
  const asked = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      asked.push({ path: req.url, method: req.method, body: JSON.parse(body) });
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ token: "tok.en.value" }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/mcp`;
    const out = await new Promise((resolve, reject) => {
      import("node:child_process").then(({ execFile }) =>
        execFile(process.execPath, [join(SCRIPTS, "token.mjs"), "dana@example.com"], { env: { PATH: process.env.PATH, ORDER_DESK_TOOLS_URL: url } }, (error, stdout) =>
          error ? reject(error) : resolve(stdout),
        ),
      );
    });
    assert.equal(out, "tok.en.value\n");
    assert.deepEqual(asked, [{ path: "/host/token", method: "POST", body: { user: "dana@example.com" } }]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
