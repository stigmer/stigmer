// What the server must show for a scene, worked out from the record alone,
// in the quality report's own terms (score/v1/io.proto QualitySummary):
// runs with a grade, runs with a problem, runs that ended with no answer,
// and each metric's and criterion's tally. The store phase places the
// runs with no answer by failedDays, and check reads the report back
// against expectedReport; both come from here, so they cannot drift.
// Domain: development tool (the sample organization).
import {
  ASKS,
  CHECKS,
  isoDay,
  judged,
  judgeOk,
  RECORD_NOW,
  ranOk,
  since,
  type QualityWorld,
  type RecordRun,
} from "./record/quality.js";

/** One metric's tally, as the report gives it. */
export interface MetricExpectation {
  readonly passed: number;
  readonly failed: number;
  readonly notGraded: number;
  readonly pending: number;
  readonly criteria: Readonly<
    Record<
      string,
      {
        readonly passed: number;
        readonly failed: number;
        readonly notApplicable: number;
      }
    >
  >;
}

/** A quality report's summary, as the record says it must read. */
export interface ReportExpectation {
  readonly runs: number;
  readonly flaggedRuns: number;
  readonly failedRuns: number;
  readonly metrics: Readonly<Record<string, MetricExpectation>>;
}

/** The record's own day. */
export const RECORD_TODAY = isoDay(RECORD_NOW);

/**
 * The day each run with no answer falls on: per version, that version's
 * run days in turn, else the day it was saved, else the record's day.
 */
export function failedDays(
  w: QualityWorld,
): Array<{ readonly v: number; readonly d: string }> {
  const out: Array<{ v: number; d: string }> = [];
  for (const [key, count] of Object.entries(w.failedBefore)) {
    const v = Number(key);
    const days = [...new Set(w.runs.filter((r) => r.v === v).map((r) => r.d))];
    for (let i = 0; i < count; i++)
      out.push({
        v,
        d: days[i % Math.max(1, days.length)] ?? w.applied[v] ?? RECORD_TODAY,
      });
  }
  return out;
}

/** A run has a problem when a check failed, the judge failed it or someone gave it a thumbs down (io.proto flagged_runs). */
export const flagged = (r: RecordRun): boolean =>
  !ranOk(r) || (judged(r) && !judgeOk(r)) || r.down > 0;

const count = (
  rs: readonly RecordRun[],
  f: (r: RecordRun) => boolean,
): number => rs.filter(f).length;

/** The report over a set of runs (and the runs with no answer in the same window). */
export function reportOf(
  runs: readonly RecordRun[],
  failedRuns: number,
): ReportExpectation {
  const checks: Record<
    string,
    { passed: number; failed: number; notApplicable: number }
  > = {};
  for (const [key, name] of CHECKS) {
    checks[name] = {
      passed: count(runs, (r) => r[key] === "p"),
      failed: count(runs, (r) => r[key] === "f"),
      notApplicable: count(runs, (r) => r[key] === "n"),
    };
  }
  const graded = runs.filter(judged);
  const asks: Record<
    string,
    { passed: number; failed: number; notApplicable: number }
  > = {};
  ASKS.forEach(([name], i) => {
    const at = (r: RecordRun): string => (r.j ?? "")[i] ?? "n";
    asks[name] = {
      passed: count(graded, (r) => at(r) === "p"),
      failed: count(graded, (r) => at(r) === "f"),
      notApplicable: count(graded, (r) => at(r) === "n"),
    };
  });
  const metrics: Record<string, MetricExpectation> = {
    "run-health": {
      passed: count(runs, ranOk),
      failed: count(runs, (r) => !ranOk(r)),
      notGraded: 0,
      pending: 0,
      criteria: checks,
    },
    feedback: {
      passed: runs.reduce((n, r) => n + r.up, 0),
      failed: runs.reduce((n, r) => n + r.down, 0),
      notGraded: 0,
      pending: 0,
      criteria: {},
    },
  };
  if (runs.some((r) => r.j !== null)) {
    metrics.judge = {
      passed: count(graded, judgeOk),
      failed: count(graded, (r) => !judgeOk(r)),
      notGraded: count(runs, (r) => r.j === "x"),
      pending: count(runs, (r) => r.j === "w"),
      criteria: asks,
    };
  }
  return {
    runs: runs.length,
    flaggedRuns: count(runs, flagged),
    failedRuns,
    metrics,
  };
}

/** The report a scene's agent must give for its window, from its record and any counted history added past it. */
export function expectedReport(
  w: QualityWorld,
  extra: readonly RecordRun[] = [],
  days: number = w.days,
): ReportExpectation {
  const from = since(days);
  const runs = [...w.runs, ...extra].filter((r) => r.d >= from);
  return reportOf(runs, failedDays(w).filter((f) => f.d >= from).length);
}
