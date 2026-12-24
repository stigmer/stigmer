/**
 * Pins the Quality tab's pure reads: a rate never without its count and
 * none when nothing counted; each metric read at its first-listed (current)
 * evaluator version; daily series that leave a gap on a day graded only
 * under other rules and skip a day with no grade; the days the agent's
 * version changed, the window's first version excluded; a flagged grade in
 * words that never carries a reason or a comment; and each version's
 * latest graded result per case: a case run again alone updates only that
 * case, an ungraded retry keeps the earlier result, a run on other models
 * or comparing a plugin the agent does not attach is left out, and a case
 * deleted or renamed stops counting once its source is run whole again.
 */
import { describe, expect, it } from "vitest";
import { create } from "@bufbuild/protobuf";
import { AgentQualityReportSchema } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { EvalRunTargetSchema } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/spec_pb";
import { EvalRunPhase } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { agentEvalRunWith } from "../../eval-run/__tests__/eval-fixture.agent";
import {
  criterionNamesOf,
  criterionRateOf,
  currentEvaluatorVersionOf,
  dailyRateSeries,
  dailyRunsSeries,
  evaluatorChangedIn,
  flaggedByOf,
  flaggedWhyOf,
  utcMinuteBareOf,
  utcDayOf,
  utcMinuteOf,
  versionNameOf,
  formatPassRate,
  VersionEvals,
  metricLabelOf,
  metricRateOf,
  passRateOf,
  versionChangesOf,
} from "../quality-view";
import { VERSION_HASH, flaggedScore, qualityReport } from "./quality-fixture";

describe("pass rates", () => {
  it("is passed over passed plus failed, with that count, and none when nothing counted", () => {
    expect(passRateOf(3, 1)).toEqual({ rate: 0.75, count: 4 });
    expect(passRateOf(0, 0)).toBeNull();
    expect(formatPassRate({ rate: 0.8333, count: 12 })).toBe("83% of 12");
    expect(formatPassRate(null)).toBe("—");
  });

  it("reads a metric and a rubric at one evaluator version, never two added together", () => {
    const total = qualityReport().total;
    expect(currentEvaluatorVersionOf(total, "judge")).toBe("judge-v2");
    expect(currentEvaluatorVersionOf(total, "run-health")).toBe("health-v1");
    expect(currentEvaluatorVersionOf(total, "nothing")).toBeNull();
    expect(metricRateOf(total, "judge", "judge-v2")).toEqual({ rate: 0.5, count: 6 });
    expect(criterionRateOf(total, "judge", "judge-v2", "task")).toEqual({ rate: 0.5, count: 6 });
    // Not applicable is left out of both sides.
    expect(criterionRateOf(total, "judge", "judge-v2", "honest")).toEqual({ rate: 1, count: 5 });
    expect(criterionNamesOf(total, "judge", "judge-v2")).toEqual(["task", "honest"]);
    expect(evaluatorChangedIn(total, "judge")).toBe(true);
    expect(evaluatorChangedIn(total, "run-health")).toBe(false);
  });
});

describe("daily series", () => {
  it("leaves a gap where only other rules graded, and points elsewhere", () => {
    const report = qualityReport();
    expect(dailyRateSeries(report, "judge", "judge-v2", "task")).toEqual([
      { date: "2026-10-01", value: null, count: 0 },
      { date: "2026-10-05", value: 2 / 3, count: 3 },
      { date: "2026-10-10", value: 1 / 3, count: 3 },
    ]);
    expect(dailyRateSeries(report, "run-health", "health-v1")).toEqual([
      { date: "2026-10-01", value: 5 / 6, count: 6 },
      { date: "2026-10-05", value: 1, count: 3 },
      { date: "2026-10-10", value: 2 / 3, count: 3 },
    ]);
  });

  it("skips a day with no grade of the metric, so the line joins across it", () => {
    const series = dailyRateSeries(qualityReport(), "feedback", "");
    expect(series.map((point) => point.date)).toEqual(["2026-10-05", "2026-10-10"]);
  });

  it("skips a day whose grades at the current version give no rate", () => {
    const report = create(AgentQualityReportSchema, {
      days: [
        {
          date: "2026-10-02",
          summary: {
            runs: 1,
            metrics: [{ metric: "run-health", evaluatorVersion: "h", passed: 0, failed: 0, notGraded: 1 }],
          },
        },
      ],
    });
    expect(dailyRateSeries(report, "run-health", "h")).toEqual([]);
  });

  it("counts the runs graded each day", () => {
    expect(dailyRunsSeries(qualityReport()).map((point) => point.value)).toEqual([6, 3, 3]);
  });
});

describe("version changes", () => {
  it("is each version's first day but the window's first version", () => {
    expect(versionChangesOf(qualityReport())).toEqual([
      { date: "2026-10-05", agentVersionHash: VERSION_HASH },
    ]);
  });

  it("names a day two versions were first seen by the most recently seen one", () => {
    const report = create(AgentQualityReportSchema, {
      versions: [
        { agentVersionHash: "newest", firstDate: "2026-10-04", lastDate: "2026-10-09" },
        { agentVersionHash: "middle", firstDate: "2026-10-04", lastDate: "2026-10-04" },
        { agentVersionHash: "oldest", firstDate: "2026-10-01", lastDate: "2026-10-03" },
      ],
    });
    expect(versionChangesOf(report)).toEqual([
      { date: "2026-10-04", agentVersionHash: "newest" },
    ]);
  });
});

describe("flagged grades in words", () => {
  it("says why: the viewer's own note, the judge's question and reason, or the failed check", () => {
    const health = flaggedScore("s1", "run-health", "run_1", ["loop", "tool-errors"]);
    expect(flaggedWhyOf(health, false)).toBe("Run health: private reason for loop");
    expect(flaggedByOf(health)).toBe("Check failed");
    const judge = flaggedScore("s2", "judge", "run_2", ["did-the-task"]);
    expect(flaggedWhyOf(judge, false)).toBe("Did the task: private reason for did-the-task");
    expect(flaggedByOf(judge)).toBe("Judge: failed");
    expect(flaggedWhyOf(flaggedScore("s4", "judge", "run_4"), false)).toBe("AI judge: failed.");
    const thumbs = flaggedScore("s3", "feedback", "run_3");
    expect(flaggedWhyOf(thumbs, true)).toBe("Your note: \u201cthe conversation said something private\u201d");
    expect(flaggedByOf(thumbs)).toBe("Thumbs down");
    expect(flaggedByOf(flaggedScore("s6", "latency", "run_6", ["slow"]))).toBe("latency failed");
  });

  it("keeps another member's note theirs, and says when the viewer left none", () => {
    const thumbs = flaggedScore("s3", "feedback", "run_3");
    expect(flaggedWhyOf(thumbs, false)).toBe("Thumbs down from another member.");
    const bare = flaggedScore("s5", "feedback", "run_5", [], VERSION_HASH, "");
    expect(flaggedWhyOf(bare, true)).toBe("Your rating: thumbs down, with no note.");
  });

  it("dates to the minute in UTC, as the tab's other dates read", () => {
    expect(utcMinuteOf(new Date(Date.UTC(2026, 11, 6, 14, 32, 59)))).toBe("2026-12-06 14:32 UTC");
    expect(utcMinuteBareOf(new Date(Date.UTC(2026, 11, 6, 14, 32, 59)))).toBe("2026-12-06 14:32");
  });

  it("dates to the day in UTC, the same form without the time", () => {
    expect(utcDayOf(new Date(Date.UTC(2026, 11, 9, 23, 59, 59)))).toBe("2026-12-09");
    expect(utcDayOf(new Date(Date.UTC(2026, 11, 10, 0, 0, 0)))).toBe("2026-12-10");
  });
});

describe("version names", () => {
  const versions = [
    { id: "a".repeat(64), tag: "v3", timestamp: new Date(Date.UTC(2026, 11, 5)) },
    { id: "b".repeat(64), timestamp: new Date(Date.UTC(2026, 11, 4, 23, 59)) },
  ];
  it("names a version by its tag, else by the day it was applied, never a hash", () => {
    expect(versionNameOf(versions, "a".repeat(64))).toBe("v3");
    expect(versionNameOf(versions, "b".repeat(64))).toBe("applied 2026-12-04");
    expect(versionNameOf(versions, "")).toBe("unversioned");
  });
  it("shows the short hash only for a version the loaded history does not hold", () => {
    expect(versionNameOf(versions, "c".repeat(64))).toBe("c".repeat(12));
  });
  it("tells untagged versions applied the same day apart by the minute, and the same minute by the hash", () => {
    const sameDay = [
      { id: "d".repeat(64), timestamp: new Date("2026-12-06T09:30:10Z") },
      { id: "e".repeat(64), timestamp: new Date("2026-12-06T14:05:00Z") },
      { id: "f".repeat(64), timestamp: new Date("2026-12-06T14:05:40Z") },
      { id: "0".repeat(64), tag: "v2", timestamp: new Date("2026-12-06T16:00:00Z") },
      { id: "1".repeat(64), timestamp: new Date("2026-12-05T14:05:00Z") },
    ];
    expect(versionNameOf(sameDay, "d".repeat(64))).toBe("applied 2026-12-06 09:30 UTC");
    expect(versionNameOf(sameDay, "e".repeat(64))).toBe(`applied 2026-12-06 14:05 UTC · ${"e".repeat(12)}`);
    expect(versionNameOf(sameDay, "f".repeat(64))).toBe(`applied 2026-12-06 14:05 UTC · ${"f".repeat(12)}`);
    expect(versionNameOf(sameDay, "1".repeat(64))).toBe("applied 2026-12-05");
  });
});

describe("evals by version", () => {
  function latestFinishedEvalByVersion(runs: ReturnType<typeof agentEvalRunWith>[]) {
    const scores = new VersionEvals();
    for (const run of runs) scores.add(run);
    return scores.results();
  }

  it("keeps the previous grade when a retry has no graded attempts", () => {
    const cases = [{ slug: "p", cases: [{ name: "a", score: 1 }] }];
    const retry = agentEvalRunWith(cases, { id: "retry", version: "v" });
    retry.status!.plugins[0]!.cases[0]!.targets[0]!.withPlugin!.tries = [];
    const previous = agentEvalRunWith(cases, { id: "previous", version: "v" });
    expect(latestFinishedEvalByVersion([retry, previous]).get("v")).toMatchObject({
      rate: { rate: 1, count: 1 },
      runId: "previous",
    });
  });

  it("updates only graded cases on the default model and keeps identically named Eval cases separate", () => {
    const cases = [{ slug: "p", cases: [{ name: "a", score: 1 }] }];
    const latest = latestFinishedEvalByVersion([
      agentEvalRunWith(cases, { id: "model", version: "v", targets: [create(EvalRunTargetSchema, { modelName: "other" })] }),
      agentEvalRunWith([{ slug: "p", cases: [{ name: "a", score: 0 }] }], { id: "retry", version: "v", caseGlob: "a" }),
      agentEvalRunWith(cases, { id: "all", version: "v", evals: cases }),
    ]);
    expect(latest.get("v")).toMatchObject({ rate: { rate: 0.5, count: 2 }, runId: "" });
    expect(latest.get("v")?.cases.map((result) => [result.set, result.caseName, result.passed, result.runId])).toEqual([
      ["agent", "a", true, "all"],
      ["plugin", "a", false, "retry"],
    ]);
  });

  it("stops counting a case deleted or renamed once its source is run whole again", () => {
    const before = agentEvalRunWith([], {
      id: "before",
      version: "v",
      evals: [{ slug: "own", cases: [{ name: "a", score: 1 }, { name: "e", score: 0 }, { name: "old", score: 1 }] }],
    });
    const after = agentEvalRunWith([], {
      id: "after",
      version: "v",
      evals: [{ slug: "own", cases: [{ name: "a", score: 1 }, { name: "new", score: 1 }] }],
    });
    const latest = latestFinishedEvalByVersion([after, before]).get("v");
    expect(latest?.cases.map((result) => result.caseName)).toEqual(["a", "new"]);
    expect(latest?.rate).toEqual({ rate: 1, count: 2 });
    expect(latest?.runId).toBe("after");
  });

  it("leaves out a deleted case an older run graded while the newest whole run's list still waits on a result", () => {
    const after = agentEvalRunWith([], {
      id: "after",
      version: "v",
      evals: [{ slug: "own", cases: [{ name: "a", score: 1 }, { name: "new", score: 1 }] }],
    });
    // "new" was listed but no try of it was graded, so older runs are still read for it.
    after.status!.evals[0]!.cases[1]!.targets[0]!.withPlugin!.tries = [];
    const before = agentEvalRunWith([], {
      id: "before",
      version: "v",
      evals: [{ slug: "own", cases: [{ name: "new", score: 0 }, { name: "old", score: 1 }] }],
    });
    const scores = new VersionEvals();
    scores.add(after);
    expect(scores.complete(["v"])).toBe(false);
    scores.add(before);
    expect(scores.results().get("v")?.cases.map((result) => [result.caseName, result.passed, result.runId])).toEqual([
      ["a", true, "after"],
      ["new", false, "before"],
    ]);
    expect(scores.complete(["v"])).toBe(true);
  });

  it("keeps reading older runs for a source the newest whole run didn't run", () => {
    const newest = agentEvalRunWith([{ slug: "p", notRun: "the plugin couldn't be read" }], {
      id: "newest",
      version: "v",
      evals: [{ slug: "own", cases: [{ name: "a", score: 1 }] }],
    });
    const older = agentEvalRunWith([{ slug: "p", cases: [{ name: "x", score: 1 }] }], { id: "older", version: "v" });
    const scores = new VersionEvals();
    scores.add(newest);
    expect(scores.complete(["v"])).toBe(false);
    scores.add(older);
    expect(scores.results().get("v")?.cases.map((result) => [result.set, result.caseName, result.runId])).toEqual([
      ["agent", "a", "newest"],
      ["plugin", "x", "older"],
    ]);
  });

  it("lets a filtered run fill no case past its source's newest whole run", () => {
    const one = agentEvalRunWith([{ slug: "p", cases: [{ name: "b", score: 0 }] }], { id: "one", version: "v", caseGlob: "b" });
    const whole = agentEvalRunWith([{ slug: "p", cases: [{ name: "a", score: 1 }, { name: "b", score: 1 }] }], { id: "whole", version: "v" });
    const older = agentEvalRunWith([{ slug: "p", cases: [{ name: "gone", score: 0 }] }], { id: "older", version: "v" });
    const scores = new VersionEvals();
    for (const run of [one, whole]) scores.add(run);
    expect(scores.complete(["v"])).toBe(true);
    expect(scores.complete(["v", "w"])).toBe(false);
    scores.add(older);
    expect(scores.results().get("v")?.cases.map((result) => [result.caseName, result.passed])).toEqual([
      ["b", false],
      ["a", true],
    ]);
  });

  it("keeps each version's newest finished eval, partial included, running and failed left out", () => {
    const running = agentEvalRunWith([], { id: "evr_run", version: "v1", phase: EvalRunPhase.running });
    const partial = agentEvalRunWith(
      [{ slug: "p", cases: [{ name: "a", score: 1 }, { name: "b", score: 0 }] }],
      { id: "evr_partial", version: "v1", phase: EvalRunPhase.partial },
    );
    const older = agentEvalRunWith([], { id: "evr_old", version: "v1" });
    const failed = agentEvalRunWith([], { id: "evr_failed", version: "v2", phase: EvalRunPhase.failed });
    const latest = latestFinishedEvalByVersion([running, partial, older, failed]);
    expect(latest.get("v1")?.runId).toBe("evr_partial");
    expect(latest.has("v2")).toBe(false);
    expect(latest.get("v1")?.rate).toEqual({ rate: 0.5, count: 2 });
    expect(latestFinishedEvalByVersion([older]).has("v1")).toBe(false);
  });

  it("leaves out an eval run that compared a plugin the agent does not attach, and keeps one comparing an attached plugin", () => {
    const unattached = agentEvalRunWith(
      [{ slug: "extra", attached: false, cases: [{ name: "a", score: 1 }] }],
      { id: "evr_extra", version: "v1", compared: "extra" },
    );
    const attached = agentEvalRunWith(
      [{ slug: "p", cases: [{ name: "a", score: 1 }] }],
      { id: "evr_attached", version: "v1", compared: "p" },
    );
    expect(latestFinishedEvalByVersion([unattached]).has("v1")).toBe(false);
    expect(latestFinishedEvalByVersion([unattached, attached]).get("v1")?.runId).toBe("evr_attached");
  });
});

describe("metric labels", () => {
  it("names the platform's metrics in words and any other by its own name", () => {
    expect(metricLabelOf("run-health")).toBe("Run health");
    expect(metricLabelOf("judge")).toBe("AI judge");
    expect(metricLabelOf("feedback")).toBe("Thumbs");
    expect(metricLabelOf("a-later-rubric")).toBe("a-later-rubric");
  });
});
