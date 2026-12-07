// Holds the hermetic stage's stand-in for the console's sign-in callback
// (lib/hermetic-stage.mjs, handBackOf): the login page's redirect carries
// either a code or an error with the sign-in's state, and the stand-in hands
// the server exactly what the console's page would (`handBackSignIn`: the
// state with one answer), or nothing for a request that is not an answer.
// Also the two pieces that let a sandboxed coding agent reach public tool
// servers: the settings that put the app's tool server behind its tunnels
// (toolServerEnv), and the `node` that turns on Node's proxy support where
// a proxy is named (nodeLauncher), run here against a stand-in Node.
// And the `stigmer` shim (stageShim), run against a stand-in CLI: it hands
// the CLI a person's computer, so neither a coding agent's model key nor a
// CI machine's `CI` marker reaches it (the CLI refuses a tool server's
// browser sign-in under `CI` with no terminal).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { SIGN_IN_CALLBACK_PATH, handBackOf, nodeLauncher, stageShim, toolServerEnv } from "./hermetic-stage.mjs";

test("hands back a code with its state, as the console's callback page does", () => {
  assert.deepEqual(handBackOf(new URLSearchParams("code=mock-authorization-code-1&state=st_1")), {
    state: "st_1",
    code: "mock-authorization-code-1",
  });
});

test("hands back a refusal in the login page's own words", () => {
  assert.deepEqual(handBackOf(new URLSearchParams("error=access_denied&error_description=The+person+said+no&state=st_1")), {
    state: "st_1",
    error: "access_denied",
    errorDescription: "The person said no",
  });
});

test("hands back nothing without a state, or without a code or an error", () => {
  assert.equal(handBackOf(new URLSearchParams("code=c")), undefined);
  assert.equal(handBackOf(new URLSearchParams("state=st_1")), undefined);
});

test("answers on the console's own callback path", () => {
  assert.equal(SIGN_IN_CALLBACK_PATH, "/auth/oauth/callback");
});

test("a tunnelled tool server listens on each tunnel's port and names itself by the tunnel's origin", () => {
  assert.deepEqual(toolServerEnv(undefined), {}, "without tunnels both servers take an ephemeral loopback port");
  assert.deepEqual(
    toolServerEnv({ mcp: { port: 4100, origin: "https://a-b.trycloudflare.com" }, login: { port: 4101, origin: "https://c-d.trycloudflare.com" } }),
    {
      STIGMER_OAUTH_MCP_PORT: "4100",
      STIGMER_OAUTH_MCP_ORIGIN: "https://a-b.trycloudflare.com",
      STIGMER_OAUTH_LOGIN_PORT: "4101",
      STIGMER_OAUTH_LOGIN_ORIGIN: "https://c-d.trycloudflare.com",
    },
  );
});

test("the stage's node turns on Node's proxy support only where a proxy is named, leaves NO_PROXY alone, and runs the real Node", () => {
  const dir = mkdtempSync(join(tmpdir(), "stage-node-"));
  try {
    const realNode = join(dir, "real-node");
    writeFileSync(realNode, '#!/bin/sh\necho "args=$* envproxy=${NODE_USE_ENV_PROXY:-off} noproxy=${NO_PROXY-unset} options=${NODE_OPTIONS:-none}"\n');
    chmodSync(realNode, 0o755);
    const launcher = join(dir, "node");
    writeFileSync(launcher, nodeLauncher({ node: realNode }));
    chmodSync(launcher, 0o755);
    const run = (env) => execFileSync(launcher, ["scripts/token.mjs", "dana@example.com"], { env: { PATH: process.env.PATH, ...env }, encoding: "utf8" }).trim();

    assert.equal(run({}), "args=scripts/token.mjs dana@example.com envproxy=off noproxy=unset options=none", "no proxy: Node as it is");
    assert.equal(
      run({ HTTPS_PROXY: "http://u:p@127.0.0.1:9", NO_PROXY: "localhost,127.0.0.1" }),
      "args=scripts/token.mjs dana@example.com envproxy=1 noproxy=localhost,127.0.0.1 options=--disable-warning=UNDICI-EHPA",
    );
    assert.equal(
      run({ HTTP_PROXY: "http://u:p@127.0.0.1:9", NODE_OPTIONS: "--disable-warning=UNDICI-EHPA --max-old-space-size=512" }),
      "args=scripts/token.mjs dana@example.com envproxy=1 noproxy=unset options=--disable-warning=UNDICI-EHPA --max-old-space-size=512",
      "a node started by a node (npm, a script) adds the warning's flag once",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.throws(() => nodeLauncher({ node: "/it's/node" }), /single quote/);
});

test("the stage's stigmer hands the CLI a person's computer: no CI marker, no model key, the stage's HOME and BROWSER", () => {
  const dir = mkdtempSync(join(tmpdir(), "stage-shim-"));
  try {
    const cliHome = join(dir, "cli-home");
    mkdirSync(cliHome);
    const cli = join(dir, "cli");
    writeFileSync(cli, '#!/bin/sh\necho "args=$* ci=${CI-unset} key=${ANTHROPIC_API_KEY-unset} home=$HOME browser=$BROWSER"\n');
    chmodSync(cli, 0o755);
    const shim = join(dir, "stigmer");
    writeFileSync(
      shim,
      stageShim({ cliHome, follower: join(dir, "follow.mjs"), preload: join(dir, "preload.mjs"), node: join(dir, "node"), cliCommand: `'${cli}'` }),
    );
    chmodSync(shim, 0o755);

    const seen = execFileSync(shim, ["connect", "agent"], {
      env: { PATH: process.env.PATH, HOME: dir, CI: "true", ANTHROPIC_API_KEY: "sk-ant-test-not-a-key" },
      encoding: "utf8",
    }).trim();
    assert.equal(seen, `args=connect agent ci=unset key=unset home=${cliHome} browser="${join(dir, "node")}" "${join(dir, "follow.mjs")}"`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
