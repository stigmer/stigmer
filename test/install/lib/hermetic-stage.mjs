/**
 * The hermetic stage a real coding agent meets Stigmer on, shared by the
 * coding-agent door (test/install/coding-agent-door.mjs) and the coding-agent
 * question bank (test/install/coding-agent-bank.mjs), so the house keeps one
 * copy of it rather than two that drift.
 *
 * All on this machine, and hermetic on Stigmer's side:
 *   - test/support's fake model (lib/fake-model.mjs), answering every
 *     unscripted call with `replyText`;
 *   - test/support's hermetic issuer, and a server from the built shipped
 *     entry that signs its callers in through it and announces a native
 *     client (so `stigmer auth login` finds it); with `local`, a server that
 *     trusts every caller instead, as `stigmer up` does;
 *   - Temporal, and a runner whose model is the fake; on a server that signs
 *     callers in, the runner holds its own key, which the server takes at
 *     boot as its `runner` service account's (STIGMER_RUNNER_API_KEY, as
 *     Compose and the operator hand it), so the runner's own reads (a
 *     tools listing reads the plugin or agent it lists) are signed in;
 *   - on a server that signs callers in, a stand-in for the console's
 *     sign-in callback page: the server sends a tool's login page back to
 *     it (STIGMER_OAUTH_REDIRECT_URI), and it hands the login page's answer
 *     to the server (`VaultCommandController.handBackSignIn`, public) as the
 *     console's page does, so `stigmer connect` finishes a sign-in here
 *     with no console;
 *   - with `toolServer`, an app's own tool server and its login server
 *     (the conformance harness's oauth-mcp-fixture-main.ts, one process):
 *     `/mcp` asks for an OAuth sign-in, `/host/token` gives one of the app's
 *     users a token and `/host/mcp` serves the app's users' tokens and a
 *     token its own login gave; its URLs are `toolServer` on the stage;
 *     with `toolServerTunnel`, both servers sit behind Cloudflare quick
 *     tunnels (lib/quick-tunnel.mjs) and name themselves by the tunnels'
 *     public origins, as a developer's tool server on Stigmer Cloud is
 *     public: a coding agent sandboxed by `claude plugin eval` reaches them
 *     through its proxy, and an agent's run reaches them with no computer;
 *   - with `orderDesk`, a copy of the sample shop's tool server on this
 *     machine (examples/apps/order-desk/server.ts), as Stigmer runs its
 *     public copy: `/mcp` serves the shop's customers' tokens and
 *     `/host/token` hands a customer one; its address is `orderDesk.mcpUrl`,
 *     the value of the shop's one tool-server setting (ORDER_DESK_TOOLS_URL);
 *   - a `stigmer` on PATH (the shim, in `binDir`) that runs `cliCommand`
 *     with the stage's own HOME (`cliHome`: the CLI's config lives under
 *     HOME, with no other override) and a stand-in `BROWSER` that follows
 *     the authorize address, so the issuer's auto-consent finishes a
 *     sign-in. The shim drops ANTHROPIC_API_KEY: a coding agent's own model
 *     key is never the CLI's. It drops `CI` too: the stage stands in for a
 *     person's computer, which carries no CI marker, and under `CI` with no
 *     terminal the CLI refuses a tool server's browser sign-in
 *     (client-apps/cli/src/commands/connect.ts, signInCanFinishHere) that
 *     the stand-in BROWSER would finish. Only the CLI loses it; a coding
 *     agent's own environment keeps it.
 *
 * The shim also works inside `claude plugin eval`'s sandbox, where a coding
 * agent's shell commands may read only the directories on PATH (and below
 * them), write only the try's own folders, and reach the network only
 * through the run's HTTP proxy (2026-11, Claude Code 2.1.326):
 *   - where `cliHome` cannot be written, it copies the signed-in config
 *     into the caller's own HOME once and runs there (the hermetic issuer's
 *     refresh tokens do not rotate, so every copy stays signed in);
 *   - where a proxy is named, Node's own proxy support is turned on for the
 *     CLI's HTTP calls (a token refresh) and the preload
 *     lib/loopback-through-proxy.mjs, copied into `binDir` so the sandbox
 *     can read it, carries its HTTP/2 calls to the stage. Elsewhere both
 *     do nothing.
 * With `proxiedNode`, `binDir` also holds a `node` that turns on Node's own
 * proxy support (NODE_USE_ENV_PROXY) where a proxy is named and runs this
 * Node: Claude Code removes that variable from a sandboxed command's
 * environment, and without it a coding agent's `fetch` (a token script, a
 * `node -e`) dials directly and the sandbox refuses it. It changes no
 * route: loopback stays in NO_PROXY, as the sandbox set it.
 *
 * A caller whose coding agent runs sandboxed puts `binDir`, `cliHome` and
 * the CLI it names in `cliCommand` inside one directory on PATH, outside the
 * system's temporary folders, which the sandbox never reads.
 *
 * Nothing of the person's own Stigmer config is read or written: everything
 * lives under `scratch`, which the caller owns and removes. The server's and
 * runner's logs are kept there (server.log, runner.log), since a run's side
 * of a failure exists nowhere else after teardown.
 *
 * `stop()` tears down what started, in reverse order, and is safe to call
 * after a start that failed part-way (startHermeticStage stops what it had
 * started before it rethrows).
 */

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startLocalOidcIssuer } from "../../support/src/local-oidc-issuer.ts";
import { runnerEntryPath } from "../../support/src/runner-build.ts";
import { spawnRunner } from "../../support/src/runner-process.ts";
import { spawnServer } from "../../support/src/server-process.ts";
import { spawnTemporal } from "../../support/src/temporal.ts";
import { tsServerEntryPath } from "../../support/src/ts-build.ts";
import { fakeModelEnv, startFakeModel } from "./fake-model.mjs";
import { startQuickTunnel, waitReachable } from "./quick-tunnel.mjs";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const tsxBin = join(repoRoot, "node_modules", ".bin", "tsx");

/** This checkout's CLI, run from source through the workspace's tsx on this Node: the shim's default command. */
export const SOURCE_CLI_COMMAND = `'${process.execPath}' '${tsxBin}' '${join(repoRoot, "client-apps", "cli", "src", "cli", "stigmer.ts")}'`;

/** The preload that carries the CLI's loopback connections through a sandbox's proxy. */
const LOOPBACK_PRELOAD = fileURLToPath(new URL("./loopback-through-proxy.mjs", import.meta.url));

/** What a built stage needs on disk: each entry's name and path, for a refusal that says what to build. */
export function stageBuildPaths() {
  return [
    ["server", tsServerEntryPath()],
    ["runner", runnerEntryPath()],
    ["tsx", tsxBin],
  ];
}

/** The conformance harness's app tool server and login server, one process. */
const TOOL_SERVER_MAIN = join(repoRoot, "test", "conformance", "src", "harness", "oauth-mcp-fixture-main.ts");

/** The console callback's path, as a served console has it. */
export const SIGN_IN_CALLBACK_PATH = "/auth/oauth/callback";

/** What the console's callback page sends the server for one login page's answer, from the answer's query. */
export function handBackOf(query) {
  const state = query.get("state") ?? "";
  const code = query.get("code") ?? "";
  if (state === "") return undefined;
  if (code !== "") return { state, code };
  const error = query.get("error") ?? "";
  if (error === "") return undefined;
  return { state, error, errorDescription: query.get("error_description") ?? "" };
}

/**
 * The stand-in for the console's sign-in callback page: answers the login
 * page's redirect by handing its answer to the server at `serverUrl()`.
 */
async function startSignInCallback(serverUrl) {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://callback");
    const answer = url.pathname === SIGN_IN_CALLBACK_PATH ? handBackOf(url.searchParams) : undefined;
    if (answer === undefined) {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("not a sign-in answer");
      return;
    }
    fetch(`${serverUrl()}/ai.stigmer.agentic.vault.v1.VaultCommandController/handBackSignIn`, {
      method: "POST",
      headers: { "content-type": "application/json", "connect-protocol-version": "1" },
      body: JSON.stringify(answer),
    })
      .then(async (handed) => {
        res.writeHead(handed.ok ? 200 : 502, { "content-type": "text/plain" });
        res.end(handed.ok ? "You're signed in. You can close this page." : `the server refused the answer: ${await handed.text()}`);
      })
      .catch((error) => {
        res.writeHead(502, { "content-type": "text/plain" });
        res.end(`the server could not be reached: ${error instanceof Error ? error.message : String(error)}`);
      });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}${SIGN_IN_CALLBACK_PATH}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

/** A free loopback port: bound once on port 0 to learn the number, then closed. */
function freeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/** The sample shop's tool server on Node (the order desk's own entry). */
const ORDER_DESK_MAIN = join(repoRoot, "examples", "apps", "order-desk", "server.ts");

/** Spawn a copy of the sample shop's tool server on `port`; resolves with its address and its stop once it answers. */
async function startOrderDesk(port, logFile) {
  const child = spawn(tsxBin, [ORDER_DESK_MAIN], { cwd: repoRoot, env: { ...process.env, PORT: String(port), ORDER_DESK_TOKEN: "" }, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  const keep = (chunk) => {
    output += chunk.toString("utf8");
    writeFileSync(logFile, output);
  };
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  const stop = () =>
    new Promise((done) => {
      if (child.exitCode !== null) return done();
      child.once("exit", () => done());
      child.kill("SIGTERM");
    });
  const origin = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) throw new Error(`the order desk's tool server exited (code ${String(child.exitCode)}): ${output}`);
    const answered = await fetch(`${origin}/host/token`, { method: "POST", body: JSON.stringify({ user: "dana@example.com" }) })
      .then((response) => response.ok)
      .catch(() => false);
    if (answered) return { mcpUrl: `${origin}/mcp`, stop };
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  await stop();
  throw new Error(`the order desk's tool server did not answer within 30s: ${output}`);
}

/**
 * The settings that put the app's tool server and its login server behind
 * tunnels (test/conformance/src/harness/oauth-mcp-fixture-main.ts): each
 * listens on its loopback port and names itself by its tunnel's origin.
 * Empty without tunnels: both take an ephemeral loopback port.
 * @param {{ mcp: { port: number, origin: string }, login: { port: number, origin: string } } | undefined} tunnelled
 */
export function toolServerEnv(tunnelled) {
  if (tunnelled === undefined) return {};
  return {
    STIGMER_OAUTH_MCP_PORT: String(tunnelled.mcp.port),
    STIGMER_OAUTH_MCP_ORIGIN: tunnelled.mcp.origin,
    STIGMER_OAUTH_LOGIN_PORT: String(tunnelled.login.port),
    STIGMER_OAUTH_LOGIN_ORIGIN: tunnelled.login.origin,
  };
}

/**
 * The app's tool server behind two quick tunnels: the tunnels first (their
 * origins are the servers' names), then the servers, then a wait until both
 * answer through Cloudflare. Pushes every stop onto `started`.
 */
async function startTunnelledToolServer(scratch, started) {
  const tunnelled = {};
  for (const name of ["mcp", "login"]) {
    const port = await freeLoopbackPort();
    const tunnel = await startQuickTunnel(port, { logFile: join(scratch, `tunnel-${name}.log`) });
    started.push(() => tunnel.stop());
    tunnelled[name] = { port, origin: tunnel.url };
  }
  const tools = await startToolServer(join(scratch, "tool-server.log"), toolServerEnv(tunnelled));
  started.push(() => tools.stop());
  for (const { origin } of Object.values(tunnelled)) await waitReachable(origin);
  return tools;
}

/** Spawn the app's tool server; resolves with its URLs and its stop once it has printed its ready line. */
function startToolServer(logFile, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(tsxBin, [TOOL_SERVER_MAIN], { cwd: repoRoot, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], detached: false });
    let buffered = "";
    let errors = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`the app's tool server did not report ready within 30s: ${errors}`));
    }, 30_000);
    child.stderr.on("data", (chunk) => {
      errors += chunk.toString("utf8");
      writeFileSync(logFile, errors);
    });
    child.stdout.on("data", (chunk) => {
      buffered += chunk.toString("utf8");
      const newline = buffered.indexOf("\n");
      if (newline === -1) return;
      clearTimeout(timer);
      const ready = JSON.parse(buffered.slice(0, newline));
      const origin = new URL(ready.mcpUrl).origin;
      resolve({
        /** Asks for an OAuth sign-in (the login server consents by redirect). */
        mcpUrl: ready.mcpUrl,
        /** The app's users' tokens, and a token its own login gave. */
        hostMcpUrl: `${origin}/host/mcp`,
        /** POST `{ "user": id }` answers `{ token }`: the app's identity provider. */
        hostTokenUrl: `${origin}/host/token`,
        stop: () =>
          new Promise((done) => {
            if (child.exitCode !== null) return done();
            child.once("exit", () => done());
            child.kill("SIGTERM");
          }),
      });
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`the app's tool server exited before it was ready (code ${String(code)}): ${errors}`));
    });
  });
}

/**
 * The stand-in browser: it opens the authorize address and follows its one
 * redirect, which is all the hermetic issuer's auto-consent needs, and all a
 * tool's login server that consents by redirect needs too (the redirect is
 * the stage's callback stand-in).
 */
const FOLLOWER = `
const [url] = process.argv.slice(2);
const authorize = await fetch(url, { redirect: "manual" });
const location = authorize.headers.get("location");
if (location !== null) await fetch(location);
`;

/** The environment keys that would point a CLI or a coding agent somewhere other than the stage. */
export const STAGE_SCRUBBED_ENV = ["STIGMER_SERVER_ADDRESS", "STIGMER_API_KEY", "STIGMER_ORG", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"];

/** The folder under a sandboxed caller's HOME that the shim copies the stage's sign-in into. */
export const SANDBOX_HOME = ".stigmer-stage";

/**
 * The shim's text (the module comment says what it does). Every path is
 * single-quoted, so none may hold a single quote.
 * @param {{ cliHome: string, follower: string, preload: string, node: string, cliCommand: string }} paths
 */
export function stageShim({ cliHome, follower, preload, node, cliCommand }) {
  for (const path of [cliHome, follower, preload, node]) {
    if (path.includes("'")) throw new Error(`the stage's shim cannot quote a path holding a single quote: ${path}`);
  }
  return [
    "#!/bin/sh",
    "unset ANTHROPIC_API_KEY CI",
    `home='${cliHome}'`,
    `if ( : > "$home/.stigmer-write-check" ) 2>/dev/null; then rm -f "$home/.stigmer-write-check"; else`,
    `  copy="$HOME/${SANDBOX_HOME}"`,
    // The copy is the caller's to write (a token refresh), whatever mode the stage's home has.
    `  [ -d "$copy/.stigmer" ] || { mkdir -p "$copy" && cp -R "$home/.stigmer" "$copy/" && chmod -R u+w "$copy/.stigmer"; }`,
    `  home="$copy"`,
    "fi",
    'if [ -n "${HTTPS_PROXY:-${HTTP_PROXY:-}}" ]; then export NODE_USE_ENV_PROXY=1 NO_PROXY= no_proxy=; fi',
    `HOME="$home" BROWSER='"${node}" "${follower}"' NODE_OPTIONS="--import=${pathToFileURL(preload).href} --disable-warning=UNDICI-EHPA\${NODE_OPTIONS:+ $NODE_OPTIONS}" exec ${cliCommand} "$@"`,
    "",
  ].join("\n");
}

/**
 * The `node` a `proxiedNode` stage puts first on PATH (the module comment
 * says why). Node's warning that its proxy agent is experimental is turned
 * off, once, as the shim turns it off for the CLI, so a coding agent's
 * output carries only what its command printed.
 * @param {{ node: string }} paths
 */
export function nodeLauncher({ node }) {
  if (node.includes("'")) throw new Error(`the stage's node launcher cannot quote a path holding a single quote: ${node}`);
  return [
    "#!/bin/sh",
    'if [ -n "${HTTPS_PROXY:-${HTTP_PROXY:-}}" ]; then',
    "  export NODE_USE_ENV_PROXY=1",
    '  case " ${NODE_OPTIONS:-} " in *" --disable-warning=UNDICI-EHPA "*) ;; *) export NODE_OPTIONS="--disable-warning=UNDICI-EHPA${NODE_OPTIONS:+ $NODE_OPTIONS}" ;; esac',
    "fi",
    `exec '${node}' "$@"`,
    "",
  ].join("\n");
}

/**
 * Start the stage under `scratch`.
 *
 * @param {{
 *   scratch: string,
 *   audience: string,
 *   nativeClientId: string,
 *   local?: boolean,
 *   replyText?: string,
 *   cliCommand?: string,
 *   binDir?: string,
 *   cliHome?: string,
 *   toolServer?: boolean,
 *   toolServerTunnel?: boolean,
 *   orderDesk?: boolean,
 *   proxiedNode?: boolean,
 * }} opts
 * `cliCommand` is a shell word list the shim execs (this checkout's CLI by
 * default; the door's `--published` walk and the bank pass an installed
 * one). `binDir` and `cliHome` default to folders under `scratch`.
 * `toolServerTunnel` starts the app's tool server behind quick tunnels
 * (`toolServer` is then implied).
 */
export async function startHermeticStage({
  scratch,
  audience,
  nativeClientId,
  local = false,
  replyText,
  cliCommand = SOURCE_CLI_COMMAND,
  binDir = join(scratch, "bin"),
  cliHome = join(scratch, "cli-home"),
  toolServer = false,
  toolServerTunnel = false,
  orderDesk = false,
  proxiedNode = false,
}) {
  for (const dir of [cliHome, binDir]) mkdirSync(dir, { recursive: true });

  const started = [];
  const stop = async () => {
    for (const close of started.splice(0).reverse()) await close();
  };
  try {
    const fake = await startFakeModel(replyText === undefined ? {} : { replyText });
    started.push(() => fake.close());
    const issuer = await startLocalOidcIssuer({ audience });
    started.push(() => issuer.close());
    let tools;
    if (toolServerTunnel) tools = await startTunnelledToolServer(scratch, started);
    else if (toolServer) {
      tools = await startToolServer(join(scratch, "tool-server.log"));
      started.push(() => tools.stop());
    }
    const shopTools = orderDesk ? await startOrderDesk(await freeLoopbackPort(), join(scratch, "order-desk.log")) : undefined;
    if (shopTools !== undefined) started.push(() => shopTools.stop());
    let serverUrl = "";
    const callback = local ? undefined : await startSignInCallback(() => serverUrl);
    if (callback !== undefined) started.push(() => callback.close());
    const runnerKey = `stk_${randomBytes(32).toString("base64url")}`;
    const temporal = await spawnTemporal();
    started.push(() => temporal.stop());
    const server = await spawnServer(process.execPath, {
      args: [tsServerEntryPath()],
      temporalHostPort: temporal.hostPort,
      env: local
        ? {}
        : {
            STIGMER_OIDC_ISSUER: issuer.issuer,
            STIGMER_OIDC_AUDIENCE: audience,
            STIGMER_OIDC_NATIVE_CLIENT_ID: nativeClientId,
            STIGMER_OAUTH_REDIRECT_URI: callback.url,
            STIGMER_RUNNER_API_KEY: runnerKey,
          },
      logFile: join(scratch, "server.log"),
    });
    started.push(() => server.stop());
    serverUrl = server.baseUrl;
    const runner = await spawnRunner({
      entryPath: runnerEntryPath(),
      temporalHostPort: temporal.hostPort,
      backendEndpoint: server.baseUrl,
      registryOrigin: server.baseUrl,
      artifactDir: server.artifactBaseDir,
      env: { ...fakeModelEnv(fake), ...(local ? {} : { STIGMER_TOKEN: runnerKey }) },
      logFile: join(scratch, "runner.log"),
    });
    started.push(() => runner.stop());

    const follower = join(binDir, "browser.mjs");
    writeFileSync(follower, FOLLOWER);
    const preload = join(binDir, "loopback-through-proxy.mjs");
    copyFileSync(LOOPBACK_PRELOAD, preload);
    const stigmer = join(binDir, "stigmer");
    writeFileSync(stigmer, stageShim({ cliHome, follower, preload, node: process.execPath, cliCommand }));
    chmodSync(stigmer, 0o755);
    if (proxiedNode) {
      const node = join(binDir, "node");
      writeFileSync(node, nodeLauncher({ node: process.execPath }));
      chmodSync(node, 0o755);
    }

    return {
      fake,
      issuer,
      server,
      /** The app's tool server's URLs, with `toolServer` or `toolServerTunnel`; undefined otherwise. */
      toolServer: tools,
      /** The sample shop's tool server copy, with `orderDesk`; undefined otherwise. */
      orderDesk: shopTools,
      runner,
      cliHome,
      binDir,
      /** The shim's path: the `stigmer` every caller on the stage runs. */
      stigmer,
      /**
       * `base` with the shim first on PATH and every key that would point
       * elsewhere removed; `extraPath` entries follow the shim.
       */
      env(base = process.env, extraPath = []) {
        const env = { ...base, PATH: [binDir, ...extraPath, base.PATH ?? ""].join(":") };
        for (const key of STAGE_SCRUBBED_ENV) delete env[key];
        return env;
      },
      stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
