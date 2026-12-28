/**
 * Pure reads and writes behind the Evals tab of an agent and of a plugin:
 * the Run evals form's settings and the create input they become
 * (unnamed: the server names an eval run by its id, so a person tells eval
 * runs apart by their label: the plugin or the agent version, and when it
 * started), an eval run's results as one section per plugin whose cases
 * ran, each one row per case with one cell per target (with and without
 * the compared plugin, the difference, pass^k, each try), and two eval
 * runs compared plugin by plugin and case by case. Kept apart from the
 * components so the rules are unit-testable without React.
 *
 * The form starts as the CLI does with no `--model` and no `--runs`: no
 * targets and 0 tries, so each case's own `model` and `runs` apply (else
 * the platform's default model and three tries), and on an agent, the
 * agent as it runs (its own engine and model). Its limits are the API's
 * (one to six targets once the person picks models, 0 or 1 to 50 tries, a
 * cost limit above 0 and at most 1000 dollars, 1 to 8 tries at once); the
 * server checks them again. On an agent the form also picks the plugin
 * compared (none by default), whose cases run (the compared plugin's when
 * one is picked, else every plugin the agent attaches, sent as none, which
 * the server reads against the agent version it stamps), the case filters
 * and the tools every try may use; the allowed tools are checked against
 * the API's own pattern, so a name the server would refuse is named before
 * the request.
 *
 * No server writes a try's `running` state, so a try not finished reads by
 * the eval run's phase: "waiting" while it starts, "waiting or running"
 * while it runs, "not run" once it stopped. A graded try reads "passed",
 * or "failed" with why: the server's reading of its first failing check
 * (`EvalRunTry.failure`, "criteria: no report file"), else the mock that
 * stopped it ("aborted by <server>.<tool>: <reason>"), else its run's
 * error ("scaffold failed: …"), its score first when it is neither 0 nor
 * 1. The AI judge's vote tally the server writes between the grader's name
 * and its reason ("criteria: 0 of 3 votes passed: …") is lifted out for
 * display; the grader's name is kept, so two graders stay apart, except
 * `criteria`, the one rubric a test made from an answer writes, whose name
 * tells its reader nothing ({@link failureReasonOf}); the wire keeps both. A
 * case on a target says where it is in one line beside its score
 * (`EvalCaseCell.line`), in the words the panel that ran it uses, every
 * try counted as it counts them: "Failed on 3 of 3 tries" (the tries that
 * did not pass, a try not graded among them, of all its tries) with the
 * first try's reason;
 * "Running" or "Not run yet" while no try has finished, never failed;
 * "Not run" when the eval run ended before one did; nothing once it
 * passed. A case lists its plugin's MCP servers as its tries saw them: mocked
 * with their tools, or not started. A comparison is "changed" when a
 * case's score or difference reads differently to two decimals, as its
 * cells show them, or the case ran on one side only; it marks a plugin
 * whose digest differs between the two eval runs, because its cases then
 * changed with it. A phase, reason or try state a newer server added reads
 * in words, never as a bare number. Pinned by `__tests__/eval-view.test.ts`
 * and `__tests__/eval-view.agent.test.ts`.
 */
import { ALLOW_TOOL_PATTERN } from "@stigmer/client";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import {
  EvalRunAblation,
  type EvalRunTarget,
} from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/spec_pb";
import {
  EvalRunPartialReason,
  EvalRunPhase,
  EvalRunTryState,
  type EvalRunArm,
  type EvalRunCase,
  type EvalRunPlugin,
  type EvalRunTry,
} from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import type { ApiResourceAudit } from "@stigmer/apis/ai/stigmer/commons/apiresource/status_pb";
import type { ResourceRef } from "@stigmer/client";
import {
  evalRunTargetLabel,
  type EvalRunInput,
  type EvalRunTargetInput,
} from "@stigmer/client";
import { toProtoHarness, type HarnessOption } from "@stigmer/react-core";
import { HARNESS_META, isNamedHarness } from "@stigmer/react-core/internal";
import { formatDateTime } from "../internal/format-date.js";

/** The most targets an eval run runs on. */
export const MAX_EVAL_TARGETS = 6;
/** The most tries per case, arm and target. */
export const MAX_EVAL_RUNS = 50;
/** The most tries running at once. */
export const MAX_EVAL_CONCURRENCY = 8;
/** The highest cost limit an eval run accepts, in US dollars. */
export const MAX_EVAL_COST_USD = 1000;

/** One harness and model in the Run evals form; an empty model is the harness's default. */
export interface EvalFormTarget {
  readonly harness: HarnessOption;
  readonly modelName: string;
}

/** The settings the Run evals form shares on an agent and on a plugin: which models, how many tries, the cost limit and tries at once. */
export interface EvalRunSettings {
  /**
   * Send no targets; `targets` is kept for when this is off. On a plugin
   * each case then runs on its own `model`; on an agent, the agent runs as
   * it runs (its own harness and model).
   */
  readonly caseModels: boolean;
  readonly targets: readonly EvalFormTarget[];
  /** Tries per case, arm and target; 0 is each case's own `runs`. */
  readonly runs: number;
  readonly maxCostUsd: number;
  readonly concurrency: number;
}

/** The Run evals form's settings. */
export interface EvalFormSettings extends EvalRunSettings {
  /**
   * Also run every case without the plugin compared (on a plugin, the
   * plugin itself), for the difference it makes.
   */
  readonly compare: boolean;
  /** On an agent: the id of the plugin each case runs with and without; empty compares none. */
  readonly comparedPluginId: string;
  /** On an agent: the slugs of the plugins whose cases run. */
  readonly caseSources: readonly string[];
  /**
   * On an agent: whether this agent's own cases (its evals) run beside the
   * plugins'. On by default; it counts only where the agent has evals.
   */
  readonly agentEvals: boolean;
  /** Runs only the cases whose name matches this glob, as in "review-*"; empty runs every case. */
  readonly caseGlob: string;
  /** Runs only the cases carrying one of these tags; empty runs every case. */
  readonly caseTags: readonly string[];
  /** Tools every try may use beyond each case's own list, in Claude Code's names. */
  readonly allowTools: readonly string[];
}

/**
 * The form's starting settings: each case's own model and runs (one Stigmer
 * target on its default model ready for when the person picks models),
 * compared, $5, one at a time, every case, no extra tools. On an agent,
 * {@link evalFormForAgent} adds whose cases run.
 */
export const DEFAULT_EVAL_FORM: EvalFormSettings = {
  caseModels: true,
  targets: [{ harness: "stigmer", modelName: "" }],
  runs: 0,
  compare: true,
  maxCostUsd: 5,
  concurrency: 1,
  comparedPluginId: "",
  caseSources: [],
  agentEvals: true,
  caseGlob: "",
  caseTags: [],
  allowTools: [],
};

/** The form's starting settings on an agent whose cases come from `caseSources` (plugin slugs): no plugin compared. */
export function evalFormForAgent(caseSources: readonly string[]): EvalFormSettings {
  return { ...DEFAULT_EVAL_FORM, caseSources };
}

/** The most tags a case filter names. */
export const MAX_CASE_TAGS = 32;

/** What {@link evalFormProblem} says when an eval run on an agent picks neither this agent's cases nor a plugin. */
export const PICK_A_CASE_SOURCE = "Pick this agent's cases or at least one plugin whose cases run.";

/**
 * Why the settings cannot start an eval run, in a sentence; `null` when
 * they can. `agentHasEvals` says whether the agent holds cases of its own,
 * which run when {@link EvalFormSettings.agentEvals} is on.
 */
export function evalFormProblem(
  settings: EvalFormSettings,
  subject: EvalSubjectKind,
  agentHasEvals = false,
): string | null {
  if (
    !settings.caseModels &&
    (settings.targets.length === 0 ||
      settings.targets.length > MAX_EVAL_TARGETS)
  ) {
    return `Pick one to ${MAX_EVAL_TARGETS} models.`;
  }
  if (settings.runs !== 0 && !isWhole(settings.runs, 1, MAX_EVAL_RUNS)) {
    return `Tries per case must be a whole number from 1 to ${MAX_EVAL_RUNS}.`;
  }
  if (
    !Number.isFinite(settings.maxCostUsd) ||
    settings.maxCostUsd <= 0 ||
    settings.maxCostUsd > MAX_EVAL_COST_USD
  ) {
    return `The cost limit must be more than $0 and at most $${MAX_EVAL_COST_USD}.`;
  }
  if (!isWhole(settings.concurrency, 1, MAX_EVAL_CONCURRENCY)) {
    return `Tries at once must be a whole number from 1 to ${MAX_EVAL_CONCURRENCY}.`;
  }
  if (subject === "agent" && settings.caseSources.length === 0 && !(settings.agentEvals && agentHasEvals)) {
    return PICK_A_CASE_SOURCE;
  }
  if (settings.caseGlob.length > 256) {
    return "The case name pattern is longer than 256 characters.";
  }
  if (settings.caseTags.length > MAX_CASE_TAGS) {
    return `Name at most ${MAX_CASE_TAGS} tags.`;
  }
  if (settings.caseTags.some((tag) => tag.length > 64)) {
    return "A tag is longer than 64 characters.";
  }
  return allowToolsProblem(settings.allowTools);
}

/** What an eval run is about. */
export type EvalSubjectKind = "agent" | "plugin";

/** The agent or plugin an eval run is started for. */
export interface EvalSubjectRef {
  readonly kind: EvalSubjectKind;
  readonly id: string;
  readonly org: string;
  /** An agent's slug, for reading what its runs need; a plugin's run leaves it out. */
  readonly slug?: string;
}

/**
 * The create input the form's settings become: unnamed, so the server
 * names it by its id; on a plugin, its current version; on an agent, its
 * current version, with the plugin compared when one is picked. Whose
 * cases run is sent as none when it is what none means: the plugins are
 * `defaultCaseSources` (the compared plugin's, else every attached one's)
 * and this agent's cases run when it has any (`agentHasEvals`), which the
 * server reads the same way against the agent version it stamps. Else each
 * plugin by its slug in the agent's organization, then this agent's cases
 * at their current version when they run.
 */
export function evalRunInputOf(
  subject: EvalSubjectRef,
  settings: EvalFormSettings,
  defaultCaseSources: readonly string[] = [],
  agentHasEvals = false,
  vaults: readonly ResourceRef[] = [],
): EvalRunInput {
  const ablation = settings.compare
    ? EvalRunAblation.with_without
    : EvalRunAblation.none;
  const shared = {
    name: "",
    org: subject.org,
    targets: evalTargetsOf(settings),
    runs: settings.runs,
    maxCostUsd: settings.maxCostUsd,
    concurrency: settings.concurrency,
    caseGlob: settings.caseGlob.trim(),
    caseTags: [...settings.caseTags],
    allowTools: [...settings.allowTools],
    ...(vaults.length > 0 ? { vaults: vaults.map((ref) => ({ org: ref.org, slug: ref.slug })) } : {}),
  };
  if (subject.kind === "plugin") {
    return { ...shared, pluginId: subject.id, ablation };
  }
  const ownCases = settings.agentEvals && agentHasEvals;
  const sameSources =
    ownCases === agentHasEvals &&
    settings.caseSources.length === defaultCaseSources.length &&
    defaultCaseSources.every((slug) => settings.caseSources.includes(slug));
  return {
    ...shared,
    agentId: subject.id,
    cases: sameSources
      ? []
      : [
          ...settings.caseSources.map((slug) => ({ plugin: { org: subject.org, slug } })),
          ...(ownCases ? [{ agentEvals: {} }] : []),
        ],
    ...(settings.comparedPluginId !== "" && {
      comparedPluginId: settings.comparedPluginId,
      ablation,
    }),
  };
}

/** Case tags a person typed, comma-separated; blank entries dropped. */
export function parseCaseTags(text: string): string[] {
  return text
    .split(",")
    .map((tag) => tag.trim())
    .filter((tag) => tag !== "");
}

/** The targets the settings send: none while `caseModels` is on, else each model picked. */
export function evalTargetsOf(
  settings: EvalRunSettings,
): EvalRunTargetInput[] {
  return settings.caseModels
    ? []
    : settings.targets.map((target) => ({
        harness: toProtoHarness(target.harness),
        ...(target.modelName !== "" && { modelName: target.modelName }),
      }));
}

/** The most tools an eval run's allowed list names. */
export const MAX_ALLOW_TOOLS = 64;

/** A tool name an eval run may allow: the API's own rule, held once in the SDK. */
export { ALLOW_TOOL_PATTERN };

/**
 * The allowed tools a person typed, one per line or comma-separated; a
 * comma inside a specifier's parentheses, as in `Bash(git log, *)`, stays
 * part of the name. Blank entries are dropped.
 */
export function parseAllowTools(text: string): string[] {
  const tools: string[] = [];
  let current = "";
  let depth = 0;
  for (const char of text) {
    if (char === "(") depth += 1;
    if (char === ")") depth = Math.max(0, depth - 1);
    if (char === "\n" || (char === "," && depth === 0)) {
      tools.push(current);
      current = "";
      if (char === "\n") depth = 0;
      continue;
    }
    current += char;
  }
  tools.push(current);
  return tools.map((tool) => tool.trim()).filter((tool) => tool !== "");
}

/** Why a list of allowed tools would be refused, in a sentence; `null` when it would not. */
export function allowToolsProblem(tools: readonly string[]): string | null {
  if (tools.length > MAX_ALLOW_TOOLS) {
    return `Name at most ${MAX_ALLOW_TOOLS} tools.`;
  }
  const bad = tools.find(
    (tool) => tool.length > 256 || !ALLOW_TOOL_PATTERN.test(tool),
  );
  return bad === undefined
    ? null
    : `'${bad}' is not a tool name: use Claude Code's names, as in Skill or Bash(npm test *), or MCP tools as mcp__<server>__<tool> or mcp__<server>__*.`;
}

/** The parts of an eval run the list's polling reads. */
export interface EvalResourceLike {
  readonly metadata?: { readonly id: string };
  readonly status?: {
    readonly phase: EvalRunPhase;
    readonly audit?: ApiResourceAudit;
  };
}

/** Whether an eval run may still change: its view keeps asking, and editors may cancel it. */
export function isEvalActive(evalResource: EvalResourceLike | null): boolean {
  const phase = evalResource?.status?.phase ?? EvalRunPhase.unspecified;
  return phase === EvalRunPhase.pending || phase === EvalRunPhase.running;
}

/** Whether an eval run is about an agent. */
export function isAboutAgent(evalRun: EvalRun): boolean {
  return evalRun.spec?.subject.case === "agentId";
}

/** The agent version an eval run ran: the status's stamp, else the spec's (a tag or empty before create stamps it); empty on a plugin. */
export function evalRunVersionOf(evalRun: EvalRun): string {
  const stamped = evalRun.status?.agentVersionHash ?? "";
  return stamped !== "" ? stamped : (evalRun.spec?.agentVersion ?? "");
}

/** A version hash as the tab shows it: its first 8 characters, or "current" when there is none. */
export function shortVersion(hash: string): string {
  return hash === "" ? "current" : hash.slice(0, 8);
}

/** The plugin an eval run about an agent compares, as its status lists it; undefined when it compares none. */
export function comparedPluginOf(evalRun: EvalRun): EvalRunPlugin | undefined {
  if (!isAboutAgent(evalRun)) return undefined;
  return (evalRun.status?.plugins ?? []).find((plugin) => plugin.compared);
}

/**
 * How an eval run is labelled where it is listed or headed, with when it
 * started (its id when it carries no start): on a plugin, by the plugin's
 * name, as "thermos · started 10/10/2026, 5:40:12 AM"; on an agent, by the
 * version it ran and the plugin it compared, as "Version 1a2b3c4d with and
 * without payroll · started …". `formatTime` defaults to the reader's
 * locale; the Evals tab passes the Quality tab's `utcMinuteOf`.
 * `nameVersion` names a stamped version, its short hash by default; the
 * tab passes the Quality tab's namer (`useVersionName`), so a version
 * reads "Version v3" or "Version applied 2026-12-09" on both tabs; a name
 * that already says "Version" (the namer's "Version 8" for a numbered
 * version) is used as it is, never "Version Version 8". A run not yet
 * stamped reads "Version current" whatever the namer.
 */
export function evalRunLabelOf(
  evalRun: EvalRun,
  pluginName = "",
  formatTime: (at: Date) => string = formatDateTime,
  nameVersion: (hash: string) => string = shortVersion,
): string {
  const createdAt = evalRun.status?.audit?.specAudit?.createdAt;
  const when =
    createdAt === undefined
      ? (evalRun.metadata?.id ?? "")
      : `started ${formatTime(timestampDate(createdAt))}`;
  if (!isAboutAgent(evalRun)) {
    return `${pluginName.trim() || "Eval run"} · ${when}`;
  }
  const compared = comparedPluginOf(evalRun);
  const hash = evalRunVersionOf(evalRun);
  const name = hash === "" ? shortVersion(hash) : nameVersion(hash);
  const version = name.startsWith("Version ") ? name : `Version ${name}`;
  const comparing =
    compared === undefined
      ? ""
      : evalRun.spec?.ablation === EvalRunAblation.none
        ? ` with ${compared.pluginSlug}`
        : ` with and without ${compared.pluginSlug}`;
  return `${version}${comparing} · ${when}`;
}

/** An eval run's phase, in words. */
export function phaseLabel(phase: EvalRunPhase): string {
  switch (phase) {
    case EvalRunPhase.pending:
      return "Starting";
    case EvalRunPhase.running:
      return "Running";
    case EvalRunPhase.completed:
      return "Completed";
    case EvalRunPhase.partial:
      return "Partial";
    case EvalRunPhase.failed:
      return "Failed";
    case EvalRunPhase.unspecified:
      return "";
    default: {
      const unknown: never = phase;
      return `unknown phase ${String(unknown)}`;
    }
  }
}

/** Why an eval run stopped early, in words; empty when it did not. */
export function partialLabel(reason: EvalRunPartialReason): string {
  switch (reason) {
    case EvalRunPartialReason.cost_ceiling:
      return "cost limit reached";
    case EvalRunPartialReason.cancelled:
      return "cancelled";
    case EvalRunPartialReason.unspecified:
      return "";
    default: {
      // A reason a newer server added: the eval run still stopped early.
      const unknown: never = reason;
      return typeof unknown === "number" ? "stopped early" : "";
    }
  }
}

/** One try, as a cell's try list shows it. */
export interface EvalTryView {
  readonly arm: "with" | "without";
  readonly index: number;
  readonly runId: string;
  /** Whether it ended: graded, or not graded with a reason. */
  readonly finished: boolean;
  /** "passed", "failed · no report file", "failed · 0.50 · tone: too curt", "failed · aborted by tracker.create_issue: …", "not graded: platform busy", "waiting or running", "waiting", "not run". */
  readonly summary: string;
}

/** Where a case is on one target, in one line: a word or two, then why. */
export interface EvalCaseLine {
  /** "Failed on 3 of 3 tries", "Running", "Running, 1 of 3 tries finished", "Not run yet", "Not run", "Not graded". */
  readonly status: string;
  /** Why, in a sentence: the first try's failure, "No try finished yet: 3 tries waiting or running.", "Waiting for a turn."; empty when there is nothing to add. */
  readonly detail: string;
}

/** One case on one target. */
export interface EvalCaseCell {
  readonly target: string;
  /** Why the case did not run on this target; empty when it ran. */
  readonly notRun: string;
  readonly withScore: number | undefined;
  readonly withoutScore: number | undefined;
  readonly delta: number | undefined;
  readonly passed: boolean;
  readonly passK: boolean;
  /** How many of its tries ended; none means its score and pass^k say nothing yet. */
  readonly finishedTries: number;
  /** Where it is, when that needs saying: failed, not finished, not run; `null` once it passed. */
  readonly line: EvalCaseLine | null;
  readonly tries: readonly EvalTryView[];
}

/** One case of an eval run. */
export interface EvalCaseRow {
  readonly name: string;
  /** Why the case was not run, naming the feature; empty when it ran. */
  readonly notRun: string;
  readonly notes: readonly string[];
  /** The plugin's MCP servers as the tries saw them, as "plugin_kit_tracker mocked: create_issue, close_issue" or "plugin_kit_wiki not started: no mock". */
  readonly mocked: readonly string[];
  /** One cell per target, in the eval run's target order. */
  readonly cells: readonly EvalCaseCell[];
}

/**
 * A list of cases with their results, as a results table reads it: one
 * plugin's block of an eval run, with the targets the eval run's spec
 * names and its phase (which says what a try not finished is).
 */
export interface EvalCaseSource {
  readonly targets: readonly EvalRunTarget[];
  readonly cases: readonly EvalRunCase[];
  readonly phase: EvalRunPhase;
}

/** One plugin's or the agent's own cases in an eval run as a case list the results table reads. */
export function evalCaseSourceOf(
  evalRun: EvalRun,
  source: Pick<EvalRunPlugin, "cases">,
): EvalCaseSource {
  return {
    targets: evalRun.spec?.targets ?? [],
    cases: source.cases,
    phase: evalRun.status?.phase ?? EvalRunPhase.unspecified,
  };
}

/** The targets a case list's table has a column for: the spec's, then any a case adds, in order. */
export function caseSourceTargetLabelsOf(
  source: EvalCaseSource,
): readonly string[] {
  const labels: string[] = [];
  const note = (label: string): void => {
    if (!labels.includes(label)) labels.push(label);
  };
  for (const target of source.targets) note(evalRunTargetLabel(target));
  for (const evalCase of source.cases) {
    for (const caseTarget of evalCase.targets)
      note(evalRunTargetLabel(caseTarget.target));
  }
  return labels;
}

/** What an agent's own cases (its evals) are called where an eval run shows them. */
export const AGENT_CASES_LABEL = "This agent's cases";

/** One plugin a try loaded, or the agent's own cases, as an eval run ran it. */
export interface EvalRunPluginSection {
  /**
   * Where the cases come from: a plugin, or the agent's own evals (whose
   * id and version fill the plugin's fields, and whose `slug` is
   * {@link AGENT_CASES_LABEL}).
   */
  readonly kind: "plugin" | "eval";
  readonly pluginId: string;
  readonly slug: string;
  /** The plugin version every try ran. */
  readonly digest: string;
  /** Whether the agent attaches it; false on an eval run about a plugin. */
  readonly attached: boolean;
  /** Whether each case ran with and without it. */
  readonly compared: boolean;
  /** Why none of the plugin's cases ran; empty when they ran. */
  readonly notRun: string;
  /** The target columns of this plugin's table. */
  readonly labels: readonly string[];
  readonly rows: readonly EvalCaseRow[];
  readonly casesPassed: number;
  readonly casesTotal: number;
  readonly score: number | undefined;
  readonly meanDelta: number | undefined;
}

/** An eval run's results, one section per plugin a try loaded in the eval run's order, then the agent's own cases. */
export function evalRunSectionsOf(
  evalRun: EvalRun,
): readonly EvalRunPluginSection[] {
  const plugins = (evalRun.status?.plugins ?? []).map((plugin): EvalRunPluginSection => {
    const source = evalCaseSourceOf(evalRun, plugin);
    return {
      kind: "plugin",
      pluginId: plugin.pluginId,
      slug: plugin.pluginSlug,
      digest: plugin.pluginDigest,
      attached: plugin.attached,
      compared: plugin.compared,
      notRun: plugin.notRunReason,
      labels: caseSourceTargetLabelsOf(source),
      rows: caseSourceRowsOf(source),
      casesPassed: plugin.aggregates?.casesPassed ?? 0,
      casesTotal: plugin.aggregates?.casesTotal ?? 0,
      score: plugin.aggregates?.overallScore,
      meanDelta: plugin.aggregates?.meanDelta,
    };
  });
  const evals = (evalRun.status?.evals ?? []).map((evalBlock): EvalRunPluginSection => {
    const source = evalCaseSourceOf(evalRun, evalBlock);
    return {
      kind: "eval",
      pluginId: evalBlock.evalId,
      slug: AGENT_CASES_LABEL,
      digest: evalBlock.evalDigest,
      attached: false,
      compared: false,
      notRun: evalBlock.notRunReason,
      labels: caseSourceTargetLabelsOf(source),
      rows: caseSourceRowsOf(source),
      casesPassed: evalBlock.aggregates?.casesPassed ?? 0,
      casesTotal: evalBlock.aggregates?.casesTotal ?? 0,
      score: evalBlock.aggregates?.overallScore,
      meanDelta: evalBlock.aggregates?.meanDelta,
    };
  });
  return [...plugins, ...evals];
}

/**
 * How far an eval run is, by case: the cases it runs (every plugin's and
 * the agent's own that ran, less the cases not run), and how many of them every
 * try ended on, on every target.
 */
export function caseProgressOf(
  sections: readonly EvalRunPluginSection[],
): { readonly finished: number; readonly listed: number } {
  let finished = 0;
  let listed = 0;
  for (const section of sections) {
    if (section.notRun !== "") continue;
    for (const row of section.rows) {
      if (row.notRun !== "") continue;
      listed += 1;
      const cells = row.cells.filter((cell) => cell.notRun === "");
      if (cells.every((cell) => cell.finishedTries === cell.tries.length)) finished += 1;
    }
  }
  return { finished, listed };
}

/** Whether each case of an eval run ran with and without a plugin. */
export function isComparing(evalRun: EvalRun): boolean {
  const spec = evalRun.spec;
  const compared =
    spec?.subject.case === "pluginId" || (spec?.comparedPluginId ?? "") !== "";
  return compared && spec?.ablation !== EvalRunAblation.none;
}

/** A case list's results, one row per case, one cell per target column. */
export function caseSourceRowsOf(
  source: EvalCaseSource,
): readonly EvalCaseRow[] {
  const labels = caseSourceTargetLabelsOf(source);
  const unfinished = unfinishedTryLabel(source.phase);
  return source.cases.map((evalCase) => ({
    name: evalCase.caseName,
    notRun: evalCase.notRunReason,
    notes: evalCase.notes,
    mocked: evalCase.mockedServers.map((server) =>
      server.notStartedReason !== ""
        ? `${server.name} ${server.notStartedReason}`
        : `${server.name} mocked: ${server.tools.join(", ")}`,
    ),
    cells:
      evalCase.notRunReason !== ""
        ? []
        : labels.flatMap((label) => {
            const result = evalCase.targets.find(
              (caseTarget) =>
                evalRunTargetLabel(caseTarget.target) === label,
            );
            if (result === undefined) return [];
            const tries = [
              ...triesOf("with", result.withPlugin, unfinished),
              ...triesOf("without", result.withoutPlugin, unfinished),
            ];
            return [
              {
                target: label,
                notRun: result.notRunReason,
                withScore: result.withPlugin?.score,
                withoutScore: result.withoutPlugin?.score,
                delta: result.delta,
                passed: result.passed,
                passK: result.passK,
                finishedTries: tries.filter((attempt) => attempt.finished).length,
                line:
                  result.notRunReason === ""
                    ? caseLineOf(result.passed, result.withPlugin, result.withoutPlugin, source.phase)
                    : null,
                tries,
              },
            ];
          }),
  }));
}

function triesOf(
  arm: "with" | "without",
  tries: EvalRunArm | undefined,
  unfinished: string,
): EvalTryView[] {
  return (tries?.tries ?? []).map((attempt) => ({
    arm,
    index: attempt.index,
    runId: attempt.runId,
    finished: isTryFinished(attempt),
    summary: trySummary(attempt, unfinished),
  }));
}

function isTryFinished(attempt: EvalRunTry): boolean {
  return (
    attempt.state === EvalRunTryState.graded ||
    attempt.state === EvalRunTryState.not_graded
  );
}

/** Whether an eval run in this phase may still finish tries. */
function isPhaseActive(phase: EvalRunPhase): boolean {
  return (
    phase === EvalRunPhase.pending ||
    phase === EvalRunPhase.running ||
    phase === EvalRunPhase.unspecified
  );
}

/**
 * Why a graded try failed, as the CLI's NOTES says it: the server's
 * reading of its first failing check, else the mock that stopped it, else,
 * for a try that scored below 1, its run's error; empty for a try that
 * passed or when none is known. Exported for Quality's case pop-up.
 */
export function tryFailureOf(attempt: EvalRunTry): string {
  if (attempt.failure !== "") return failureReasonOf(attempt.failure);
  if (attempt.aborted !== undefined) {
    const { server, tool, reason } = attempt.aborted;
    return `aborted by ${server}.${tool}: ${reason}`;
  }
  return tryPassed(attempt) ? "" : attempt.error;
}

/**
 * A graded try passed when every scored check did: a score of 1, no failure
 * named and no mock that stopped it. A run error alone does not fail it: an
 * agent that timed out is graded on what it produced, and the server counts
 * such a try as passed when it scored 1.
 */
export function tryPassed(attempt: EvalRunTry): boolean {
  return (
    attempt.failure === "" &&
    attempt.aborted === undefined &&
    attempt.score >= 1 - 1e-9
  );
}

/**
 * An AI judge's failure as the server writes it (`graders/llm.ts`,
 * `tallyVotes`): the grader's name (any text but a colon), then "<n> of
 * <m> votes passed: ", then the reason.
 */
const JUDGE_FAILURE = /^([^:]{1,64}): \d+ of \d+ votes? passed: /;

/**
 * The grader a case built from an answer always carries,
 * `graders/criteria.md`: the rubric of its PASS and FAIL lines. The
 * server's case writers name this grader `criteria` (stigmer-server
 * `domain/eval/case-files.ts`, for a case from a run and a written one);
 * the two are kept equal by hand.
 */
export const CASE_RUBRIC_GRADER = "criteria";

/**
 * A try's failure as a person reads it: an AI judge's reason with the vote
 * tally lifted out and the grader's name kept, so two judges stay apart
 * ("tone: 1 of 3 votes passed: too curt" reads "tone: too curt"); every
 * other failure as the server wrote it ("skill-fired: Skill was never
 * used"). The one name dropped is {@link CASE_RUBRIC_GRADER}'s: a test made
 * from an answer grades with that rubric, and "criteria:" before its reason
 * reads as an internal word ("criteria: 0 of 3 votes passed: no figure for
 * March" reads "no figure for March"). Any other grader on the case keeps
 * its name, so the two still read apart, and a check's name leads its
 * reason ("Posted before approval: used post_adjustment at step 3, where it
 * must not be used"); a check its author left unnamed reads the reason
 * alone, without the server's "grader-2" place-holder. The wire keeps the name and the
 * tally, and the downloaded result document carries them whole. Exported
 * for the kit's other views of a try's result.
 */
export function failureReasonOf(failure: string): string {
  const reason = failure.replace(JUDGE_FAILURE, "$1: ");
  const rubric = `${CASE_RUBRIC_GRADER}: `;
  if (reason.startsWith(rubric)) return reason.slice(rubric.length);
  // A check its author left unnamed reads the plain fact, never the server's place-holder.
  return reason.replace(UNNAMED_GRADER, "");
}

/**
 * The name the server gives a check its author left unnamed (stigmer-server
 * `domain/eval-run/score-writer.ts`, `criterionNames`: "grader-<n>"), then
 * the ": " before its reason.
 */
const UNNAMED_GRADER = /^grader-\d+: /;

/** "1 try", "3 tries". */
/** A named check's reason ("Posted before approval: …") follows a full stop; any other, a colon. */
const NAMED_REASON = /^[A-Z][^:]*: /;

/**
 * How a reason joins the count or status before it: ". Posted before
 * approval: used post_adjustment at step 3" for one led by its check's own
 * name, never a second colon; ": put it in April" for any other.
 */
export function afterCount(why: string): string {
  return NAMED_REASON.test(why) ? `. ${why}` : `: ${why}`;
}

function triesCount(count: number): string {
  return `${count} ${count === 1 ? "try" : "tries"}`;
}

/** Where a case is on one target, as {@link EvalCaseCell.line} says it. */
function caseLineOf(
  passed: boolean,
  withArm: EvalRunArm | undefined,
  withoutArm: EvalRunArm | undefined,
  phase: EvalRunPhase,
): EvalCaseLine | null {
  const withTries = withArm?.tries ?? [];
  const all = [...withTries, ...(withoutArm?.tries ?? [])];
  const finished = all.filter(isTryFinished).length;
  const active = isPhaseActive(phase);
  const reason =
    withTries
      .filter((attempt) => attempt.state === EvalRunTryState.graded)
      .map(tryFailureOf)
      .find((text) => text !== "") ?? "";
  if (finished === 0) {
    if (!active) {
      return { status: "Not run", detail: "No try finished before the eval run ended." };
    }
    if (phase !== EvalRunPhase.running) {
      return { status: "Not run yet", detail: "Waiting for a turn." };
    }
    const running = all.filter((attempt) => attempt.state === EvalRunTryState.running).length;
    return {
      status: "Running",
      detail:
        running > 0
          ? `No try finished yet: ${running} running, ${all.length - running} waiting.`
          : `No try finished yet: ${triesCount(all.length)} waiting or running.`,
    };
  }
  if (active && finished < all.length) {
    return { status: `Running, ${finished} of ${triesCount(all.length)} finished`, detail: reason };
  }
  const graded = withArm?.gradedTries ?? 0;
  if (graded === 0) return notGradedLineOf(withTries);
  if (passed) return null;
  // Every try counts, as the panel that ran the case counts them: a try not
  // graded did not pass either.
  const passedTries = withTries.filter(
    (attempt) => attempt.state === EvalRunTryState.graded && tryPassed(attempt),
  ).length;
  return {
    status: `Failed on ${withTries.length - passedTries} of ${triesCount(withTries.length)}`,
    detail: reason,
  };
}

/**
 * A case none of whose tries was graded, with why: "Not graded on all 3
 * tries" and the one reason they share, or "Not graded" and each reason
 * with its count ("the judge's answer couldn't be read (2 tries); the try
 * couldn't start (1 try)").
 */
export function notGradedLineOf(tries: readonly EvalRunTry[]): EvalCaseLine {
  const reasons = tries.map((attempt) => attempt.notGradedReason.trim().replace(/\.$/, "")).filter((text) => text !== "");
  const counted = new Map<string, number>();
  for (const reason of reasons) counted.set(reason, (counted.get(reason) ?? 0) + 1);
  if (counted.size === 0) return { status: "Not graded", detail: "" };
  const [only] = [...counted.keys()];
  if (counted.size === 1 && only !== undefined && reasons.length === tries.length) {
    return { status: tries.length > 1 ? `Not graded on all ${triesCount(tries.length)}` : "Not graded", detail: only };
  }
  return {
    status: "Not graded",
    detail: [...counted].map(([reason, count]) => `${reason} (${triesCount(count)})`).join("; "),
  };
}

/**
 * What a try not finished is, read from its eval run's phase: the server
 * marks a try only when it ends, so while the eval run runs a pending try
 * may be in flight, and once it stopped it never ran.
 */
function unfinishedTryLabel(phase: EvalRunPhase): string {
  switch (phase) {
    case EvalRunPhase.running:
      return "waiting or running";
    case EvalRunPhase.completed:
    case EvalRunPhase.partial:
    case EvalRunPhase.failed:
      return "not run";
    case EvalRunPhase.pending:
    case EvalRunPhase.unspecified:
      return "waiting";
    default: {
      // A phase a newer server added: say only what is known.
      const unknown: never = phase;
      return `not finished (phase ${String(unknown)})`;
    }
  }
}

function trySummary(attempt: EvalRunTry, unfinished: string): string {
  switch (attempt.state) {
    case EvalRunTryState.graded: {
      if (tryPassed(attempt)) {
        return attempt.error === "" ? "passed" : `passed · ${attempt.error}`;
      }
      const partial = attempt.score > 0 && attempt.score < 1 ? [formatScore(attempt.score)] : [];
      const why = tryFailureOf(attempt);
      return ["failed", ...partial, ...(why === "" ? [] : [why])].join(" · ");
    }
    case EvalRunTryState.not_graded:
      return attempt.notGradedReason === ""
        ? "not graded"
        : `not graded: ${attempt.notGradedReason}`;
    case EvalRunTryState.running:
      return "running";
    case EvalRunTryState.pending:
    case EvalRunTryState.unspecified:
      return unfinished;
    default: {
      const unknown: never = attempt.state;
      return `unknown state ${String(unknown)}`;
    }
  }
}

/** A Stigmer-harness target that names no model, as a person reads it: the platform's default. */
export const DEFAULT_MODEL_WORDS = "the platform\u2019s default model";

/** A target key's harness word (`evalRunTargetLabel`: "stigmer" or "claude") as the kit names it, `HARNESS_META`'s label. */
function harnessWordOf(harness: string): string {
  return isNamedHarness(harness) ? HARNESS_META[harness].label : harness;
}

/**
 * A target's model as a person reads it, from its key ({@link
 * evalRunTargetLabel}, "stigmer/claude-opus-4.8"): the model registry's
 * display name for the key, else the model's id. A target that names no
 * model runs its harness's default (`EvalRunTarget.model_name`): on the
 * Stigmer harness that is {@link DEFAULT_MODEL_WORDS}, on another its own
 * ("Claude Agent's default model"). With `withHarness`, a named model
 * also says its harness, as the model hub says it ("Claude Opus 4.8 on
 * Claude Agent"), so two targets on one model read apart. `displayNameOf`
 * looks a `harness/model` key up in the registry (`useModelRegistry`'s
 * `getByKey`). Display only: the key stays the downloaded result
 * document's key and the one a case's cells are matched by.
 */
export function targetModelNameOf(
  label: string,
  displayNameOf: (key: string) => string | undefined,
  withHarness = false,
): string {
  const slash = label.indexOf("/");
  const harness = slash < 0 ? "stigmer" : label.slice(0, slash);
  const model = label.slice(slash + 1);
  if (model === "default") {
    return harness === "stigmer" ? DEFAULT_MODEL_WORDS : `${harnessWordOf(harness)}\u2019s default model`;
  }
  const name = displayNameOf(label) ?? model;
  return withHarness ? `${name} on ${harnessWordOf(harness)}` : name;
}

/**
 * Every target key of one table in words, each unique: {@link
 * targetModelNameOf}'s, with each named model's harness when the keys span
 * harnesses, and the key itself for any two that would still read alike.
 */
export function targetModelNamesOf(
  labels: readonly string[],
  displayNameOf: (key: string) => string | undefined,
): ReadonlyMap<string, string> {
  const harnesses = new Set(labels.map((label) => label.slice(0, Math.max(label.indexOf("/"), 0)) || "stigmer"));
  const named = labels.map((label) => [label, targetModelNameOf(label, displayNameOf, harnesses.size > 1)] as const);
  const counts = new Map<string, number>();
  for (const [, name] of named) counts.set(name, (counts.get(name) ?? 0) + 1);
  return new Map(named.map(([label, name]) => [label, (counts.get(name) ?? 0) > 1 ? label : name]));
}

/** When an eval run started, read from its audit; `null` when it carries no start. */
function startOf(evalRun: EvalRun | null): Date | null {
  const createdAt = evalRun?.status?.audit?.specAudit?.createdAt;
  return createdAt === undefined ? null : timestampDate(createdAt);
}

/** A start to the second in UTC, for two runs started in one minute: "2026-12-09 05:38:12 UTC". */
function utcSecondOf(at: Date): string {
  return `${at.toISOString().slice(0, 19).replace("T", " ")} UTC`;
}

/**
 * Compare's two score columns' headings, "Before" and "After" with what
 * tells the two runs apart. Two runs about an agent at different versions
 * read by version ("Before (version applied 2026-12-09)"), as the tab names
 * a version through `nameVersion`; two at one version read by when each
 * started ("Before (run of 2026-12-09 05:38 UTC)"), through `formatTime`,
 * to the second in UTC when both started in one minute, and by their ids
 * when both started in one second. A run about a
 * plugin, or one with no start, reads by its version or bare.
 */
export function compareHeadingsOf(
  before: EvalRun | null,
  after: EvalRun | null,
  nameVersion: (hash: string) => string,
  formatTime: (at: Date) => string,
): { readonly before: string; readonly after: string } {
  const versionOf = (evalRun: EvalRun | null): string | null =>
    evalRun !== null && isAboutAgent(evalRun) ? evalRunVersionOf(evalRun) : null;
  const was = versionOf(before);
  const now = versionOf(after);
  const wasStart = startOf(before);
  const nowStart = startOf(after);
  if (was !== null && was === now && wasStart !== null && nowStart !== null) {
    const sameMinute = formatTime(wasStart) === formatTime(nowStart);
    if (sameMinute && utcSecondOf(wasStart) === utcSecondOf(nowStart)) {
      // Started in one second, so no time tells them apart: their ids do.
      return { before: `Before (run ${before?.metadata?.id ?? ""})`, after: `After (run ${after?.metadata?.id ?? ""})` };
    }
    const when = (at: Date): string => (sameMinute ? utcSecondOf(at) : formatTime(at));
    return { before: `Before (run of ${when(wasStart)})`, after: `After (run of ${when(nowStart)})` };
  }
  const byVersion = (label: string, hash: string | null): string =>
    hash === null ? label : `${label} (version ${hash === "" ? shortVersion(hash) : nameVersion(hash)})`;
  return { before: byVersion("Before", was), after: byVersion("After", now) };
}

/**
 * Whether a compared plugin's or the agent's own cases' version differs
 * between the two runs, in words and never as a hash: "After ran another
 * version of this agent's cases" when the two runs read it at different
 * versions; "not in Before"
 * or "not in After" when one run lacked it; empty when both read the same
 * version. Which of two versions is newer is not said: the wire orders no
 * versions, and a run may read an older one on purpose (a pinned plugin,
 * an eval run's `plugin_digest`), so the later run need not hold the newer.
 */
export function compareVersionNoteOf(section: EvalRunCompareSection): string {
  if (section.beforeDigest === null) return "not in Before";
  if (section.afterDigest === null) return "not in After";
  if (!section.digestChanged) return "";
  return `After ran another version of ${section.kind === "eval" ? "this agent's cases" : "the plugin"}`;
}

/** One side of a comparison: a case's score and difference on one target. */
export interface EvalCompareSide {
  readonly score: number | undefined;
  readonly delta: number | undefined;
}

/** One case on one target, in two eval runs. */
export interface EvalCompareRow {
  readonly name: string;
  readonly target: string;
  /** `null` when the case did not run there on that eval run. */
  readonly before: EvalCompareSide | null;
  readonly after: EvalCompareSide | null;
  /**
   * Whether that eval run held the case on this target, run or not: a side
   * that is `null` and held was not run there (not selected, or never
   * reached); one not held was not in that run at all.
   */
  readonly beforeHeld: boolean;
  /** {@link EvalCompareRow.beforeHeld} for the `after` eval run. */
  readonly afterHeld: boolean;
  readonly changed: boolean;
}

/** One plugin, or the agent's own cases, in two eval runs. */
export interface EvalRunCompareSection {
  readonly kind: "plugin" | "eval";
  readonly slug: string;
  /** The plugin version in each eval run; `null` when that eval run did not have the plugin. */
  readonly beforeDigest: string | null;
  readonly afterDigest: string | null;
  /** Both eval runs ran the plugin, at different versions: its cases may have changed with it. */
  readonly digestChanged: boolean;
  /** Why the plugin's cases did not run in each eval run; empty when they ran. */
  readonly beforeNotRun: string;
  readonly afterNotRun: string;
  /** Its cases, compared by {@link compareCaseSources}. */
  readonly rows: readonly EvalCompareRow[];
}

/**
 * Two eval runs, plugin by plugin and case by case, `before` first: how a
 * new version (of the agent, or of the plugin) is judged against the last.
 * Plugins follow `after`'s order, then the ones only `before` had; a
 * plugin is matched by its slug. The agent's own cases follow the plugins,
 * one section, since an agent keeps one set of evals.
 */
export function compareEvalRuns(
  before: EvalRun,
  after: EvalRun,
): readonly EvalRunCompareSection[] {
  const sourcesOf = (evalRun: EvalRun): Map<string, CompareSource> =>
    new Map([
      ...(evalRun.status?.plugins ?? []).map(
        (plugin): [string, CompareSource] => [
          `plugin:${plugin.pluginSlug}`,
          { kind: "plugin", slug: plugin.pluginSlug, digest: plugin.pluginDigest, notRun: plugin.notRunReason, cases: plugin.cases },
        ],
      ),
      ...(evalRun.status?.evals ?? []).map(
        (evalBlock): [string, CompareSource] => [
          "eval:own",
          { kind: "eval", slug: AGENT_CASES_LABEL, digest: evalBlock.evalDigest, notRun: evalBlock.notRunReason, cases: evalBlock.cases },
        ],
      ),
    ]);
  const was = sourcesOf(before);
  const now = sourcesOf(after);
  const empty = (evalRun: EvalRun): EvalCaseSource => ({
    targets: evalRun.spec?.targets ?? [],
    cases: [],
    phase: evalRun.status?.phase ?? EvalRunPhase.unspecified,
  });
  const section = (
    a: CompareSource | undefined,
    b: CompareSource | undefined,
  ): EvalRunCompareSection => ({
    kind: (b ?? a)?.kind ?? "plugin",
    slug: (b ?? a)?.slug ?? "",
    beforeDigest: a?.digest ?? null,
    afterDigest: b?.digest ?? null,
    digestChanged: a !== undefined && b !== undefined && a.digest !== b.digest,
    beforeNotRun: a?.notRun ?? "",
    afterNotRun: b?.notRun ?? "",
    rows: compareCaseSources(
      a === undefined ? empty(before) : evalCaseSourceOf(before, a),
      b === undefined ? empty(after) : evalCaseSourceOf(after, b),
    ),
  });
  const ordered = (sections: EvalRunCompareSection[]): EvalRunCompareSection[] => [
    ...sections.filter((entry) => entry.kind === "plugin"),
    ...sections.filter((entry) => entry.kind === "eval"),
  ];
  return ordered([
    ...[...now].map(([key, b]) => section(was.get(key), b)),
    ...[...was].filter(([key]) => !now.has(key)).map(([, a]) => section(a, undefined)),
  ]);
}

/** One plugin's or the agent's own cases in an eval run, as a comparison reads them. */
interface CompareSource {
  readonly kind: "plugin" | "eval";
  readonly slug: string;
  readonly digest: string;
  readonly notRun: string;
  readonly cases: EvalRunPlugin["cases"];
}

/**
 * Two case lists, case by case and target by target, `before` first: one
 * plugin's cases in two eval runs. Rows follow `after`'s order, then the
 * cases only `before` had.
 */
export function compareCaseSources(
  before: EvalCaseSource,
  after: EvalCaseSource,
): readonly EvalCompareRow[] {
  type Entry = { name: string; target: string; side: EvalCompareSide };
  const sides = (source: EvalCaseSource): Map<string, Entry> => {
    const map = new Map<string, Entry>();
    for (const row of caseSourceRowsOf(source)) {
      for (const cell of row.cells) {
        if (cell.notRun !== "") continue;
        map.set(`${row.name}\u0000${cell.target}`, {
          name: row.name,
          target: cell.target,
          side: { score: cell.withScore, delta: cell.delta },
        });
      }
    }
    return map;
  };
  const held = (source: EvalCaseSource): ((name: string, target: string) => boolean) => {
    const names = new Set(source.cases.map((evalCase) => evalCase.caseName));
    const labels = caseSourceTargetLabelsOf(source);
    return (name, target) => names.has(name) && labels.includes(target);
  };
  const heldBefore = held(before);
  const heldAfter = held(after);
  const was = sides(before);
  const now = sides(after);
  const row = (
    ref: Entry,
    a: Entry | undefined,
    b: Entry | undefined,
  ): EvalCompareRow => ({
    name: ref.name,
    target: ref.target,
    before: a?.side ?? null,
    after: b?.side ?? null,
    beforeHeld: heldBefore(ref.name, ref.target),
    afterHeld: heldAfter(ref.name, ref.target),
    changed:
      a === undefined ||
      b === undefined ||
      formatScore(a.side.score) !== formatScore(b.side.score) ||
      formatDelta(a.side.delta) !== formatDelta(b.side.delta),
  });
  return [
    ...[...now].map(([key, b]) => row(b, was.get(key), b)),
    ...[...was]
      .filter(([key]) => !now.has(key))
      .map(([, a]) => row(a, a, undefined)),
  ];
}

/** A score as the tab shows it: two decimals, or a dash when there is none. */
export function formatScore(score: number | undefined): string {
  return score === undefined ? "—" : score.toFixed(2);
}

/** A difference, signed: "+0.67", "-0.10", "0.00", or a dash. */
export function formatDelta(delta: number | undefined): string {
  if (delta === undefined) return "—";
  const fixed = delta.toFixed(2);
  return delta > 0 && fixed !== "0.00"
    ? `+${fixed}`
    : fixed === "-0.00"
      ? "0.00"
      : fixed;
}

/**
 * Dollars as Quality writes money everywhere: a whole amount without cents
 * ("$5"), any other to two places ("$0.71", "$3.40").
 */
export function formatUsd(amount: number): string {
  const cents = amount.toFixed(2);
  return cents.endsWith(".00") ? `$${cents.slice(0, cents.length - 3)}` : `$${cents}`;
}

function isWhole(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}
