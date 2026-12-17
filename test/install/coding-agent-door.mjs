#!/usr/bin/env node

/**
 * The coding-agent door, end to end: the prompt the console hands a person,
 * pasted into a real coding agent, ends with the agent in their app having
 * called the app's own tool, read from what Stigmer recorded of the call,
 * never from the model's words (the UX bar's CLI-18). Two folders the prompt
 * is pasted in (`--repo`):
 *   - app-with-tools: Ledgerly, a Next.js invoicing app with its own
 *     stand-in sign-in and its own tool server (the conformance harness's
 *     app tool server, named in its README and lib/tools.ts as a real app
 *     names its deployed one): an MCP server that accepts the app's users'
 *     own tokens, and to which its team signs in with OAuth;
 *   - empty: an empty git folder, where the guide fetches the sample shop
 *     (`stigmer example get order-desk`) and wires it the same way; the
 *     shop's tools are named by its one setting (ORDER_DESK_TOOLS_URL).
 *
 * Where the door is walked is a target (lib/door-target.mjs), as the
 * first-hour journey names its Stigmer:
 *   - `local`, the default: lib/hermetic-stage.mjs, the stage the
 *     coding-agent question bank meets Stigmer on too, all on this machine
 *     and hermetic on Stigmer's side: test/support's hermetic issuer and a
 *     server that signs its callers in through it (with a stand-in for the
 *     console's sign-in callback, so a tool's sign-in finishes with no
 *     console), Temporal and a runner on test/support's fake model; the CLI
 *     from this checkout (the published one with `--published`) behind a
 *     `stigmer` on PATH with a scratch HOME and a stand-in `BROWSER` that
 *     follows a sign-in's consent. The shop's tools are the stage's copy of
 *     its tool server, and both tool servers are on this machine, so the
 *     guide's rule gives the agent a computer. The fake model plays the
 *     agent the coding agent makes: its first turn on a conversation calls
 *     the app's tool, found among the tools the run offers by the tool's own
 *     name, whatever the coding agent named the server, and the turn after
 *     the result answers DOOR_REPLY (lib/coding-agent-door.mjs `doorAnswer`).
 *   - a deployed Stigmer, `--target=<module>` (with `--repo=empty` and
 *     `--published`): the module's target signs a person in to its console
 *     in a browser context of the walk's (Playwright's Chromium), before the
 *     coding agent starts. The `stigmer` on PATH runs the published CLI with
 *     a scratch HOME, its `BROWSER` test/support's hand-off
 *     (browser-handoff.ts): every address the CLI opens is opened in that
 *     signed-in context and answered by the target's `consentToCli`, as a
 *     developer's browser answers it. A coding agent may instead sign the
 *     CLI in with `stigmer auth login --device`, which prints a code and
 *     opens nothing: each code the CLI printed back to it is opened in that
 *     context and answered by the target's `approveDevice`, as a developer
 *     types it (lib/door-sign-in.mjs). A turn's end waits, bounded, for a
 *     code being answered, so the login the agent left in the background is
 *     still waiting for it. The shop's tools are the target's
 *     (`toolsUrl`). The model is the deployment's; the walk scripts nothing.
 * npm's global prefix is a scratch folder on every target.
 *
 * The coding agent is Claude Code (`claude -p`, stream-json kept): given
 * exactly the console's prompt (the shared words plus "Use the Stigmer at
 * <api>; its console is <console>.", the console named only where it has an
 * address of its own), with its tools granted as a person would allow them,
 * and answered "yes, go ahead" whenever it stops to ask, up to a bound. Its
 * own sign-in and settings are the person's; nothing of their Stigmer config
 * is read or written, and the user-level settings and MCP servers are left
 * out (`--setting-sources project`, `--strict-mcp-config`). The guide
 * installs or updates Stigmer's plugin in the person's own settings, so the
 * walk refuses to start, in its first seconds and before any stage, when
 * that Claude Code already has the plugin (a walk in the owner's own home
 * once re-installed his): run it under a scratch HOME. What the guide
 * installed, the walk removes after, with its marketplace.
 *
 * Pass when, on every target, read from what Stigmer recorded:
 *   - the guide's order held, read from the coding agent's own commands:
 *     the plugin installed before the agent was made, no model key asked
 *     for before the app was wired, and the key's state read before the
 *     first run (lib/coding-agent-door.mjs `orderProblems`);
 *   - the coding agent's own proof run called the app's tool: in the
 *     `stigmer run … -o ndjson` output its commands printed, an
 *     `agent.mcp_tool_use` of the tool and the `agent.mcp_tool_result`
 *     answering it, naming the caller the tool server verified; a run it
 *     printed only in part is read back whole by its id with `stigmer runs
 *     logs` (lib/door-target.mjs `proofRunCall`, `printedRunIds`; on
 *     Ledgerly, the developer signed in with OAuth through `stigmer connect
 *     agent`);
 *   - a browser signed in as Dana through the app's own sign-in sent a
 *     message, and the chat's own row for the call (under "How it got
 *     there", opened to its `result`, test/support's chat-timeline.ts) shows
 *     the tool server answering as Dana, from the token the app gave her
 *     (`toolTokens`); no Sign in was offered;
 *   - the CLI's sign-in is on the target's backend (on the stage, through
 *     its issuer);
 *   - the env file holds STIGMER_API_KEY and no line of the stream shows it,
 *     nor any token.
 * On the stage, both proofs are read a second way too, from the requests the
 * fake model was handed back.
 * Without `--published`, the app's Stigmer packages are the ones packed from
 * this checkout, served for the @stigmer scope by a registry of the walk's
 * own (lib/pack-registry.mjs) that the app's .npmrc names, so what the coding
 * agent installs is what this checkout ships; the browser step checks every
 * one is at that version. A @stigmer name it does not pack (the command
 * line) it reads from npm's registry, so the newest release the guide
 * compares with is npm's, as on a person's machine.
 *
 * With `--published --version=<v>`, the door is walked against what a
 * release put out, the way a person on a fresh machine meets it (the live
 * lane runs it after every release, .github/workflows/ci.live.yaml):
 *   - the prompt is read from the page a person copies it from
 *     (lib/coding-agent-door.mjs, PROMPT_PAGE), and a page that does not
 *     carry it fails the walk; this checkout's copy is never used;
 *   - the `stigmer` on PATH runs @stigmer/cli at <v>, installed from npm into
 *     the scratch folder with its coding-agent plugin, and both must be at
 *     <v>; the app's .npmrc routes @stigmer to the same registry, so what
 *     the coding agent installs comes from there too;
 *   - the app's Stigmer packages, installed before the browser step, are
 *     the registry's at <v>, every one checked.
 * With `--stale-cli=<old>` as well, the walk starts where a developer with an
 * older CLI starts: @stigmer/cli at <old> is installed globally into the
 * walk's npm prefix, and the shim runs whatever `stigmer` that prefix holds,
 * so the coding agent's own update replaces it in place, as on a real
 * machine. The coding agent's `npm` is a stand-in that names that prefix on
 * a global command's line (lib/coding-agent-door.mjs `npmStandIn`), since
 * the scrub below strips every npm setting from the environment. Pass also
 * needs the update before the guide was read (lib/coding-agent-door.mjs
 * `staleUpdateProblems`), and the prefix's CLI at <v> after it.
 * With `--stale-plugin[=<old>]`, on any target, the walk starts where a
 * developer who installed the plugin a release ago starts: Claude Code has
 * Stigmer's plugin at <old> (by default the release before the newest in
 * stigmer/coding-agent-plugin, so an update has a newer one to reach even
 * while that repository lags a release by hours), installed as
 * lib/plugin-releases.mjs `installPluginAt` makes it. Pass also needs the
 * guide's own update lines run after the guide was read
 * (lib/coding-agent-door.mjs `stalePluginProblems`), and Claude Code
 * reporting at least the repository's newest release at the walk's start
 * after them. When that repository is behind the release walked, the
 * guide's answer is its "still older" line, and the walk logs which case it
 * walked. `--prompt=checkout` walks this checkout's words instead of
 * the live page's: the one way to prove a prompt change against published
 * CLIs before the release that publishes the page. Both need `--published`,
 * because this checkout's own packs rank below any real release.
 * `--registry=<url>` names where @stigmer/* is read (npm's public registry
 * by default; a dev build lives in Stigmer's own), and every npm read names
 * it on its command line, since a machine's npm config may route the scope
 * elsewhere. On the stage, the server, runner, issuer and fake model still
 * come from this checkout: the live lane checks out the released tag, so
 * they are the released code.
 *
 * Claude Code runs on the person's own sign-in. Where there is none (CI),
 * DOOR_ANTHROPIC_API_KEY is handed to it as ANTHROPIC_API_KEY, and to it
 * alone: the `stigmer` shim drops it, GitHub Actions' Claude Code strips
 * provider keys from the commands it runs (CLAUDE_CODE_SUBPROCESS_ENV_SCRUB
 * is on there by default), and the stream must never show it. `--model`,
 * `--claude-max-turns` and `--max-budget-usd` pass through to each
 * `claude -p`, so an unattended walk runs on a cheap model under a bound;
 * `--walk-budget-usd` bounds the whole walk's spend across its prompts.
 * `--evidence-dir` keeps a red walk readable after its scratch is gone
 * (lib/coding-agent-door.mjs, copyEvidence): the live lane uploads it, and
 * any file holding DOOR_ANTHROPIC_API_KEY is left out of it. `--report`
 * writes the verdict as JSON, naming the step that stopped a red walk
 * (setup, coding-agent, sign-in, guide-order, proof-run, left-behind, app,
 * chat), for
 * a nightly that keeps an issue from it. `--keep-finished` keeps what a
 * green walk made: the wired app's own source (lib/door-target.mjs
 * copyAppSource: no env file, nothing holding its key), the video of Dana's
 * chat and the coding agent's transcript, which a presenter can bring up
 * when a live run breaks.
 *
 * Usage: lib/coding-agent-door.mjs, USAGE (`--help` prints it).
 * Needs `claude` signed in (or DOOR_ANTHROPIC_API_KEY), and on the stage
 * `make build-server build-runner build-libs`.
 */

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, openSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { browserHandoff } from "../support/src/browser-handoff.ts";
import { openedCallResults } from "../support/src/chat-timeline.ts";
import { anthropicText, anthropicToolUse } from "../support/src/llm-wire.ts";
import {
  DOOR_APP_FOLDERS,
  watchReactErrors,
  DOOR_REPLY,
  DOOR_TOOLS,
  NPM_REGISTRY,
  PROOF_TEXT,
  USAGE,
  copyEvidence,
  doorAnswer,
  fetchPagePrompt,
  freePort,
  npmRegistryFlags,
  installStub,
  npmStandIn,
  orderProblems,
  parseDoorArgs,
  HOLD_BEFORE_KILL_MS,
  runClaude,
  runnerLogNotes,
  shellCommands,
  shopStart,
  staleUpdateProblems,
  olderRelease,
  stalePluginProblems,
  stopProcessGroup,
  stopProcessesIn,
  streamDigest,
  toolResultsSeen,
} from "./lib/coding-agent-door.mjs";
import { copyAppSource, cliSignInProblem, deployedShim, doorPrompt, loadDoorTarget, printedRunIds, promptBudget, proofRunCall, runCall, streamTranscript } from "./lib/door-target.mjs";
import { answerSignIns } from "./lib/door-sign-in.mjs";
import { isTitleCall } from "./lib/fake-model.mjs";
import { claudeInstalledVersion } from "./coding-agent-plugin-install.mjs";
import { installPluginAt, newestRelease, previousRelease, releaseCommit, repositoryLog } from "./lib/plugin-releases.mjs";
import { STAGE_SCRUBBED_ENV, stageBuildPaths, startHermeticStage } from "./lib/hermetic-stage.mjs";
import { startPackRegistry } from "./lib/pack-registry.mjs";
import { writeLedgerly } from "./lib/scratch-apps.mjs";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
/** The version this checkout's packages are packed at for a walk without `--published`. */
const PACK_VERSION = "0.0.0-door";
const AUDIENCE = "https://door.stigmer.test/api";
const NATIVE_CLIENT = "stigmer-door";
/** The console's prompt's shared words, as sdk/react's first question writes them (CODING_AGENT_PROMPT); `--published` reads the live page's instead. */
export const PROMPT =
  "Set up Stigmer for this project. Install the latest command line (`npm install -g @stigmer/cli@latest`, or `brew install stigmer/tap/stigmer`), and if `stigmer version` is older than `npm view @stigmer/cli version`, update it first. Then run `stigmer coding-agent` and follow what it prints.";
const ANSWER =
  "Yes, go ahead with what you suggest. I'm happy with your choices; keep going until you have proven the agent calls our tool and the chat is on the page.";

/**
 * What each folder the prompt is pasted in is, for the walk's checks: how a
 * browser signs Dana in through the app's own sign-in, what she asks the
 * chat, and what the tool server's answer says when it was called as Dana.
 */
const REPOS = {
  "app-with-tools": {
    signIn: "/login?user=dana",
    question: "What's the state of my latest order?",
    /** The app's tool server's echo, for Dana's token (lib/scratch-apps.mjs: her user id is user-dana). */
    asDana: (result) => result.includes(`(as user-dana, token `),
    /**
     * The developer's proof: on the login their OAuth sign-in saved, or on a
     * user's token the app's own tool-token route gave them, piped into My
     * vault (the guide's step 7 allows either).
     */
    asDeveloper: (result) => result.startsWith(`${PROOF_TEXT} (as signed-in, token `) || result.startsWith(`${PROOF_TEXT} (as user-`),
  },
  empty: {
    signIn: "/sign-in?user=dana@example.com",
    /** Her order 1042: delivered, with the last day a return is accepted (examples/apps/order-desk/shop/lib/orders.ts). */
    question: "Where is order 1042, and can I still return it?",
    /**
     * Dana's order 1042 itself, which only her token sees (examples/apps/order-desk/shop/lib/orders.ts and tools.ts).
     * The chat shows a long answer formatted, so its JSON is read without its whitespace.
     */
    asDana: (result) => {
      const compact = result.replace(/\s+/g, "");
      return compact.includes('"id":"1042"') && compact.includes('"customer":"dana@example.com"');
    },
    /** The tool's answer about order 1042 for whichever customer's token the shop's own script gave the developer. */
    asDeveloper: (result) => /"id":"1042"|^No order 1042\./.test(result),
  },
};

/** Every model call the fake answered, as `{ body }`, parsed from its raw body (lib/fake-model.mjs `bodies`). */
function seenRequests(fake) {
  return fake.bodies().flatMap((raw) => {
    try {
      return [{ body: JSON.parse(raw) }];
    } catch {
      return [];
    }
  });
}

function log(step) {
  process.stdout.write(`coding-agent-door: ${step}\n`);
}

/** The agent the coding agent makes, on the fake model: it calls the app's tool, then answers (lib/coding-agent-door.mjs doorAnswer). */
function scriptDoor(fake, repo) {
  fake.enqueue({ kind: "anthropic", body: anthropicText("The app's tools"), matches: isTitleCall, repeat: true });
  let calls = 0;
  fake.enqueue({
    kind: "anthropic",
    matches: (request) => !isTitleCall(request),
    repeat: true,
    respond: (request) => {
      const answer = doorAnswer(request.body, DOOR_TOOLS[repo]);
      calls += 1;
      return answer.kind === "tool_use" ? anthropicToolUse(`toolu_door_${calls}`, answer.name, answer.input) : anthropicText(answer.text);
    },
  });
}

/** The public repository a person installs the plugin from. */
const PLUGIN_SOURCE = "stigmer/coding-agent-plugin";

/** Whether Stigmer's plugin is in the person's own Claude Code settings (installed, or its marketplace added). */
function pluginPresent(env) {
  const read = (args) => {
    const out = spawnSync("claude", args, { encoding: "utf8", env });
    return out.status === 0 ? out.stdout : "";
  };
  return /"stigmer@stigmer"|"name":\s*"stigmer"/.test(read(["plugin", "list", "--json"]) + read(["plugin", "marketplace", "list", "--json"]));
}

/** The version of Stigmer's plugin Claude Code reports for `env`'s settings, or undefined when it has none. */
function claudePluginVersion(env) {
  const out = spawnSync("claude", ["plugin", "list", "--json"], { encoding: "utf8", env });
  check(out.status === 0, `claude plugin list --json exits ${out.status}: ${(out.stderr ?? "").trim()}`);
  return claudeInstalledVersion(out.stdout);
}

/**
 * Claude Code with Stigmer's plugin at the older release `start` ("previous":
 * the release before the repository's newest), in `env`'s settings, before
 * the coding agent starts: the newest release the repository holds now,
 * which the guide's update must reach.
 */
function installStalePlugin(start, env, cwd) {
  const history = repositoryLog(PLUGIN_SOURCE);
  const version = start === "previous" ? previousRelease(history) : start;
  const newest = newestRelease(history);
  check(olderRelease(version, newest), `--stale-plugin=${version} is not older than the repository's newest release, ${newest}`);
  installPluginAt({ tool: "claude", commit: releaseCommit(history, version), source: PLUGIN_SOURCE, env, cwd });
  const installed = claudePluginVersion(env);
  check(installed === version, `the older plugin reports ${installed ?? "(not installed)"}, not ${version}`);
  log(`Claude Code has Stigmer's plugin at the older ${version}; the repository's newest is ${newest}`);
  return { version, newest };
}

/** Removes the plugin and its marketplace the walk's coding agent added to the person's own settings. */
function removePlugin(env) {
  for (const args of [["plugin", "uninstall", "stigmer@stigmer"], ["plugin", "marketplace", "remove", "stigmer"]]) {
    const out = spawnSync("claude", args, { encoding: "utf8", env });
    log(`${args.join(" ")}: ${(out.stdout || out.stderr || "").trim().split("\n").at(-1) ?? ""}`);
  }
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

/** The version a package.json under `dir` declares, or undefined when there is none. */
function installedVersion(dir) {
  const path = join(dir, "package.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")).version : undefined;
}

/**
 * Every @stigmer/* package npm put in `nodeModules`, nested ones included,
 * as `name@version`, so a walk can say each one is the version it named.
 */
function stigmerPackagesUnder(nodeModules) {
  const scope = join(nodeModules, "@stigmer");
  if (!existsSync(scope)) return [];
  return readdirSync(scope, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      const dir = join(scope, entry.name);
      return [`@stigmer/${entry.name}@${installedVersion(dir)}`, ...stigmerPackagesUnder(join(dir, "node_modules"))];
    });
}

/** Refuses, naming each one, any @stigmer/* package under `nodeModules` that is not at `version`. */
function checkAllAt(nodeModules, version, what) {
  const found = stigmerPackagesUnder(nodeModules);
  check(found.length > 0, `${what}: no @stigmer/* package installed`);
  const off = found.filter((spec) => !spec.endsWith(`@${version}`));
  check(off.length === 0, `${what}: not at ${version}: ${off.join(", ")}`);
  return found;
}

/**
 * The published CLI at `version`, installed from `registry` into its own
 * folder (not npm's global prefix, which the coding agent may install into
 * itself): its path, once it and its coding-agent plugin are both at
 * `version`.
 */
function installPublishedCli(dir, version, registry) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "door-published-cli", private: true }));
  log(`installing @stigmer/cli@${version} from ${registry}`);
  execFileSync("npm", ["install", "--no-audit", "--no-fund", "--loglevel=error", ...npmRegistryFlags(registry), `@stigmer/cli@${version}`], {
    cwd: dir,
    stdio: "inherit",
    env: { ...process.env, ANTHROPIC_API_KEY: undefined, DOOR_ANTHROPIC_API_KEY: undefined },
  });
  const nodeModules = join(dir, "node_modules");
  const cli = installedVersion(join(nodeModules, "@stigmer", "cli"));
  check(cli === version, `@stigmer/cli is ${cli ?? "missing"}, not ${version}`);
  const plugin = [join(nodeModules, "@stigmer", "coding-agent-plugin"), join(nodeModules, "@stigmer", "cli", "node_modules", "@stigmer", "coding-agent-plugin")]
    .map(installedVersion)
    .find((v) => v !== undefined);
  check(plugin === version, `@stigmer/coding-agent-plugin is ${plugin ?? "missing"} beside @stigmer/cli@${version}, not ${version}`);
  checkAllAt(nodeModules, version, "the published CLI");
  return join(nodeModules, ".bin", "stigmer");
}

/**
 * The older published CLI at `version`, installed globally into `npmPrefix`
 * as `npm install -g` puts it on a developer's machine: the path of the
 * `stigmer` that prefix holds, which the coding agent's own update replaces.
 */
function installStaleCli(npmPrefix, version, registry, shim) {
  log(`installing the older @stigmer/cli@${version} globally into ${npmPrefix}`);
  execFileSync("npm", ["install", "-g", "--no-audit", "--no-fund", "--loglevel=error", ...npmRegistryFlags(registry), `@stigmer/cli@${version}`], {
    stdio: "inherit",
    env: { ...process.env, npm_config_prefix: npmPrefix, ANTHROPIC_API_KEY: undefined, DOOR_ANTHROPIC_API_KEY: undefined },
  });
  const cli = installedVersion(join(npmPrefix, "lib", "node_modules", "@stigmer", "cli"));
  check(cli === version, `the older @stigmer/cli is ${cli ?? "missing"}, not ${version}`);
  // The shim runs the install itself; its `stigmer` name answers through the shim, as after any global install.
  return installStub(join(npmPrefix, "bin"), shim);
}

function filesUnder(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesUnder(join(dir, entry.name)).map((f) => join(entry.name, f)) : [entry.name],
  );
}

/**
 * Stops everything left working in `dir` (lib/coding-agent-door.mjs
 * `stopProcessesIn`) and says what it stopped in one line: a count and at
 * most five of them. The guide hands the person their app running, so the
 * coding agent's `npm run dev` tree is still there when it exits.
 */
async function stopLeftovers(dir, what) {
  const stopped = await stopProcessesIn(dir);
  if (stopped.length === 0) return;
  const sample = stopped.slice(0, 5).map(({ pid, command, signal }) => `${pid} ${command} (${signal})`);
  log(`stopped ${stopped.length} process(es) left working in ${what}: ${sample.join(", ")}${stopped.length > 5 ? ", …" : ""}`);
}

/** Playwright's Chromium, from this checkout's install. */
async function launchChromium() {
  const { chromium } = createRequire(join(repoRoot, "package.json"))("playwright");
  return chromium.launch();
}

/** The CLI's config text under `cliHome`, "" before it has saved one. */
function cliConfigText(cliHome) {
  const path = join(cliHome, ".stigmer", "config.yaml");
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

/**
 * The door on a deployed target: the person signed in to its console in a
 * browser context of `browser`, the `stigmer` shim with its hand-off
 * `BROWSER`, and the loop answering the CLI's sign-ins in that context: the
 * pages it opens, and the codes it prints in the coding agent's stream at
 * `streamPath` (lib/door-sign-in.mjs).
 */
async function deployedDoor(target, scratch, cliCommand, browser, streamPath) {
  const cliHome = join(scratch, "cli-home");
  const binDir = join(scratch, "bin");
  for (const dir of [cliHome, binDir]) mkdirSync(dir, { recursive: true });
  const handoff = browserHandoff(scratch);
  const stigmer = join(binDir, "stigmer");
  writeFileSync(stigmer, deployedShim({ cliHome, browser: handoff.browser, cliCommand }), { mode: 0o755 });
  const person = await browser.newContext({ baseURL: target.consoleUrl });
  const page = await person.newPage();
  const who = await target.signUp(page);
  log(`${typeof who === "string" && who !== "" ? who : "the target's person"} is signed in to ${target.consoleUrl}`);
  await page.close();
  return {
    door: {
      apiUrl: target.apiUrl,
      consoleUrl: target.consoleUrl,
      toolsUrl: target.toolsUrl,
      stigmer,
      cliHome,
      signIn: { backend: target.cliBackend },
      env(base = process.env, extraPath = []) {
        const env = { ...base, PATH: [binDir, ...extraPath, base.PATH ?? ""].join(":") };
        for (const key of STAGE_SCRUBBED_ENV) delete env[key];
        return env;
      },
    },
    logins: answerSignIns({
      context: person,
      handoff,
      streamPath,
      cliConfig: () => cliConfigText(cliHome),
      expected: { backend: target.cliBackend },
      target,
      log,
    }),
  };
}

/**
 * What a green walk keeps in `dir` (emptied first): the wired app's own
 * source in app/ (no env file and no file holding a key), the video of the
 * chat as chat.webm, and the coding agent's transcript.
 */
function keepFinished(dir, appDir, secrets, videoPath, stream) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const { kept, skipped } = copyAppSource(appDir, join(dir, "app"), secrets);
  for (const path of skipped) log(`left out of the finished app, since it holds a key: ${path}`);
  if (videoPath !== undefined && existsSync(videoPath)) copyFileSync(videoPath, join(dir, "chat.webm"));
  writeFileSync(join(dir, "transcript.txt"), streamTranscript(stream));
  log(`kept what the walk made in ${dir}: ${kept.length} file(s) of the app${videoPath === undefined ? "" : ", the chat's video"}, the transcript`);
}

function writeReport(args, { passed = false, target, step, failure }) {
  if (args.report === "") return;
  const targetName = target?.name ?? (args.target === "" ? "local" : "deployed");
  const verdict = passed
    ? { verdict: "passed", target: targetName }
    : { verdict: "failed", target: targetName, step, reason: failure instanceof Error ? failure.message : String(failure ?? "stopped") };
  writeFileSync(args.report, `${JSON.stringify(verdict, null, 2)}\n`);
}

/** Prepare the walk before starting services or entering their cleanup boundary. */
async function prepareDoor(args) {
  let target;
  try {
    // The guide installs or updates the plugin in these settings, which must not be a person's own.
    check(
      !pluginPresent(process.env),
      "this Claude Code already has Stigmer's plugin, and the guide would install or update it in these settings: run the walk under a scratch HOME (HOME=<an empty folder>, with CLAUDE_CONFIG_DIR unset or inside it), with PLAYWRIGHT_BROWSERS_PATH naming your Playwright browsers by a literal path and Claude Code signed in there (on a Mac, link <HOME>/Library/Keychains to your own) or DOOR_ANTHROPIC_API_KEY set",
    );
    // Read before anything starts, so a page without the prompt leaves nothing to tear down.
    let promptBody = PROMPT;
    if (args.published && args.prompt === "checkout") {
      log(`the prompt, from this checkout (--prompt=checkout): ${promptBody}`);
    } else if (args.published) {
      promptBody = await fetchPagePrompt();
      log(`the prompt, from the live page${promptBody === PROMPT ? " (the same words as this checkout's)" : " (this checkout's words differ)"}: ${promptBody}`);
    }
    target = args.target === "" ? undefined : await loadDoorTarget(args.target);
    if (target === undefined) {
      for (const [what, path] of stageBuildPaths()) {
        check(existsSync(path), `${what} not built: ${path} (make build-server build-runner build-libs)`);
      }
    }
    const scratch = mkdtempSync(join(tmpdir(), "stigmer-door-"));
    const appDir = join(scratch, DOOR_APP_FOLDERS[args.repo]);
    const npmPrefix = join(scratch, "npm-global");
    const npmBin = join(scratch, "npm-bin");
    const streamPath = join(scratch, "stream.jsonl");
    for (const dir of [appDir, npmPrefix, npmBin]) mkdirSync(dir, { recursive: true });
    const realNpm = join(dirname(process.execPath), "npm");
    check(existsSync(realNpm), `no npm beside this Node: ${realNpm}`);
    // The stage's shim and a deployed target's both live here (lib/hermetic-stage.mjs `binDir`, deployedDoor).
    const doorShim = join(scratch, "bin", "stigmer");
    writeFileSync(join(npmBin, "npm"), npmStandIn(realNpm, npmPrefix, doorShim), { mode: 0o755 });
    log(`scratch=${scratch}; the folder: ${args.repo}; the target: ${target?.name ?? "local"}`);
    return { promptBody, target, scratch, appDir, npmPrefix, npmBin, streamPath, doorShim };
  } catch (error) {
    try {
      writeReport(args, { target, step: "setup", failure: error });
    } catch (reportError) {
      log(`the verdict could not be written: ${reportError instanceof Error ? reportError.message : String(reportError)}`);
    }
    throw error;
  }
}

async function main() {
  const args = parseDoorArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(`${USAGE}\n`);
    return;
  }
  const { promptBody, target, scratch, appDir, npmPrefix, npmBin, streamPath, doorShim } = await prepareDoor(args);
  const repo = REPOS[args.repo];
  const tool = DOOR_TOOLS[args.repo].tool;

  // Stopped by hand (Ctrl-C, a kill), the run still tears its stack down.
  const stop = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => stop.abort(new Error(`stopped by ${signal}`)));
  let stage;
  let app;
  let registry;
  let browser;
  let logins;
  let passed = false;
  let failure;
  let step = "setup";
  let claudeEnv = process.env;
  // Read here, not inside the walk, so the evidence copy below knows the key to keep out.
  const claudeKey = process.env.DOOR_ANTHROPIC_API_KEY ?? "";
  try {
    const cliCommand =
      args.staleCli !== ""
        ? `'${installStaleCli(npmPrefix, args.staleCli, args.registry, doorShim)}'`
        : args.published
          ? `'${installPublishedCli(join(scratch, "published-cli"), args.version, args.registry)}'`
          : undefined;
    let door;
    if (target === undefined) {
      // The server's and runner's logs are kept with the stream (--keep, and a
      // failed walk's digest names them): a run's side of a failure exists
      // nowhere else after teardown.
      stage = await startHermeticStage({
        scratch,
        audience: AUDIENCE,
        nativeClientId: NATIVE_CLIENT,
        replyText: DOOR_REPLY,
        cliCommand,
        toolServer: args.repo === "app-with-tools",
        orderDesk: args.repo === "empty",
      });
      log(`a server that signs its callers in is serving on ${stage.server.baseUrl}, its runner on the fake model`);
      scriptDoor(stage.fake, args.repo);
      door = {
        apiUrl: stage.server.baseUrl,
        consoleUrl: undefined,
        toolsUrl: stage.orderDesk?.mcpUrl,
        stigmer: stage.stigmer,
        cliHome: stage.cliHome,
        signIn: { issuer: stage.issuer.issuer },
        env: (base, extraPath) => stage.env(base, extraPath),
      };
    } else {
      browser = await launchChromium();
      const deployed = await deployedDoor(target, scratch, cliCommand, browser, streamPath);
      door = deployed.door;
      logins = deployed.logins;
    }
    if (args.published) {
      // Before the coding agent spends a token: the guide it will be told to follow must print.
      const guide = spawnSync(door.stigmer, ["coding-agent"], { encoding: "utf8" });
      const why = (guide.stderr ?? "").split("\n").find((line) => line.trim() !== "") ?? `exit ${guide.status}`;
      check(guide.status === 0, `the published CLI cannot print its guide (\`stigmer coding-agent\` exits ${guide.status}): ${why}`);
      const header = guide.stdout.split("\n")[0];
      const expected = args.staleCli !== "" ? args.staleCli : args.version;
      check(header.startsWith(`Stigmer CLI ${expected}:`), `the published CLI's guide does not name ${expected}: ${header}`);
      log(`the published CLI prints its guide: ${header}`);
    }
    // Without --published, the app's @stigmer packages are this checkout's, packed and served by a
    // registry of the walk's own, so the coding agent installs the packages it is walking.
    if (!args.published) {
      const packDir = join(scratch, "packs");
      execFileSync(process.execPath, [join(repoRoot, "scripts", "publish-libs.mjs"), "--version", PACK_VERSION, "--pack-dir", packDir, "--only", "@stigmer/react-sdk", "--skip-build"], { cwd: repoRoot, stdio: "inherit" });
      // A @stigmer name not packed here (the command line) is npm's, so the guide's
      // `npm view @stigmer/cli version` reads the newest release, as on a person's machine.
      registry = await startPackRegistry(packDir, { upstream: NPM_REGISTRY });
      log(`this checkout's packages at ${PACK_VERSION}, served for the @stigmer scope at ${registry.url}: ${registry.names.join(", ")}`);
    }
    const npmrc = `registry=${NPM_REGISTRY}\n@stigmer:registry=${args.published ? args.registry : registry.url}\n`;
    const appPort = await freePort();
    if (args.repo === "app-with-tools") {
      writeLedgerly(appDir, npmrc, { mcpUrl: stage.toolServer.hostMcpUrl, tokenUrl: stage.toolServer.hostTokenUrl });
      log(`Ledgerly's tool server: ${stage.toolServer.hostMcpUrl}`);
    } else {
      // An empty folder, but for the registry its installs read.
      execFileSync("git", ["init", "-q"], { cwd: appDir });
      writeFileSync(join(appDir, ".npmrc"), npmrc);
    }

    const env = { ...door.env(process.env, [npmBin, join(npmPrefix, "bin")]), npm_config_prefix: npmPrefix };
    // The shop's one tool-server setting names the target's copy: the stage's here, Stigmer's public one on Cloud.
    if (args.repo === "empty") Object.assign(env, { PORT: String(appPort), ORDER_DESK_TOOLS_URL: door.toolsUrl });
    delete env.DOOR_ANTHROPIC_API_KEY;
    if (claudeKey !== "") env.ANTHROPIC_API_KEY = claudeKey;
    claudeEnv = env;
    const stalePlugin = args.stalePlugin === "" ? undefined : installStalePlugin(args.stalePlugin, env, scratch);
    const sessionId = randomUUID();
    const prompt = doorPrompt(promptBody, door);
    log(`claude -p in ${appDir}${args.model === "" ? "" : ` on ${args.model}`}${claudeKey === "" ? "" : " (DOOR_ANTHROPIC_API_KEY)"}: ${prompt}`);
    // The CLI the walk installed, also by its full path, as a coding agent
    // sometimes calls it (refused, it went looking for another install).
    const doorTools = ["Bash(claude plugin *)", "Bash(codex *)", "Bash(sed *)", `Bash(${join(npmPrefix, "bin", "stigmer")} *)`, `Bash(${join(npmPrefix, "bin", "stigmer")})`];
    step = "coding-agent";
    let spent = 0;
    const bounds = () => ({ ...args, maxBudgetUsd: promptBudget(args.walkBudgetUsd, spent, args.maxBudgetUsd) });
    const streamText = () => (existsSync(streamPath) ? readFileSync(streamPath, "utf8") : "");
    // A run the agent printed only in part (its own filter cut the lines) is
    // read back whole, by the id it printed, through the walk's shim with the
    // developer's own sign-in: what Stigmer recorded, never the model's words.
    const runLogs = (id) => {
      try {
        return execFileSync(doorShim, ["runs", "logs", id, "-o", "ndjson"], { env, encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "ignore"] });
      } catch {
        return "";
      }
    };
    const proof = () => {
      const printed = proofRunCall(streamText(), tool, repo.asDeveloper);
      if (printed !== undefined) return printed;
      for (const id of printedRunIds(streamText())) {
        const readBack = runCall(runLogs(id), tool, repo.asDeveloper);
        if (readBack !== undefined) return readBack;
      }
      return undefined;
    };
    const chatPageOf = () =>
      filesUnder(join(appDir, "app")).find((f) => f.endsWith("page.tsx") && readFileSync(join(appDir, "app", f), "utf8").includes("StigmerAgentChat"));
    // A turn's end waits for a code the CLI printed to be answered (lib/door-sign-in.mjs `settled`).
    const signIns = logins;
    const turnOptions = { allowedTools: doorTools, ...(signIns === undefined ? {} : { holdBeforeKill: () => signIns.settled() }) };
    const heldOut = (turn) => {
      if (turn.holdRanOut) log(`the turn's end waited ${HOLD_BEFORE_KILL_MS / 1000} s for the CLI's sign-in to be answered, then ended the turn`);
    };
    let turn = await runClaude(appDir, env, sessionId, prompt, true, streamPath, stop.signal, bounds(), turnOptions);
    heldOut(turn);
    spent += turn.costUsd;
    for (let i = 0; i < args.maxTurns && !(proof() !== undefined && chatPageOf() !== undefined); i++) {
      if (args.walkBudgetUsd !== undefined && bounds().maxBudgetUsd < 0.01) {
        log(`the walk's budget is spent ($${spent.toFixed(2)} of $${args.walkBudgetUsd}); the coding agent is not answered again`);
        break;
      }
      log(`the coding agent stopped (${turn.result.slice(0, 160).replace(/\n/g, " ")}); answering`);
      turn = await runClaude(appDir, env, sessionId, ANSWER, false, streamPath, stop.signal, bounds(), turnOptions);
      heldOut(turn);
      spent += turn.costUsd;
    }
    log(`the coding agent's last word ($${spent.toFixed(2)} spent): ${turn.result.slice(0, 300).replace(/\n/g, " ")}`);
    await logins?.stop();
    logins = undefined;

    // The CLI's sign-in first: a walk that never signed in reds here, not as the guide's order.
    step = "sign-in";
    const signInProblem = cliSignInProblem(cliConfigText(door.cliHome), door.signIn);
    const unanswered = signIns?.unanswered() ?? [];
    check(
      signInProblem === undefined,
      unanswered.length === 0
        ? signInProblem
        : `${signInProblem}; the coding agent signed in with a code (${unanswered.map(({ code }) => code).join(", ")}), which was never answered: ${unanswered.map(({ reason }) => reason).join("; ")}`,
    );

    // The guide's order, and the coding agent's own proof.
    step = "guide-order";
    const stream = streamText();
    const problems = orderProblems(shellCommands(stream), { pluginWasOlder: stalePlugin !== undefined });
    check(problems.length === 0, `the guide's order did not hold: ${problems.join("; ")}`);
    if (args.staleCli !== "") {
      const stale = staleUpdateProblems(shellCommands(stream));
      check(stale.length === 0, `the older command line was not updated first: ${stale.join("; ")}`);
      const now = installedVersion(join(npmPrefix, "lib", "node_modules", "@stigmer", "cli"));
      check(now === args.version, `after the walk the command line is ${now ?? "missing"}, not ${args.version}`);
      log(`the coding agent updated the command line from ${args.staleCli} to ${now} before it read the guide`);
    }
    if (stalePlugin !== undefined) {
      const updated = stalePluginProblems(shellCommands(stream));
      check(updated.length === 0, `the older plugin was not updated by the guide: ${updated.join("; ")}`);
      const now = claudePluginVersion(env);
      check(now !== undefined && !olderRelease(now, stalePlugin.newest), `after the walk the plugin is ${now ?? "not installed"}, not the repository's ${stalePlugin.newest}`);
      const behind = args.published && olderRelease(stalePlugin.newest, args.version);
      log(
        `the coding agent updated the plugin from ${stalePlugin.version} to ${now} after it read the guide${behind ? `; the repository was still behind the release ${args.version}, so the guide's "still older" line was the answer` : ""}`,
      );
    }
    step = "proof-run";
    const proven = proof();
    check(
      proven !== undefined,
      `the coding agent's own run never showed a call of ${tool} answered for it: no agent.mcp_tool_result answering an agent.mcp_tool_use of ${tool} in the \`stigmer run … -o ndjson\` output its commands printed, nor in \`stigmer runs logs\` of the runs it printed`,
    );
    log(`the coding agent's own run called ${tool}, which answered: ${proven.slice(0, 300)}`);
    if (stage !== undefined) {
      const seen = toolResultsSeen(seenRequests(stage.fake));
      check(seen.some(repo.asDeveloper), `the fake model was never handed the tool's answer for the coding agent's run (the tool results it saw: ${JSON.stringify(seen)})`);
    }

    // What the door must have left behind.
    step = "left-behind";
    const manifests = filesUnder(join(appDir, "stigmer")).filter((f) => f.endsWith(".yaml"));
    check(manifests.length > 0, "no agent manifest under stigmer/");
    const envFile = [".env.local", ".env"].map((f) => join(appDir, f)).find((p) => existsSync(p) && readFileSync(p, "utf8").includes("STIGMER_API_KEY="));
    check(envFile !== undefined, "no env file holds STIGMER_API_KEY");
    const key = /STIGMER_API_KEY=(\S+)/.exec(readFileSync(envFile, "utf8"))?.[1] ?? "";
    check(key.length > 8 && !stream.includes(key), "the key appears in the coding agent's stream");
    check(!/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./.test(stream) && !/mock-access-token-\d/.test(stream), "a token appears in the coding agent's stream");
    if (claudeKey !== "") check(!stream.includes(claudeKey), "the coding agent's own model key appears in its stream");
    check(existsSync(join(appDir, "app", "api", "stigmer-token", "route.ts")), "no token route (app/api/stigmer-token/route.ts)");
    const chatPage = chatPageOf();
    check(chatPage !== undefined, "no page renders <StigmerAgentChat />");
    // The handover writes the chat into components/; an app may keep it in lib/ or src/.
    const appCode = ["app", "components", "lib", "src"]
      .flatMap((dir) => filesUnder(join(appDir, dir)).map((f) => readFileSync(join(appDir, dir, f), "utf8")))
      .join("\n");
    check(/toolTokens/.test(appCode), "the chat is not handed the users' tokens (toolTokens)");
    log(`left behind: ${manifests.join(", ")}; the key in ${envFile}; the route; the chat with toolTokens on app/${chatPage}`);

    // The app, with this checkout's packages (or the registry's at the
    // published version), and its chat in a browser, as Dana.
    step = "app";
    if (args.published) {
      const manifest = JSON.parse(readFileSync(join(appDir, "package.json"), "utf8"));
      const named = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }).filter((name) => name.startsWith("@stigmer/"));
      const wanted = [...new Set(["@stigmer/react-sdk", "@stigmer/client", "@stigmer/apis", ...named])].map((name) => `${name}@${args.version}`);
      log(`installing the app's Stigmer packages from ${args.registry}: ${wanted.join(", ")}`);
      execFileSync("npm", ["install", "--no-audit", "--no-fund", "--loglevel=error", ...npmRegistryFlags(args.registry), ...wanted], {
        cwd: appDir,
        stdio: "inherit",
        env: { ...env, npm_config_prefix: undefined, ANTHROPIC_API_KEY: undefined },
      });
      log(`the app's Stigmer packages: ${checkAllAt(join(appDir, "node_modules"), args.version, "the app").join(", ")}`);
    } else {
      execFileSync("npm", ["install", "--no-audit", "--no-fund", "--loglevel=error"], { cwd: appDir, stdio: "inherit", env: { ...env, npm_config_prefix: undefined } });
      log(`the app's Stigmer packages: ${checkAllAt(join(appDir, "node_modules"), PACK_VERSION, "the app").join(", ")}`);
    }
    const resultsBefore = stage === undefined ? 0 : toolResultsSeen(seenRequests(stage.fake)).length;
    const envLocal = join(appDir, ".env.local");
    const shop =
      args.repo === "empty"
        ? shopStart(existsSync(envLocal) ? readFileSync(envLocal, "utf8") : "", env.ORDER_DESK_TOOLS_URL, appPort)
        : { port: appPort, toolsUrl: undefined };
    if (args.repo === "empty") log(`the shop starts on port ${shop.port}, its tools at ${shop.toolsUrl}`);
    const appLogPath = join(scratch, "app.log");
    // The coding agent's copy of the app, its whole tree, is stopped first,
    // so the walk's own copy can take the port.
    const startApp = async () => {
      await stopLeftovers(appDir, "the app's folder");
      const appLog = openSync(appLogPath, "w");
      return spawn("npx", ["next", "dev", "-p", String(shop.port)], {
        cwd: appDir,
        env: { ...process.env, DOOR_ANTHROPIC_API_KEY: undefined, PORT: String(shop.port), ...(shop.toolsUrl !== undefined ? { ORDER_DESK_TOOLS_URL: shop.toolsUrl } : {}) },
        // Its output is kept beside the stream, read when the browser half fails.
        stdio: ["ignore", appLog, appLog],
        detached: true,
      });
    };
    app = await startApp();
    const appUrl = `http://localhost:${shop.port}`;
    for (let i = 0, restarted = false; i < 120; i++) {
      // A copy the coding agent left may take the port after the check above; stop it and start once more.
      if (!restarted && existsSync(appLogPath) && readFileSync(appLogPath, "utf8").includes("EADDRINUSE")) {
        restarted = true;
        log(`port ${shop.port} was taken as the app started; stopping what holds it and starting the app again`);
        app = await startApp();
      }
      if (!readFileSync(appLogPath, "utf8").includes("EADDRINUSE") && (await fetch(appUrl).then((r) => r.ok).catch(() => false))) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    step = "chat";
    browser ??= await launchChromium();
    // Dana's own browser, apart from the person's: only the app's sign-in signs her in.
    const videoDir = join(scratch, "video");
    const dana = await browser.newContext(args.keepFinished === "" ? {} : { viewport: { width: 1280, height: 800 }, recordVideo: { dir: videoDir, size: { width: 1280, height: 800 } } });
    const page = await dana.newPage();
    const checkReact = watchReactErrors(page);
    let videoPath;
    try {
      await page.goto(`${appUrl}${repo.signIn}`);
      await page.goto(`${appUrl}/${chatPage.replace(/(^|\/)page\.tsx$/, "").replace(/\([^)]*\)\/?/g, "")}`);
      const box = page.getByRole("textbox").first();
      await box.waitFor({ timeout: 60_000 });
      await box.fill(repo.question);
      // The box shows before the chat is ready to send; the button is enabled once it is (as the e2e tutorial waits).
      const send = page.getByRole("button", { name: "Send message" });
      await send.waitFor({ timeout: 30_000 });
      for (let i = 0; i < 60 && !(await send.isEnabled()); i++) await new Promise((r) => setTimeout(r, 500));
      await send.click({ timeout: 30_000 });
      // The chat's own record of the turn: each call's row, opened to what the tool returned.
      const results = await openedCallResults(page, { timeoutMs: 180_000 });
      check((await page.getByRole("button", { name: /^Sign in to / }).count()) === 0, "the chat offered a Sign in");
      const asDana = results.filter(repo.asDana);
      check(asDana.length > 0, `the chat shows no call of the app's tool answered as Dana (what its ${results.length} call(s) returned: ${JSON.stringify(results.map((r) => r.slice(0, 200)))})`);
      log(`the app signed Dana in through its own sign-in; her chat shows the app's tool answering as her: ${asDana[0].slice(0, 300)}`);
      if (stage !== undefined) {
        const seen = toolResultsSeen(seenRequests(stage.fake)).slice(resultsBefore);
        check(seen.some(repo.asDana), `the fake model was never handed the tool's answer as Dana (the tool results after the message: ${JSON.stringify(seen)})`);
      }
      // Seen whole in the video before it ends.
      if (args.keepFinished !== "") await page.waitForTimeout(3_000);
      checkReact();
    } catch (error) {
      // What the browser saw, for the reader of a red walk: the page's address, its words and a picture.
      const shot = join(scratch, "browser-failure.png");
      await page.screenshot({ path: shot, fullPage: true }).catch(() => undefined);
      const words = await page.locator("body").innerText().catch(() => "");
      log(`the browser was at ${page.url()} (picture: ${shot}; the app's output: ${join(scratch, "app.log")}); it read: ${words.replace(/\s+/g, " ").slice(0, 400)}`);
      checkReact();
      throw error;
    } finally {
      const video = page.video();
      await dana.close();
      videoPath = video === null ? undefined : await video.path().catch(() => undefined);
    }
    log("passed");
    passed = true;
    if (args.keepFinished !== "") keepFinished(args.keepFinished, appDir, [key, claudeKey], videoPath, stream);
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    if (!passed && existsSync(streamPath)) {
      for (const line of streamDigest(readFileSync(streamPath, "utf8"))) log(line);
    }
    const runnerLog = join(scratch, "runner.log");
    if (!passed && existsSync(runnerLog)) {
      for (const line of runnerLogNotes(readFileSync(runnerLog, "utf8"))) log(`runner: ${line}`);
    }
    // Nothing of the plugin was there before the walk (it refuses otherwise): what is there now, the walk put there.
    if (pluginPresent(claudeEnv)) removePlugin(claudeEnv);
    await logins?.stop();
    await browser?.close().catch(() => undefined);
    // Next keeps writing .next/ after SIGTERM: the folder is removed only
    // once the whole group has exited.
    await stopProcessGroup(app);
    await registry?.close();
    await stage?.stop();
    // What the coding agent left running in the scratch (its `npm run dev`
    // when the walk stopped before starting its own app) would keep writing
    // into the folder as it is removed (stigmer/stigmer#3718).
    await stopLeftovers(scratch, "the walk's folder").catch((error) =>
      log(`what was left working in the walk's folder could not all be stopped: ${error instanceof Error ? error.message : String(error)}`),
    );
    if (target !== undefined) {
      await target.cleanup().catch((error) => log(`the target's cleanup failed: ${error instanceof Error ? error.message : String(error)}`));
    }
    writeReport(args, { passed, target, step, failure });
    // After the stage stops, so the server's and runner's logs are whole.
    if (!passed && args.evidenceDir !== "") {
      const to = join(args.evidenceDir, args.repo);
      try {
        const { kept, skipped } = copyEvidence(scratch, to, claudeKey);
        log(`a red walk's evidence: ${kept.length} file(s) in ${to}`);
        for (const path of skipped) log(`left out of the evidence, since it holds the coding agent's model key: ${path}`);
      } catch (error) {
        log(`the evidence could not be copied to ${to}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    // The verdict is written: a folder that will not go is said, not thrown,
    // so the exit follows the walk's own result.
    if (!args.keep) {
      try {
        rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch (error) {
        log(`the walk's folder is left behind at ${scratch}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
}

main().catch((error) => {
  process.stderr.write(`coding-agent-door: FAILED\n${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exit(1);
});
