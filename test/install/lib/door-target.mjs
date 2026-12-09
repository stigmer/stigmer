/**
 * Where the coding-agent door (test/install/coding-agent-door.mjs) is walked,
 * as configuration, the way the first-hour journey names its Stigmer
 * (test/e2e/helpers/first-hour/target.ts): the walk is one script, and the
 * Stigmer it meets is a target.
 *
 * The `local` target is the walk's hermetic stage (lib/hermetic-stage.mjs),
 * built by the walk itself. A deployed target is a module named by
 * `--target=<path>`, whose default export is a function returning a
 * DoorTarget (below). Nothing here names a deployment: a deployment's module
 * says what it is, and keeps its own secrets (a person's password, a model
 * key) out of the walk, which only calls `signUp`, `consentToCli` and
 * `approveDevice`.
 *
 * The parts of a DoorTarget:
 *   - `name`: a short name for the log and the report;
 *   - `apiUrl`, `consoleUrl`: the prompt ends as the console's first screen
 *     ends it ("Use the Stigmer at <api>; its console is <console>.",
 *     sdk/react's codingAgentPrompt), so the coding agent sets up against
 *     this Stigmer;
 *   - `cliBackend`: the backend the CLI's sign-in must have saved, the CLI's
 *     own default (`{ kind: "default" }`) or one added by address
 *     (`{ kind: "address", endpoint }`);
 *   - `signUp(page)`: a person, ending signed in to the console in `page`'s
 *     browser context, which then answers the CLI's sign-in;
 *   - `consentToCli(page)`: answers a login page the CLI opened in that
 *     context, when it asks for more than a redirect;
 *   - `approveDevice(page, code)`: answers the issuer's device page, opened
 *     in that context at the address carrying `code` that
 *     `stigmer auth login --device` printed (a coding agent picks that
 *     sign-in by its own choice, and the CLI then opens nothing), through to
 *     the issuer's own confirmation; a target without it leaves such a
 *     sign-in unanswered, and the walk says so;
 *   - `toolsUrl`: the sample shop's tool server, its one setting
 *     (ORDER_DESK_TOOLS_URL);
 *   - `cleanup()`: whatever the target made, after the walk.
 *
 * The proof every target shares is read from what Stigmer recorded, never
 * from the model's words: the coding agent's own proof run is read from the
 * `stigmer run … -o ndjson` output in its stream (proofRunCall), the call
 * and its result paired by id, as the guide tells the coding agent to read
 * it (coding-agents/plugin/skills/stigmer-setup/SKILL.md, the proof run).
 *
 * Plain node, no dependencies, like its neighbours.
 */

import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { pathToFileURL } from "node:url";
import { deviceCodes } from "./cli-device-code.mjs";

/**
 * @typedef {{ kind: "default" } | { kind: "address", endpoint: string }} DoorCliBackend
 * @typedef {{
 *   name: string,
 *   apiUrl: string,
 *   consoleUrl?: string,
 *   cliBackend: DoorCliBackend,
 *   signUp: (page: unknown) => Promise<unknown>,
 *   consentToCli?: (page: unknown) => Promise<void>,
 *   approveDevice?: (page: unknown, code: string) => Promise<void>,
 *   toolsUrl: string,
 *   cleanup: () => Promise<void>,
 * }} DoorTarget
 */

/** What a deployed target's module must give, each part a sentence when it is missing. Pure. */
export function deployedTargetProblems(target) {
  const problems = [];
  const text = (name) => typeof target?.[name] === "string" && target[name] !== "";
  for (const name of ["name", "apiUrl", "consoleUrl", "toolsUrl"]) if (!text(name)) problems.push(`no ${name}`);
  if (typeof target?.signUp !== "function") problems.push("no signUp(page)");
  if (target?.consentToCli !== undefined && typeof target.consentToCli !== "function") problems.push("consentToCli is not a function");
  if (target?.approveDevice !== undefined && typeof target.approveDevice !== "function") problems.push("approveDevice is not a function");
  if (typeof target?.cleanup !== "function") problems.push("no cleanup()");
  const backend = target?.cliBackend;
  if (!(backend?.kind === "default" || (backend?.kind === "address" && typeof backend.endpoint === "string" && backend.endpoint !== ""))) {
    problems.push("cliBackend is neither { kind: \"default\" } nor { kind: \"address\", endpoint }");
  }
  return problems;
}

/** The deployed target `modulePath` names: its default export, called; refused, naming each missing part. */
export async function loadDoorTarget(modulePath) {
  const loaded = await import(pathToFileURL(modulePath).href);
  if (typeof loaded.default !== "function") throw new Error(`${modulePath} has no default export returning a target`);
  const target = await loaded.default();
  const problems = deployedTargetProblems(target);
  if (problems.length > 0) throw new Error(`${modulePath} is not a door target: ${problems.join("; ")}`);
  return target;
}

/**
 * The prompt the walk pastes: the shared words, then the sentence the
 * console's first screen adds, naming this Stigmer and, when it has one
 * apart from its API, its console. Pure.
 */
export function doorPrompt(body, { apiUrl, consoleUrl }) {
  return `${body} Use the Stigmer at ${apiUrl}${consoleUrl ? `; its console is ${consoleUrl}` : ""}.`;
}

/** Every JSON object on its own line of `text`. Pure. */
function jsonLines(text) {
  return text.split("\n").flatMap((line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) return [];
    try {
      return [JSON.parse(trimmed)];
    } catch {
      return [];
    }
  });
}

/** The text of one tool_result in a coding agent's stream. Pure. */
function toolResultText(part) {
  if (typeof part.content === "string") return part.content;
  return (Array.isArray(part.content) ? part.content : [])
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n");
}

/** What every command the coding agent ran printed back to it, in order, from its stream-json. Pure. */
export function commandOutputs(streamText) {
  const outputs = [];
  for (const event of jsonLines(streamText)) {
    const content = event?.message?.content;
    if (event?.type !== "user" || !Array.isArray(content)) continue;
    for (const part of content) if (part?.type === "tool_result") outputs.push(toolResultText(part));
  }
  return outputs;
}

/**
 * Each device sign-in the CLI printed to the coding agent, read only from what
 * its commands printed back (commandOutputs), never from the model's words,
 * which may quote a code: `{ uri, code, complete }` in order, once per code
 * (lib/cli-device-code.mjs `deviceCodes`). Pure.
 */
export function deviceSignIns(streamText) {
  return deviceCodes(commandOutputs(streamText).join("\n"));
}

/**
 * The text of the first `agent.mcp_tool_result` in `ndjsonText` (the lines
 * `stigmer run … -o ndjson` and `stigmer runs logs <id> -o ndjson` print) that
 * answers an `agent.mcp_tool_use` of `tool` (paired by `mcp_tool_use_id`), is
 * no error, and that `accepts` takes; undefined when none does. The call's own
 * input is never read. Pure.
 */
export function runCall(ndjsonText, tool, accepts) {
  const events = jsonLines(ndjsonText);
  const calls = new Set(events.filter((event) => event?.type === "agent.mcp_tool_use" && event.name === tool).map((event) => event.id));
  for (const event of events) {
    if (event?.type !== "agent.mcp_tool_result" || !calls.has(event.mcp_tool_use_id) || event.is_error === true) continue;
    const text = (Array.isArray(event.content) ? event.content : [])
      .filter((part) => part?.type === "text" && typeof part.text === "string")
      .map((part) => part.text)
      .join("\n");
    if (accepts(text)) return text;
  }
  return undefined;
}

/**
 * The coding agent's own proof run, from its stream: `runCall` over the
 * `stigmer run … -o ndjson` lines its commands printed; undefined when none
 * did. A model that only says it called the tool proves nothing. Pure.
 */
export function proofRunCall(streamText, tool, accepts) {
  return runCall(commandOutputs(streamText).join("\n"), tool, accepts);
}

/**
 * The run ids the coding agent's commands printed (never its own words), in
 * order, each once: what the walk reads back with `stigmer runs logs <id> -o
 * ndjson` when the agent printed its run only in part (cut by its own filter),
 * so the proof is read whole from what Stigmer recorded. Pure.
 */
export function printedRunIds(streamText) {
  return [...new Set(commandOutputs(streamText).flatMap((output) => output.match(/\brun_[0-9a-z]{16,}\b/g) ?? []))];
}

/**
 * Whether the CLI's config (`~/.stigmer/config.yaml`, its text) holds the
 * sign-in the door's login should have saved: on the stage, one from its own
 * issuer; on a deployed target, a sign-in on the backend the target names
 * (the CLI's default `cloud` backend, or the one whose endpoint names the
 * target's host). A sentence when it does not, else undefined. Pure.
 * @param {string} configText
 * @param {{ issuer: string } | { backend: DoorCliBackend }} expected
 */
export function cliSignInProblem(configText, expected) {
  if ("issuer" in expected) {
    return configText.includes(`oidc_issuer: ${expected.issuer}`) ? undefined : `the CLI never signed in through the stage's issuer (${expected.issuer})`;
  }
  if (!/^\s+oidc_issuer: \S+/m.test(configText) || !/^\s+refresh_token: \S+/m.test(configText)) return "the CLI's config holds no sign-in";
  if (expected.backend.kind === "default") {
    return /^current_backend: cloud\s*$/m.test(configText) ? undefined : "the CLI's sign-in is not on its default backend (current_backend: cloud)";
  }
  const host = expected.backend.endpoint.replace(/^https?:\/\//, "").replace(/[:/].*$/, "");
  return new RegExp(`^\\s+endpoint: \\S*${host.replaceAll(".", "\\.")}`, "m").test(configText) ? undefined : `the CLI signed in on no backend at ${host}`;
}

/**
 * The `stigmer` a deployed walk puts first on the coding agent's PATH: the
 * CLI `cliCommand` names, with the walk's own HOME (`cliHome`: the CLI keeps
 * its config under HOME, with no other override) and `browser` as BROWSER
 * (test/support's hand-off, which the walk answers in the person's signed-in
 * context). It drops ANTHROPIC_API_KEY (a coding agent's model key is never
 * the CLI's) and CI (a person's computer carries no CI marker, and under CI
 * with no terminal the CLI refuses a browser sign-in), as the stage's shim
 * does. `cliHome` may not hold a single quote.
 */
export function deployedShim({ cliHome, browser, cliCommand }) {
  if (cliHome.includes("'")) throw new Error(`the walk's shim cannot quote a path holding a single quote: ${cliHome}`);
  return ["#!/bin/sh", "unset ANTHROPIC_API_KEY CI", `HOME='${cliHome}' BROWSER='${browser.replaceAll("'", "'\\''")}' exec ${cliCommand} "$@"`, ""].join("\n");
}

/** One line, whitespace folded, at most `max` characters. */
function folded(text, max) {
  const line = String(text).replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/**
 * A coding agent's stream as a person reads it afterwards: what the agent
 * said, each command or tool it used, and the start of what came back, one
 * entry per line. Pure.
 */
export function streamTranscript(streamText, { resultChars = 600 } = {}) {
  const lines = [];
  for (const event of jsonLines(streamText)) {
    const content = event?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (event.type === "assistant" && part?.type === "text" && part.text.trim() !== "") lines.push(`Claude: ${part.text.trim()}`);
      else if (event.type === "assistant" && part?.type === "tool_use") {
        lines.push(`  $ ${part.name === "Bash" && typeof part.input?.command === "string" ? part.input.command : `${part.name} ${folded(JSON.stringify(part.input ?? {}), 300)}`}`);
      } else if (event.type === "user" && part?.type === "tool_result") lines.push(`    -> ${folded(toolResultText(part), resultChars)}`);
      else if (event.type === "user" && typeof part?.text === "string" && part.text.trim() !== "") lines.push(`You: ${part.text.trim()}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

/** Folders an app installs or builds, never written by the coding agent. */
const BUILT_FOLDERS = new Set(["node_modules", ".next", ".git"]);

/** Whether a path inside the app (`/`-separated) is its own source, kept by a finished copy: no built folder on its way, no `.env*` name. Pure. */
export function isAppSource(path) {
  const parts = path.split("/");
  return !parts.slice(0, -1).some((part) => BUILT_FOLDERS.has(part)) && !parts.at(-1).startsWith(".env");
}

function appFiles(root, folder = "") {
  const found = [];
  for (const entry of readdirSync(join(root, folder), { withFileTypes: true })) {
    const path = folder === "" ? entry.name : posix.join(folder, entry.name);
    if (entry.isDirectory()) {
      if (!BUILT_FOLDERS.has(entry.name)) found.push(...appFiles(root, path));
    } else if (entry.isFile() && isAppSource(path)) found.push(path);
  }
  return found;
}

/**
 * Copies the app a green walk wired from `appDir` into `to` (emptied first):
 * its own source only (isAppSource), and never a file holding one of
 * `secrets` (the app's Stigmer key), which is skipped and returned. Both
 * lists in path order.
 * @returns {{ kept: string[], skipped: string[] }}
 */
export function copyAppSource(appDir, to, secrets) {
  const needles = secrets.filter((secret) => secret !== "").map((secret) => Buffer.from(secret));
  const kept = [];
  const skipped = [];
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  for (const path of appFiles(appDir).sort()) {
    const bytes = readFileSync(join(appDir, path));
    if (needles.some((needle) => bytes.includes(needle))) {
      skipped.push(path);
      continue;
    }
    mkdirSync(dirname(join(to, path)), { recursive: true });
    writeFileSync(join(to, path), bytes);
    kept.push(path);
  }
  return { kept, skipped };
}

/**
 * The spend left for the next prompt under a whole walk's bound: `bound`
 * minus what the prompts so far spent (each one's `total_cost_usd`), and
 * never above the per-prompt bound when one is set; 0 once the bound is
 * spent. Undefined when the walk has no bound, so only the per-prompt one
 * applies. Pure.
 */
export function promptBudget(walkBound, spent, perPrompt) {
  if (walkBound === undefined) return perPrompt;
  const left = Math.max(0, walkBound - spent);
  return perPrompt === undefined ? left : Math.min(left, perPrompt);
}
