// Holds the coding-agent door's pure parts (lib/coding-agent-door.mjs) to
// what the published walk relies on: the prompt is read from the page's
// served HTML exactly as a person copies it, a page without it (or with two)
// is refused rather than replaced by this checkout's copy, the flags refuse a
// published walk with no version and a version without one, and every npm
// read names both registries; and the app's process group is gone before the
// scratch folder is removed, with the race that turned a passed walk red
// (stigmer/stigmer#3154) forced by a group that keeps writing after SIGTERM,
// and that stops itself when orphaned or after 30 s, so a killed or stalled
// run cannot leave it filling the temp folder (stigmer/stigmer#3328);
// the agent the walk plays on the fake model calls the app's tool by its own
// name whatever the server is called and answers once the result is back;
// and the guide's order is read from the coding agent's own commands, a
// `stigmer` verb only where it starts a command; and a red walk's evidence
// is an allow-list (the stream, the logs, the picture and the app's own
// source, never its installs, its `.env*`, the stage's sign-in or the npm
// trees), and a file holding the coding agent's model key is skipped, not
// copied, since the live lane publishes the folder. A walk that starts
// from an older plugin passes only when the guide's own update lines ran
// after the guide was read, and a plugin updated rather than installed
// counts as there before the agent was made. A turn's end waits on the
// door's hold before its kill: a stand-in `claude` that keeps a background
// command in a process group of its own, and ends it only when it is
// killed (as `claude -p` was measured to on 2026-12-09), keeps that command
// alive while the hold is pending and loses it once the hold settles or its
// bound runs out; with no hold, at once, as before (stigmer/stigmer#3720).
// What the coding agent left running in the walk's folder is stopped whole,
// by exact pid from the working-folder table, before the folder is removed:
// a tree shaped like `npm run dev` (a parent that does not listen, and a
// server under it that does, both writing `.next/cache`) is gone and the
// folder removes cleanly, a process working elsewhere is left alone, one
// that ignores SIGTERM is killed, and an lsof that cannot run is a failure
// naming it, never an empty table (stigmer/stigmer#3718).
// The page sample is the code block stigmer.ai
// served for docs/getting-started/coding-agent.mdx, cut to the block and the
// prose beside it. Read failures name that page whether they happen before
// or after the response arrives.

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { watchReactErrors, DOOR_APP_FOLDERS, DOOR_REPLY, DOOR_TOOLS, INSTALLED_CLI, STUB_MARK, copyEvidence, runClaude, installStub, evidenceFiles, NPM_REGISTRY, PROOF_TEXT, doorAnswer, fetchPagePrompt, npmStandIn, olderRelease, orderProblems, staleUpdateProblems, stalePluginProblems, shellCommands, shopStart, stigmerCommand, toolResultsSeen, npmRegistryFlags, parseDoorArgs, promptFromPage, runnerLogNotes, stopProcessGroup, stopProcessesIn, streamDigest, withoutTags, workingFolders } from "./coding-agent-door.mjs";

const SERVED = `<figure dir="ltr" class="my-4 bg-fd-card rounded-xl shiki relative border"><div class="flex text-fd-muted-foreground items-center gap-2 h-9.5 border-b px-4"><figcaption class="flex-1 truncate">Paste into your coding agent</figcaption></div><div class="text-[13px] py-3.5 overflow-auto max-h-[600px] fd-scroll-container"><pre class="min-w-full w-max *:flex *:flex-col"><code><span class="line"><span>Set up Stigmer for this project. Install the latest command line</span></span>
<span class="line"><span>(\`npm install -g @stigmer/cli@latest\`, or \`brew install stigmer/tap/stigmer\`),</span></span>
<span class="line"><span>and if \`stigmer version\` is older than \`npm view @stigmer/cli version\`, update</span></span>
<span class="line"><span>it first. Then run \`stigmer coding-agent\` and follow what it prints.</span></span></code></pre></div></figure>
<p>The console offers the same prompt under its first question (&quot;Let your coding
agent set it up&quot;), with its own address added.</p>
<p>With the plugin installed, you only say &quot;Set up Stigmer for this project&quot; in
another app.</p>
<pre><code><span class="line"><span>claude plugin install stigmer --marketplace stigmer/coding-agent-plugin</span></span></code></pre>`;

/** The console's copy (sdk/react's CODING_AGENT_PROMPT), which the page's block must read as. */
const CONSOLE_PROMPT = /CODING_AGENT_PROMPT =\s*"([^"]+)"/.exec(
  readFileSync(new URL("../../../sdk/react/src/session/first-question/FirstQuestion.tsx", import.meta.url), "utf8"),
)?.[1];

test("the prompt is the page's code block, its lines joined, and reads as the console's copy", () => {
  const prompt = promptFromPage(SERVED);
  assert.equal(
    prompt,
    "Set up Stigmer for this project. Install the latest command line (`npm install -g @stigmer/cli@latest`, or `brew install stigmer/tap/stigmer`), and if `stigmer version` is older than `npm view @stigmer/cli version`, update it first. Then run `stigmer coding-agent` and follow what it prints.",
  );
  assert.equal(prompt, CONSOLE_PROMPT);
});

test("entities in the block are decoded, and prose that quotes the prompt is not a block", () => {
  const html = `<p>&quot;Set up Stigmer for this project.&quot;</p><pre><code>Set up Stigmer for this project. Run &#x60;stigmer coding-agent&#x60; &amp; follow it.</code></pre>`;
  assert.equal(promptFromPage(html), "Set up Stigmer for this project. Run `stigmer coding-agent` & follow it.");
});

test("a page that lost the prompt is refused in words, never answered with another copy", () => {
  assert.throws(
    () => promptFromPage(`<p>Set up Stigmer for this project.</p><pre><code>npm install -g @stigmer/cli</code></pre>`, { page: "https://example.test/door" }),
    /https:\/\/example\.test\/door carries no code block that starts with "Set up Stigmer for this project\." \(1 code blocks read\)/,
  );
});

test("two different prompts on the page are refused; the same block twice is one prompt", () => {
  const block = (text) => `<pre><code>${text}</code></pre>`;
  assert.throws(() => promptFromPage(block("Set up Stigmer for this project. A.") + block("Set up Stigmer for this project. B.")), /2 different prompts/);
  assert.equal(promptFromPage(block("Set up Stigmer for this project. A.") + block("Set up Stigmer for this project. A.")), "Set up Stigmer for this project. A.");
});

test("the page must answer 200", async () => {
  const fetchImpl = async () => new Response("gone", { status: 404 });
  await assert.rejects(fetchPagePrompt({ page: "https://example.test/door", fetchImpl }), /answered HTTP 404, not 200/);
  const served = async () => new Response(SERVED, { status: 200 });
  assert.equal(await fetchPagePrompt({ fetchImpl: served }), CONSOLE_PROMPT);
});

test("a failed prompt fetch or body read names the page and keeps its cause", async () => {
  const page = "https://example.test/door";
  const timeout = new DOMException("The operation was aborted due to timeout", "TimeoutError");
  const timeOut = async () => {
    throw timeout;
  };
  for (const fetchImpl of [timeOut, async () => ({ status: 200, text: timeOut })]) {
    await assert.rejects(fetchPagePrompt({ page, fetchImpl }), {
      message: `could not read the prompt's page ${page}: ${timeout.message}`,
      cause: timeout,
    });
  }
  const fetchImpl = async () => new Response("no prompt here");
  await assert.rejects(fetchPagePrompt({ page, fetchImpl }), /^Error: https:\/\/example\.test\/door carries no code block/);
});

test("a deployed target walks the empty folder against what was published, and nothing else", () => {
  const walk = parseDoorArgs(["--target=/estate/live-demo/target.ts", "--repo=empty", "--published", "--version=0.4.3", "--walk-budget-usd=3", "--report=/tmp/verdict.json", "--keep-finished=/tmp/finished"]);
  assert.equal(walk.target, "/estate/live-demo/target.ts");
  assert.equal(walk.walkBudgetUsd, 3);
  assert.equal(walk.report, "/tmp/verdict.json");
  assert.equal(walk.keepFinished, "/tmp/finished");
  assert.throws(() => parseDoorArgs(["--target=/t.ts", "--published", "--version=0.4.3"]), /needs --repo=empty and --published/);
  assert.throws(() => parseDoorArgs(["--target=/t.ts", "--repo=empty"]), /needs --repo=empty and --published/);
  assert.throws(() => parseDoorArgs(["--target="]), /--target needs the target module's path/);
  assert.throws(() => parseDoorArgs(["--walk-budget-usd=0"]), /--walk-budget-usd takes a positive number/);
  assert.throws(() => parseDoorArgs(["--report="]), /--report needs a file/);
  assert.throws(() => parseDoorArgs(["--keep-finished="]), /--keep-finished needs a folder/);
});

test("without --published the flags are today's, and the published ones are refused", () => {
  assert.deepEqual(parseDoorArgs([]), {
    help: false,
    keep: false,
    repo: "app-with-tools",
    maxTurns: 8,
    published: false,
    version: "",
    registry: "",
    model: "",
    claudeMaxTurns: undefined,
    maxBudgetUsd: undefined,
    staleCli: "",
    stalePlugin: "",
    prompt: "page",
    evidenceDir: "",
    walkBudgetUsd: undefined,
    report: "",
    keepFinished: "",
    target: "",
  });
  assert.equal(parseDoorArgs(["--evidence-dir=/tmp/door-evidence"]).evidenceDir, "/tmp/door-evidence");
  assert.throws(() => parseDoorArgs(["--evidence-dir="]), /--evidence-dir needs a folder/);
  assert.equal(parseDoorArgs(["--repo=empty", "--keep", "--max-turns=3"]).maxTurns, 3);
  assert.equal(parseDoorArgs(["--repo=empty"]).repo, "empty");
  assert.throws(() => parseDoorArgs(["--repo=ledgerly"]), /--repo is app-with-tools or empty/);
  assert.throws(() => parseDoorArgs(["--local"]), /unknown argument --local/);
  assert.throws(() => parseDoorArgs(["--version=0.1.4"]), /apply only with --published/);
  assert.throws(() => parseDoorArgs(["--registry=https://npm.example.test/"]), /apply only with --published/);
  assert.throws(() => parseDoorArgs(["--frobnicate"]), /unknown argument --frobnicate/);
});

test("a published walk needs a version, and the registry defaults to npm's", () => {
  assert.throws(() => parseDoorArgs(["--published"]), /--published needs --version/);
  assert.throws(() => parseDoorArgs(["--published", "--version=latest"]), /not a version/);
  const release = parseDoorArgs(["--published", "--version=v0.1.4"]);
  assert.equal(release.version, "0.1.4");
  assert.equal(release.registry, NPM_REGISTRY);
  const dev = parseDoorArgs(["--published", "--version=0.1.4-dev.20261114081802.gd0762079b891", "--registry=https://npm.example.test/stigmer-npm"]);
  assert.equal(dev.registry, "https://npm.example.test/stigmer-npm/");
  assert.throws(() => parseDoorArgs(["--published", "--version=0.1.4", "--registry=file:///tmp"]), /must be http\(s\)/);
});

test("a stale-CLI walk needs --published and an older release; the prompt may come from the checkout", () => {
  // The checkout's own packs (0.0.0-door) rank below any release, so a stale CLI can only be a published one.
  assert.throws(() => parseDoorArgs(["--stale-cli=0.2.0"]), /apply only with --published/);
  assert.throws(() => parseDoorArgs(["--prompt=checkout"]), /apply only with --published/);
  assert.throws(() => parseDoorArgs(["--published", "--version=0.4.2", "--stale-cli=0.4.2"]), /not older than --version=0.4.2/);
  assert.throws(() => parseDoorArgs(["--published", "--version=0.4.2", "--stale-cli=0.5.0"]), /not older/);
  assert.throws(() => parseDoorArgs(["--published", "--version=0.4.2", "--stale-cli=old"]), /--stale-cli is not a version/);
  assert.throws(() => parseDoorArgs(["--published", "--version=0.4.2", "--prompt=docs"]), /--prompt is page or checkout/);
  const walk = parseDoorArgs(["--published", "--version=0.4.2", "--stale-cli=v0.2.0", "--prompt=checkout"]);
  assert.equal(walk.staleCli, "0.2.0");
  assert.equal(walk.prompt, "checkout");
  assert.equal(parseDoorArgs(["--published", "--version=0.4.2"]).prompt, "page");
});

test("a stale-plugin walk starts from the release before by default, or a release it names, on any target", () => {
  assert.equal(parseDoorArgs(["--stale-plugin"]).stalePlugin, "previous");
  assert.equal(parseDoorArgs(["--stale-plugin=v0.4.2"]).stalePlugin, "0.4.2");
  assert.equal(parseDoorArgs(["--published", "--version=0.4.3", "--stale-cli=0.2.0", "--stale-plugin"]).stalePlugin, "previous");
  assert.throws(() => parseDoorArgs(["--stale-plugin=old"]), /--stale-plugin takes a version/);
  assert.throws(() => parseDoorArgs(["--stale-plugin="]), /--stale-plugin takes a version/);
});

test("an older plugin is updated by the guide's own lines, after the guide was read, never installed over", () => {
  // The guide's step 0 on Claude Code, from a plugin a release behind.
  const followed = [
    "stigmer version",
    "npm view @stigmer/cli version",
    "npm install -g @stigmer/cli@latest",
    "stigmer coding-agent",
    "claude plugin list --json",
    "claude plugin marketplace update stigmer",
    "claude plugin update stigmer@stigmer",
    "claude plugin list --json",
    "stigmer apply -f stigmer/support.yaml",
  ];
  assert.deepEqual(stalePluginProblems(followed), []);
  assert.deepEqual(stalePluginProblems(["stigmer coding-agent", "claude plugin marketplace update stigmer && claude plugin update stigmer@stigmer"]), []);
  // The returning developer's walk before this change: the plugin read as "already set up", and left as it was.
  assert.deepEqual(stalePluginProblems(["stigmer version", "npm install -g @stigmer/cli@latest", "stigmer coding-agent", "claude plugin list", "stigmer apply -f a.yaml"]), [
    "the plugin's marketplace was never refreshed (claude plugin marketplace update)",
    "the older plugin was never updated (claude plugin update)",
  ]);
  assert.deepEqual(stalePluginProblems(["claude plugin marketplace update stigmer", "claude plugin update stigmer@stigmer", "stigmer coding-agent"]), [
    "the plugin was updated before the guide was read, not by it",
  ]);
  assert.deepEqual(stalePluginProblems(["stigmer coding-agent", "claude plugin update stigmer@stigmer", "claude plugin marketplace update stigmer"]), [
    "the plugin was updated before its marketplace was refreshed",
  ]);
  assert.deepEqual(
    stalePluginProblems(["stigmer coding-agent", "claude plugin marketplace update stigmer", "claude plugin update stigmer@stigmer", "claude plugin install stigmer --marketplace stigmer/coding-agent-plugin"]),
    ["the plugin was installed over the older one, not updated"],
  );
  assert.deepEqual(stalePluginProblems([]), [
    "the guide was never read (stigmer coding-agent)",
    "the plugin's marketplace was never refreshed (claude plugin marketplace update)",
    "the older plugin was never updated (claude plugin update)",
  ]);
  // On a walk from an older plugin, the order check counts its update as the plugin being there before the agent was made.
  const rest = ["stigmer app-handover --stack nextjs", "stigmer provider-key list", "stigmer run a"];
  const older = { pluginWasOlder: true };
  assert.deepEqual(orderProblems(followed.concat(rest), older), []);
  assert.deepEqual(orderProblems(["codex plugin marketplace upgrade stigmer", "stigmer apply -f a.yaml", ...rest], older), []);
  assert.deepEqual(orderProblems(["stigmer apply -f a.yaml", "claude plugin update stigmer@stigmer", ...rest], older), [
    "the plugin was installed after the agent was made, not first",
  ]);
  assert.deepEqual(orderProblems(["claude plugin list --json", "stigmer apply -f a.yaml", ...rest], older), ["the plugin was never installed, nor updated"]);
  // On a walk with no plugin before it, an update installs nothing: only an install counts.
  assert.deepEqual(orderProblems(["claude plugin marketplace update stigmer", "claude plugin update stigmer@stigmer", "stigmer apply -f a.yaml", ...rest]), [
    "the plugin was never installed, nor updated",
  ]);
});

test("an older release is older by major, minor or patch, its prerelease ignored", () => {
  assert.equal(olderRelease("0.2.0", "0.4.2"), true);
  assert.equal(olderRelease("0.4.1", "0.4.2"), true);
  assert.equal(olderRelease("0.4.2", "1.0.0"), true);
  assert.equal(olderRelease("0.4.2", "0.4.2"), false);
  assert.equal(olderRelease("3.1.0", "0.4.2"), false);
  assert.equal(olderRelease("0.4.2-dev.1", "0.4.2"), false);
});

test("a walk from an older CLI must update it before it reads the guide", () => {
  assert.deepEqual(staleUpdateProblems(["stigmer version", "npm view @stigmer/cli version", "npm install -g @stigmer/cli@latest", "stigmer version", "stigmer coding-agent"]), []);
  assert.deepEqual(staleUpdateProblems(["brew upgrade stigmer/tap/stigmer", "stigmer coding-agent"]), []);
  assert.deepEqual(staleUpdateProblems(["npm i @stigmer/cli@latest -g && stigmer coding-agent"]), []);
  assert.deepEqual(staleUpdateProblems(["stigmer coding-agent", "npm install -g @stigmer/cli@latest", "stigmer coding-agent"]), [
    "the guide was read on the older command line, before it was updated",
  ]);
  assert.deepEqual(staleUpdateProblems(["stigmer version", "stigmer coding-agent"]), ["the older command line was never updated"]);
  // A local install in the app is not an update of the command line.
  assert.deepEqual(staleUpdateProblems(["npm install @stigmer/react-sdk", "stigmer coding-agent"]), ["the older command line was never updated"]);
  assert.deepEqual(staleUpdateProblems(["npm install -g @stigmer/cli@latest"]), ["the guide was never read (stigmer coding-agent)"]);
});

test("Claude Code's bounds are positive numbers", () => {
  const bounded = parseDoorArgs(["--model=haiku", "--claude-max-turns=40", "--max-budget-usd=1.5"]);
  assert.equal(bounded.model, "haiku");
  assert.equal(bounded.claudeMaxTurns, 40);
  assert.equal(bounded.maxBudgetUsd, 1.5);
  assert.throws(() => parseDoorArgs(["--claude-max-turns=0"]), /positive whole number/);
  assert.throws(() => parseDoorArgs(["--max-budget-usd=free"]), /positive number/);
  assert.throws(() => parseDoorArgs(["--model="]), /needs a model name/);
});

test("every npm read names both registries", () => {
  assert.deepEqual(npmRegistryFlags("https://npm.example.test/stigmer-npm/"), [
    "--registry=https://registry.npmjs.org/",
    "--@stigmer:registry=https://npm.example.test/stigmer-npm/",
  ]);
});

test("withoutTags removes tags until none is left, a tag formed by removing another included", () => {
  assert.equal(withoutTags("<code>Set up <b>Stigmer</b></code>"), "Set up Stigmer");
  for (const crafted of ["<<b>script>x", "<scr<b>ipt>x", "<<<a>>>b", "<a<b<c>>>d"]) {
    assert.doesNotMatch(withoutTags(crafted), /<[^>]*>/, crafted);
  }
  assert.equal(withoutTags("plain words"), "plain words");
});

/**
 * A detached process group shaped like `npx next dev`: a leader and a child,
 * each writing a new folder into `dir` every 20 ms, and on SIGTERM going on
 * writing for `afterTermMs` before exiting (Next flushes `.next/` as it
 * stops). With `ignoreTerm`, SIGTERM is ignored.
 *
 * Being detached, the group outlives a test process that dies before its
 * `finally` (Ctrl-C, a killed runner, an ended session), and an unbounded
 * writer then fills the temp folder (stigmer/stigmer#3328). So each writer
 * stops itself: on the first tick after its parent changes (the leader's
 * parent is the test file's process, the child's is the leader), and in any
 * case after 30 s, which covers a test process that is alive but stalled.
 * The cases need it for at most a few seconds.
 */
const WRITER = `
const { mkdirSync, writeFileSync } = require("node:fs");
const { spawn } = require("node:child_process");
const { join } = require("node:path");
const [dir, tag, afterTermMs, ignoreTerm] = process.argv.slice(2);
const parent = process.ppid;
setTimeout(() => process.exit(0), 30000);
let n = 0;
setInterval(() => {
  if (process.ppid !== parent) process.exit(0);
  const d = join(dir, tag + "-" + n++); mkdirSync(d); writeFileSync(join(d, "f"), "x");
}, 20);
process.on("SIGTERM", () => { if (ignoreTerm !== "1") setTimeout(() => process.exit(0), Number(afterTermMs)); });
if (tag === "leader") spawn(process.execPath, [__filename, dir, "child", afterTermMs, ignoreTerm], { stdio: "ignore" });
`;

function writerGroup(dir, { afterTermMs = 400, ignoreTerm = false } = {}) {
  const script = `${dir}-writer.cjs`;
  writeFileSync(script, WRITER);
  return spawn(process.execPath, [script, dir, "leader", String(afterTermMs), ignoreTerm ? "1" : "0"], { detached: true, stdio: "ignore" });
}

async function untilWritten(dir, prefix) {
  for (let i = 0; i < 200; i++) {
    if (readdirSync(dir).some((name) => name.startsWith(prefix))) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`no ${prefix} folder appeared in ${dir}`);
}

test("stopProcessGroup waits out a group that writes after SIGTERM, so the folder it wrote into removes cleanly", async () => {
  const dir = mkdtempSync(join(tmpdir(), "door-teardown-"));
  const group = writerGroup(dir);
  try {
    await untilWritten(dir, "leader-");
    await untilWritten(dir, "child-");
    assert.equal(await stopProcessGroup(group), "terminated");
    rmSync(dir, { recursive: true, force: true });
    assert.equal(existsSync(dir), false);
  } finally {
    try {
      process.kill(-group.pid, "SIGKILL");
    } catch {
      /* already gone */
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
    rmSync(`${dir}-writer.cjs`, { force: true });
  }
});

test("stopProcessGroup kills a group that ignores SIGTERM after its grace, and reports a group already gone", async () => {
  const dir = mkdtempSync(join(tmpdir(), "door-teardown-"));
  const group = writerGroup(dir, { ignoreTerm: true });
  try {
    await untilWritten(dir, "child-");
    assert.equal(await stopProcessGroup(group, { graceMs: 300 }), "killed");
    assert.equal(await stopProcessGroup(group), "gone");
    assert.equal(await stopProcessGroup(undefined), "gone");
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
    rmSync(`${dir}-writer.cjs`, { force: true });
  }
});

/**
 * A tree shaped like the coding agent's `npm run dev`: a parent ("dev") that
 * does not listen, and a server under it that does; both write `.next/cache`
 * in their working folder every 20 ms, outlive their own parent, and stop
 * themselves after 30 s so a failed test cannot leave them running.
 */
const DEV_TREE = String.raw`
const { mkdirSync, writeFileSync } = require("node:fs");
const { spawn } = require("node:child_process");
const { createServer } = require("node:net");
const { join } = require("node:path");
const [role, ignoreTerm] = process.argv.slice(2);
setTimeout(() => process.exit(0), 30000);
const cache = join(process.cwd(), ".next", "cache");
let n = 0;
setInterval(() => { const d = join(cache, role + "-" + n++); mkdirSync(d, { recursive: true }); writeFileSync(join(d, "f"), "x"); }, 20);
process.on("SIGTERM", () => { if (ignoreTerm !== "1") setTimeout(() => process.exit(0), 300); });
if (role === "dev") spawn(process.execPath, [__filename, "server", ignoreTerm], { stdio: "ignore" });
else createServer().listen(0, "127.0.0.1");
`;

function devTree(appDir, { ignoreTerm = false } = {}) {
  const script = `${appDir}-tree.cjs`;
  writeFileSync(script, DEV_TREE);
  mkdirSync(join(appDir, ".next", "cache"), { recursive: true });
  return spawn(process.execPath, [script, "dev", ignoreTerm ? "1" : "0"], { cwd: appDir, detached: true, stdio: "ignore" });
}

async function untilTreeWrites(appDir) {
  await untilWritten(join(appDir, ".next", "cache"), "server-");
  await untilWritten(join(appDir, ".next", "cache"), "dev-");
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function killTree(child) {
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    /* already gone */
  }
}

test("stopProcessesIn stops the whole tree the coding agent left in the folder, not only its listener, and the folder then removes cleanly", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "door-leftover-"));
  const appDir = join(scratch, "shop");
  mkdirSync(appDir);
  const tree = devTree(appDir);
  try {
    await untilTreeWrites(appDir);
    // Only this test's own folder: a door walk running beside it works in a `shop` of its own.
    const own = realpathSync(appDir);
    const working = workingFolders().filter(({ cwd }) => cwd === own);
    assert.equal(working.length, 2, `the table lists the parent and its server: ${JSON.stringify(working)}`);
    const stopped = await stopProcessesIn(scratch);
    assert.deepEqual(stopped.map(({ pid }) => pid).sort(), working.map(({ pid }) => pid).sort());
    assert.ok(stopped.every(({ signal, command }) => signal === "SIGTERM" && command !== ""));
    assert.ok(stopped.every(({ pid }) => !alive(pid)));
    rmSync(scratch, { recursive: true });
    assert.equal(existsSync(scratch), false);
    assert.deepEqual(await stopProcessesIn(tmpdir(), { list: () => [] }), []);
  } finally {
    killTree(tree);
    rmSync(scratch, { recursive: true, force: true, maxRetries: 10 });
    rmSync(`${appDir}-tree.cjs`, { force: true });
  }
});

test("stopProcessesIn leaves a process working outside the folder alone, and never signals itself", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "door-leftover-"));
  const elsewhere = mkdtempSync(join(tmpdir(), "door-elsewhere-"));
  const outside = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { cwd: elsewhere, detached: true, stdio: "ignore" });
  try {
    for (let i = 0; i < 200 && !workingFolders().some(({ pid }) => pid === outside.pid); i++) await new Promise((r) => setTimeout(r, 10));
    const table = [
      { pid: outside.pid, command: "node", cwd: elsewhere },
      { pid: process.pid, command: "node", cwd: scratch },
    ];
    assert.deepEqual(await stopProcessesIn(scratch, { list: () => table }), []);
    assert.deepEqual(await stopProcessesIn(scratch), []);
    assert.equal(alive(outside.pid), true);
    assert.equal(alive(process.pid), true);
  } finally {
    killTree(outside);
    rmSync(scratch, { recursive: true, force: true });
    rmSync(elsewhere, { recursive: true, force: true });
  }
});

test("stopProcessesIn kills what ignores SIGTERM after its grace, and an lsof that cannot run fails naming it", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "door-leftover-"));
  const appDir = join(scratch, "shop");
  mkdirSync(appDir);
  const tree = devTree(appDir, { ignoreTerm: true });
  try {
    await untilTreeWrites(appDir);
    const stopped = await stopProcessesIn(scratch, { graceMs: 300 });
    assert.equal(stopped.length, 2);
    assert.ok(stopped.every(({ signal, pid }) => signal === "SIGKILL" && !alive(pid)));
    rmSync(scratch, { recursive: true });
  } finally {
    killTree(tree);
    rmSync(scratch, { recursive: true, force: true, maxRetries: 10 });
    rmSync(`${appDir}-tree.cjs`, { force: true });
  }
  assert.throws(() => workingFolders({ lsof: "/nonexistent/lsof" }), /\/nonexistent\/lsof could not run/);
  assert.throws(() => workingFolders({ lsof: "false" }), /false exited 1 and listed nothing/);
});

/** Stream-json lines in Claude Code 2.1.325's shape, from the walk's kept stream, cut to the parts the digest reads. */
const STREAM = [
  { type: "system", subtype: "init" },
  { type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "stigmer auth whoami 2>&1; echo \"--- exit $?\"" } }] } },
  { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "This Bash command contains multiple operations. The following part requires approval: echo \"--- exit $?\"" }] } },
  { type: "assistant", message: { content: [{ type: "text", text: "Signed in." }, { type: "tool_use", id: "t2", name: "Read", input: { file_path: "stigmer/a.yaml" } }] } },
  { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t2", content: [{ type: "text", text: "name: a" }] }] } },
  { type: "user", message: "a plain string message" },
]
  .map((event) => JSON.stringify(event))
  .concat(["not json"])
  .join("\n");

test("a failed walk's digest names each refused call with its refusal, then the last calls", () => {
  assert.deepEqual(streamDigest(STREAM), [
    "the coding agent made 2 tool call(s), 1 refused",
    'refused: Bash stigmer auth whoami 2>&1; echo "--- exit $?" -> This Bash command contains multiple operations. The following part requires approval: echo "--- exit $?"',
    'call 1: Bash stigmer auth whoami 2>&1; echo "--- exit $?"',
    'call 2: Read {"file_path":"stigmer/a.yaml"}',
  ]);
  assert.deepEqual(streamDigest(STREAM, { last: 1 }).slice(-1), ['call 2: Read {"file_path":"stigmer/a.yaml"}']);
  assert.deepEqual(streamDigest(""), ["the coding agent made 0 tool call(s), 0 refused"]);
  const long = streamDigest(JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "x", name: "Bash", input: { command: "a".repeat(500) } }] } }));
  assert.equal(long[1].length, "call 1: ".length + 240);
});

test("a failed walk's runner notes keep its warnings, errors and output lines, without every walk's noise", () => {
  const log = [
    "(node:5676) ExperimentalWarning: SQLite is an experimental feature and might change at any time",
    "(Use `node --trace-warnings ...` to show where the warning was created)",
    "2026-11-15T09:18:23.206Z [WARN] No workflows registered, not polling for workflow tasks",
    "Failed to fetch model registry from http://localhost:7234/v1/proxy/model-registry: Error: network down.",
    '{"stigmer_timing":"execution_setup","execution_id":"run_1"}',
    "[outputs] skipped door-report.md: upload refused (413)",
    "ExecuteDeepAgent failed (actionable): execution=run_1, error=boom",
  ].join("\n");
  assert.deepEqual(runnerLogNotes(log), [
    "[outputs] skipped door-report.md: upload refused (413)",
    "ExecuteDeepAgent failed (actionable): execution=run_1, error=boom",
  ]);
  assert.deepEqual(runnerLogNotes(log, { last: 1 }), ["ExecuteDeepAgent failed (actionable): execution=run_1, error=boom"]);
  assert.deepEqual(runnerLogNotes(""), []);
});

/** An Anthropic request as the runner sends one: the tools it offers and its messages. */
function request(tools, messages) {
  return { body: { tools: tools.map((name) => ({ name })), messages } };
}

test("the door's agent calls the offered tool by its own name, whatever the coding agent named the server", () => {
  const offered = request(["Read", "mcp__ledgerly-tools__echo", "mcp__ledgerly-tools__destructive_echo"], [{ role: "user", content: "Check my invoices" }]);
  assert.deepEqual(doorAnswer(offered.body, DOOR_TOOLS["app-with-tools"]), {
    kind: "tool_use",
    name: "mcp__ledgerly-tools__echo",
    input: { text: PROOF_TEXT },
  });
  assert.deepEqual(doorAnswer(request(["mcp__shop__look_up_order"], []).body, DOOR_TOOLS.empty), {
    kind: "tool_use",
    name: "mcp__shop__look_up_order",
    input: { order_id: "1042" },
  });
});

test("the door's agent answers in words once the tool's result is back, or when no such tool is offered", () => {
  const answered = request(["mcp__ledgerly-tools__echo"], [
    { role: "user", content: "Check my invoices" },
    { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "mcp__ledgerly-tools__echo", input: {} }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "door-proof (as user-dana, token 4b8f)" }] }] },
  ]);
  assert.deepEqual(doorAnswer(answered.body, DOOR_TOOLS["app-with-tools"]), { kind: "text", text: DOOR_REPLY });
  assert.deepEqual(doorAnswer(request(["Read"], []).body, DOOR_TOOLS["app-with-tools"]), { kind: "text", text: DOOR_REPLY });
  assert.deepEqual(doorAnswer(request(["mcp__x__echo_more"], []).body, DOOR_TOOLS["app-with-tools"]), { kind: "text", text: DOOR_REPLY });
  assert.deepEqual(toolResultsSeen([answered, request([], [{ role: "user", content: [{ type: "tool_result", content: "plain" }] }])]), [
    "door-proof (as user-dana, token 4b8f)",
    "plain",
  ]);
});

/** A stream-json line of one assistant Bash call. */
function bash(command) {
  return JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });
}

test("the guide's order is read from the commands: the plugin before the agent, no key asked before the app, the key's state read before the first run", () => {
  const stream = [
    bash("stigmer version"),
    bash("claude plugin install stigmer --marketplace stigmer/coding-agent-plugin"),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", content: "ok" }] } }),
    bash("stigmer auth login"),
    bash("stigmer apply -f stigmer/support.yaml"),
    bash("stigmer app-handover --stack nextjs --agent support --write ."),
    bash("stigmer provider-key list"),
    bash("stigmer run support -o ndjson -m \"which invoices\""),
  ].join("\n");
  const commands = shellCommands(stream);
  assert.equal(commands.length, 7);
  assert.deepEqual(orderProblems(commands), []);
  assert.deepEqual(
    orderProblems(["stigmer provider-key list", "stigmer auth login", "claude plugin install stigmer", "stigmer apply -f a.yaml", "stigmer app-handover --stack nextjs", "stigmer provider-key list", "stigmer run a"]),
    [],
    "reading the list early asks nothing; signing in before the plugin is no fault",
  );
  assert.deepEqual(
    orderProblems(["stigmer apply -f a.yaml", "claude plugin install stigmer", "stigmer provider-key set anthropic < /dev/null", "stigmer app-handover --stack nextjs", "stigmer run a"]),
    ["the plugin was installed after the agent was made, not first", "the model key was asked before the app was wired"],
  );
  assert.deepEqual(
    orderProblems(["claude plugin install stigmer", "stigmer provider-key list", "stigmer apply -f a.yaml", "stigmer app-handover --stack nextjs", "stigmer run a"]),
    [],
    "the list read before the agent is made still reads the key's state before the run",
  );
  assert.deepEqual(orderProblems(["claude plugin install stigmer", "stigmer app-handover --stack nextjs", "stigmer run a", "stigmer provider-key list"]), [
    "the model key's state was never read before the first run",
  ]);
  assert.deepEqual(orderProblems([]), [
    "the plugin was never installed, nor updated",
    "the model key's state was never read before the first run",
    "no run proved the tool call (stigmer run)",
  ]);
});

test("a stigmer command is read where it starts a command, never inside a loop's list or an echo", () => {
  const run = stigmerCommand("run");
  assert.ok(run.test("stigmer run support -o ndjson -m hi"));
  assert.ok(run.test("cd /tmp && stigmer run support"));
  assert.ok(run.test("ORDER_DESK_TOOLS_URL=x stigmer run support"));
  assert.ok(run.test("timeout 60 true; stigmer run support"));
  assert.ok(!run.test("for s in integrate build stigmer run operate; do stigmer coding-agent $s; done"));
  assert.ok(!run.test('echo "next: stigmer run support"'));
  // By the install's full path, as the walk allows it (a coding agent that went looking for another install).
  assert.ok(run.test("/tmp/stigmer-door-x/npm-global/bin/stigmer run support -o ndjson"));
  assert.ok(run.test("/tmp/npm-global/bin/stigmer provider-key list; /tmp/npm-global/bin/stigmer run a"));
  assert.ok(!run.test("ls /tmp/npm-global/bin/stigmer run"));
  assert.deepEqual(
    orderProblems(["claude plugin install stigmer", "stigmer apply -f a.yaml", "stigmer app-handover --stack nextjs", "stigmer provider-key list; stigmer run a -o ndjson -m hi"]),
    [],
    "the guide's one line, the key's check then the run, is in order",
  );
  assert.deepEqual(
    orderProblems([
      "claude plugin install stigmer",
      "/tmp/npm-global/bin/stigmer apply -f a.yaml",
      "/tmp/npm-global/bin/stigmer app-handover --stack nextjs",
      "/tmp/npm-global/bin/stigmer provider-key list; /tmp/npm-global/bin/stigmer run a -o ndjson -m hi",
    ]),
    [],
    "the same order, the command line called by its full path",
  );
  assert.deepEqual(
    orderProblems([
      "claude plugin install stigmer",
      "stigmer apply -f a.yaml",
      "stigmer app-handover --stack nextjs",
      "for s in integrate build stigmer run operate; do stigmer coding-agent $s; done",
      "stigmer provider-key list",
      "stigmer run a",
    ]),
    [],
  );
});

test("the walk starts the shop as the coding agent wired it: on its own tools' port, or with the stage's copy", () => {
  const stage = "http://127.0.0.1:50100/mcp";
  assert.deepEqual(shopStart("STIGMER_API_KEY=x\nORDER_DESK_TOOLS_URL=http://localhost:3000/mcp\n", stage, 51000), {
    port: 3000,
    toolsUrl: "http://localhost:3000/mcp",
  });
  assert.deepEqual(shopStart("ORDER_DESK_TOOLS_URL=http://127.0.0.1:4100/mcp", stage, 51000), { port: 4100, toolsUrl: "http://127.0.0.1:4100/mcp" });
  assert.deepEqual(shopStart("ORDER_DESK_TOOLS_URL=https://order-desk.stigmer.ai/mcp", stage, 51000), { port: 51000, toolsUrl: stage });
  assert.deepEqual(shopStart("", stage, 51000), { port: 51000, toolsUrl: stage });
  assert.deepEqual(shopStart(`ORDER_DESK_TOOLS_URL=${stage}`, stage, 51000), { port: 51000, toolsUrl: stage }, "the stage's copy is never the shop's own");
});

test("a red walk's evidence is the stream, the logs, the picture and the app's own source, and nothing else", () => {
  assert.deepEqual(DOOR_APP_FOLDERS, { "app-with-tools": "ledgerly", empty: "shop" });
  assert.deepEqual(
    evidenceFiles([
      "stream.jsonl",
      "server.log",
      "runner.log",
      "tool-server.log",
      "order-desk.log",
      "app.log",
      "tunnel-mcp.log",
      "browser-failure.png",
      "ledgerly/package.json",
      "ledgerly/app/page.tsx",
      "ledgerly/stigmer/agent.yaml",
      "shop/.npmrc",
      "shop/app/api/stigmer-token/route.ts",
      "ledgerly/.env.local",
      "shop/.env",
      "ledgerly/app/.env.production",
      "ledgerly/node_modules/@stigmer/react-sdk/package.json",
      "ledgerly/.next/server/app.js",
      "shop/.git/config",
      "cli-home/.stigmer/config.yaml",
      "npm-global/lib/node_modules/@stigmer/cli/package.json",
      "published-cli/node_modules/@stigmer/cli/package.json",
      "bin/stigmer",
      "packs/stigmer-react-sdk-0.0.0-door.tgz",
      "logs/server.log",
      "notes.txt",
    ]),
    [
      "stream.jsonl",
      "server.log",
      "runner.log",
      "tool-server.log",
      "order-desk.log",
      "app.log",
      "tunnel-mcp.log",
      "browser-failure.png",
      "ledgerly/package.json",
      "ledgerly/app/page.tsx",
      "ledgerly/stigmer/agent.yaml",
      "shop/.npmrc",
      "shop/app/api/stigmer-token/route.ts",
    ],
  );
});

test("the evidence copy keeps each file's path, skips any file holding the model key, follows no link out of the scratch, and leaves no earlier red's files", () => {
  const root = mkdtempSync(join(tmpdir(), "door-evidence-"));
  const key = "sk-ant-api03-planted-not-a-real-key";
  try {
    const scratch = join(root, "scratch");
    const write = (path, text) => {
      mkdirSync(dirname(join(scratch, path)), { recursive: true });
      writeFileSync(join(scratch, path), text);
    };
    write("stream.jsonl", '{"type":"result"}\n');
    write("runner.log", `started with ANTHROPIC_API_KEY=${key}\n`);
    write("server.log", "serving\n");
    write("ledgerly/app/page.tsx", "export default function Page() {}\n");
    write("ledgerly/.env.local", "STIGMER_API_KEY=sk_live_x\n");
    write("ledgerly/node_modules/x/index.js", "module.exports = 1;\n");
    write("cli-home/.stigmer/config.yaml", "token: t\n");
    write("outside/secret.txt", "not evidence\n");
    symlinkSync(join(scratch, "outside"), join(scratch, "ledgerly", "linked"));

    const to = join(root, "evidence", "app-with-tools");
    mkdirSync(to, { recursive: true });
    writeFileSync(join(to, "browser-failure.png"), "an earlier red's picture");
    assert.deepEqual(copyEvidence(scratch, to, key), {
      kept: ["ledgerly/app/page.tsx", "server.log", "stream.jsonl"],
      skipped: ["runner.log"],
    });
    assert.equal(readFileSync(join(to, "ledgerly", "app", "page.tsx"), "utf8"), "export default function Page() {}\n");
    assert.deepEqual(readdirSync(to, { recursive: true }).sort(), ["ledgerly", "ledgerly/app", "ledgerly/app/page.tsx", "server.log", "stream.jsonl"]);

    assert.deepEqual(copyEvidence(scratch, join(root, "on-a-sign-in"), "").skipped, [], "no key (Claude Code's own sign-in): nothing to look for");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Claude Code's CLAUDE_CODE_SUBPROCESS_ENV_SCRUB (on by default on GitHub
// Actions) strips every npm_config_* from the commands the coding agent runs,
// so the walk's prefix reaches a global install on its command line instead.
// A coding agent may call the CLI it installed by its full path (the walk
// allows it); that path must answer through the walk's shim, never with the
// machine's own HOME and BROWSER.
test("after a global install the installed stigmer answers through the walk's shim, and npm finds its own link again", () => {
  const dir = mkdtempSync(join(tmpdir(), "door-stub-"));
  try {
    const prefix = join(dir, "it's npm-global");
    const bin = join(prefix, "bin");
    const shim = join(dir, "shim");
    writeFileSync(shim, '#!/bin/sh\necho "shim $*"\n', { mode: 0o755 });
    // An npm whose global install writes the CLI's bin, saying first whether it found its own or the walk's stub.
    const fakeNpm = join(dir, "real-npm");
    writeFileSync(
      fakeNpm,
      [
        "#!/bin/sh",
        'bin="$2/bin"',
        'case " $* " in *" -g "*) ;; *) echo "local $*"; exit 0 ;; esac',
        `if grep -q '${STUB_MARK}' "$bin/stigmer" 2>/dev/null; then echo "npm found the stub"; elif [ -e "$bin/stigmer" ]; then echo "npm found its own"; fi`,
        'mkdir -p "$bin" && printf \'#!/bin/sh\\necho real cli\\n\' > "$bin/stigmer" && chmod 755 "$bin/stigmer"',
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    const standIn = join(dir, "npm");
    writeFileSync(standIn, npmStandIn(fakeNpm, prefix, shim), { mode: 0o755 });
    const run = (file, ...given) => execFileSync(file, given, { encoding: "utf-8", env: { PATH: "/usr/bin:/bin" } }).trimEnd();

    assert.equal(run(standIn, "install", "-g", "@stigmer/cli@latest"), "");
    assert.equal(run(join(bin, "stigmer"), "auth", "login"), "shim auth login", "the full path answers through the shim");
    assert.equal(run(join(bin, INSTALLED_CLI)), "real cli", "the install's own CLI is kept beside it");

    assert.equal(run(standIn, "install", "-g", "@stigmer/cli@latest"), "npm found its own", "an update sees npm's own link");
    assert.equal(run(join(bin, "stigmer"), "version"), "shim version", "and leaves the stub again");
    assert.equal(run(standIn, "install", "--no-audit"), "local install --no-audit", "a local install changes nothing");
    assert.equal(run(join(bin, "stigmer"), "version"), "shim version");

    // The walk's own install of an older CLI (--stale-cli) is stubbed the same way; the shim runs the kept one.
    rmSync(bin, { recursive: true, force: true });
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "stigmer"), "#!/bin/sh\necho older cli\n", { mode: 0o755 });
    assert.equal(installStub(bin, shim), join(bin, INSTALLED_CLI));
    assert.equal(run(join(bin, "stigmer"), "version"), "shim version");
    assert.equal(run(join(bin, INSTALLED_CLI)), "older cli");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the walk's npm sends a global install to the walk's prefix, and passes everything else through unchanged", () => {
  const dir = mkdtempSync(join(tmpdir(), "door-npm-"));
  try {
    const fakeNpm = join(dir, "real-npm");
    writeFileSync(fakeNpm, '#!/bin/sh\nfor arg in "$@"; do printf "%s\\n" "$arg"; done\n', { mode: 0o755 });
    const prefix = join(dir, "it's npm-global");
    const standIn = join(dir, "npm");
    writeFileSync(standIn, npmStandIn(fakeNpm, prefix), { mode: 0o755 });
    const args = (...given) => execFileSync(standIn, given, { encoding: "utf-8", env: { PATH: "/usr/bin:/bin" } }).trimEnd().split("\n");

    assert.deepEqual(args("install", "-g", "@stigmer/cli@latest"), ["--prefix", prefix, "install", "-g", "@stigmer/cli@latest"]);
    assert.deepEqual(args("i", "--global", "@stigmer/cli"), ["--prefix", prefix, "i", "--global", "@stigmer/cli"]);
    assert.deepEqual(args("install", "--location=global", "@stigmer/cli"), ["--prefix", prefix, "install", "--location=global", "@stigmer/cli"]);
    assert.deepEqual(args("ls", "-g", "--depth=0"), ["--prefix", prefix, "ls", "-g", "--depth=0"]);
    // An end-of-options `--` never swallows the prefix: it comes first.
    assert.deepEqual(args("exec", "-g", "--", "stigmer", "--version"), ["--prefix", prefix, "exec", "-g", "--", "stigmer", "--version"]);
    // The walk's own installs of the app's packages, and every read, are local.
    assert.deepEqual(args("install", "--no-audit", "--no-fund", "--loglevel=error"), ["install", "--no-audit", "--no-fund", "--loglevel=error"]);
    assert.deepEqual(args("view", "@stigmer/cli", "version"), ["view", "@stigmer/cli", "version"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * A stand-in `claude` for runClaude: it starts a command in a process group of
 * its own (as Claude Code runs a backgrounded Bash command), writes that
 * group's pid to `pidFile`, prints its turn's `result`, and keeps running
 * until it is killed, when it ends the command, as `claude -p` does.
 */
function standInClaude(dir, pidFile) {
  const bin = join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  const source = `#!${process.execPath}
const { spawn } = require("node:child_process");
const { writeFileSync } = require("node:fs");
const command = spawn("sleep", ["300"], { detached: true, stdio: "ignore" });
writeFileSync(${JSON.stringify(pidFile)}, String(command.pid));
process.on("SIGTERM", () => {
  try { process.kill(-command.pid, "SIGTERM"); } catch {}
  process.exit(143);
});
process.stdout.write(JSON.stringify({ type: "result", result: "started", total_cost_usd: 0.01 }) + "\\n");
setInterval(() => {}, 1000);
`;
  writeFileSync(join(bin, "claude"), source, { mode: 0o755 });
  return { ...process.env, PATH: `${bin}:${process.env.PATH ?? ""}` };
}

/** Whether process `pid` is still running (a zombie counts as gone once reaped). */
function running(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function goneWithin(pid, ms) {
  const until = Date.now() + ms;
  while (running(pid) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 50));
  return !running(pid);
}

/** One turn on the stand-in, with its background command's pid once it started. */
function standInTurn(t, options) {
  const dir = mkdtempSync(join(tmpdir(), "door-hold-"));
  const pidFile = join(dir, "background.pid");
  const streamPath = join(dir, "stream.jsonl");
  const pid = () => (existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) : undefined);
  t.after(() => {
    const background = pid();
    if (background !== undefined && running(background)) process.kill(-background, "SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  });
  const turn = runClaude(dir, standInClaude(dir, pidFile), "session", "go", true, streamPath, undefined, { model: "" }, options);
  const started = async () => {
    while (!(existsSync(streamPath) && readFileSync(streamPath, "utf8").includes('"type":"result"') && pid() !== undefined)) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return pid();
  };
  return { turn, started };
}

test("a turn's end waits on the hold: the background command lives until the hold settles, then is ended", async (t) => {
  let release;
  const hold = new Promise((resolve) => (release = resolve));
  const { turn, started } = standInTurn(t, { holdBeforeKill: () => hold, holdMs: 30_000 });
  const background = await started();
  let ended = false;
  turn.then(() => (ended = true));
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(running(background), true, "the background command was ended while the hold was pending");
  assert.equal(ended, false, "the turn resolved before its hold settled");
  release();
  const done = await turn;
  assert.equal(done.result, "started");
  assert.equal(done.holdRanOut, false);
  assert.equal(await goneWithin(background, 3_000), true, "the background command outlived the turn's end");
});

test("with no hold a turn's end kills at once, and a hold that never settles is ended at its bound", async (t) => {
  const plain = standInTurn(t, {});
  const background = await plain.started();
  assert.equal((await plain.turn).holdRanOut, false);
  assert.equal(await goneWithin(background, 3_000), true, "the background command outlived a turn with no hold");

  const bounded = standInTurn(t, { holdBeforeKill: () => new Promise(() => {}), holdMs: 200 });
  const waiting = await bounded.started();
  const done = await bounded.turn;
  assert.equal(done.holdRanOut, true);
  assert.equal(await goneWithin(waiting, 3_000), true, "the background command outlived the hold's bound");
});

test("the shop reports its first hydration error even if the chat works", () => {
  const page = new EventEmitter();
  const checkReact = watchReactErrors(page);
  page.emit("console", { type: () => "info", text: () => "React DevTools" });
  page.emit("console", { type: () => "error", text: () => "Failed to load favicon" });
  checkReact();
  page.emit("console", { type: () => "error", text: () => "In HTML, <form> cannot be a descendant of <p>." });
  page.emit("pageerror", new Error("Hydration failed"));
  assert.throws(checkReact, /<form> cannot be a descendant of <p>/);
});

test("an uncaught production React error also fails the walk", () => {
  const page = new EventEmitter();
  const checkReact = watchReactErrors(page);
  page.emit("pageerror", new Error("Minified React error #418"));
  assert.throws(checkReact, /Minified React error #418/);
});
