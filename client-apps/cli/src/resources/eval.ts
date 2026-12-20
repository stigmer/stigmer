// An agent's evals: an evals/ folder pushed as an agent's test cases, and a
// version of them back as a folder.
//
// Every agent keeps one set of evals, reached through it: each act names
// the agent (`--agent`: an id, org/slug, or a slug in the active
// organization), and the folder names nothing. The push half walks the
// folder through the same walk and ignore rules a plugin push uses
// (`readPluginDirectory`), then hands the selection to the shared
// `prepareEvalArchive`, which leaves out `results/` (what `claude plugin
// eval` writes), reads the cases exactly as the server will and builds the
// archive whose SHA-256 the server records. `push eval --dry-run` prints that
// reading and sends nothing.
//
// A push replaces the agent's cases whole, so a folder missing a case the
// evals hold removes it. Both the push and its dry run first read the
// current version (`getByAgent`; NotFound is an agent with no evals yet)
// and say what the push changes, its cases removed and added (from the
// first 200 the evals list, and their count past those); a push that
// removes a case is refused unless `--force`, the CLI's word for pushing
// past a question, which the coding-agent plugin's guard asks the person
// about. The push names the version it read (`replaces`, empty when there
// was none), so a case someone added after that read is never overwritten
// unseen: the server refuses it, and the refusal reads as what to do,
// download the current version or push again with `--force`, which the
// push then sends as its own. A dry run that cannot reach the server still
// prints the folder and says why it shows no change.
//
// The download half resolves the agent's evals at the version first, so the
// folder written is the version that was named, then fetches its archive
// through the SDK helper (digest checked) and unzips it into a new or empty
// directory, refusing an entry that would land outside it.

import { mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { create, toJson } from "@bufbuild/protobuf";
import { unzipSync } from "fflate";
import type { EvalSuite, EvalSuiteFinding } from "@stigmer/plugin-package";
import { prepareEvalArchive } from "@stigmer/plugin-package/client";
import { EvalSchema, type Eval } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { PushEvalRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { downloadEvalArchive, getErrorReason, type Stigmer } from "@stigmer/client";
import { requireOrganization } from "../client/single-org.js";
import { CliExitError, classify, ExitCode, UsageError } from "../errors/index.js";
import { CommandResult } from "../output/index.js";
import { printableCell } from "../output/printable.js";
import { readPluginDirectory } from "./plugin.js";
import { idPrefixOf, parseReference } from "./reference.js";
import { formatBytes, shortHash, type IgnoreOptions, type ZipStats } from "./skill.js";

/** An evals/ folder ready to push: the server's reading, the bytes and their identity. */
export interface PreparedEvalPush {
  readonly dir: string;
  readonly suite: EvalSuite;
  readonly stats: ZipStats;
  readonly archive: Uint8Array;
  readonly digest: string;
}

/**
 * Walk, select, read and archive an evals/ folder, refusing what the server
 * refuses: a plugin folder (its evals/ folder is the eval) and a folder
 * where no case loads, with the reader's sentences.
 */
export async function prepareEvalPush(dir: string, ignoreOptions: IgnoreOptions): Promise<PreparedEvalPush> {
  const directory = readPluginDirectory(dir, ignoreOptions);
  const outcome = await prepareEvalArchive(directory);
  if (!outcome.ok) {
    if (outcome.kind === "plugin-folder") throw pluginFolderRefusal(dir);
    throw noCaseRefusal(dir, outcome.findings);
  }
  return {
    dir,
    suite: outcome.prepared.suite,
    stats: outcome.prepared.stats,
    archive: outcome.prepared.archive,
    digest: outcome.prepared.digest,
  };
}

function pluginFolderRefusal(dir: string): UsageError {
  return new UsageError(
    `${dir} is a plugin folder, not an evals/ folder\n\n` +
      `An agent's evals are the folder of cases itself: push ${join(dir, "evals")} instead.`,
  );
}

function noCaseRefusal(dir: string, findings: readonly EvalSuiteFinding[]): UsageError {
  if (findings.length === 0) {
    return new UsageError(
      `${dir}: evals cannot be pushed: the folder holds no case\n\n` +
        "A case is a directory holding prompt.md or case.yaml, at the folder's root or beneath it.",
    );
  }
  return new UsageError(
    [
      `${dir}: evals cannot be pushed: no case in the folder loads, ${count(findings.length, "problem")} found:`,
      ...findings.map((finding) => `  - ${finding.message}`),
    ].join("\n"),
  );
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

/** An agent as `--agent` names it: by id, or by organization and slug. */
export type AgentRef = { readonly id: string } | { readonly org: string; readonly slug: string };

/**
 * The agent `input` names (an id, `org/slug`, or a slug in `org`). A slug
 * needs an organization, so on a server that holds several and with none
 * set, the command says how to set one (`setItWith`, its own lines).
 */
export async function agentReference(client: Stigmer, input: string, org: string, setItWith: readonly string[]): Promise<AgentRef> {
  const trimmed = input.trim();
  if (trimmed === "") {
    throw new UsageError("--agent names the agent whose evals these are, as in --agent variance-reporter");
  }
  const parsed = parseReference(trimmed, org, idPrefixOf(ApiResourceKind.agent));
  if (parsed.kind === "id") return { id: parsed.id };
  await requireOrganization(client, parsed.org, setItWith);
  return { org: parsed.org, slug: parsed.slug };
}

/** The current version of an agent's evals as a push meets it: the cases it lists (at most 200), how many it holds, and its digest. */
export interface EvalHead {
  readonly caseNames: readonly string[];
  readonly caseCount: number;
  readonly digest: string;
}

/** The ErrorInfo reason of the NotFound answering an agent with no evals yet; any other NotFound is an agent not there. */
const REASON_AGENT_HAS_NO_EVALS = "AGENT_HAS_NO_EVALS";

/** The ErrorInfo reason of a push refused because the evals moved on from the version it was prepared against. */
const REASON_EVALS_CHANGED = "EVALS_CHANGED";

/** The current version of the agent's evals, or undefined when it has none yet; an agent not there throws. */
export async function readEvalHead(client: Stigmer, agent: AgentRef): Promise<EvalHead | undefined> {
  try {
    const head = await client.eval.getByAgent({ agent });
    return {
      caseNames: (head.status?.cases ?? []).map((c) => c.caseName),
      caseCount: head.status?.caseCount ?? 0,
      digest: head.status?.digest ?? "",
    };
  } catch (error) {
    if (getErrorReason(error)?.reason === REASON_AGENT_HAS_NO_EVALS) return undefined;
    throw error;
  }
}

/** What a push changes in the agent's cases. */
export interface EvalPushChange {
  /** False for the agent's first push, which changes nothing it holds. */
  readonly exists: boolean;
  readonly held: number;
  readonly holds: number;
  readonly removed: readonly string[];
  /** Cases removed past the 200 the evals list, at least this many. */
  readonly removedUnlisted: number;
  readonly added: readonly string[];
}

/** The change a push of `prepared` makes to `head` (a first push when there is none). */
export function evalPushChange(head: EvalHead | undefined, prepared: PreparedEvalPush): EvalPushChange {
  const names = prepared.suite.cases.map((c) => c.name);
  if (head === undefined) {
    return { exists: false, held: 0, holds: names.length, removed: [], removedUnlisted: 0, added: names };
  }
  const listed = new Set(head.caseNames);
  const next = new Set(names);
  const complete = head.caseNames.length >= head.caseCount;
  const notListed = names.filter((name) => !listed.has(name));
  const unseen = head.caseCount - head.caseNames.length;
  return {
    exists: true,
    held: head.caseCount,
    holds: names.length,
    removed: head.caseNames.filter((name) => !next.has(name)),
    // A case past the list the folder does not name may be one the folder adds; only a count short of it is sure.
    removedUnlisted: complete ? 0 : Math.max(0, unseen - notListed.length),
    added: complete ? notListed : [],
  };
}

/** Whether the push removes a case the evals hold. */
export function removesCases(change: EvalPushChange): boolean {
  return change.removed.length > 0 || change.removedUnlisted > 0;
}

/**
 * The change in one line: "reviewer's evals hold 3 cases; this push holds
 * 1: removes a, b; adds c". The removed names are the server's, written by
 * whoever pushed last, and the agent is as the person typed it, so every
 * name is printed as a cell, its control characters gone.
 */
export function describeChange(agent: string, change: EvalPushChange): string {
  const whose = printableCell(agent);
  if (!change.exists) return `${whose} has no evals yet: this push makes them with ${count(change.holds, "case")}`;
  const parts: string[] = [];
  if (removesCases(change)) {
    const unlisted = change.removedUnlisted === 0 ? [] : [`at least ${count(change.removedUnlisted, "case")} past the first 200 listed`];
    parts.push(`removes ${[...change.removed.map(printableCell), ...unlisted].join(", ")}`);
  }
  if (change.added.length > 0) parts.push(`adds ${change.added.map(printableCell).join(", ")}`);
  const what = parts.length === 0 ? "no case added or removed" : parts.join("; ");
  return `${whose}'s evals hold ${count(change.held, "case")}; this push holds ${change.holds}: ${what}`;
}

/** How to keep what the push would replace: download the current version into a new folder. */
function keepByDownloading(agent: string): string {
  return `download the agent's evals into a new folder (\`stigmer download eval --agent ${printableCell(agent)} --output-dir <folder>\`)`;
}

/** The refusal of a push that removes cases without --force: what it removes, and the flag. */
export function removalRefusal(agent: string, change: EvalPushChange): UsageError {
  return new UsageError(
    `${describeChange(agent, change)}\n\n` +
      "A push replaces the agent's cases with the folder's, so the cases above would be removed. " +
      `To keep them, ${keepByDownloading(agent)}, copy the folder's cases into it, and push that folder; ` +
      "or push again with --force to remove them.",
  );
}

/**
 * The server's refusal of a push prepared against a version that is no
 * longer current (someone pushed, or added a case, after this push read
 * the evals), in what to do: its sentence names the current version.
 */
export function staleRefusal(agent: string, error: unknown): CliExitError {
  const said = classify(error)?.message.replace(/^Precondition failed: /, "") ?? "";
  return new CliExitError(
    `${printableCell(agent)}'s evals changed after this push read them${said === "" ? "" : `: ${said}`}\n\n` +
      "A push replaces every case, so it would drop what changed. " +
      `To keep it, ${keepByDownloading(agent)}, copy the folder's changes into it, and push that folder; ` +
      "or push again with --force to replace the current version.",
    ExitCode.Usage,
    undefined,
    { cause: error },
  );
}

/** What a push of the folder would store, as `push eval --dry-run` prints it; `change` is what it would change, or why that is unknown. */
export function describeEvalPush(prepared: PreparedEvalPush, agent: string, change: EvalPushChange | { readonly unknown: string }): CommandResult {
  const { suite, stats } = prepared;
  const result = CommandResult.success(`Dry run: ${printableCell(agent)}'s evals would hold ${count(suite.cases.length, "case")}`);
  const about = result.addSection("Evals");
  about.field("Agent", printableCell(agent));
  if ("unknown" in change) {
    about.field("Change", `not shown: ${change.unknown}`);
  } else {
    about.field("Change", describeChange(agent, change));
    if (removesCases(change)) about.field("Removal", "needs --force: the push is refused without it");
  }
  about.field("Digest", prepared.digest);
  about.field("Files", `${stats.filesIncluded} read, ${stats.filesIgnored} left out`);
  about.field("Size", formatBytes(prepared.archive.length));
  const cases = result.addSection("Cases");
  for (const evalCase of suite.cases) {
    const tags = evalCase.tags.length === 0 ? "" : ` [${evalCase.tags.join(", ")}]`;
    const unsupported = evalCase.unsupported === undefined ? "" : ` (not run yet: ${evalCase.unsupported})`;
    cases.item(`${evalCase.name} (${evalCase.dir})${tags}${unsupported}`);
  }
  result.addSection("Mocks").field("MCP servers", suite.servers.length === 0 ? "none" : suite.servers.join(", "));
  if (suite.findings.length > 0) {
    const section = result.addSection("Findings");
    for (const finding of suite.findings) section.item(finding.message);
  }
  result.hint("Run without --dry-run to push it.");
  return result.withData({
    agent,
    digest: prepared.digest,
    ...("unknown" in change ? { changeUnknown: change.unknown } : { change }),
    cases: suite.cases.map((c) => ({ name: c.name, path: c.dir, tags: c.tags, ...(c.unsupported !== undefined && { unsupported: c.unsupported }) })),
    findings: suite.findings,
    mockServers: suite.servers,
  });
}

export interface PushEvalOptions {
  readonly agent: AgentRef;
  /** The digest of the version the push was prepared against; empty when the agent had no evals. */
  readonly replaces: string;
  /** Push over whatever version is current. */
  readonly force: boolean;
  /** The tag to move to this version; absent moves none. */
  readonly tag?: string;
  readonly message: string;
}

/** The push request a prepared folder becomes: only what the user gave is set. */
export function evalPushRequest(prepared: PreparedEvalPush, options: PushEvalOptions) {
  return create(PushEvalRequestSchema, {
    agent: options.agent,
    artifact: prepared.archive,
    message: options.message,
    replaces: options.replaces,
    force: options.force,
    ...(options.tag !== undefined && { tag: options.tag }),
  });
}

/**
 * Push a prepared folder through the SDK's routed eval client. A refusal
 * because the evals moved past `replaces` reads as what to do
 * ({@link staleRefusal}); `agent` is the agent as the person typed it.
 */
export async function pushEval(client: Stigmer, prepared: PreparedEvalPush, options: PushEvalOptions, agent: string): Promise<Eval> {
  try {
    return await client.eval.push(evalPushRequest(prepared, options));
  } catch (error) {
    if (getErrorReason(error)?.reason === REASON_EVALS_CHANGED) throw staleRefusal(agent, error);
    throw error;
  }
}

/** The pushed evals: which version they are now at, what that version holds, and what the push changed. */
export function renderEvalPush(pushed: Eval, prepared: PreparedEvalPush, change: EvalPushChange, agent: string): CommandResult {
  const status = pushed.status;
  const findings = status?.findings ?? [];
  const headline = `Pushed ${printableCell(agent)}'s evals (${count(status?.caseCount ?? 0, "case")})`;
  const result =
    findings.length === 0
      ? CommandResult.success(headline)
      : CommandResult.warning(`${headline} with ${count(findings.length, "case finding")}`);
  const about = result.addSection("Evals");
  about.field("ID", pushed.metadata?.id ?? "");
  about.field("Agent", printableCell(agent));
  about.field("Digest", shortHash(status?.digest ?? ""));
  if (pushed.spec?.tag) about.field("Tag", pushed.spec.tag);
  if (pushed.metadata?.version?.message) about.field("Message", pushed.metadata.version.message);
  about.field("Size", formatBytes(prepared.archive.length));
  about.field("Change", describeChange(agent, change));
  if (findings.length > 0) {
    const section = result.addSection("Findings");
    for (const finding of findings) section.item(finding.message);
  }
  return result.withData({ eval: toJson(EvalSchema, pushed), change });
}

export interface DownloadEvalOutcome {
  /** The agent as the person named it. */
  readonly agent: string;
  readonly digest: string;
  readonly tag: string;
  readonly dir: string;
  readonly files: number;
  readonly bytes: number;
}

/** Where `download eval` writes when no directory is named: the folder a push reads back. */
export const DEFAULT_EVALS_DIR = "evals";

/**
 * Download one version of the agent's evals into `outputDir`, or
 * `./evals` when none is given: resolve the version (a tag, a digest, or
 * "" for the current one), fetch that digest's archive (checked against
 * it), and unzip it.
 */
export async function downloadEval(
  client: Stigmer,
  agent: AgentRef,
  agentLabel: string,
  version: string,
  outputDir: string | undefined,
): Promise<DownloadEvalOutcome> {
  const resolved = await client.eval.getByAgent({ agent, version });
  const digest = resolved.status?.digest ?? "";
  const target = outputDir ?? join(".", DEFAULT_EVALS_DIR);
  ensureEmptyDirectory(target);
  const downloaded = await downloadEvalArchive(client.eval, { agent, version: digest }, client.fetch);
  const files = extractArchive(downloaded.bytes, target);
  return { agent: agentLabel, digest: downloaded.digest, tag: resolved.spec?.tag ?? "", dir: target, files, bytes: downloaded.bytes.length };
}

/** A directory the download may write: absent (made here) or empty. */
export function ensureEmptyDirectory(dir: string): void {
  let stats;
  try {
    stats = statSync(dir);
  } catch {
    mkdirSync(dir, { recursive: true });
    return;
  }
  if (!stats.isDirectory()) {
    throw new UsageError(`${dir} exists and is not a directory: name a new or empty directory with --output-dir`);
  }
  if (readdirSync(dir).length > 0) {
    throw new UsageError(`${dir} is not empty: name a new or empty directory with --output-dir, so no file of yours is overwritten`);
  }
}

/**
 * Write every file of `archive` under `dir`, refusing the whole archive
 * before writing anything when an entry is absolute or would land outside
 * `dir`. Returns the number of files written.
 */
export function extractArchive(archive: Uint8Array, dir: string): number {
  const entries = unzipSync(archive);
  const root = resolve(dir);
  const planned: Array<[string, Uint8Array]> = [];
  for (const [name, bytes] of Object.entries(entries)) {
    if (name.endsWith("/")) continue;
    if (isAbsolute(name) || /^[A-Za-z]:/.test(name) || name.startsWith("\\")) {
      throw new UsageError(`the eval archive holds an absolute path '${name}'; nothing was written`);
    }
    const target = resolve(root, name);
    // An entry that resolves to the directory itself (`x/..`) names no
    // file in it, and one outside it would escape.
    if (!target.startsWith(root + sep)) {
      throw new UsageError(`the eval archive holds '${name}', which would land outside ${dir}; nothing was written`);
    }
    planned.push([target, bytes]);
  }
  for (const [target, bytes] of planned) {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
  return planned.length;
}

/** The downloaded folder, as `download eval` prints it. */
export function renderEvalDownload(outcome: DownloadEvalOutcome): CommandResult {
  const result = CommandResult.success(`Downloaded ${printableCell(outcome.agent)}'s evals into ${outcome.dir}`);
  const about = result.addSection("Evals");
  about.field("Digest", outcome.digest);
  if (outcome.tag !== "") about.field("Tag", outcome.tag);
  about.field("Files", String(outcome.files));
  about.field("Size", formatBytes(outcome.bytes));
  return result.withData(outcome);
}
