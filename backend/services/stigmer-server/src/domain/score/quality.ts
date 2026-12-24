/**
 * An agent's quality: how one agent's runs in one organization were
 * graded over the last few days (getAgentQualityReport), and the failed
 * grades among them that the caller can open (listFlaggedByAgent).
 *
 * Both lanes ask two questions before reading a row: can_view on the
 * organization (the annotation, getAgentUsageReport's rule, oss#389: an
 * agent's can_view reaches child organizations through shares, so only
 * the named organization's runs are read) and then can_view on the agent
 * (AuthorizeResolvedTarget, the organization's bar first), so a caller who
 * cannot see the agent learns nothing about it.
 *
 * The report also sets people's thumbs against the AI judge's rubrics on
 * the same runs (AgreementCounts), which is how people's feedback shows
 * which rubric needs work, still in counts and names only.
 *
 * Each summary also counts the runs with any problem (flagged_runs): a
 * run holds several grades, so failed grades can't be added up into runs.
 * It is isFlagged's rule, the flagged list's, counted once per run.
 *
 * And the runs that ended with no answer (failed_runs), which grading
 * never sees: it starts only on a completed run (grading-observer.ts).
 * endedWithNoAnswer is the rule: a run that failed, or one a limit stopped
 * (terminated with the `budget_reached` cause: the cost cap, the tool-call
 * limit, a turn grown too long), never one a person stopped, and never the
 * runs the grading observer leaves out (an eval's try, a judge run, a file
 * review). They are read from the run list index's `ended_unanswered` key,
 * which holds the agent only while a run is failed or terminated, so the
 * read decodes those runs and no others; a run row carries its every
 * message, many times a grade's size, so the read has its own batch and
 * bound (QUALITY_REPORT_RUN_BATCH, QUALITY_REPORT_MAX_UNANSWERED_RUNS).
 * The two reads run side by side into one tally.
 *
 * The report counts every run of the agent in the organization, the
 * conversations the caller cannot open included, because runs are private
 * to their conversation's viewers and an owner would otherwise see only
 * their own. What makes that safe is what the report carries: counts,
 * metric and criterion names, version hashes and dates, never a reason, a
 * comment or a judge's model, so it quotes no conversation. It is counted
 * on read from the score list index's agent key (list-index.ts), batch by
 * batch so memory stays flat, and refused past QUALITY_REPORT_MAX_SCORES
 * rather than keep a page waiting, with the reason QUALITY_REPORT_TOO_LARGE
 * so a client can offer a shorter window without reading the sentence; the
 * wire carries totals only, so a stored table can replace the read without
 * a client change.
 *
 * The flagged list returns whole scores, so it is narrowed per row. It
 * asks the list read scope about each score's SESSION, not the score: a
 * score's visibility is its session's (score → run → session), and a
 * score's own check walks that chain on the authorization engine, the
 * slow path that rolled back on 2026-09-14, while a session's is answered
 * directly. Each session is read and decided once per request, inside the
 * shared page loop's examine budget (pipeline/steps/list-page.ts).
 *
 * Neither lane counts an eval run's tries: their scores carry
 * the reserved eval label the create chain copies from the run, and both
 * reads leave those rows out, as the conversation lists leave out the
 * tries' sessions. An `eval` score is skipped by source as well, so the
 * rule holds even for a row written before the label was stamped.
 *
 * The flagged list can be narrowed to one agent version
 * (agent_version_hash), matched on the decoded score as labels are.
 *
 * Proven by __tests__/quality.test.ts (the tally, the agreement, the
 * window, both bounds and their reason, the runs with no answer, both lanes
 * composed, the version filter, the session scope, the no-text proof) and
 * the run-scores conformance suite.
 */
import { create, fromBinary } from "@bufbuild/protobuf";
import type { ConnectError } from "@connectrpc/connect";

import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import type { Run } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { ScoreSchema } from "@stigmer/apis/ai/stigmer/agentic/score/v1/api_pb";
import type { Score } from "@stigmer/apis/ai/stigmer/agentic/score/v1/api_pb";
import {
  CriterionResult,
  ScoreSource,
  ScoreState,
} from "@stigmer/apis/ai/stigmer/agentic/score/v1/enum_pb";
import {
  AgentQualityReportSchema,
  CriterionTallySchema,
  JudgeAgreementSchema,
  MetricTallySchema,
  QualityDaySchema,
  QualitySummarySchema,
  QualityVersionSchema,
  RuleAgreementSchema,
  ScoreListSchema,
} from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import type {
  AgentQualityReport,
  JudgeAgreement,
  QualitySummary,
} from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { ScoreQueryController } from "@stigmer/apis/ai/stigmer/agentic/score/v1/query_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import type { Session } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { IamPermission } from "@stigmer/apis/ai/stigmer/iam/v1/enum_pb";

import type { Logger } from "../../boot/logger.js";
import type { CallerIdentity } from "../../extensions/identity.js";
import {
  restrictListByReadScope,
  type ListReadScope,
} from "../../extensions/list-read-scope.js";
import {
  failedPreconditionError,
  internalError,
} from "../../pipeline/errors.js";
import type { PipelineStep } from "../../pipeline/pipeline.js";
import type { RequestContext } from "../../pipeline/request-context.js";
import type { AuthorizationTarget } from "../../pipeline/steps/authorize.js";
import {
  listPageFingerprint,
  readListPage,
} from "../../pipeline/steps/list-page.js";
import { ResourceNotFoundError } from "../../store/interface.js";
import type { Store } from "../../store/interface.js";
import {
  listIndexInstantOfMillis,
  type ListIndexDeclaration,
  type ListIndexQuery,
} from "../../store/list-index.js";
import { isEvalRun } from "../eval-run/run-label.js";
import { agentExecutionListIndex } from "../run/list-index.js";
import { FEEDBACK_METRIC, JUDGE_METRIC } from "./constants.js";
import { isJudgeRun } from "./judge/judge-run.js";
import { scoreListIndex } from "./list-index.js";
import { matchesAllLabels, sortedLabels } from "../../pipeline/steps/helpers.js";

/** The days a request that names none counts. */
export const QUALITY_DEFAULT_DAYS = 30;

/**
 * How many rows one store read of the report hands back. Measured on
 * Postgres 16 with 100,000 grades of one agent: the read took 2.9 s in
 * batches of 2,000 and 1.6 s in batches of 10,000 (decoding 0.8 s and
 * counting 0.2 s either way), so fewer, larger reads; a batch of 10,000
 * rows of about 430 bytes stays a few megabytes.
 */
export const QUALITY_REPORT_BATCH = 10_000;

/**
 * The most grades one report counts: about 1.3 s at the measured cost
 * above, which is about 1,300 runs a day over 30 days. Past it the read is
 * refused with a shorter window named rather than keep a page waiting; a
 * busier agent's report needs stored running totals, which the wire's
 * totals-only shape lets replace this read without a client change.
 */
export const QUALITY_REPORT_MAX_SCORES = 50_000;

const DAY_MILLIS = 86_400_000;

/** The copy both lanes refuse a caller who cannot view the agent with. */
export const QUALITY_AGENT_DENIED_MESSAGE =
  "unauthorized to view agent quality report";

/**
 * How many runs one store read of the runs with no answer hands back.
 * Measured on Postgres 16 with 2,500 failed runs of about 37 KB each (the
 * hosted edition's average run row of 2026-09, when every message rode the
 * row; today's rows are lighter) and as many eval tries the index leaves
 * out: 1.21 s in batches of 200, 1.17 s in batches of 500, 1.16 s in
 * batches of 1,000 or 2,000. Decoding is the cost, not the round trips, so
 * the batch stays small enough to keep a read near 18 MB
 * (`quality-unanswered.load.test.ts`).
 */
export const QUALITY_REPORT_RUN_BATCH = 500;

/**
 * The most runs with no answer one report counts. Measured as above: 0.64 s
 * for 1,000, 1.17 s for 2,500 and 2.17 s for 5,000, so 2,500 keeps this
 * read within the grades' 1.3 s (QUALITY_REPORT_MAX_SCORES), and the two
 * run side by side. That is about 80 such runs a day over 30 days. Past it
 * the read is refused as the grades' is, with the same reason.
 */
export const QUALITY_REPORT_MAX_UNANSWERED_RUNS = 2_500;

/**
 * The reason both bounds refuse with (an ErrorInfo detail, domain
 * stigmer.ai, no metadata), documented on getAgentQualityReport: a client
 * offers a shorter window from it without reading the sentence.
 */
export const QUALITY_REPORT_TOO_LARGE = "QUALITY_REPORT_TOO_LARGE";

/** What a bound counts, as its refusal names it. */
type QualityBound = "grades" | "runs that ended with no answer";

/** The refusal's sentence for a window holding more than one read counts. */
export function qualityReportTooLargeMessage(
  days: number,
  counted: QualityBound = "grades",
): string {
  const shorter = Math.max(1, Math.floor(days / 3));
  const bound =
    counted === "grades"
      ? QUALITY_REPORT_MAX_SCORES
      : QUALITY_REPORT_MAX_UNANSWERED_RUNS;
  return `this agent has more than ${bound.toLocaleString("en-US")} ${counted} in the last ${days} days; ask for a shorter window, for example ${shorter} days`;
}

/** The refusal itself: FAILED_PRECONDITION with the reason a client reads. */
export function qualityReportTooLargeError(
  days: number,
  counted: QualityBound,
): ConnectError {
  return failedPreconditionError(qualityReportTooLargeMessage(days, counted), {
    reason: QUALITY_REPORT_TOO_LARGE,
  });
}

// =============================================================================
// The window
// =============================================================================

/** The UTC days a request counts: today and the days before it. */
export interface QualityWindow {
  readonly days: number;
  /** The first day, YYYY-MM-DD. */
  readonly fromDate: string;
  /** Today, YYYY-MM-DD. */
  readonly toDate: string;
  /** The first day's midnight, as the list index's instant. */
  readonly since: string;
}

/** The window of `days` UTC days ending on `now`'s day; 0 means the default. */
export function qualityWindowOf(days: number, now: Date): QualityWindow {
  const count = days === 0 ? QUALITY_DEFAULT_DAYS : days;
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  const first = today - (count - 1) * DAY_MILLIS;
  return {
    days: count,
    fromDate: new Date(first).toISOString().slice(0, 10),
    toDate: new Date(today).toISOString().slice(0, 10),
    since: listIndexInstantOfMillis(first),
  };
}

/** The UTC instant a score or a run was created, or undefined for a stampless row. */
function createdInstantOf(resource: Score | Run): string | undefined {
  const created = resource.status?.audit?.specAudit?.createdAt;
  if (created === undefined) {
    return undefined;
  }
  const millis =
    Number(created.seconds) * 1000 + Math.floor(created.nanos / 1_000_000);
  return new Date(millis).toISOString();
}

// =============================================================================
// The tally
// =============================================================================

interface CriterionCounts {
  passed: number;
  failed: number;
  notApplicable: number;
}

interface MetricCounts {
  readonly metric: string;
  readonly evaluatorVersion: string;
  passed: number;
  failed: number;
  notGraded: number;
  pending: number;
  /** The newest grade's instant, to put the current version first. */
  lastSeen: string;
  readonly criteria: Map<string, CriterionCounts>;
}

/**
 * Which counter a score's state adds to: graded splits on its value, and
 * a state with no meaning counts nowhere. Keyed by every state, so a state
 * added to the contract does not compile until it names its counter.
 */
const OUTCOME_OF_STATE: Readonly<
  Record<
    ScoreState,
    (
      passed: boolean,
    ) => "passed" | "failed" | "notGraded" | "pending" | undefined
  >
> = {
  [ScoreState.unspecified]: () => undefined,
  [ScoreState.graded]: (passed) => (passed ? "passed" : "failed"),
  [ScoreState.not_graded]: () => "notGraded",
  [ScoreState.pending]: () => "pending",
};

/** Which counter a criterion's result adds to, keyed by every result. */
const FIELD_OF_CRITERION_RESULT: Readonly<
  Record<CriterionResult, keyof CriterionCounts | undefined>
> = {
  [CriterionResult.unspecified]: undefined,
  [CriterionResult.passed]: "passed",
  [CriterionResult.failed]: "failed",
  [CriterionResult.not_applicable]: "notApplicable",
};

class SummaryCounts {
  private readonly runs = new Set<string>();
  /** Runs with any flagged grade, each once however many it has. */
  private readonly flaggedRuns = new Set<string>();
  /** Runs that ended with no answer (endedWithNoAnswer), each once. */
  private readonly failedRuns = new Set<string>();
  private readonly metrics = new Map<string, MetricCounts>();

  /** A run that ended with no answer: counted apart, it has no grade. */
  addUnanswered(runId: string): void {
    this.failedRuns.add(runId);
  }

  add(score: Score, instant: string): void {
    const spec = score.spec;
    if (spec === undefined) {
      return;
    }
    this.runs.add(spec.runId);
    if (isFlagged(score)) {
      this.flaggedRuns.add(spec.runId);
    }
    const key = `${spec.metric}\u0000${spec.evaluatorVersion}`;
    let counts = this.metrics.get(key);
    if (counts === undefined) {
      counts = {
        metric: spec.metric,
        evaluatorVersion: spec.evaluatorVersion,
        passed: 0,
        failed: 0,
        notGraded: 0,
        pending: 0,
        lastSeen: instant,
        criteria: new Map(),
      };
      this.metrics.set(key, counts);
    }
    if (instant > counts.lastSeen) {
      counts.lastSeen = instant;
    }
    const outcome = OUTCOME_OF_STATE[
      score.status?.state ?? ScoreState.unspecified
    ](spec.value.case === "passed" && spec.value.value);
    if (outcome !== undefined) {
      counts[outcome] += 1;
    }
    for (const criterion of spec.criteria) {
      let tally = counts.criteria.get(criterion.name);
      if (tally === undefined) {
        tally = { passed: 0, failed: 0, notApplicable: 0 };
        counts.criteria.set(criterion.name, tally);
      }
      const field = FIELD_OF_CRITERION_RESULT[criterion.result];
      if (field !== undefined) {
        tally[field] += 1;
      }
    }
  }

  /**
   * The wire summary: metrics by name, the most recently seen evaluator
   * version first within a metric; criteria by name.
   */
  build(): QualitySummary {
    const metrics = [...this.metrics.values()].sort((a, b) =>
      a.metric !== b.metric
        ? a.metric < b.metric
          ? -1
          : 1
        : a.lastSeen !== b.lastSeen
          ? a.lastSeen > b.lastSeen
            ? -1
            : 1
          : a.evaluatorVersion < b.evaluatorVersion
            ? -1
            : 1,
    );
    return create(QualitySummarySchema, {
      runs: this.runs.size,
      flaggedRuns: this.flaggedRuns.size,
      failedRuns: this.failedRuns.size,
      metrics: metrics.map((m) =>
        create(MetricTallySchema, {
          metric: m.metric,
          evaluatorVersion: m.evaluatorVersion,
          passed: m.passed,
          failed: m.failed,
          notGraded: m.notGraded,
          pending: m.pending,
          criteria: [...m.criteria.entries()]
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([name, c]) =>
              create(CriterionTallySchema, {
                name,
                passed: c.passed,
                failed: c.failed,
                notApplicable: c.notApplicable,
              }),
            ),
        }),
      ),
    });
  }
}

/** One judge grade of a run, as the agreement read needs it. */
interface JudgeGrade {
  readonly version: string;
  readonly instant: string;
  readonly failed: ReadonlyArray<string>;
  readonly passed: ReadonlyArray<string>;
}

interface RuleCounts {
  failedThumbsDown: number;
  failedThumbsUp: number;
  passedThumbsDown: number;
  passedThumbsUp: number;
}

interface AgreementVersion {
  runs: number;
  thumbsDownNoneFailed: number;
  lastSeen: string;
  readonly rules: Map<string, RuleCounts>;
}

/**
 * Where people's thumbs and the AI judge disagree, per rubric version: the
 * report's own read, joined per run. A graded judge score and a person's
 * thumbs on the same run in the window are set against each other, each
 * thumbs against each rubric that passed or failed; a rubric that did not
 * apply counts nothing. A run people gave a thumbs down where no rubric
 * failed is counted apart, as the sign of a failure no rubric catches. It
 * holds one small entry per graded or thumbed run, within the report's
 * bound on the rows it reads.
 */
class AgreementCounts {
  private readonly judged = new Map<string, JudgeGrade[]>();
  private readonly thumbs = new Map<string, boolean[]>();

  add(score: Score, instant: string): void {
    const spec = score.spec;
    if (
      spec === undefined ||
      score.status?.state !== ScoreState.graded ||
      spec.value.case !== "passed"
    ) {
      return;
    }
    if (spec.metric === FEEDBACK_METRIC && spec.source === ScoreSource.human) {
      const runThumbs = this.thumbs.get(spec.runId) ?? [];
      runThumbs.push(spec.value.value);
      this.thumbs.set(spec.runId, runThumbs);
      return;
    }
    if (spec.metric === JUDGE_METRIC && spec.source === ScoreSource.judge) {
      const grades = this.judged.get(spec.runId) ?? [];
      grades.push({
        version: spec.evaluatorVersion,
        instant,
        failed: spec.criteria
          .filter((c) => c.result === CriterionResult.failed)
          .map((c) => c.name),
        passed: spec.criteria
          .filter((c) => c.result === CriterionResult.passed)
          .map((c) => c.name),
      });
      this.judged.set(spec.runId, grades);
    }
  }

  /** The wire entries: the most recently seen version first, rubrics by name. */
  build(): JudgeAgreement[] {
    const versions = new Map<string, AgreementVersion>();
    for (const [runId, grades] of this.judged) {
      const runThumbs = this.thumbs.get(runId);
      if (runThumbs === undefined) {
        continue;
      }
      for (const grade of grades) {
        let version = versions.get(grade.version);
        if (version === undefined) {
          version = { runs: 0, thumbsDownNoneFailed: 0, lastSeen: grade.instant, rules: new Map() };
          versions.set(grade.version, version);
        }
        if (grade.instant > version.lastSeen) {
          version.lastSeen = grade.instant;
        }
        version.runs += 1;
        if (grade.failed.length === 0 && runThumbs.some((up) => !up)) {
          version.thumbsDownNoneFailed += 1;
        }
        for (const up of runThumbs) {
          for (const name of grade.failed) {
            ruleOf(version, name)[up ? "failedThumbsUp" : "failedThumbsDown"] += 1;
          }
          for (const name of grade.passed) {
            ruleOf(version, name)[up ? "passedThumbsUp" : "passedThumbsDown"] += 1;
          }
        }
      }
    }
    return [...versions.entries()]
      .sort(([a, x], [b, y]) =>
        x.lastSeen !== y.lastSeen ? (x.lastSeen > y.lastSeen ? -1 : 1) : a < b ? -1 : 1,
      )
      .map(([evaluatorVersion, v]) =>
        create(JudgeAgreementSchema, {
          evaluatorVersion,
          runs: v.runs,
          thumbsDownNoneFailed: v.thumbsDownNoneFailed,
          rules: [...v.rules.entries()]
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([name, r]) => create(RuleAgreementSchema, { name, ...r })),
        }),
      );
  }
}

function ruleOf(version: AgreementVersion, name: string): RuleCounts {
  let rule = version.rules.get(name);
  if (rule === undefined) {
    rule = { failedThumbsDown: 0, failedThumbsUp: 0, passedThumbsDown: 0, passedThumbsUp: 0 };
    version.rules.set(name, rule);
  }
  return rule;
}

interface VersionCounts {
  readonly summary: SummaryCounts;
  firstSeen: string;
  lastSeen: string;
}

/**
 * RunStatus.stop_cause when a limit stopped the turn: the cost cap, the
 * tool-call limit (runner's terminal table) or a turn grown too long
 * (temporal/agentexecution/turn-length.ts). Wire value.
 */
const LIMIT_STOP_CAUSE = "budget_reached";

/**
 * Whether a run ended with no answer to grade (the module header): it
 * failed, or a limit stopped it (terminated with the `budget_reached`
 * cause), and it is none of the runs grading leaves out. A run a person
 * stopped or cancelled is not counted: a person chose that ending.
 */
export function endedWithNoAnswer(run: Run): boolean {
  if (isEvalRun(run) || isJudgeRun(run) || run.spec?.reconcileFileReview === true) {
    return false;
  }
  switch (run.status?.phase) {
    case RunPhase.RUN_FAILED:
      return true;
    case RunPhase.RUN_TERMINATED:
      return run.status?.stopCause === LIMIT_STOP_CAUSE;
    default:
      return false;
  }
}

/**
 * The report's accumulator: grades and runs with no answer in, the wire
 * report out. Pure over what it is given, in any order; a row with no
 * creation stamp (which the index's window read also returns), an eval
 * run's score and a run endedWithNoAnswer refuses are skipped, and nothing
 * but counts, names, hashes and dates leaves it.
 */
export class QualityTally {
  private readonly total = new SummaryCounts();
  private readonly agreement = new AgreementCounts();
  private readonly days = new Map<string, SummaryCounts>();
  private readonly versions = new Map<string, VersionCounts>();

  constructor(private readonly window: QualityWindow) {}

  add(score: Score): void {
    if (score.spec?.source === ScoreSource.eval) {
      return;
    }
    const instant = createdInstantOf(score);
    if (instant === undefined) {
      return;
    }
    const date = instant.slice(0, 10);
    if (date < this.window.fromDate) {
      return;
    }
    this.total.add(score, instant);
    this.agreement.add(score, instant);
    this.dayOf(date).add(score, instant);
    this.versionOf(score.status?.agentVersionHash ?? "", instant).add(
      score,
      instant,
    );
  }

  /** A run of the agent from the run index's `ended_unanswered` read. */
  addRun(run: Run): void {
    if (!endedWithNoAnswer(run)) {
      return;
    }
    const instant = createdInstantOf(run);
    if (instant === undefined) {
      return;
    }
    const date = instant.slice(0, 10);
    if (date < this.window.fromDate) {
      return;
    }
    const runId = run.metadata?.id ?? "";
    this.total.addUnanswered(runId);
    this.dayOf(date).addUnanswered(runId);
    this.versionOf(run.status?.agentVersionHash ?? "", instant).addUnanswered(
      runId,
    );
  }

  private dayOf(date: string): SummaryCounts {
    let day = this.days.get(date);
    if (day === undefined) {
      day = new SummaryCounts();
      this.days.set(date, day);
    }
    return day;
  }

  /** The version's counts, its first and last days widened to `instant`. */
  private versionOf(hash: string, instant: string): SummaryCounts {
    let version = this.versions.get(hash);
    if (version === undefined) {
      version = {
        summary: new SummaryCounts(),
        firstSeen: instant,
        lastSeen: instant,
      };
      this.versions.set(hash, version);
    }
    if (instant < version.firstSeen) {
      version.firstSeen = instant;
    }
    if (instant > version.lastSeen) {
      version.lastSeen = instant;
    }
    return version.summary;
  }

  build(): AgentQualityReport {
    return create(AgentQualityReportSchema, {
      fromDate: this.window.fromDate,
      toDate: this.window.toDate,
      total: this.total.build(),
      days: [...this.days.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([date, summary]) =>
          create(QualityDaySchema, { date, summary: summary.build() }),
        ),
      versions: [...this.versions.entries()]
        .sort(([, a], [, b]) =>
          a.lastSeen > b.lastSeen ? -1 : a.lastSeen < b.lastSeen ? 1 : 0,
        )
        .map(([hash, v]) =>
          create(QualityVersionSchema, {
            agentVersionHash: hash,
            firstDate: v.firstSeen.slice(0, 10),
            lastDate: v.lastSeen.slice(0, 10),
            summary: v.summary.build(),
          }),
        ),
      agreement: this.agreement.build(),
    });
  }
}

// =============================================================================
// The lanes
// =============================================================================

export interface QualityLaneDeps {
  readonly store: Store;
  readonly logger: Logger;
  /** The composed list read scope; undefined = trusted local, nothing narrowed. */
  readonly listReadScope: ListReadScope | undefined;
  /** Today's clock; tests pin it. */
  readonly now: () => Date;
}

type ReportDesc =
  typeof ScoreQueryController.method.getAgentQualityReport.input;
type FlaggedDesc = typeof ScoreQueryController.method.listFlaggedByAgent.input;

/** Context key for the report TallyAgentQuality builds. */
export const QUALITY_REPORT_KEY = "agentQualityReport";

/** Context key for the page ListFlaggedScores reads. */
export const FLAGGED_SCORES_KEY = "flaggedScores";

/**
 * Both lanes' second question, for AuthorizeResolvedTarget after the
 * annotation's can_view on the organization: can_view on the agent. An
 * empty agent id never reaches it: the request's protovalidate rule
 * refuses it first.
 */
export function resolveQualityAgentTarget(ctx: {
  readonly input: { readonly agentId: string };
}): ReadonlyArray<AuthorizationTarget> {
  return [
    {
      permission: IamPermission.can_view,
      resourceKind: ApiResourceKind.agent,
      resourceId: ctx.input.agentId,
      deniedMessage: QUALITY_AGENT_DENIED_MESSAGE,
    },
  ];
}

/** One agent's live scores in one organization since the window's first day. */
function agentScoresQuery(
  org: string,
  agentId: string,
  window: QualityWindow,
): ListIndexQuery<keyof typeof scoreListIndex.keys & string> {
  return {
    org,
    anyKey: [{ name: "agent", value: agentId }],
    withoutKeys: ["eval_run"],
    createdAtOrAfter: window.since,
  };
}

function decodeScore(data: Uint8Array, logger: Logger): Score | undefined {
  try {
    return fromBinary(ScoreSchema, data);
  } catch (error) {
    logger.warn("Failed to unmarshal score, skipping", {
      error: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
}

/** One agent's runs that ended failed or terminated, in one organization, since the window's first day. */
function agentUnansweredRunsQuery(
  org: string,
  agentId: string,
  window: QualityWindow,
): ListIndexQuery<keyof typeof agentExecutionListIndex.keys & string> {
  return {
    org,
    anyKey: [{ name: "ended_unanswered", value: agentId }],
    // An eval's tries and the AI judge's runs carry these labels, the very
    // runs the grading observer leaves out; the index drops them unread.
    withoutKeys: ["eval_run", "grades"],
    createdAtOrAfter: window.since,
  };
}

function decodeRun(data: Uint8Array, logger: Logger): Run | undefined {
  try {
    return fromBinary(RunSchema, data);
  } catch (error) {
    logger.warn("Failed to unmarshal run, skipping", {
      error: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
}

/** How one bounded read pages and when it refuses. */
interface ReadBounds {
  readonly batch: number;
  readonly max: number;
  /** The internal error's words when the store fails the read. */
  readonly failure: string;
  /** The refusal past `max` rows. */
  readonly tooLarge: () => ConnectError;
}

/**
 * One bounded read through an index's cursor: each row handed to `each` as
 * its batch comes, so memory stays flat, refused once more than `max` rows
 * have been read.
 */
async function readBounded<K extends string>(
  store: Store,
  declaration: ListIndexDeclaration<K>,
  query: ListIndexQuery<K>,
  bounds: ReadBounds,
  each: (data: Uint8Array) => void,
): Promise<void> {
  let after: ListIndexQuery["after"];
  let read = 0;
  for (;;) {
    let rows;
    try {
      rows = await store.queryResources(declaration, {
        ...query,
        ...(after === undefined ? {} : { after }),
        limit: bounds.batch,
      });
    } catch (error) {
      throw internalError(error, bounds.failure);
    }
    read += rows.length;
    if (read > bounds.max) {
      throw bounds.tooLarge();
    }
    for (const row of rows) {
      each(row.data);
    }
    const last = rows[rows.length - 1];
    if (rows.length < bounds.batch || last === undefined) {
      return;
    }
    after = last.cursor;
  }
}

/**
 * TallyAgentQuality: reads the agent's scores and its runs with no answer
 * side by side, each in batches through its index's cursor under its own
 * bound, and tallies each batch as it goes.
 */
export function newTallyAgentQualityStep(
  deps: QualityLaneDeps,
): PipelineStep<ReportDesc> {
  return {
    name: "TallyAgentQuality",
    async execute(ctx: RequestContext<ReportDesc>): Promise<void> {
      const window = qualityWindowOf(ctx.input.days, deps.now());
      const { org, agentId } = ctx.input;
      const tally = new QualityTally(window);
      await Promise.all([
        readBounded(
          deps.store,
          scoreListIndex,
          agentScoresQuery(org, agentId, window),
          {
            batch: QUALITY_REPORT_BATCH,
            max: QUALITY_REPORT_MAX_SCORES,
            failure: "failed to read the agent's scores",
            tooLarge: () => qualityReportTooLargeError(window.days, "grades"),
          },
          (data) => {
            const score = decodeScore(data, deps.logger);
            if (score !== undefined) {
              tally.add(score);
            }
          },
        ),
        readBounded(
          deps.store,
          agentExecutionListIndex,
          agentUnansweredRunsQuery(org, agentId, window),
          {
            batch: QUALITY_REPORT_RUN_BATCH,
            max: QUALITY_REPORT_MAX_UNANSWERED_RUNS,
            failure: "failed to read the agent's runs",
            tooLarge: () =>
              qualityReportTooLargeError(
                window.days,
                "runs that ended with no answer",
              ),
          },
          (data) => {
            const run = decodeRun(data, deps.logger);
            if (run !== undefined) {
              tally.addRun(run);
            }
          },
        ),
      ]);
      ctx.set(QUALITY_REPORT_KEY, tally.build());
    },
  };
}

/** A failed grade: a failed check, a failed judge verdict, a thumbs down. */
export function isFlagged(score: Score): boolean {
  const spec = score.spec;
  return (
    spec !== undefined &&
    spec.source !== ScoreSource.eval &&
    score.status?.state === ScoreState.graded &&
    spec.value.case === "passed" &&
    !spec.value.value &&
    createdInstantOf(score) !== undefined
  );
}

/**
 * ListFlaggedScores: one page of the agent's failed grades, newest first,
 * through the shared page loop, narrowed last by the sessions' read scope.
 */
export function newListFlaggedScoresStep(
  deps: QualityLaneDeps,
): PipelineStep<FlaggedDesc> {
  return {
    name: "ListFlaggedScores",
    async execute(ctx: RequestContext<FlaggedDesc>): Promise<void> {
      const input = ctx.input;
      const window = qualityWindowOf(input.days, deps.now());
      const bySession = sessionReadScope(
        deps.store,
        deps.logger,
        deps.listReadScope,
        ctx.callerIdentity,
      );
      const page = await readListPage({
        store: deps.store,
        declaration: scoreListIndex,
        query: agentScoresQuery(input.org, input.agentId, window),
        request: input,
        fingerprint: listPageFingerprint({
          lane: "score.listFlaggedByAgent",
          org: input.org,
          agentId: input.agentId,
          days: window.days,
          labels: sortedLabels(input.labels),
          // Only when set, so a token issued before the filter existed
          // still continues its list.
          ...(input.agentVersionHash === ""
            ? {}
            : { agentVersionHash: input.agentVersionHash }),
        }),
        decode: (data) => decodeScore(data, deps.logger),
        keep: (score) =>
          isFlagged(score) &&
          (input.agentVersionHash === "" ||
            score.status?.agentVersionHash === input.agentVersionHash) &&
          matchesAllLabels(score.metadata?.labels ?? {}, input.labels),
        scope: bySession,
        failure: "failed to list the agent's flagged scores",
      });
      ctx.set(
        FLAGGED_SCORES_KEY,
        create(ScoreListSchema, {
          entries: page.entries,
          nextPageToken: page.nextPageToken,
        }),
      );
    },
  };
}

/**
 * The flagged list's read scope: a batch of scores is narrowed by their
 * sessions. Each distinct session is read once and decided once per
 * request (the returned function keeps both answers), and offered to the
 * list read scope as kind `session`; a score whose session is gone or
 * refused is dropped. No scope composed (trusted local) and the server
 * acting as itself keep every score, with no session read, as
 * `restrictListByReadScope` would.
 */
export function sessionReadScope(
  store: Store,
  logger: Logger,
  scope: ListReadScope | undefined,
  caller: CallerIdentity,
): (scores: Score[]) => Promise<Score[]> {
  const decided = new Map<string, boolean>();
  return async (scores) => {
    if (scope === undefined || caller.callerClass === "internal") {
      return scores;
    }
    const unread = [
      ...new Set(
        scores
          .map((score) => score.spec?.sessionId ?? "")
          .filter((id) => !decided.has(id)),
      ),
    ];
    if (unread.length > 0) {
      const sessions: Session[] = [];
      await Promise.all(
        unread.map(async (id) => {
          const session = await readSession(store, logger, id);
          if (session === undefined) {
            decided.set(id, false);
          } else {
            sessions.push(session);
          }
        }),
      );
      const kept = new Set(
        (
          await restrictListByReadScope(
            scope,
            caller,
            ApiResourceKind.session,
            sessions,
            "",
          )
        ).map((session) => session.metadata?.id ?? ""),
      );
      for (const session of sessions) {
        const id = session.metadata?.id ?? "";
        decided.set(id, kept.has(id));
      }
    }
    return scores.filter(
      (score) => decided.get(score.spec?.sessionId ?? "") === true,
    );
  };
}

async function readSession(
  store: Store,
  logger: Logger,
  id: string,
): Promise<Session | undefined> {
  if (id === "") {
    return undefined;
  }
  try {
    return await store.getResource(ApiResourceKind.session, id, SessionSchema);
  } catch (error) {
    if (error instanceof ResourceNotFoundError) {
      logger.debug("Flagged score's session is gone, dropping", {
        sessionId: id,
      });
      return undefined;
    }
    throw internalError(error, "failed to read a flagged score's session");
  }
}
