// Eval fixtures for the conformance suite: every agent keeps one set of
// evals, an evals/ folder in Claude Code's plugin-eval format pushed whole
// through the agent, its cases at the archive's root. The working agent's
// own suite (fixtures/working-agent/evals) is the representative folder; a
// one-case folder is the cheap version the role cells push; a folder of
// authored cases is what an eval run on an agent runs. One deterministic
// zipper (skills.ts) turns a file map into the archive, so the same map is
// the same digest. `pushAgentEvals` pushes a folder through the agent,
// prepared against the version it names; `agentRefOfAgent` and
// `agentEvalsAt` are the references the acts take. A case the server builds
// from a run reads back as text by its paths, and the server's sentences
// about an agent's evals and their cases are copied here.
// Domain: conformance support (agentic / eval).
import { createHash } from "node:crypto";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { Eval } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { evalCaseFiles, type EvalCaseFixture } from "./eval-runs";
import type { ConformanceClients } from "../harness/clients";
import { zipFiles } from "./skills";
import { WORKING_AGENT_FIXTURE_DIR } from "./working-agent";

/** The working agent's evals/ folder as a file map, its paths relative to the folder. */
export function workingAgentEvalFiles(): Record<string, Uint8Array> {
  const root = join(WORKING_AGENT_FIXTURE_DIR, "evals");
  const files: Record<string, Uint8Array> = {};
  const walk = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(join(dir, entry.name), path);
      else if (entry.isFile()) files[path] = new Uint8Array(readFileSync(join(dir, entry.name)));
    }
  };
  walk(root, "");
  return files;
}

/** The cases the working agent's folder holds, by name, in directory order. */
export const WORKING_AGENT_EVAL_CASES = [
  "code-review-no-edit",
  "config-fix",
  "data-summary",
  "diagnose-sync-log",
  "fix-bug-with-test",
  "follows-repo-instructions",
  "multi-part-change",
  "refine-over-turns",
  "repo-question",
  "support-policy",
  "tool-lookup",
] as const;

/** A file map as the archive `EvalCommandController.push` takes. */
export function evalArchive(files: Record<string, Uint8Array | string>): Uint8Array {
  return zipFiles(files);
}

const JUDGE = "---\ntype: llm\n---\n\nPASS if the reply answers the question.\n";

/** A folder holding one case that loads, its prompt `prompt`. */
export function oneCaseEvalArchive(prompt: string): Uint8Array {
  return evalArchive({ "answers/prompt.md": prompt, "answers/graders/judge.md": JUDGE });
}

/** A folder holding `cases` at its root, as an author writes them, and `files` beside them (its mocks/ among them). */
export function evalFolderArchive(cases: readonly EvalCaseFixture[], files: Readonly<Record<string, string>> = {}): Uint8Array {
  const folder: Record<string, string> = {};
  for (const evalCase of cases) {
    for (const [path, content] of evalCaseFiles(evalCase, "")) folder[path] = content;
  }
  return evalArchive({ ...folder, ...files });
}

/** Lowercase hex SHA-256 of an archive: the version digest the server records. */
export function digestOf(archive: Uint8Array): string {
  return createHash("sha256").update(archive).digest("hex");
}

/** A case archive `EvalQueryController.buildCaseFromRun` answers, as text by its paths. */
export function caseArchiveText(archive: Uint8Array): Record<string, string> {
  return Object.fromEntries(Object.entries(unzipSync(archive)).map(([path, bytes]) => [path, strFromU8(bytes)]));
}

/** The reference an eval act names an agent by: its id, in its organization. */
export function agentRefOfAgent(agent: Agent) {
  return { kind: ApiResourceKind.agent, org: agent.metadata!.org, id: agent.metadata!.id };
}

/** The agent's evals at a version: a tag, a digest, or empty for the current one. */
export function agentEvalsAt(agent: Agent, version = "") {
  return { agent: agentRefOfAgent(agent), version };
}

/** How a push is prepared: the digest it replaces (empty: the agent has none yet), or forced. */
export interface AgentEvalsPushOptions {
  readonly replaces?: string;
  readonly force?: boolean;
  readonly tag?: string;
  readonly message?: string;
}

/**
 * Pushes `archive` as the agent's evals' next version, by `as`. Nothing to
 * clean: the agent's delete removes its evals.
 */
export function pushAgentEvals(
  as: ConformanceClients,
  agent: Agent,
  archive: Uint8Array,
  opts: AgentEvalsPushOptions = {},
): Promise<Eval> {
  return as.evalCommand.push({ agent: agentRefOfAgent(agent), artifact: archive, ...opts });
}

/** The PERMISSION_DENIED sentence for a change by a caller who may not edit the agent. */
export const EVAL_PUSH_DENIED = "unauthorized to change the agent's evals: editing the agent is required";

/** The PERMISSION_DENIED sentence for a read by a caller who may not view the agent's evals. */
export const EVAL_VIEW_DENIED =
  "unauthorized to view the agent's evals: viewing the agent in its own organization is required";

/** The NOT_FOUND sentence for a read of an agent that has no evals yet. */
export function agentHasNoEvalsMessage(agent: string): string {
  return `agent '${agent}' has no evals yet; push a folder with stigmer push eval <dir> --agent ${agent}`;
}

/** The FAILED_PRECONDITION sentence for a push prepared against another version than the current one. */
export function evalReplacesStaleMessage(replaces: string, current: string): string {
  const from = replaces === "" ? "no evals" : `version ${replaces}`;
  const now = current === "" ? "the agent has no evals" : `the agent's evals are at version ${current}`;
  return `this push was prepared against ${from}, but ${now}: someone changed them since; download the current version and push again, or push with force to replace it`;
}

/** The ALREADY_EXISTS sentence for a case name the agent's evals already hold. */
export function evalCaseExistsMessage(name: string): string {
  return `the agent's evals already hold a case named '${name}'; name this one otherwise`;
}

/** The NOT_FOUND sentence for removing a case the agent's evals do not hold. */
export function evalCaseMissingMessage(name: string): string {
  return `the agent's evals hold no case named '${name}'`;
}

/** The new version's message when a written case names none. */
export function evalCaseWrittenMessage(name: string): string {
  return `case ${name} written`;
}

/** The new version's message when a removal names none. */
export function evalCaseRemovedMessage(name: string): string {
  return `remove case ${name}`;
}

/** The FAILED_PRECONDITION sentence for a case from a conversation in another organization than its agent's. */
export const EVAL_CASE_OTHER_ORGANIZATION =
  "this conversation is in another organization than the agent; its case can be downloaded, not added to the agent's evals";

/** The FAILED_PRECONDITION sentence for a case from a conversation that ran no agent. */
export const EVAL_CASE_NO_AGENT = "this conversation has no agent to keep its case; its case can be downloaded instead";

/** The new version's message when an add names none. */
export function evalCaseVersionMessage(name: string, runId: string): string {
  return `case ${name} from run ${runId}`;
}
