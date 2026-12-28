/**
 * Pure reads over an agent's quality report and flagged conversations for the
 * Quality tab: pass rates, the evaluator version each metric is read at,
 * the daily series the trend charts draw, the days the agent's version
 * changed, why a run was flagged and how a version is named, and the
 * latest graded result per case and agent version. Kept apart from the
 * components so the rules are unit-testable without React.
 *
 * A rate never travels without its count: a pass rate is passed over
 * passed plus failed, and a tally with neither has no rate (`null`), not
 * 0%. Runs not graded, still pending, or where a rubric did not apply are
 * left out of both sides. Two versions of one evaluator's rules are never
 * added together: each metric is read at its current version, the first
 * tally of that metric in the report's total (the server lists the most
 * recently seen version first), and a day graded only under another
 * version is a gap in the series, not a point. Thumbs are the `feedback`
 * metric, up as passed and down as failed. Pinned by
 * `__tests__/quality-view.test.ts`.
 */
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunPhase, EvalRunTryState } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import type { Score } from "@stigmer/apis/ai/stigmer/agentic/score/v1/api_pb";
import { CriterionResult } from "@stigmer/apis/ai/stigmer/agentic/score/v1/enum_pb";
import type {
  AgentQualityReport,
  MetricTally,
  QualitySummary,
} from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { comparedPluginOf, evalRunVersionOf, tryFailureOf, tryPassed } from "../eval-run/eval-view.js";
import type { TrendPoint } from "../charts/trend-layout.js";
import { FEEDBACK_METRIC, JUDGE_METRIC, RUN_HEALTH_METRIC } from "./score-view.js";
import { rubricLabelOf } from "./rubric-labels.js";

/** The windows the Quality tab offers, in days. */
export const QUALITY_WINDOWS = [7, 30, 90] as const;

/** A window the Quality tab offers. */
export type QualityWindow = (typeof QUALITY_WINDOWS)[number];

/** The window the Quality tab opens on. */
export const DEFAULT_QUALITY_WINDOW: QualityWindow = 30;

/** A share that passed, with how many it counts. */
export interface PassRate {
  /** Passed over counted, 0 to 1. */
  readonly rate: number;
  /** How many were counted: passed plus failed. */
  readonly count: number;
}

/** The pass rate of `passed` against `failed`; `null` when neither counted anything. */
export function passRateOf(passed: number, failed: number): PassRate | null {
  const count = passed + failed;
  return count > 0 ? { rate: passed / count, count } : null;
}

/** A rate as a whole percent, as in "83%". */
export function formatPercent(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}

/** A rate with its count, as in "83% of 12", or a dash when there is none. */
export function formatPassRate(rate: PassRate | null): string {
  return rate === null ? "—" : `${formatPercent(rate.rate)} of ${rate.count}`;
}

/**
 * A metric's tally in a summary: at `evaluatorVersion` when given, else
 * the first, which is the most recently seen version; `null` when the
 * summary has none.
 */
export function metricTallyOf(
  summary: QualitySummary | undefined,
  metric: string,
  evaluatorVersion?: string,
): MetricTally | null {
  return (
    summary?.metrics.find(
      (tally) =>
        tally.metric === metric &&
        (evaluatorVersion === undefined ||
          tally.evaluatorVersion === evaluatorVersion),
    ) ?? null
  );
}

/** The evaluator version a metric is read at: its first tally's in the summary; `null` when it has none. */
export function currentEvaluatorVersionOf(
  summary: QualitySummary | undefined,
  metric: string,
): string | null {
  return metricTallyOf(summary, metric)?.evaluatorVersion ?? null;
}

/** Whether a metric was graded under more than one evaluator version in the summary. */
export function evaluatorChangedIn(
  summary: QualitySummary | undefined,
  metric: string,
): boolean {
  return (
    (summary?.metrics.filter((tally) => tally.metric === metric).length ?? 0) > 1
  );
}

/** A metric's pass rate in a summary at one evaluator version. */
export function metricRateOf(
  summary: QualitySummary | undefined,
  metric: string,
  evaluatorVersion: string,
): PassRate | null {
  const tally = metricTallyOf(summary, metric, evaluatorVersion);
  return tally === null ? null : passRateOf(tally.passed, tally.failed);
}

/** One criterion's pass rate in a summary at one evaluator version of its metric. */
export function criterionRateOf(
  summary: QualitySummary | undefined,
  metric: string,
  evaluatorVersion: string,
  criterion: string,
): PassRate | null {
  const found = metricTallyOf(summary, metric, evaluatorVersion)?.criteria.find(
    (tally) => tally.name === criterion,
  );
  return found === undefined ? null : passRateOf(found.passed, found.failed);
}

/** The criteria a metric's tally names at one evaluator version, in the tally's order. */
export function criterionNamesOf(
  summary: QualitySummary | undefined,
  metric: string,
  evaluatorVersion: string,
): readonly string[] {
  return (
    metricTallyOf(summary, metric, evaluatorVersion)?.criteria.map(
      (tally) => tally.name,
    ) ?? []
  );
}

/**
 * A metric's passes and failures each day of the report's window, oldest
 * first, every evaluator version and every agent version summed; a day
 * with none counts zero, so the window is whole. Thumbs count up as a pass
 * and down as a failure.
 */
export function dayCountsSeries(
  report: AgentQualityReport,
  metric: string,
): readonly { readonly date: string; readonly passed: number; readonly failed: number }[] {
  const byDate = new Map(report.days.map((day) => [day.date, day.summary]));
  const counts: { date: string; passed: number; failed: number }[] = [];
  const from = report.fromDate || report.days[0]?.date || "";
  const to = report.toDate || report.days.at(-1)?.date || "";
  if (from === "" || to === "") return counts;
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= Date.parse(`${to}T00:00:00Z`); at += 86_400_000) {
    const date = new Date(at).toISOString().slice(0, 10);
    const tallies = (byDate.get(date)?.metrics ?? []).filter((tally) => tally.metric === metric);
    counts.push({
      date,
      passed: tallies.reduce((sum, tally) => sum + tally.passed, 0),
      failed: tallies.reduce((sum, tally) => sum + tally.failed, 0),
    });
  }
  return counts;
}

/** The runs graded each day, oldest first. */
export function dailyRunsSeries(
  report: AgentQualityReport,
): readonly TrendPoint[] {
  return report.days.map((day) => {
    const runs = day.summary?.runs ?? 0;
    return { date: day.date, value: runs, count: runs };
  });
}

/** A day an agent version was first seen in the window. */
export interface VersionChange {
  readonly date: string;
  /** The version's hash; empty for runs of an unversioned agent. */
  readonly agentVersionHash: string;
}

/**
 * The days the agent's version changed, oldest first: each version's first
 * day in the window, except the earliest, which is where the window
 * starts rather than a change. Two versions first seen on one day are one
 * change, named by the most recently seen one (the report lists it first).
 */
export function versionChangesOf(
  report: AgentQualityReport,
): readonly VersionChange[] {
  const firsts = [...report.versions]
    .filter((version) => version.firstDate !== "")
    .sort((a, b) => a.firstDate.localeCompare(b.firstDate));
  const earliest = firsts[0]?.firstDate;
  const byDay = new Map<string, VersionChange>();
  for (const version of firsts) {
    if (version.firstDate === earliest || byDay.has(version.firstDate)) continue;
    byDay.set(version.firstDate, {
      date: version.firstDate,
      agentVersionHash: version.agentVersionHash,
    });
  }
  return [...byDay.values()];
}

/** The metrics a flagged grade can come from, in words. */
export function metricLabelOf(metric: string): string {
  switch (metric) {
    case RUN_HEALTH_METRIC:
      return "Run health";
    case JUDGE_METRIC:
      return "AI judge";
    case FEEDBACK_METRIC:
      return "Thumbs";
    default:
      return metric;
  }
}

/** Why a run was flagged, as a lead naming what found it and the words it found. */
export interface FlaggedWhy {
  /** What found the problem, read muted before the words: "Automatic check:", "AI judge, Did the task:", "Your thumbs down:"; empty when the words stand alone. */
  readonly lead: string;
  /** What it found. */
  readonly words: string;
}

/**
 * Why a run was flagged, for one who can open it (the flagged list holds
 * only such runs, and the run's own chips show the same reasons): the
 * viewer's own thumbs down and its note ("Your thumbs down:" and the
 * quoted note), else the AI judge's first failing question with the
 * judge's reason ("AI judge, Did the task:"), else the first failed
 * check's reason ("Automatic check:", its name when it gave none). Another
 * member's note stays theirs: their thumbs down reads as one, without it.
 * `mine` says whether the rating is the viewer's (stigmer/stigmer#3667).
 */
export function flaggedWhyPartsOf(score: Score, mine: boolean): FlaggedWhy {
  const metric = score.spec?.metric ?? "";
  if (metric === FEEDBACK_METRIC) {
    const note = (score.spec?.comment ?? "").trim();
    if (!mine) return { lead: "", words: "Thumbs down from another member" };
    return note === ""
      ? { lead: "", words: "Your thumbs down, with no note." }
      : { lead: "Your thumbs down:", words: `\u201c${note}\u201d` };
  }
  const failed = (score.spec?.criteria ?? []).find(
    (criterion) => criterion.result === CriterionResult.failed,
  );
  // A check's reason names what it saw; the judge's answers its question.
  if (metric === JUDGE_METRIC) {
    if (failed === undefined) return { lead: "AI judge:", words: "failed." };
    return { lead: `AI judge, ${rubricLabelOf(failed.name)}:`, words: failed.reason === "" ? "failed." : failed.reason };
  }
  const lead = metric === RUN_HEALTH_METRIC ? "Automatic check:" : `${metricLabelOf(metric)}:`;
  if (failed === undefined) return { lead, words: "failed." };
  return { lead, words: failed.reason === "" ? `${failed.name} failed.` : failed.reason };
}

/**
 * What flagged the run, as the flagged row's badge: "Thumbs down", "Judge:
 * failed" or "Check failed"; another metric reads as its label and
 * "failed".
 */
export function flaggedByOf(score: Score): string {
  switch (score.spec?.metric ?? "") {
    case FEEDBACK_METRIC:
      return "Thumbs down";
    case JUDGE_METRIC:
      return "Judge: failed";
    case RUN_HEALTH_METRIC:
      return "Check failed";
    default:
      return `${metricLabelOf(score.spec?.metric ?? "")} failed`;
  }
}

/** A moment as the Quality tab's dates read, to the minute: "2026-12-06 14:32 UTC". */
export function utcMinuteOf(at: Date): string {
  return `${utcMinuteBareOf(at)} UTC`;
}

/**
 * A moment as a date alone, its UTC day: "2026-12-09". The day form of
 * {@link utcMinuteOf}, for a line that needs no time, such as the agent
 * header's "Updated 2026-12-09" above the tabs that date in UTC.
 */
export function utcDayOf(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** {@link utcMinuteOf} without " UTC", for a column whose heading says UTC: "2026-12-06 14:32". */
export function utcMinuteBareOf(at: Date): string {
  return at.toISOString().slice(0, 16).replace("T", " ");
}

/** The agent version entries {@link versionNameOf} reads: an id, its tag, when it was applied. */
export interface NamedVersion {
  readonly id: string;
  readonly tag?: string;
  readonly timestamp: Date;
}

/** How many hex characters of a version hash show when nothing better is known. */
const SHORT_HASH_LENGTH = 12;

/**
 * A version as the Quality tab names it: its tag, else "applied" and the
 * UTC day it was applied, so an untagged version never reads as a hash.
 * Two untagged versions applied the same day also say the minute
 * ("applied 2026-12-06 14:05 UTC"), and the same minute their short hash,
 * so no two read alike. The flagged rows, the version table and the
 * chart's markers all read it. "unversioned" for a run with no version; a
 * hash the loaded history does not hold (still loading, or older than its
 * pages) shows its short hash, as `agentVersionLabel` does.
 */
export function versionNameOf(versions: readonly NamedVersion[], hash: string): string {
  if (hash === "") return "unversioned";
  const entry = versions.find((version) => version.id === hash);
  if (entry === undefined) return hash.slice(0, SHORT_HASH_LENGTH);
  if (entry.tag !== undefined && entry.tag !== "") return entry.tag;
  if (entry.timestamp.getTime() <= 0) return hash.slice(0, SHORT_HASH_LENGTH);
  const iso = entry.timestamp.toISOString();
  const day = iso.slice(0, 10);
  const minute = `${day} ${iso.slice(11, 16)} UTC`;
  const others = versions.filter(
    (version) =>
      version.id !== hash &&
      (version.tag === undefined || version.tag === "") &&
      version.timestamp.getTime() > 0,
  );
  const sameDay = others.filter((version) => version.timestamp.toISOString().slice(0, 10) === day);
  if (sameDay.length === 0) return `applied ${day}`;
  const sameMinute = sameDay.some(
    (version) => version.timestamp.toISOString().slice(0, 16) === iso.slice(0, 16),
  );
  return sameMinute
    ? `applied ${minute} · ${hash.slice(0, SHORT_HASH_LENGTH)}`
    : `applied ${minute}`;
}

/** Whether an eval run finished with results: completed, or stopped part way with the tries that ran. */
export function isFinishedEval(evalRun: EvalRun): boolean {
  const phase = evalRun.status?.phase ?? EvalRunPhase.unspecified;
  return phase === EvalRunPhase.completed || phase === EvalRunPhase.partial;
}

/**
 * Whether a finished eval run measures its agent version as it is. A run
 * on named targets ran other models than the agent's own, and one that
 * compares a plugin the agent does not attach ran its with-plugin tries on
 * the agent plus that plugin: neither score is the version's.
 */
export function measuresVersion(evalRun: EvalRun): boolean {
  return isFinishedEval(evalRun) && runsAsTheVersion(evalRun);
}

/**
 * Whether an eval run, going or finished, runs the agent version as it is:
 * on the agent's own models, comparing no plugin the agent does not attach.
 * Only such a run's results, as each case finishes, are the version's.
 */
export function runsAsTheVersion(evalRun: EvalRun): boolean {
  return (evalRun.spec?.targets.length ?? 0) === 0 && comparedPluginOf(evalRun)?.attached !== false;
}

/** Which set a case belongs to: the agent's own evals, or a plugin's. */
export type CaseSet = "agent" | "plugin";

/** One case's latest graded result on one agent version. */
export interface VersionCaseResult {
  /** The agent's own case, or a plugin's. */
  readonly set: CaseSet;
  /** The plugin's id (else its slug) for a plugin's case; empty for the agent's own. */
  readonly plugin: string;
  /** The plugin's slug, the name a person knows it by, for a plugin's case; absent for the agent's own. */
  readonly pluginSlug?: string;
  /** The case's name, as its folder names it. */
  readonly caseName: string;
  /** Every target that graded it passed. */
  readonly passed: boolean;
  /** Its graded tries, over every target that graded it: the "3" of "Passed 3 of 3". */
  readonly tries: number;
  /** How many of those tries passed. */
  readonly triesPassed: number;
  /** Why its first failed try failed, as the case's pop-up says it; empty when none failed. */
  readonly why: string;
  /** The eval run that graded it. */
  readonly runId: string;
}

/**
 * A case that ran on a version and none of whose tries was graded, with
 * no graded result on that version from any run: the judge's answer
 * couldn't be read, the platform was busy. It is never "not run", which
 * says it didn't run at all, and never a failure, which says it was
 * graded; it counts in no rate.
 */
export interface VersionCaseNotGraded {
  /** The agent's own case, or a plugin's. */
  readonly set: CaseSet;
  /** The plugin's id (else its slug) for a plugin's case; empty for the agent's own. */
  readonly plugin: string;
  /** The plugin's slug, for a plugin's case; absent for the agent's own. */
  readonly pluginSlug?: string;
  /** The case's name, as its folder names it. */
  readonly caseName: string;
  /** Why its first try wasn't graded, as the server wrote it; empty until its eval run is read whole. */
  readonly why: string;
  /** The eval run it ran in. */
  readonly runId: string;
}

/** A version's eval results, case by case. */
export interface VersionEval {
  /** Cases passing of the cases graded; `null` when none was. */
  readonly rate: PassRate | null;
  /** The one eval run every result came from; empty when they came from several, which no single run's page shows. */
  readonly runId: string;
  /** Each case's latest graded result, the agent's own first, in the order first met. */
  readonly cases: readonly VersionCaseResult[];
  /** The cases that ran on the version without a graded try in any run; absent or empty when none. */
  readonly notGraded?: readonly VersionCaseNotGraded[];
}

/** One case of one eval run, as the run's status lists it. */
type RunCase = NonNullable<EvalRun["status"]>["evals"][number]["cases"][number];

/**
 * One case's graded result in one eval run: passed when every target that
 * graded it passed, with its graded tries, how many passed and why the
 * first failed one failed; `undefined` when no target graded it (as the
 * server's totals count, a target graded at least once). `arm` picks the
 * tries without the compared plugin, for a run that compares one; the
 * server judges only the with-plugin arm against its threshold, so the
 * other arm passes when every graded try did.
 *
 * An eval run read from a list (`listByAgent`, `listByPlugin`) carries
 * every arm's summary but not its tries, so a list stays small; an arm
 * with no tries listed counts from its summary: `graded_tries`, and
 * `perfect_runs` as the tries that passed. Such a result has no `why`,
 * which only a try holds: {@link failedRunIdsOf} names the runs to read
 * whole for it.
 */
export function caseResultOf(
  test: RunCase,
  source: { readonly set: CaseSet; readonly plugin: string; readonly slug: string },
  runId: string,
  arm: "with" | "without" = "with",
): VersionCaseResult | undefined {
  if (test.notRunReason !== "") return undefined;
  const armOf = (target: (typeof test.targets)[number]) => (arm === "with" ? target.withPlugin : target.withoutPlugin);
  const counted = test.targets.flatMap((target) => {
    const side = armOf(target);
    if (target.notRunReason !== "" || side === undefined) return [];
    if (side.tries.length === 0) {
      return side.gradedTries > 0 ? [{ target, tries: side.gradedTries, passed: side.perfectRuns, failedTry: undefined }] : [];
    }
    const graded = side.tries.filter((attempt) => attempt.state === EvalRunTryState.graded);
    if (graded.length === 0) return [];
    return [{ target, tries: graded.length, passed: graded.filter(tryPassed).length, failedTry: graded.find((attempt) => !tryPassed(attempt)) }];
  });
  if (counted.length === 0) return undefined;
  const tries = counted.reduce((sum, entry) => sum + entry.tries, 0);
  const triesPassed = counted.reduce((sum, entry) => sum + entry.passed, 0);
  const failedTry = counted.find((entry) => entry.failedTry !== undefined)?.failedTry;
  return {
    set: source.set,
    plugin: source.plugin,
    ...(source.slug !== "" && { pluginSlug: source.slug }),
    caseName: test.caseName,
    passed: arm === "with" ? counted.every((entry) => entry.target.passed) : triesPassed === tries,
    tries,
    triesPassed,
    why: failedTry === undefined ? "" : tryFailureOf(failedTry),
    runId,
  };
}

/**
 * One case of one finished eval run that ran and wasn't graded: listed with
 * an arm, no not-run reason, and no graded try. From a list (no tries) the
 * arm's `graded_tries` of 0 says so, without the reason; from the run read
 * whole, the first not-graded try's `not_graded_reason` gives it, and a
 * case whose tries were only planned (a run stopped before them) is not
 * one: it didn't run. `undefined` for any other case.
 */
export function caseNotGradedOf(
  test: RunCase,
  source: { readonly set: CaseSet; readonly plugin: string; readonly slug: string },
  runId: string,
): VersionCaseNotGraded | undefined {
  if (test.notRunReason !== "") return undefined;
  let ran = false;
  let why = "";
  for (const target of test.targets) {
    const side = target.withPlugin;
    if (target.notRunReason !== "" || side === undefined) continue;
    if (side.tries.length === 0) {
      if (side.gradedTries > 0) return undefined;
      ran = true;
      continue;
    }
    if (side.tries.some((attempt) => attempt.state === EvalRunTryState.graded)) return undefined;
    const unscored = side.tries.find((attempt) => attempt.state === EvalRunTryState.not_graded);
    if (unscored === undefined) continue;
    ran = true;
    if (why === "") why = unscored.notGradedReason;
  }
  if (!ran) return undefined;
  return {
    set: source.set,
    plugin: source.plugin,
    ...(source.slug !== "" && { pluginSlug: source.slug }),
    caseName: test.caseName,
    why,
    runId,
  };
}

/**
 * The eval runs whose failed results carry no reason: those folded from a
 * list, which holds no tries. Reading each whole ({@link withReasonsFrom})
 * gives the reason the Cases room and a run's results say beside "Failed 2
 * of 3".
 */
export function failedRunIdsOf(results: ReadonlyMap<string, VersionEval>): readonly string[] {
  const ids = new Set<string>();
  for (const version of results.values()) {
    for (const result of version.cases) {
      if (!result.passed && result.why === "" && result.runId !== "") ids.add(result.runId);
    }
    // A case not graded owes its reason the same way: one read per run, only where one is owed.
    for (const unscored of version.notGraded ?? []) {
      if (unscored.why === "" && unscored.runId !== "") ids.add(unscored.runId);
    }
  }
  return [...ids];
}

/**
 * The results again, each failed result missing its reason taking it from
 * its eval run read whole; a result whose run wasn't read, or whose tries
 * name no reason, stays as it was.
 */
export function withReasonsFrom(
  results: ReadonlyMap<string, VersionEval>,
  wholeRuns: ReadonlyMap<string, EvalRun>,
): ReadonlyMap<string, VersionEval> {
  if (wholeRuns.size === 0) return results;
  const out = new Map<string, VersionEval>();
  const testOf = (runId: string, set: CaseSet, plugin: string, caseName: string) => {
    const run = wholeRuns.get(runId);
    const sources =
      set === "agent"
        ? (run?.status?.evals ?? [])
        : (run?.status?.plugins ?? []).filter((source) => (source.pluginId || source.pluginSlug) === plugin);
    return { read: run !== undefined, test: sources.flatMap((source) => source.cases).find((entry) => entry.caseName === caseName) };
  };
  for (const [version, entry] of results) {
    const notGraded = (entry.notGraded ?? []).flatMap((unscored) => {
      if (unscored.why !== "") return [unscored];
      const { read, test } = testOf(unscored.runId, unscored.set, unscored.plugin, unscored.caseName);
      // Its run, read whole, says whether it ran at all; unread, it keeps what the list said.
      if (!read) return [unscored];
      const whole =
        test === undefined
          ? undefined
          : caseNotGradedOf(test, { set: unscored.set, plugin: unscored.plugin, slug: unscored.pluginSlug ?? "" }, unscored.runId);
      return whole === undefined ? [] : [whole];
    });
    out.set(version, {
      ...entry,
      ...(entry.notGraded !== undefined ? { notGraded } : {}),
      cases: entry.cases.map((result) => {
        if (result.passed || result.why !== "") return result;
        const run = wholeRuns.get(result.runId);
        const sources =
          result.set === "agent"
            ? (run?.status?.evals ?? [])
            : (run?.status?.plugins ?? []).filter((source) => (source.pluginId || source.pluginSlug) === result.plugin);
        const test = sources.flatMap((source) => source.cases).find((entry) => entry.caseName === result.caseName);
        if (test === undefined) return result;
        const whole = caseResultOf(test, { set: result.set, plugin: result.plugin, slug: result.pluginSlug ?? "" }, result.runId);
        return whole === undefined || whole.why === "" ? result : { ...result, why: whole.why };
      }),
    });
  }
  return out;
}

/** The key a case is known by within a version: its set, its plugin, its name. */
export function caseKeyOf(set: CaseSet, plugin: string, caseName: string): string {
  return JSON.stringify([set, plugin, caseName]);
}

interface SourceFold {
  readonly set: CaseSet;
  readonly plugin: string;
  /** The case names of the source's newest run that listed every case; `null` until one is met. */
  closed: Set<string> | null;
}

interface VersionFold {
  readonly cases: Map<string, VersionCaseResult>;
  /** The newest run's not-graded entry per case, kept only while no run graded the case. */
  readonly notGraded: Map<string, VersionCaseNotGraded>;
  readonly sources: Map<string, SourceFold>;
  /** A run that ran every case of every source has been folded. */
  everySource: boolean;
}

/** The run named no case filter: every case of each source it ran is listed. */
function listsEveryCase(run: EvalRun): boolean {
  return (run.spec?.caseGlob ?? "") === "" && (run.spec?.caseTags.length ?? 0) === 0;
}

/**
 * The run ran every source the version has: no source named and no plugin
 * compared, so its own cases and every attached plugin's, unfiltered.
 */
function runsEverySource(run: EvalRun): boolean {
  return (
    listsEveryCase(run) &&
    (run.spec?.cases.length ?? 0) === 0 &&
    (run.spec?.comparedPluginId ?? "") === ""
  );
}

/** Every source is closed and every case its list names has a result: older runs change nothing. */
function foldComplete(fold: VersionFold): boolean {
  if (!fold.everySource) return false;
  for (const source of fold.sources.values()) {
    if (source.closed === null) return false;
    for (const caseName of source.closed) {
      if (!fold.cases.has(caseKeyOf(source.set, source.plugin, caseName))) return false;
    }
  }
  return true;
}

/**
 * How many of a run's cases ran and weren't graded on any try, its own and
 * its plugins' (a case a plugin wasn't picked for is not one): the Runs
 * row's "4 cases not graded". Read from the listed run, which holds no
 * tries, so only for a run that finished whole: one stopped at its cost
 * limit or cancelled leaves the cases it never reached with no graded try
 * and no reason, alike in a listing to one that ran and wasn't graded.
 */
export function casesNotGradedIn(run: EvalRun): number {
  if (run.status?.phase !== EvalRunPhase.completed) return 0;
  const runId = run.metadata?.id ?? "";
  const own = (run.status?.evals ?? []).map((source) => ({ set: "agent" as const, plugin: "", slug: "", source }));
  const plugins = (run.status?.plugins ?? []).map((source) => ({
    set: "plugin" as const,
    plugin: source.pluginId || source.pluginSlug,
    slug: source.pluginSlug,
    source,
  }));
  let count = 0;
  for (const { set, plugin, slug, source } of [...own, ...plugins]) {
    if (source.notRunReason !== "") continue;
    for (const test of source.cases) {
      if (caseNotGradedOf(test, { set, plugin, slug }, runId) !== undefined) count += 1;
    }
  }
  return count;
}

/**
 * Each agent version's latest graded result per case, folded from the
 * agent's eval runs newest first, keeping no run itself (a run carries
 * its tries, which can be large): of its tries, only how many were graded,
 * how many passed, and why the first failed one failed. One case run again updates only that
 * case; a try that was not graded leaves the case's earlier result. Runs
 * that don't measure the version ({@link measuresVersion}) are skipped.
 *
 * A case that is gone stops counting: per source (the agent's own evals,
 * or one plugin), the newest run that listed every case closes the
 * source's case list, and no older run adds a case missing from it, so a
 * deleted case, a renamed case's old name, or a case an unpinned plugin
 * update dropped, falls out once the source is run whole again. A version
 * is complete ({@link VersionEvals.complete}) once a run of every source
 * has been folded and every case it listed has a result: older runs then
 * change nothing, so a reader may stop paging.
 */
export class VersionEvals {
  private readonly versions = new Map<string, VersionFold>();

  /** Folds the next eval run, newest first. */
  add(run: EvalRun): void {
    if (!measuresVersion(run) || run.status === undefined) return;
    const version = evalRunVersionOf(run);
    const fold = this.versions.get(version) ?? { cases: new Map(), notGraded: new Map(), sources: new Map(), everySource: false };
    this.versions.set(version, fold);
    if (foldComplete(fold)) return;
    const runId = run.metadata?.id ?? "";
    const whole = listsEveryCase(run);
    const sources = [
      ...run.status.evals.map((source) => ({ set: "agent" as const, plugin: "", slug: "", source })),
      ...run.status.plugins.map((source) => ({
        set: "plugin" as const,
        plugin: source.pluginId || source.pluginSlug,
        slug: source.pluginSlug,
        source,
      })),
    ];
    for (const { set, plugin, slug, source } of sources) {
      const sourceKey = JSON.stringify([set, plugin]);
      const sourceFold = fold.sources.get(sourceKey) ?? { set, plugin, closed: null };
      fold.sources.set(sourceKey, sourceFold);
      const closed = sourceFold.closed;
      for (const test of source.cases) {
        const key = caseKeyOf(set, plugin, test.caseName);
        if (fold.cases.has(key)) continue;
        if (closed !== null && !closed.has(test.caseName)) continue;
        const result = caseResultOf(test, { set, plugin, slug }, runId);
        if (result !== undefined) fold.cases.set(key, result);
        else if (!fold.notGraded.has(key)) {
          const unscored = caseNotGradedOf(test, { set, plugin, slug }, runId);
          if (unscored !== undefined) fold.notGraded.set(key, unscored);
        }
      }
      if (closed === null && whole && source.notRunReason === "") {
        sourceFold.closed = new Set(source.cases.map((test) => test.caseName));
      }
    }
    if (runsEverySource(run)) fold.everySource = true;
  }

  /** Whether every version named has been folded whole: older runs change none of them. */
  complete(versions: Iterable<string>): boolean {
    for (const version of versions) {
      const fold = this.versions.get(version);
      if (fold === undefined || !foldComplete(fold)) return false;
    }
    return true;
  }

  /** Each version's results, by version hash; a version no run measured is absent. */
  results(): ReadonlyMap<string, VersionEval> {
    const scores = new Map<string, VersionEval>();
    for (const [version, fold] of this.versions) {
      const cases = [...fold.cases.values()].sort(
        (a, b) => (a.set === b.set ? 0 : a.set === "agent" ? -1 : 1),
      );
      // A case some run graded reads its result; only one no run graded reads "not graded".
      const notGraded = [...fold.notGraded]
        .filter(([key]) => !fold.cases.has(key))
        .map(([, unscored]) => unscored)
        .sort((a, b) => (a.set === b.set ? 0 : a.set === "agent" ? -1 : 1));
      if (cases.length === 0 && notGraded.length === 0) continue;
      const passed = cases.filter((result) => result.passed).length;
      const runIds = new Set(cases.map((result) => result.runId));
      scores.set(version, {
        rate: cases.length === 0 ? null : passRateOf(passed, cases.length - passed),
        runId: runIds.size === 1 ? (cases[0]?.runId ?? "") : "",
        cases,
        ...(notGraded.length > 0 ? { notGraded } : {}),
      });
    }
    return scores;
  }
}
