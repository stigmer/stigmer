/**
 * Eval domain constants — every wire-visible string and pinned value in
 * one place: the CLI, the SDK and the console show these verbatim. The
 * archive budgets are the platform's (src/archive/limits.ts).
 */

/** Storage key prefix for eval archives: "evals/<digest>.zip". */
export const EVAL_ARTIFACT_KEY_PREFIX = "evals/";

/** The noun in every sentence the shared steps write about an eval. */
export const EVAL_NOUN = "eval";

/** PermissionDenied copy for every act that changes an agent's evals. */
export const EVAL_PUSH_DENIED = "unauthorized to change the agent's evals: editing the agent is required";

/** PermissionDenied copy for every read of an agent's evals. */
export const EVAL_VIEW_DENIED = "unauthorized to view the agent's evals: viewing the agent in its own organization is required";

/** InvalidArgument copy for an act that names no agent. */
export const EVAL_AGENT_REFERENCE_REQUIRED = "agent is required: name it by id, or by org and slug";

/**
 * The ErrorInfo reason of the NotFound answering an agent with no evals
 * yet, beside agentHasNoEvalsMessage: a NotFound without it is an agent
 * that is not there. Every read by the agent and removeCase answer it.
 * Wire contract, documented on getByAgent and removeCase; metadata
 * `agent`, the agent's id.
 */
export const AGENT_HAS_NO_EVALS = "AGENT_HAS_NO_EVALS";

/**
 * The ErrorInfo reason of the FailedPrecondition refusing a push prepared
 * against another version than the current one, beside
 * evalReplacesStaleMessage. Wire contract, documented on push; metadata
 * `current`, the current digest ("" when the agent has no evals).
 */
export const EVALS_CHANGED = "EVALS_CHANGED";

/** NotFound copy (after "eval not found: ") for an agent that has no evals yet. */
export function agentHasNoEvalsMessage(agent: string): string {
  return `agent '${agent}' has no evals yet; push a folder with stigmer push eval <dir> --agent ${agent}`;
}

/** FailedPrecondition copy for a push prepared against another version than the current one. */
export function evalReplacesStaleMessage(replaces: string, current: string): string {
  const from = replaces === "" ? "no evals" : `version ${replaces}`;
  const now = current === "" ? "the agent has no evals" : `the agent's evals are at version ${current}`;
  return `this push was prepared against ${from}, but ${now}: someone changed them since; download the current version and push again, or push with force to replace it`;
}

/** FailedPrecondition copy when the upload or download lane was not configured. */
export const EVAL_TRANSFER_LANE_NOT_CONFIGURED =
  "eval artifact transfer lane is not configured on this server";

/** The most mock servers a stored eval lists, as it lists at most this many cases. */
export const EVAL_MAX_LISTED_MOCK_SERVERS = 200;

/** The largest case archive buildCaseFromRun answers inline: room under the transport's 10 MB message. */
export const MAX_CASE_ARCHIVE_BYTES = 8 * 1024 * 1024;

/**
 * The most bytes of the conversation's files a case keeps: the inline
 * answer's own budget, so a case added to an eval holds what a downloaded
 * one would (files compress, and the rest of a case is text).
 */
export const MAX_CASE_INPUT_BYTES = MAX_CASE_ARCHIVE_BYTES;

/** PermissionDenied copy when the caller may not view the run a case is built from. */
export const EVAL_CASE_RUN_DENIED = "unauthorized to build an eval case from run: viewing the run is required";

/** FailedPrecondition copy for a run that has not ended: its events are not the conversation yet. */
export function evalCaseRunNotEndedMessage(runId: string): string {
  return `run ${runId} has not ended; a case is built from a finished turn`;
}

/** InvalidArgument copy for a case name the suite's root keeps for itself. */
export function evalCaseReservedNameMessage(name: string): string {
  return `case_name '${name}' is a name an eval's root keeps for its mocks and run output; name the case otherwise`;
}

/** ResourceExhausted copy for a case too large to answer inline. */
export function evalCaseTooLargeMessage(sizeBytes: number, limitBytes: number): string {
  return `the case is ${sizeBytes} bytes zipped, more than ${limitBytes} can travel inline; add it to an eval with addCaseFromRun, which writes it on the server`;
}

/** FailedPrecondition copy for a run whose conversation is in another organization than its agent. */
export const EVAL_CASE_OTHER_ORGANIZATION =
  "this conversation is in another organization than the agent; its case can be downloaded, not added to the agent's evals";

/** FailedPrecondition copy for a run whose conversation ran no agent. */
export const EVAL_CASE_NO_AGENT =
  "this conversation has no agent to keep its case; its case can be downloaded instead";

/** AlreadyExists copy for a case name the agent's evals already hold. */
export function evalCaseExistsMessage(name: string): string {
  return `the agent's evals already hold a case named '${name}'; name this one otherwise`;
}

/** NotFound copy (after "eval case not found: ") for a case the agent's evals do not hold. */
export function evalCaseMissingMessage(name: string): string {
  return `the agent's evals hold no case named '${name}'`;
}

/** The new version's message when a removal names none. */
export function evalCaseRemovedMessage(name: string): string {
  return `remove case ${name}`;
}

/** The display name every agent's evals carry. */
export const EVAL_DISPLAY_NAME = "Evals";

/** The new version's message when the request names none. */
export function evalCaseVersionMessage(name: string, runId: string): string {
  return `case ${name} from run ${runId}`;
}

/** The new version's message when a written case's request names none. */
export function evalCaseWrittenMessage(name: string): string {
  return `case ${name} written`;
}

/** InvalidArgument copy for a written case whose prompt or PASS line holds nothing but spaces. */
export function evalCaseBlankFieldMessage(field: "prompt" | "pass_when"): string {
  return field === "prompt"
    ? "prompt holds only spaces; write what someone asks"
    : "pass_when holds only spaces; write what a good answer does";
}

/** InvalidArgument copy for a skill not named as `<plugin>:<skill>` on one line. */
export function evalCaseSkillMessage(raw: string): string {
  return `skill '${raw}' names no skill: write <plugin>:<skill> on one line, as in thermos:review`;
}

/** The one PermissionDenied every caller of the runner's eval-case door gets but the run's runner. */
export const RUN_EVAL_CASE_NOT_THE_RUNS_RUNNER = "only the runner acting for this run may fetch its eval case";

/** FailedPrecondition copy for a finished run asking for its eval case. */
export function runEvalCaseFinishedMessage(runId: string): string {
  return `run '${runId}' is finished; it fetches no eval case`;
}

/** FailedPrecondition copy for a run whose spec names no Eval's case: none at all, or a plugin's. */
export function runEvalCaseNoneMessage(runId: string, pluginCase: boolean): string {
  return pluginCase
    ? `run '${runId}' tries a plugin's eval case; it is fetched from the plugin's archive`
    : `run '${runId}' tries no eval case`;
}

/** The most cases listCasesBySession answers for one conversation, newest first. */
export const EVAL_CASES_BY_SESSION_MAX = 100;

/** The eval runs of one agent listCasesBySession reads, newest first, to find a case's newest eval run. */
export const EVAL_CASES_BY_SESSION_EVAL_RUNS = 50;
