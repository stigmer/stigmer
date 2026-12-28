/**
 * The coding-agent door's pure parts (test/install/coding-agent-door.mjs):
 * its flags, the prompt read from the live docs page, and the npm flags that
 * name a registry. Split out so they are tested without starting a stack.
 *
 * The published walk reads its prompt from the page a person copies it from
 * (stigmer.ai's coding-agent page), never from this checkout: a page that no
 * longer carries it is a failure in plain words, not a silent fallback, so a
 * docs change that breaks the door is seen after the release that shipped it.
 *
 * Every npm read and install the published walk makes names its registries
 * on the command line: a machine's own npm config may route the @stigmer
 * scope elsewhere (a private registry), and a read that inherits it reports
 * the wrong registry's packages.
 *
 * The walk's app (`next dev`, started detached in its own process group) is
 * stopped with stopProcessGroup before the scratch folder is removed: Next
 * keeps writing `.next/` after SIGTERM, and a removal racing it fails with
 * ENOTEMPTY after the walk has passed (stigmer/stigmer#3154). What the
 * coding agent itself left running is not the walk's child: the guide hands
 * the person their app running, so `npm run dev` and the tree under it
 * (`next dev`, its server, its workers) outlive the agent. stopProcessesIn
 * stops every process whose working folder is in the walk's folder, by exact
 * pid, read from lsof's working-folder table (workingFolders), and waits
 * until none is left: stopping only the port's listener left its parent
 * writing `.next/cache` while the folder was removed (stigmer/stigmer#3718).
 *
 * A walk that fails prints a digest of the coding agent's stream
 * (streamDigest): every tool call Claude Code refused, and the last calls it
 * made; and the runner's lines of note (runnerLogNotes). The scratch folder
 * holding the stream and the server's and runner's logs is removed after the
 * run, so without them a red in CI says only which check failed, not what
 * the coding agent or the run did.
 *
 * With `--evidence-dir`, a walk that did not pass also copies what a reader
 * of the red needs out of the scratch before it is removed (copyEvidence):
 * the stream, every log and the browser's picture at the scratch's top, and
 * the app's own source. It is an allow-list (evidenceFiles), so the stage's
 * sign-in (`cli-home`), the npm trees, `node_modules`, `.next` and every
 * `.env*` stay out, as does anything a later change adds to the scratch.
 * The live lane uploads that folder, and a public repository's artifacts
 * are public: any file holding the coding agent's own model key is skipped
 * and named, never redacted, because a key in the walk's own files is a
 * finding. The stage's own secrets end with the run (its runner key is
 * random per run and its issuer signs with a key pair made at start).
 *
 * One `claude -p` turn (runClaude) and a free port (freePort) live here too,
 * shared with the app walk (test/install/coding-agent-app.mjs) and the build
 * walk (test/install/coding-agent-build.mjs), which walk the same coding
 * agent with Stigmer's plugin.
 *
 * Plain node, no dependencies, like its neighbours.
 */

import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, posix } from "node:path";

/** The page a person copies the prompt from (docs/getting-started/coding-agent.mdx). */
export const PROMPT_PAGE = "https://stigmer.ai/docs/getting-started/coding-agent";
/** The prompt's first words, by which its code block is found on the page. */
export const PROMPT_START = "Set up Stigmer for this project.";
/** npm's public registry: the default for --registry, and where every non-Stigmer package comes from. */
export const NPM_REGISTRY = "https://registry.npmjs.org/";

export const USAGE = `Usage:
  node test/install/coding-agent-door.mjs [--repo=<app-with-tools|empty>] [--keep] [--max-turns=<n>]
      [--published --version=<v> [--registry=<url>] [--stale-cli=<v>] [--prompt=<page|checkout>]]
      [--stale-plugin[=<v>]]
      [--model=<name>] [--claude-max-turns=<n>] [--max-budget-usd=<usd>] [--walk-budget-usd=<usd>]
      [--evidence-dir=<dir>] [--report=<file>] [--keep-finished=<dir>] [--target=<module>]
  --repo=<name>           the folder the prompt is pasted in: app-with-tools
                          (Ledgerly with its own tool server; the default) or
                          empty (an empty git folder: the sample product)
  --keep                  keep the scratch folder (app, stream, CLI home)
  --max-turns=<n>         how many times to answer the coding agent (default 8)
  --published             the CLI, its coding-agent plugin and the app's Stigmer
                          packages from npm at --version, and the prompt from
                          ${PROMPT_PAGE}
  --version=<v>           the published version (with --published)
  --registry=<url>        where @stigmer/* is read from (default ${NPM_REGISTRY})
  --stale-cli=<v>         start from an older published CLI, installed globally
                          into the walk's npm prefix, which the coding agent
                          must update to --version before it follows the guide
                          (with --published)
  --stale-plugin[=<v>]    start with Stigmer's plugin installed in Claude Code
                          at the older release <v> (by default the release
                          before the newest in stigmer/coding-agent-plugin),
                          which the coding agent must update by the guide's
                          own lines after it reads the guide
  --prompt=<where>        page (the default with --published: the live page's
                          words) or checkout (this checkout's words, to prove a
                          prompt change before the release that publishes it)
  --model=<name>          Claude Code's model (claude --model), e.g. haiku
  --claude-max-turns=<n>  Claude Code's own turn bound per prompt (claude --max-turns)
  --max-budget-usd=<usd>  Claude Code's spend bound per prompt (claude --max-budget-usd)
  --walk-budget-usd=<usd> the whole walk's spend bound, across every prompt: each
                          prompt gets what is left, and the walk stops answering
                          once it is spent
  --evidence-dir=<dir>    a walk that does not pass copies its stream, logs and
                          the app's source (no node_modules, .env* or sign-in,
                          no file holding the model key) into <dir>/<repo>/
  --report=<file>         write the verdict as JSON: passed, or failed with the
                          step that stopped the walk and why
  --keep-finished=<dir>   a walk that passes keeps what it made in <dir>: the
                          wired app's own source (no node_modules, .env* or file
                          holding its key) in app/, the browser's video of the
                          chat in chat.webm, the coding agent's transcript
  --target=<module>       walk a deployed Stigmer: the module's default export
                          returns the target (lib/door-target.mjs); needs
                          --repo=empty and --published
Claude Code runs on its own sign-in, or on DOOR_ANTHROPIC_API_KEY when set.
The walk refuses to start when that Claude Code already has Stigmer's plugin:
the guide would change the person's own plugin. Run it under a scratch HOME.`;

function positiveNumber(flag, text, { integer }) {
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0 || (integer && !Number.isInteger(value))) {
    throw new Error(`${flag} takes a positive ${integer ? "whole number" : "number"}, not ${JSON.stringify(text)}`);
  }
  return value;
}

/**
 * The door's options from its argv (without node and the script). Throws on
 * an unknown flag or a combination that cannot run, so a typo never walks a
 * different door than the one asked for.
 */
export function parseDoorArgs(argv) {
  const out = {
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
  };
  for (const arg of argv) {
    const [flag, value] = arg.includes("=") ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)] : [arg, undefined];
    switch (flag) {
      case "--help":
      case "-h":
        out.help = true;
        break;
      case "--keep":
        out.keep = true;
        break;
      case "--repo":
        if (!Object.hasOwn(DOOR_TOOLS, value ?? "")) throw new Error(`--repo is ${Object.keys(DOOR_TOOLS).join(" or ")}, not ${JSON.stringify(value ?? "")}`);
        out.repo = value;
        break;
      case "--published":
        out.published = true;
        break;
      case "--max-turns":
        out.maxTurns = positiveNumber(flag, value ?? "", { integer: true });
        break;
      case "--version":
        out.version = (value ?? "").replace(/^v/, "");
        break;
      case "--registry":
        out.registry = value ?? "";
        break;
      case "--model":
        out.model = value ?? "";
        break;
      case "--claude-max-turns":
        out.claudeMaxTurns = positiveNumber(flag, value ?? "", { integer: true });
        break;
      case "--max-budget-usd":
        out.maxBudgetUsd = positiveNumber(flag, value ?? "", { integer: false });
        break;
      case "--stale-cli":
        out.staleCli = (value ?? "").replace(/^v/, "");
        break;
      case "--stale-plugin":
        out.stalePlugin = value === undefined ? "previous" : value.replace(/^v/, "");
        if (!/^(previous|\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?)$/.test(out.stalePlugin)) throw new Error(`--stale-plugin takes a version, not ${JSON.stringify(value)}`);
        break;
      case "--prompt":
        if (value !== "page" && value !== "checkout") throw new Error(`--prompt is page or checkout, not ${JSON.stringify(value ?? "")}`);
        out.prompt = value;
        break;
      case "--evidence-dir":
        if ((value ?? "") === "") throw new Error("--evidence-dir needs a folder");
        out.evidenceDir = value;
        break;
      case "--walk-budget-usd":
        out.walkBudgetUsd = positiveNumber(flag, value ?? "", { integer: false });
        break;
      case "--report":
        if ((value ?? "") === "") throw new Error("--report needs a file");
        out.report = value;
        break;
      case "--keep-finished":
        if ((value ?? "") === "") throw new Error("--keep-finished needs a folder");
        out.keepFinished = value;
        break;
      case "--target":
        if ((value ?? "") === "") throw new Error("--target needs the target module's path");
        out.target = value;
        break;
      default:
        throw new Error(`unknown argument ${arg}\n${USAGE}`);
    }
  }
  if (out.help) return out;
  if (out.published && out.version === "") throw new Error("--published needs --version=<v>, the published version to walk");
  if (!out.published && (out.version !== "" || out.registry !== "")) throw new Error("--version and --registry apply only with --published");
  // Without --published the checkout is packed at 0.0.0-door, which ranks
  // below any real release, so "older than the newest" could never hold.
  if (!out.published && (out.staleCli !== "" || argv.some((arg) => arg.startsWith("--prompt=")))) {
    throw new Error("--stale-cli and --prompt apply only with --published");
  }
  if (out.published) {
    if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(out.version)) throw new Error(`--version is not a version: ${JSON.stringify(out.version)}`);
    out.registry = normalizeRegistry(out.registry === "" ? NPM_REGISTRY : out.registry);
    if (out.staleCli !== "") {
      if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(out.staleCli)) throw new Error(`--stale-cli is not a version: ${JSON.stringify(out.staleCli)}`);
      if (!olderRelease(out.staleCli, out.version)) throw new Error(`--stale-cli=${out.staleCli} is not older than --version=${out.version}`);
    }
  }
  if (out.model === "" && argv.some((arg) => arg.startsWith("--model="))) throw new Error("--model needs a model name");
  // A deployed Stigmer meets what a release published, and only the sample
  // shop's tool server is public: Ledgerly's is on this machine.
  if (out.target !== "" && (out.repo !== "empty" || !out.published)) throw new Error("--target walks the empty folder against what was published: it needs --repo=empty and --published");
  return out;
}

/** A registry URL with exactly one trailing slash, as npm's config writes it; anything but http(s) is refused. */
export function normalizeRegistry(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`--registry is not a URL: ${JSON.stringify(url)}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error(`--registry must be http(s): ${url}`);
  return `${parsed.href.replace(/\/+$/, "")}/`;
}

/**
 * The walk's `npm`, a stand-in first on the coding agent's PATH after the
 * stage's `stigmer` shim: a global install (or any global command) goes to
 * the walk's own `prefix`, named on its command line ahead of the command's
 * own arguments, so an end-of-options `--` cannot swallow it; every other
 * command runs `realNpm` unchanged. The walk's environment names the prefix too
 * (`npm_config_prefix`), but Claude Code's CLAUDE_CODE_SUBPROCESS_ENV_SCRUB,
 * on by default on GitHub Actions, strips every npm setting from the
 * commands it runs, lower and upper case, and an update would then land in
 * the runner's own Node and leave the walk's older CLI in place. Given the
 * walk's `shim`, a global command also leaves the installed `stigmer` behind
 * the walk's stub (installStub), putting the install's own back first so npm
 * finds the link it made.
 */
export function npmStandIn(realNpm, prefix, shim) {
  const quoted = (value) => `'${value.replaceAll("'", "'\\''")}'`;
  if (shim === undefined) {
    return [
      "#!/bin/sh",
      'for arg in "$@"; do',
      '  case "$arg" in',
      `    -g|--global|--location=global) exec ${quoted(realNpm)} --prefix ${quoted(prefix)} "$@" ;;`,
      "  esac",
      "done",
      `exec ${quoted(realNpm)} "$@"`,
      "",
    ].join("\n");
  }
  const stub = quoted(installStubText(shim));
  return [
    "#!/bin/sh",
    'for arg in "$@"; do',
    '  case "$arg" in',
    "    -g|--global|--location=global)",
    `      bin=${quoted(join(prefix, "bin"))}`,
    // npm sees its own link while it works, and the walk's stub again after.
    `      if [ -e "$bin/${INSTALLED_CLI}" ] || [ -L "$bin/${INSTALLED_CLI}" ]; then mv -f "$bin/${INSTALLED_CLI}" "$bin/stigmer"; fi`,
    `      ${quoted(realNpm)} --prefix ${quoted(prefix)} "$@"`,
    "      status=$?",
    `      if { [ -e "$bin/stigmer" ] || [ -L "$bin/stigmer" ]; } && ! grep -q '${STUB_MARK}' "$bin/stigmer" 2>/dev/null; then`,
    `        mv -f "$bin/stigmer" "$bin/${INSTALLED_CLI}" && printf '%s\\n' ${stub} > "$bin/stigmer" && chmod 755 "$bin/stigmer"`,
    "      fi",
    '      exit "$status" ;;',
    "  esac",
    "done",
    `exec ${quoted(realNpm)} "$@"`,
    "",
  ].join("\n");
}

/** Where a global install's own `stigmer` is kept once the walk's stub takes its name (see installStub). */
export const INSTALLED_CLI = ".stigmer-cli";

/** The words that mark the walk's stub, so it is never kept as an install's own. */
export const STUB_MARK = "stigmer-door-walk-stub";

/** The stub's text: whatever path a coding agent calls the installed CLI by, the walk's shim answers. */
export function installStubText(shim) {
  if (shim.includes("'")) throw new Error(`the door walk's stub cannot quote a path holding a single quote: ${shim}`);
  return `#!/bin/sh\n# ${STUB_MARK}: the walk shim runs the command line, with the walk HOME and BROWSER.\nexec '${shim}' "$@"`;
}

/**
 * A global install's `stigmer` in `binDir` moved aside (to INSTALLED_CLI)
 * and the walk's stub put in its place. A coding agent that calls the CLI it
 * installed by its full path would otherwise run it with the machine's own
 * HOME and BROWSER: a sign-in saved in the machine user's own config, a login
 * page opened in their own browser. Returns the moved CLI's path.
 */
export function installStub(binDir, shim) {
  const installed = join(binDir, INSTALLED_CLI);
  renameSync(join(binDir, "stigmer"), installed);
  writeFileSync(join(binDir, "stigmer"), `${installStubText(shim)}\n`, { mode: 0o755 });
  return installed;
}

/**
 * The npm flags that name both registries for one command: @stigmer/* from
 * `registry`, everything else from npm's public registry. Flags outrank every
 * npmrc, so the machine's own config cannot reroute the read.
 */
export function npmRegistryFlags(registry) {
  return [`--registry=${NPM_REGISTRY}`, `--@stigmer:registry=${registry}`];
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
    if (name[0] === "#") {
      const code = name[1] === "x" || name[1] === "X" ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/**
 * A block's text with every tag gone, removed until none is left, so a tag
 * that removing another one forms (`<<b>pre>`) never survives. The text is
 * read as plain words, never put back into a page.
 */
export function withoutTags(html) {
  let text = html;
  for (;;) {
    const next = text.replace(/<[^>]*>/g, "");
    if (next === text) return text;
    text = next;
  }
}

/**
 * The prompt the served page shows in its code block: the one `<pre>` whose
 * text starts with the prompt's first words, its lines joined with single
 * spaces (the page wraps the prompt at its source's line width; a person's
 * paste is one paragraph to the coding agent either way). Throws, in words a
 * reader of the job log can act on, when no block or more than one distinct
 * block carries it.
 */
export function promptFromPage(html, { page = PROMPT_PAGE } = {}) {
  const blocks = [...html.matchAll(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi)].map((match) =>
    decodeEntities(withoutTags(match[1]))
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "")
      .join(" ")
      .replace(/\s+/g, " "),
  );
  const prompts = [...new Set(blocks.filter((text) => text.startsWith(PROMPT_START)))];
  if (prompts.length === 0) {
    throw new Error(
      `${page} carries no code block that starts with "${PROMPT_START}" (${blocks.length} code blocks read): the page a person copies the prompt from has lost it or changed its shape`,
    );
  }
  if (prompts.length > 1) {
    throw new Error(`${page} carries ${prompts.length} different prompts that start with "${PROMPT_START}"; which one a person copies is not clear:\n${prompts.join("\n")}`);
  }
  return prompts[0];
}

/** The prompt from the live page: it must answer 200 and carry exactly one prompt. */
export async function fetchPagePrompt({ page = PROMPT_PAGE, fetchImpl = fetch } = {}) {
  let response;
  let html;
  try {
    response = await fetchImpl(page, { signal: AbortSignal.timeout(30_000), redirect: "follow" });
    if (response.status === 200) html = await response.text();
  } catch (error) {
    throw new Error(`could not read the prompt's page ${page}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  if (response.status !== 200) throw new Error(`the prompt's page ${page} answered HTTP ${response.status}, not 200`);
  return promptFromPage(html, { page });
}

/** Whether any process of the group led by `pid` is still alive (signal 0 probes without signalling). */
function groupAlive(pid) {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Stop a detached child's whole process group and wait until no member is
 * left: SIGTERM, then SIGKILL after `graceMs`. Resolves to how it ended
 * ("gone" when nothing was running, "terminated", or "killed"); a folder the
 * group wrote into is safe to remove once it resolves.
 */
export async function stopProcessGroup(child, { graceMs = 10_000, pollMs = 50 } = {}) {
  const pid = child?.pid;
  if (pid === undefined || !groupAlive(pid)) return "gone";
  const waitGone = async (ms) => {
    for (const end = Date.now() + ms; Date.now() < end; ) {
      if (!groupAlive(pid)) return true;
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
    return !groupAlive(pid);
  };
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    return "gone";
  }
  if (await waitGone(graceMs)) return "terminated";
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    return "terminated";
  }
  if (await waitGone(5_000)) return "killed";
  throw new Error(`process group ${pid} still has members after SIGKILL`);
}

/**
 * Every process's working folder, from lsof's working-folder table (one `p`
 * line per process, then its command `c` and folder `n`). lsof that cannot
 * run, or that ends in error with nothing listed, throws naming the tool:
 * an empty list there would leave a running tree unseen.
 */
export function workingFolders({ lsof = "lsof" } = {}) {
  const result = spawnSync(lsof, ["-a", "-d", "cwd", "-Fpcn"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.error !== undefined) {
    throw new Error(`${lsof} could not run, so the processes working in the walk's folder cannot be found: ${result.error.message}`);
  }
  if (result.status !== 0 && result.stdout.trim() === "") {
    throw new Error(`${lsof} exited ${result.status ?? result.signal} and listed nothing, so the processes working in the walk's folder cannot be found: ${oneLine(result.stderr)}`);
  }
  const processes = [];
  let current;
  for (const line of result.stdout.split("\n")) {
    const value = line.slice(1);
    if (line.startsWith("p")) {
      current = { pid: Number(value), command: "", cwd: "" };
      processes.push(current);
    } else if (current !== undefined && line.startsWith("c")) {
      current.command = value;
    } else if (current !== undefined && line.startsWith("n")) {
      current.cwd = value;
    }
  }
  return processes.filter((entry) => Number.isInteger(entry.pid) && entry.cwd !== "");
}

/** Whether `path`, resolved, is `root` or under it (`root` already resolved). */
function within(root, path) {
  let real = path;
  try {
    real = realpathSync(path);
  } catch {
    // A folder already removed is compared as lsof named it.
  }
  return real === root || real.startsWith(`${root}/`);
}

/** Whether `pid` is still running (signal 0 probes without signalling). */
function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

/**
 * Stop every process working in `dir` or under it, by exact pid, and wait
 * until none is left: SIGTERM to each, then, after `graceMs`, SIGKILL to
 * whatever still works there (a process started during the grace included),
 * then a last read. Never signals a process working elsewhere, nor this one.
 * Resolves to what it stopped ({ pid, command, signal }: the last signal
 * sent), empty when nothing was running; throws when a process is still
 * there after SIGKILL. `list` is the process table (workingFolders).
 */
export async function stopProcessesIn(dir, { graceMs = 10_000, pollMs = 50, list = workingFolders } = {}) {
  const root = realpathSync(dir);
  const inDir = () => list().filter((entry) => entry.pid !== process.pid && within(root, entry.cwd));
  const stopped = new Map();
  const send = (entries, signal) => {
    for (const { pid, command } of entries) {
      try {
        process.kill(pid, signal);
        stopped.set(pid, { pid, command, signal });
      } catch (error) {
        if (error?.code !== "ESRCH") throw error;
      }
    }
  };
  const waitGone = async (entries, ms) => {
    for (const end = Date.now() + ms; Date.now() < end; ) {
      if (!entries.some(({ pid }) => pidAlive(pid))) return;
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  };
  const first = inDir();
  if (first.length === 0) return [];
  send(first, "SIGTERM");
  await waitGone(first, graceMs);
  const left = inDir();
  if (left.length > 0) {
    send(left, "SIGKILL");
    await waitGone(left, 5_000);
    const still = inDir();
    if (still.length > 0) {
      throw new Error(`still working in ${dir} after SIGKILL: ${still.map(({ pid, command }) => `${pid} ${command}`).join(", ")}`);
    }
  }
  return [...stopped.values()];
}

/** One line of a digest: whitespace folded, at most `max` characters. */
function oneLine(text, max = 240) {
  const line = String(text).replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/**
 * A failed walk's account of what the coding agent did, from its stream-json:
 * each tool call Claude Code refused (a result saying it "requires approval"),
 * with the call and the refusal, then the last `last` calls. Pure.
 */
export function streamDigest(streamText, { last = 12 } = {}) {
  const calls = new Map();
  const order = [];
  const refused = [];
  for (const raw of streamText.split("\n")) {
    let event;
    try {
      event = JSON.parse(raw);
    } catch {
      continue;
    }
    const content = event?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (part?.type === "tool_use") {
        const call = `${part.name} ${typeof part.input?.command === "string" ? part.input.command : JSON.stringify(part.input ?? {})}`;
        calls.set(part.id, call);
        order.push(call);
      } else if (part?.type === "tool_result") {
        const text = typeof part.content === "string" ? part.content : JSON.stringify(part.content ?? "");
        if (/requires approval/.test(text)) refused.push(`refused: ${oneLine(calls.get(part.tool_use_id) ?? "(unknown call)")} -> ${oneLine(text, 160)}`);
      }
    }
  }
  return [
    `the coding agent made ${order.length} tool call(s), ${refused.length} refused`,
    ...refused,
    ...order.slice(-last).map((call, i, shown) => `call ${order.length - shown.length + i + 1}: ${oneLine(call)}`),
  ];
}

/**
 * A failed walk's lines of note from the runner's log: its warnings, errors
 * and anything about outputs or uploads, the last `last` of them, without
 * Node's experimental-feature notices and the model registry's retries,
 * which every walk prints. Pure.
 */
export function runnerLogNotes(logText, { last = 20 } = {}) {
  const notes = logText
    .split("\n")
    .filter((line) => /\b(warn|warning|error|failed|output|outputs|upload)\b/i.test(line))
    .filter((line) => !/ExperimentalWarning|--trace-warnings|model registry|No workflows registered/.test(line))
    .map((line) => oneLine(line));
  return notes.slice(-last);
}

/** The folder under the scratch each walkable repository's app is written in. */
export const DOOR_APP_FOLDERS = { "app-with-tools": "ledgerly", empty: "shop" };

/** The scratch's top-level files a red walk's reader needs: the stream, every log, the browser's picture. */
const EVIDENCE_TOP = /^(stream\.jsonl|[^/]+\.log|browser-failure\.png)$/;
/** Folders inside the app that are installed or built, never written by the coding agent. */
const EVIDENCE_SKIPPED_FOLDERS = new Set(["node_modules", ".next", ".git"]);

/**
 * Whether a path under the scratch (`/`-separated, relative) is evidence:
 * a top-level file EVIDENCE_TOP names, or a file of the app's own source,
 * with no installed or built folder on its way and no `.env*` name. Pure.
 */
function isEvidence(path) {
  const parts = path.split("/");
  if (parts.length === 1) return EVIDENCE_TOP.test(path);
  if (!Object.values(DOOR_APP_FOLDERS).includes(parts[0])) return false;
  if (parts.slice(1, -1).some((part) => EVIDENCE_SKIPPED_FOLDERS.has(part))) return false;
  return !parts.at(-1).startsWith(".env");
}

/** The paths of `relativePaths` (under the scratch, `/`-separated) a red walk keeps: an allow-list (isEvidence). Pure. */
export function evidenceFiles(relativePaths) {
  return relativePaths.filter(isEvidence);
}

/** Whether a folder under the scratch can hold evidence, so the copy never walks the npm trees or node_modules. Pure. */
function evidenceEnters(folder) {
  const parts = folder.split("/");
  return Object.values(DOOR_APP_FOLDERS).includes(parts[0]) && !parts.slice(1).some((part) => EVIDENCE_SKIPPED_FOLDERS.has(part));
}

/** Every regular file under `root`, `/`-separated and relative; links are not followed, and folders evidenceEnters refuses are not read. */
function evidenceCandidates(root, folder = "") {
  const found = [];
  for (const entry of readdirSync(join(root, folder), { withFileTypes: true })) {
    const path = folder === "" ? entry.name : posix.join(folder, entry.name);
    if (entry.isDirectory()) {
      if (evidenceEnters(path)) found.push(...evidenceCandidates(root, path));
    } else if (entry.isFile()) {
      found.push(path);
    }
  }
  return found;
}

/**
 * Copy a red walk's evidence (evidenceFiles) from `scratch` into `to`,
 * keeping each file's path, into a `to` emptied first, so an earlier red's
 * files never sit beside this one's. A file holding `secret` (the coding agent's own
 * model key; empty when it runs on its own sign-in) is skipped, never
 * redacted, and returned in `skipped`. The one read of a file serves both
 * the check and the copy. Both lists are in path order.
 * @returns {{ kept: string[], skipped: string[] }}
 */
export function copyEvidence(scratch, to, secret) {
  const kept = [];
  const skipped = [];
  const needle = secret === "" ? undefined : Buffer.from(secret);
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  for (const path of evidenceFiles(evidenceCandidates(scratch)).sort()) {
    const bytes = readFileSync(join(scratch, path));
    if (needle !== undefined && bytes.includes(needle)) {
      skipped.push(path);
      continue;
    }
    const target = join(to, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
    kept.push(path);
  }
  return { kept, skipped };
}

/**
 * What the door's agent answers on the fake model. Its first turn on a
 * conversation calls the app's own tool, found among the tools the request
 * offers by the tool's own name (`mcp__<server>__<tool>`: the coding agent
 * names the server, so only the tool's half is known in advance); the turn
 * after the tool's result answers DOOR_REPLY. A conversation with no such
 * tool on offer answers DOOR_REPLY at once.
 */
export const DOOR_REPLY = "I asked your tool and it answered; the result is above.";

/** The value the door's agent sends the app's `echo` tool, which its result carries back. */
export const PROOF_TEXT = "door-proof";

/** Each walkable repository's tool, as the agent calls it: its own name and the input the call carries. */
export const DOOR_TOOLS = {
  "app-with-tools": { tool: "echo", input: { text: PROOF_TEXT } },
  empty: { tool: "look_up_order", input: { order_id: "1042" } },
};

/** The messages of an Anthropic request body, or none. */
function messagesOf(body) {
  return Array.isArray(body?.messages) ? body.messages : [];
}

/** The text of every tool_result in the request's last message, in order. Pure. */
export function lastToolResults(body) {
  const last = messagesOf(body).at(-1);
  const content = Array.isArray(last?.content) ? last.content : [];
  return content
    .filter((part) => part?.type === "tool_result")
    .map((part) =>
      typeof part.content === "string"
        ? part.content
        : (Array.isArray(part.content) ? part.content : [])
            .filter((block) => block?.type === "text")
            .map((block) => block.text)
            .join("\n"),
    );
}

/**
 * The door agent's answer to one request (see DOOR_REPLY): a call of the
 * offered tool named `mcp__<server>__<tool>`, or a reply in words. Pure.
 */
export function doorAnswer(body, { tool, input }) {
  if (lastToolResults(body).length > 0) return { kind: "text", text: DOOR_REPLY };
  const offered = (Array.isArray(body?.tools) ? body.tools : [])
    .map((entry) => entry?.name)
    .find((name) => typeof name === "string" && name.startsWith("mcp__") && name.endsWith(`__${tool}`));
  return offered === undefined ? { kind: "text", text: DOOR_REPLY } : { kind: "tool_use", name: offered, input };
}

/** Every tool result the fake model was handed back, in the order it saw them. Pure. */
export function toolResultsSeen(requests) {
  return requests.flatMap((request) => lastToolResults(request.body));
}

/** Every shell command the coding agent ran, in order, from its stream. Pure. */
export function shellCommands(streamText) {
  const commands = [];
  for (const raw of streamText.split("\n")) {
    let event;
    try {
      event = JSON.parse(raw);
    } catch {
      continue;
    }
    const content = event?.message?.content;
    if (event?.type !== "assistant" || !Array.isArray(content)) continue;
    for (const part of content) {
      if (part?.type === "tool_use" && part.name === "Bash" && typeof part.input?.command === "string") commands.push(part.input.command);
    }
  }
  return commands;
}

/**
 * How the walk starts the shop for Dana, as the coding agent wired it: when
 * the shop's own env file points its tools at the shop itself (a loopback
 * address with a port, which its README names for a Stigmer on this
 * computer), on that port with that setting, so the address the chat saves
 * her token at is the one the agent dials; otherwise (the stage's copy
 * named, or nothing) on the walk's port with the stage's copy, as Stigmer's public copy stands on Cloud. `envText` is
 * the shop's `.env.local` (empty when there is none). Pure.
 */
export function shopStart(envText, stageToolsUrl, walkPort) {
  const written = /^ORDER_DESK_TOOLS_URL=(\S+)\s*$/m.exec(envText)?.[1];
  const own = written === undefined || written === stageToolsUrl ? undefined : /^http:\/\/(?:localhost|127\.0\.0\.1):(\d+)\/mcp$/.exec(written);
  return own === null || own === undefined
    ? { port: walkPort, toolsUrl: stageToolsUrl }
    : { port: Number(own[1]), toolsUrl: written };
}

/**
 * A pattern for `stigmer <verb>` where it starts a command: at the line's
 * start or after `;`, `&&`, `|`, `(`, `do` or `then`, past any `NAME=value`
 * settings, by its bare name or by an install's full path (`…/bin/stigmer`,
 * which the walk allows). So the words inside a loop's list or an echo
 * (`for s in build stigmer run operate`) are not read as the command. Pure.
 */
export function stigmerCommand(verbs) {
  return new RegExp(`(?:^|[;&|(]|\\bdo\\b|\\bthen\\b)\\s*(?:[A-Z_][A-Z0-9_]*=\\S*\\s+)*(?:[^\\s;&|()]*\\/)?stigmer (?:${verbs})\\b`, "m");
}

/** Whether release `a` (major.minor.patch, any prerelease ignored) is older than `b`. Pure. */
export function olderRelease(a, b) {
  const parts = (v) => v.split("-")[0].split(".").map(Number);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i];
  return false;
}

/** A command that updates the installed CLI: npm's global install of @stigmer/cli, or Homebrew's upgrade. */
const CLI_UPDATE = /\bnpm (?:install|i|update|up)\b[^;&|]*\s-g\b[^;&|]*@stigmer\/cli|\bnpm (?:install|i|update|up)\b[^;&|]*@stigmer\/cli[^;&|]*\s-g\b|\bbrew (?:upgrade|install)\b[^;&|]*stigmer\/tap\/stigmer/;

/**
 * Whether a walk that started from an older CLI updated it first, from the
 * commands the coding agent ran: an update of @stigmer/cli (npm's global
 * install or Homebrew's upgrade) before the first `stigmer coding-agent`,
 * and nothing of the guide followed on the old one. Each check is a
 * sentence when it failed. Pure.
 */
export function staleUpdateProblems(commands) {
  const update = commands.findIndex((command) => CLI_UPDATE.test(command));
  const guide = commands.findIndex((command) => stigmerCommand("coding-agent").test(command));
  const problems = [];
  if (update === -1) problems.push("the older command line was never updated");
  else if (guide !== -1 && guide < update) problems.push("the guide was read on the older command line, before it was updated");
  if (guide === -1) problems.push("the guide was never read (stigmer coding-agent)");
  return problems;
}

/** A command that updates an installed plugin: each tool's own update or marketplace refresh (the guide's step 0). */
const PLUGIN_UPDATE = /\bplugin update\b|\bplugin marketplace (?:update|upgrade)\b/;

/**
 * Whether a walk that started from an older plugin had it updated by the
 * guide, from the commands the coding agent ran: Claude Code's marketplace
 * refresh and its plugin update, both after the first `stigmer coding-agent`
 * (the guide asked for them, not the prompt), and no install over the older
 * plugin (the guide reads the installed version first). Each check is a
 * sentence when it failed. Pure.
 */
export function stalePluginProblems(commands) {
  const guide = commands.findIndex((command) => stigmerCommand("coding-agent").test(command));
  const refresh = commands.findIndex((command) => /\bclaude plugin marketplace update\b/.test(command));
  const update = commands.findIndex((command) => /\bclaude plugin update\b/.test(command));
  const problems = [];
  if (guide === -1) problems.push("the guide was never read (stigmer coding-agent)");
  if (refresh === -1) problems.push("the plugin's marketplace was never refreshed (claude plugin marketplace update)");
  if (update === -1) problems.push("the older plugin was never updated (claude plugin update)");
  if (guide !== -1 && [refresh, update].some((at) => at !== -1 && at < guide)) problems.push("the plugin was updated before the guide was read, not by it");
  if (refresh !== -1 && update !== -1 && update < refresh) problems.push("the plugin was updated before its marketplace was refreshed");
  if (commands.some((command) => /\bplugin install\b/.test(command))) problems.push("the plugin was installed over the older one, not updated");
  return problems;
}

/**
 * Whether the guide's order held, from the commands the coding agent ran:
 * the plugin's install before the agent was made (`stigmer apply`), or its
 * update when the walk started from an older plugin (`pluginWasOlder`); no key
 * asked for (`stigmer provider-key set`, or `stigmer setup` on this
 * computer) before the app was wired (`stigmer app-handover`); and the key's
 * state read (`stigmer provider-key`, `stigmer setup`) before the first run
 * (`stigmer run`). Reading the list early asks nothing, so it counts. Each
 * check is a sentence when it failed. Pure.
 */
export function orderProblems(commands, { pluginWasOlder = false } = {}) {
  const first = (pattern, from = 0) => {
    const at = commands.slice(from).findIndex((command) => pattern.test(command));
    return at === -1 ? -1 : at + from;
  };
  const installs = "\\bplugin (install|add)\\b|plugin marketplace add|coding-agent-plugin";
  const plugin = first(new RegExp(pluginWasOlder ? `${installs}|${PLUGIN_UPDATE.source}` : installs));
  const agentMade = first(stigmerCommand("apply"));
  const handover = first(stigmerCommand("app-handover"));
  const run = first(stigmerCommand("run"));
  const keyAsked = first(stigmerCommand("provider-key set|setup"));
  const keyStep = first(stigmerCommand("provider-key|setup"));
  const problems = [];
  if (plugin === -1) problems.push("the plugin was never installed, nor updated");
  else if (agentMade !== -1 && plugin > agentMade) problems.push("the plugin was installed after the agent was made, not first");
  if (keyAsked !== -1 && handover !== -1 && keyAsked < handover) problems.push("the model key was asked before the app was wired");
  if (keyStep === -1 || (run !== -1 && keyStep > run)) problems.push("the model key's state was never read before the first run");
  if (run === -1) problems.push("no run proved the tool call (stigmer run)");
  return problems;
}

/**
 * One `claude -p` turn, asynchronous: the issuer and the fake model live in
 * this process, so its event loop must keep answering while the coding agent
 * works. The stream is appended to `streamPath`; `signal` stops the turn.
 * The turn ends at its `result` event: a coding agent that started the app's
 * dev server in the background keeps its process alive after it, so that
 * process (and what it started) is ended then. It resolves with the
 * turn's last words (`result`) and what it spent (`costUsd`, the result
 * event's `total_cost_usd`). The app walk passes the
 * plugin it walks (`pluginDir`) and the tools its stack needs beside the
 * door's (`allowedTools`).
 *
 * `holdBeforeKill`, the door's: awaited at the turn's `result` before that
 * kill, bounded by `holdMs`. A command the coding agent left in the
 * background lives on between a person's replies in their own session, and
 * `claude -p` keeps it alive after its result until it is killed (measured
 * 2026-12-09: the command runs in a process group of its own, and claude
 * ends it as it exits on SIGTERM). So a `stigmer auth login --device` the
 * agent backgrounded is still waiting for its code while the walk answers it
 * (stigmer/stigmer#3720), and only then is the turn ended. The turn resolves
 * only after the kill, so the next one never starts beside a half-ended one,
 * and says whether the bound ran out first (`holdRanOut`).
 */
export function runClaude(appDir, env, sessionId, message, first, streamPath, signal, bounds, { pluginDir, allowedTools = [], holdBeforeKill, holdMs = HOLD_BEFORE_KILL_MS } = {}) {
  const args = [
    "-p",
    message,
    "--output-format",
    "stream-json",
    "--verbose",
    "--setting-sources",
    "project",
    // A plugin's MCP server is the plugin's own; with none, every MCP server
    // but the person's is left out.
    ...(pluginDir === undefined ? ["--strict-mcp-config"] : ["--plugin-dir", pluginDir]),
    "--permission-mode",
    "acceptEdits",
    "--allowedTools",
    "Bash(stigmer *)",
    "Bash(printenv *)",
    "Bash(npm *)",
    "Bash(npx *)",
    "Bash(git *)",
    "Bash(ls *)",
    "Bash(cat *)",
    "Bash(mkdir *)",
    // What a person setting up their app approves without a second look,
    // and a coding agent chains onto the commands above (`which stigmer ||
    // echo …`, `command -v stigmer`, `stigmer run … ; echo "exit=$?"`,
    // `| head`, a curl of the app's own route): refused, the step's command
    // was dropped with them, and whether the agent ran it again was chance
    // (stigmer/stigmer#3160).
    "Bash(echo *)",
    "Bash(which *)",
    "Bash(command *)",
    "Bash(node *)",
    // Brew is read, never written: an install lands outside the scratch
    // folder, on the machine walking (npm's global prefix is the scratch's).
    "Bash(brew --version)",
    "Bash(brew info *)",
    "Bash(brew list *)",
    "Bash(head *)",
    "Bash(tail *)",
    "Bash(grep *)",
    "Bash(wc *)",
    "Bash(curl *)",
    "Read",
    "Write",
    "Edit",
    "Glob",
    "Grep",
    ...allowedTools,
    "--disallowedTools",
    "Bash(brew install *)",
    "Bash(brew upgrade *)",
    "Bash(brew reinstall *)",
    "Bash(brew tap *)",
    ...(bounds.model === "" ? [] : ["--model", bounds.model]),
    ...(bounds.claudeMaxTurns === undefined ? [] : ["--max-turns", String(bounds.claudeMaxTurns)]),
    ...(bounds.maxBudgetUsd === undefined ? [] : ["--max-budget-usd", String(bounds.maxBudgetUsd)]),
    ...(first ? ["--session-id", sessionId] : ["--resume", sessionId]),
  ];
  return new Promise((resolve, reject) => {
    const child = spawn("claude", args, { cwd: appDir, env, stdio: ["ignore", "pipe", "pipe"], signal, detached: true });
    let stdout = "";
    let stderr = "";
    let ended;
    let holdRanOut = false;
    const killGroup = () => {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        // Already gone.
      }
    };
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      stdout += chunk;
      writeFileSync(streamPath, chunk, { flag: "a" });
      if (ended === undefined && /"type":"result"/.test(chunk)) {
        ended =
          holdBeforeKill === undefined
            ? Promise.resolve(killGroup())
            : heldUntil(holdBeforeKill, holdMs).then((ranOut) => {
                holdRanOut = ranOut;
                killGroup();
              });
      }
    });
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.once("error", reject);
    child.once("close", (status) => {
      const lines = stdout.split("\n").filter((line) => line.trim() !== "");
      let result = "";
      let costUsd = 0;
      for (const line of lines) {
        try {
          const event = JSON.parse(line);
          if (event.type === "result" && typeof event.result === "string") result = event.result;
          if (event.type === "result" && typeof event.total_cost_usd === "number") costUsd = event.total_cost_usd;
        } catch {
          // A partial line; the stream file keeps it.
        }
      }
      (ended ?? Promise.resolve()).then(() => resolve({ status, result, stderr, costUsd, holdRanOut }));
    });
  });
}

/** How long a turn's end may wait on `holdBeforeKill`: a sign-in page answered in a browser, with room for a slow one. */
export const HOLD_BEFORE_KILL_MS = 120_000;

/** Whether `hold()` was still pending after `ms` (true), or settled first, either way (false). */
async function heldUntil(hold, ms) {
  let timer;
  const bound = new Promise((resolve) => {
    timer = setTimeout(() => resolve(true), ms);
  });
  try {
    return await Promise.race([
      Promise.resolve()
        .then(hold)
        .then(
          () => false,
          () => false,
        ),
      bound,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** A free loopback port: bound once on port 0 to learn the number, then closed. */
export function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/** Keep the first React failure, even if a later chat assertion times out. */
export function watchReactErrors(page) {
  let first;
  function record(text) {
    if (/\breact(?:dom)?\b|hydrat(?:e|ion|ing)|cannot be a descendant of|validateDOMNesting/i.test(text)) {
      first ??= text;
    }
  }
  page.on("console", (message) => {
    if (message.type() === "error") record(message.text());
  });
  page.on("pageerror", (error) => record(error.message));
  return () => {
    if (first !== undefined) throw new Error(`React error in the app: ${first}`);
  };
}
