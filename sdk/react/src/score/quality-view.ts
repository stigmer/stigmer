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
import { comparedPluginOf, evalRunVersionOf } from "../eval-run/eval-view.js";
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
 * A metric's daily pass rate at one evaluator version, oldest first, or one
 * criterion's when `criterion` is given. A day graded only under another
 * version of the metric is a gap (`null`); a day with no grade of the
 * metric, or with no rate at this version (every run not graded, or the
 * criterion not applicable), is left out, so the line joins across it.
 */
export function dailyRateSeries(
  report: AgentQualityReport,
  metric: string,
  evaluatorVersion: string,
  criterion?: string,
): readonly TrendPoint[] {
  const points: TrendPoint[] = [];
  for (const day of report.days) {
    if (metricTallyOf(day.summary, metric) === null) continue;
    if (metricTallyOf(day.summary, metric, evaluatorVersion) === null) {
      points.push({ date: day.date, value: null, count: 0 });
      continue;
    }
    const rate =
      criterion === undefined
        ? metricRateOf(day.summary, metric, evaluatorVersion)
        : criterionRateOf(day.summary, metric, evaluatorVersion, criterion);
    if (rate !== null) {
      points.push({ date: day.date, value: rate.rate, count: rate.count });
    }
  }
  return points;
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

/**
 * Why a run was flagged, in words, for one who can open it (the flagged
 * list holds only such runs, and the run's own chips show the same
 * reasons): the viewer's own note on their thumbs down ("Your note: …"),
 * else the AI judge's first failing question in its own words with the
 * judge's reason, else the first failed check's reason (its name when it
 * gave none). Another
 * member's note stays theirs: their thumbs down reads as one, without it.
 * `mine` says whether the rating is the viewer's (stigmer/stigmer#3667).
 */
export function flaggedWhyOf(score: Score, mine: boolean): string {
  const metric = score.spec?.metric ?? "";
  if (metric === FEEDBACK_METRIC) {
    const note = (score.spec?.comment ?? "").trim();
    if (!mine) return "Thumbs down from another member.";
    return note === "" ? "Your rating: thumbs down, with no note." : `Your note: \u201c${note}\u201d`;
  }
  const failed = (score.spec?.criteria ?? []).find(
    (criterion) => criterion.result === CriterionResult.failed,
  );
  if (failed === undefined) return `${metricLabelOf(metric)}: failed.`;
  // A check's reason names what it saw; the judge's answers its question.
  if (metric === JUDGE_METRIC) {
    const question = rubricLabelOf(failed.name);
    return failed.reason === "" ? `${question}: failed.` : `${question}: ${failed.reason}`;
  }
  const lead = metricLabelOf(metric);
  return failed.reason === "" ? `${lead}: ${failed.name} failed.` : `${lead}: ${failed.reason}`;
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
  return (
    isFinishedEval(evalRun) &&
    (evalRun.spec?.targets.length ?? 0) === 0 &&
    comparedPluginOf(evalRun)?.attached !== false
  );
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
  /** The eval run that graded it. */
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
 * Each agent version's latest graded result per case, folded from the
 * agent's eval runs newest first, keeping no run itself (a run carries
 * its tries, which can be large). One case run again updates only that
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
    const fold = this.versions.get(version) ?? { cases: new Map(), sources: new Map(), everySource: false };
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
        if (test.notRunReason !== "" || fold.cases.has(key)) continue;
        if (closed !== null && !closed.has(test.caseName)) continue;
        // As the server's totals count: a target graded at least once.
        const graded = test.targets.filter(
          (target) =>
            target.notRunReason === "" &&
            target.withPlugin?.tries.some((attempt) => attempt.state === EvalRunTryState.graded) === true,
        );
        if (graded.length === 0) continue;
        fold.cases.set(key, {
          set,
          plugin,
          ...(slug !== "" && { pluginSlug: slug }),
          caseName: test.caseName,
          passed: graded.every((target) => target.passed),
          runId,
        });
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
      if (cases.length === 0) continue;
      const passed = cases.filter((result) => result.passed).length;
      const runIds = new Set(cases.map((result) => result.runId));
      scores.set(version, {
        rate: passRateOf(passed, cases.length - passed),
        runId: runIds.size === 1 ? (cases[0]?.runId ?? "") : "",
        cases,
      });
    }
    return scores;
  }
}
