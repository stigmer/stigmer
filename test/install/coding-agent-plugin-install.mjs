#!/usr/bin/env node

/**
 * Installs Stigmer's plugin for coding agents the way a person does, from its
 * public repository, in Claude Code and in Codex, and fails unless each tool
 * reports the plugin at the expected version. Before installing, Claude
 * Code's validator reads the tree with `--strict`, as Anthropic's plugin
 * directory starts from it: a warning fails, not only an error. No model, no
 * key and no sign-in: only the tools' own plugin commands.
 *
 * The reconcile lane runs it after every reconcile of stigmer/coding-agent-plugin
 * (.github/workflows/reconcile-coding-agent-plugin.yaml), on a release and
 * daily, so a tool that stops accepting the plugin's format, or a repository
 * that stops carrying the release, turns the lane red before a person meets
 * it. Cursor installs a plugin only by a folder copy and a window reload, so
 * it has no step here: its command line installs through Cursor's own script,
 * not from npm at a pinned version, and Cursor's Marketplace reviews every
 * update by hand before it reaches a person.
 *
 * With `--from=<old>` it proves the update a returning person runs instead:
 * each tool's install starts at the release <old> (lib/plugin-releases.mjs
 * `installPluginAt`), then the update lines the guide and the docs give
 * (`UPDATE_LINES`, run exactly as written) must bring both tools to
 * `--version`. `--from=previous` starts from the release before the
 * repository's newest. `UPDATE_LINES` is the one copy of those lines: a test
 * (coding-agent-plugin-install.test.mjs) holds every one, word for word, in
 * the setup guide, the plugin's README and both docs pages that say how to
 * install it, so what a person reads is what this check runs. Cursor's line
 * is held there too, and run by no lane, as its install is.
 *
 *   node test/install/coding-agent-plugin-install.mjs --version=<v> [--from=<old | previous>] [--source=<owner/repo | git URL | path>]
 *
 * `--source` defaults to stigmer/coding-agent-plugin; a local path checks a
 * packed tree before it is published (not with `--from`: an older install
 * starts from the repository's own history). Each tool runs with a scratch HOME (and
 * Codex a scratch CODEX_HOME), so nothing of the person's own settings is
 * read or written, and in a scratch git repository for Claude Code's
 * project scope. `claude` and `codex` are whatever PATH finds: the lane
 * installs both at pinned versions.
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PLUGIN_ID, installPluginAt, previousRelease, releaseCommit, repositoryLog } from "./lib/plugin-releases.mjs";

export { PLUGIN_ID };
export const DEFAULT_SOURCE = "stigmer/coding-agent-plugin";

/**
 * The lines that update an installed plugin to the repository's newest
 * release, per tool, each a command as a person types it. Claude Code
 * refreshes its copy of the marketplace, then updates the plugin from it (at
 * the scope it was installed in); Codex's marketplace refresh moves its
 * installed plugin too, with nothing else to run; Cursor's plugin is the git
 * clone its install line made.
 */
export const UPDATE_LINES = Object.freeze({
  claude: Object.freeze([`claude plugin marketplace update stigmer`, `claude plugin update ${PLUGIN_ID}`]),
  codex: Object.freeze([`codex plugin marketplace upgrade stigmer`]),
  cursor: Object.freeze([`git -C ~/.cursor/plugins/local/stigmer pull --ff-only`]),
});

/** The version `claude plugin list --json` reports for the plugin, or `undefined` when it is not installed. Pure. */
export function claudeInstalledVersion(listJson) {
  const entries = JSON.parse(listJson);
  if (!Array.isArray(entries)) throw new Error("claude plugin list --json: expected an array");
  return entries.find((entry) => entry?.id === PLUGIN_ID)?.version;
}

/** The version `codex plugin list --json` reports for the plugin, or `undefined` when it is not installed. Pure. */
export function codexInstalledVersion(listJson) {
  const { installed } = JSON.parse(listJson);
  if (!Array.isArray(installed)) throw new Error("codex plugin list --json: expected an `installed` array");
  return installed.find((entry) => entry?.pluginId === PLUGIN_ID)?.version;
}

/** The command line's options; throws naming what is missing or unknown. Pure. */
export function parseArgs(argv) {
  const options = { source: DEFAULT_SOURCE, version: undefined, from: undefined };
  for (const arg of argv) {
    const match = /^--(source|version|from)=(.+)$/.exec(arg);
    if (match === null) throw new Error(`unknown argument ${arg}; usage: --version=<v> [--from=<old | previous>] [--source=<owner/repo | git URL | path>]`);
    options[match[1]] = match[2];
  }
  if (options.version === undefined) throw new Error("--version=<v> is required: the version each tool must report");
  if (options.from !== undefined && options.from === options.version) throw new Error(`--from=${options.from} is --version: an update needs an older start`);
  return options;
}

/** A local path names a folder on this machine; anything else is a repository a tool fetches itself. */
function localSource(source) {
  const path = resolve(source);
  return existsSync(path) ? path : undefined;
}

function run(command, args, { cwd, env }) {
  return execFileSync(command, args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/** Install in both tools from `source` in a scratch home; returns one line per tool, or throws naming each mismatch. */
export function checkInstalls({ source, version }) {
  const scratch = mkdtempSync(join(tmpdir(), "coding-agent-plugin-install-"));
  try {
    const home = join(scratch, "home");
    const project = join(scratch, "project");
    mkdirSync(home);
    mkdirSync(project);
    const env = {
      ...process.env,
      HOME: home,
      CLAUDE_CONFIG_DIR: join(home, ".claude"),
      CODEX_HOME: join(scratch, "codex-home"),
    };
    mkdirSync(env.CODEX_HOME);
    run("git", ["init", "-q"], { cwd: project, env });

    // Claude Code validates the tree a person's install reads, warnings
    // included (an unknown field, a listing image that is not there), so a
    // manifest the directory would hold fails here by name; then it installs
    // as the docs say.
    let tree = localSource(source);
    if (tree === undefined) {
      tree = join(scratch, "clone");
      const url = /^[\w.-]+\/[\w.-]+$/.test(source) ? `https://github.com/${source}` : source;
      run("git", ["clone", "-q", "--depth", "1", url, tree], { cwd: scratch, env });
    }
    run("claude", ["plugin", "validate", "--strict", tree], { cwd: project, env });
    run("claude", ["plugin", "install", "stigmer", "--marketplace", localSource(source) ?? source, "--scope", "project"], { cwd: project, env });
    const claude = claudeInstalledVersion(run("claude", ["plugin", "list", "--json"], { cwd: project, env }));

    run("codex", ["plugin", "marketplace", "add", localSource(source) ?? source], { cwd: project, env });
    run("codex", ["plugin", "add", PLUGIN_ID], { cwd: project, env });
    const codex = codexInstalledVersion(run("codex", ["plugin", "list", "--json"], { cwd: project, env }));

    const lines = [
      `Claude Code: ${PLUGIN_ID} installed at ${claude ?? "(not installed)"}`,
      `Codex: ${PLUGIN_ID} installed at ${codex ?? "(not installed)"}`,
    ];
    if (claude !== version || codex !== version) {
      throw new Error(`expected ${version} from ${source}:\n  ${lines.join("\n  ")}`);
    }
    return lines;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * The one command line of `UPDATE_LINES` as its program and arguments. The
 * lines run by a lane hold no quoting, so a space splits them. Pure.
 */
export function commandOf(line) {
  const [command, ...args] = line.split(" ");
  return { command, args };
}

/**
 * Installs the plugin at the release `from` in both tools, in a scratch home,
 * runs each tool's `UPDATE_LINES` as written, and returns one line per tool,
 * or throws naming each tool not at `version` after it.
 */
export function checkUpdates({ source, from, version }) {
  if (localSource(source) !== undefined) throw new Error(`--from starts from the repository's own history; ${source} is a local folder`);
  const log = repositoryLog(source);
  const start = from === "previous" ? previousRelease(log) : from;
  const commit = releaseCommit(log, start);
  const scratch = mkdtempSync(join(tmpdir(), "coding-agent-plugin-update-"));
  try {
    const home = join(scratch, "home");
    const project = join(scratch, "project");
    mkdirSync(home);
    mkdirSync(project);
    const env = {
      ...process.env,
      HOME: home,
      CLAUDE_CONFIG_DIR: join(home, ".claude"),
      CODEX_HOME: join(scratch, "codex-home"),
    };
    mkdirSync(env.CODEX_HOME);
    const tools = [
      { tool: "claude", name: "Claude Code", read: claudeInstalledVersion },
      { tool: "codex", name: "Codex", read: codexInstalledVersion },
    ];
    const lines = [];
    let wrong = false;
    for (const { tool, name, read } of tools) {
      const installed = () => read(run(tool, ["plugin", "list", "--json"], { cwd: project, env }));
      installPluginAt({ tool, commit, source, env, cwd: project });
      const before = installed();
      if (before !== start) throw new Error(`${name}: the older install reports ${before ?? "(not installed)"}, not ${start}`);
      for (const line of UPDATE_LINES[tool]) {
        const { command, args } = commandOf(line);
        run(command, args, { cwd: project, env });
      }
      const after = installed();
      lines.push(`${name}: ${PLUGIN_ID} updated from ${start} to ${after ?? "(not installed)"} by: ${UPDATE_LINES[tool].join("; ")}`);
      if (after !== version) wrong = true;
    }
    if (wrong) throw new Error(`expected ${version} after the update lines, from ${start}:\n  ${lines.join("\n  ")}`);
    return lines;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const lines = options.from === undefined ? checkInstalls(options) : checkUpdates(options);
    for (const line of lines) console.log(line);
  } catch (error) {
    const stderr = error?.stderr ? `\n${String(error.stderr).trim()}` : "";
    console.error(`coding-agent-plugin-install: ${error instanceof Error ? error.message : String(error)}${stderr}`);
    process.exit(1);
  }
}
