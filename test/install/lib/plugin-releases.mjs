/**
 * The coding-agent plugin's releases as its public repository keeps them, and
 * a tool's install moved back to one of them: the one place that knows how a
 * person's older plugin is set up, shared by the install check's update
 * proof (test/install/coding-agent-plugin-install.mjs `--from`) and the
 * door walk's older start (test/install/coding-agent-door.mjs
 * `--stale-plugin`).
 *
 * The repository has no tags: the reconcile lane
 * (.github/workflows/reconcile-coding-agent-plugin.yaml) commits each
 * release as one commit, "Update the plugin to <version>", so a release is
 * found by that subject in `git log`.
 *
 * An older install is made the way a person's became older: the tool adds
 * the marketplace from the repository as the docs say, its own git copy of
 * the marketplace is moved back to the release's commit, and the plugin is
 * installed from that copy at the user scope, as the guide's install line
 * leaves it. The tool's own update then fetches the repository's head, as it
 * would on the person's machine. Where each tool keeps that copy is read
 * from its own `plugin marketplace list --json` (Claude Code 2.1.311 to
 * 2.1.339 and Codex 0.161.0, measured 2026-12-08), never guessed.
 *
 * Plain node, no dependencies, like its neighbours: the reconcile lane runs
 * the install check with no `npm ci`.
 */

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The plugin's id in both tools: the plugin `stigmer` from the marketplace `stigmer`. */
export const PLUGIN_ID = "stigmer@stigmer";
/** The marketplace's name in both tools (its `marketplace.json` files). */
export const MARKETPLACE = "stigmer";

const RELEASE_SUBJECT = /^Update the plugin to (\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;

/**
 * The releases the repository's history holds, newest first, from
 * `git log --format='%H %s'`: `{ version, commit }` for each commit the
 * reconcile made. Pure.
 */
export function releasedVersions(log) {
  return log
    .split("\n")
    .map((line) => /^([0-9a-f]{40}) (.*)$/.exec(line.trim()))
    .filter((match) => match !== null)
    .map(([, commit, subject]) => ({ commit, version: RELEASE_SUBJECT.exec(subject)?.[1] }))
    .filter((release) => release.version !== undefined);
}

/** The commit that published `version`; throws naming the releases the history holds. Pure. */
export function releaseCommit(log, version) {
  const releases = releasedVersions(log);
  const found = releases.find((release) => release.version === version);
  if (found === undefined) {
    throw new Error(`the plugin's repository has no release ${version} (its releases: ${releases.map((r) => r.version).join(", ") || "none"})`);
  }
  return found.commit;
}

/** The newest release in the history. Pure. */
export function newestRelease(log) {
  const [newest] = releasedVersions(log);
  if (newest === undefined) throw new Error("the plugin's repository holds no release commit (\"Update the plugin to <version>\")");
  return newest.version;
}

/** The release before the newest: where an older install starts, so an update always has a newer one to reach. Pure. */
export function previousRelease(log) {
  const [, previous] = releasedVersions(log);
  if (previous === undefined) throw new Error("the plugin's repository holds fewer than two releases");
  return previous.version;
}

/** Where Claude Code keeps its git copy of the marketplace, from `claude plugin marketplace list --json`. Pure. */
export function claudeMarketplaceRoot(listJson) {
  const entries = JSON.parse(listJson);
  if (!Array.isArray(entries)) throw new Error("claude plugin marketplace list --json: expected an array");
  const root = entries.find((entry) => entry?.name === MARKETPLACE)?.installLocation;
  if (typeof root !== "string") throw new Error(`claude plugin marketplace list --json: no ${MARKETPLACE} marketplace with an installLocation`);
  return root;
}

/** Where Codex keeps its git copy of the marketplace, from `codex plugin marketplace list --json`. Pure. */
export function codexMarketplaceRoot(listJson) {
  const { marketplaces } = JSON.parse(listJson);
  if (!Array.isArray(marketplaces)) throw new Error("codex plugin marketplace list --json: expected a `marketplaces` array");
  const root = marketplaces.find((entry) => entry?.name === MARKETPLACE)?.root;
  if (typeof root !== "string") throw new Error(`codex plugin marketplace list --json: no ${MARKETPLACE} marketplace with a root`);
  return root;
}

/** `owner/repo` as the URL git clones; a URL passes through. */
export function repositoryUrl(source) {
  return /^[\w.-]+\/[\w.-]+$/.test(source) ? `https://github.com/${source}` : source;
}

function run(command, args, { cwd, env }) {
  return execFileSync(command, args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/** The repository's history as `git log --format='%H %s'`, read from a blobless clone that is removed after. */
export function repositoryLog(source) {
  const scratch = mkdtempSync(join(tmpdir(), "coding-agent-plugin-log-"));
  try {
    run("git", ["clone", "-q", "--bare", "--filter=blob:none", repositoryUrl(source), join(scratch, "repo.git")], { cwd: scratch, env: process.env });
    return run("git", ["-C", join(scratch, "repo.git"), "log", "--format=%H %s"], { cwd: scratch, env: process.env });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const TOOLS = {
  claude: {
    addMarketplace: (source) => ["plugin", "marketplace", "add", source],
    root: (env, cwd) => claudeMarketplaceRoot(run("claude", ["plugin", "marketplace", "list", "--json"], { cwd, env })),
    install: ["plugin", "install", PLUGIN_ID],
  },
  codex: {
    addMarketplace: (source) => ["plugin", "marketplace", "add", source],
    root: (env, cwd) => codexMarketplaceRoot(run("codex", ["plugin", "marketplace", "list", "--json"], { cwd, env })),
    install: ["plugin", "add", PLUGIN_ID],
  },
};

/**
 * Installs the plugin at `commit` (a release's, from `releaseCommit`) in
 * `tool` (`claude` or `codex`) for the settings `env` names: the marketplace
 * added from `source` as a person adds it, its git copy moved back to
 * `commit`, and the plugin installed from it. The caller reads the version
 * the tool then reports.
 */
export function installPluginAt({ tool, commit, source, env, cwd }) {
  const steps = TOOLS[tool];
  if (steps === undefined) throw new Error(`no older install for ${tool}: claude or codex`);
  run(tool, steps.addMarketplace(source), { cwd, env });
  const root = steps.root(env, cwd);
  // Claude Code's copy is shallow: the release's commit is fetched by its id.
  run("git", ["-C", root, "fetch", "-q", "origin", commit], { cwd, env });
  run("git", ["-C", root, "reset", "-q", "--hard", commit], { cwd, env });
  run(tool, steps.install, { cwd, env });
}
