/**
 * Pins the Quality tab's pure reads: a rate never without its count and
 * none when nothing counted; each metric read at its first-listed (current)
 * evaluator version; each day's passes and failures over the whole window,
 * every version summed and a day with none at zero; the days the agent's
 * version changed, the window's first version excluded; a flagged grade as
 * a lead and its words ("Automatic check:", "Your thumbs down:"), another
 * member's note never shown; and each version's
 * latest graded result per case: a case run again alone updates only that
 * case, an ungraded retry keeps the earlier result, a run on other models
 * or comparing a plugin the agent does not attach is left out, and a case
 * deleted or renamed stops counting once its source is run whole again;
 * a case listed with no tries counts from its arm's summary, and its
 * failed result takes its reason from its run read whole.
 */
import { describe, expect, it } from "vitest";
import { create } from "@bufbuild/protobuf";
import { AgentQualityReportSchema } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { EvalRunTargetSchema } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/spec_pb";
import { EvalRunPhase, EvalRunTryState } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { agentEvalRunWith, asListed } from "../../eval-run/__tests__/eval-fixture.agent";
import {
  runsAsTheVersion,
  caseNotGradedOf,
  caseResultOf,
  casesNotGradedIn,
  criterionNamesOf,
  failedRunIdsOf,
  withReasonsFrom,
  criterionRateOf,
  currentEvaluatorVersionOf,
  dayCountsSeries,
  dailyRunsSeries,
  evaluatorChangedIn,
  flaggedByOf,
  flaggedWhyPartsOf,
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
  it("counts each day's passes and failures, every version summed, a day with none at zero", () => {
    const report = qualityReport();
    const judge = dayCountsSeries(report, "judge");
    expect(judge).toHaveLength(30);
    expect(judge[0]).toEqual({ date: "2026-09-13", passed: 0, failed: 0 });
    expect(judge.find((day) => day.date === "2026-10-01")).toEqual({ date: "2026-10-01", passed: 2, failed: 0 });
    expect(judge.find((day) => day.date === "2026-10-10")).toEqual({ date: "2026-10-10", passed: 1, failed: 2 });
    expect(judge.at(-1)?.date).toBe("2026-10-12");
    expect(dayCountsSeries(report, "feedback").filter((day) => day.failed > 0).map((day) => day.date)).toEqual(["2026-10-10"]);
  });

  it("is empty for a report with no window", () => {
    expect(dayCountsSeries(create(AgentQualityReportSchema, {}), "run-health")).toEqual([]);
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
  it("leads with what found it, then its words: a check, the judge's question, the viewer's note", () => {
    const health = flaggedScore("s1", "run-health", "run_1", ["loop", "tool-errors"]);
    expect(flaggedWhyPartsOf(health, false)).toEqual({ lead: "Automatic check:", words: "private reason for loop" });
    expect(flaggedByOf(health)).toBe("Check failed");
    const judge = flaggedScore("s2", "judge", "run_2", ["did-the-task"]);
    expect(flaggedWhyPartsOf(judge, false)).toEqual({ lead: "AI judge, Did the task:", words: "private reason for did-the-task" });
    expect(flaggedByOf(judge)).toBe("Judge: failed");
    expect(flaggedWhyPartsOf(flaggedScore("s4", "judge", "run_4"), false)).toEqual({ lead: "AI judge:", words: "failed." });
    expect(flaggedWhyPartsOf(flaggedScore("s7", "run-health", "run_7"), false)).toEqual({ lead: "Automatic check:", words: "failed." });
    const thumbs = flaggedScore("s3", "feedback", "run_3");
    expect(flaggedWhyPartsOf(thumbs, true)).toEqual({
      lead: "Your thumbs down:",
      words: "\u201cthe conversation said something private\u201d",
    });
    expect(flaggedByOf(thumbs)).toBe("Thumbs down");
    expect(flaggedWhyPartsOf(flaggedScore("s6", "latency", "run_6", ["slow"]), false).words).toBe("private reason for slow");
    expect(flaggedByOf(flaggedScore("s6", "latency", "run_6", ["slow"]))).toBe("latency failed");
  });

  it("keeps another member's note theirs, and says when the viewer left none", () => {
    const thumbs = flaggedScore("s3", "feedback", "run_3");
    expect(flaggedWhyPartsOf(thumbs, false)).toEqual({ lead: "", words: "Thumbs down from another member" });
    const bare = flaggedScore("s5", "feedback", "run_5", [], VERSION_HASH, "");
    expect(flaggedWhyPartsOf(bare, true)).toEqual({ lead: "", words: "Your thumbs down, with no note." });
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

  it("counts a case listed with no tries from its arm's summary, the arm without a plugin passing only when every graded try did", () => {
    const listed = asListed(agentEvalRunWith([], { id: "listed", version: "v", evals: [{ slug: "own", cases: [{ name: "a", score: 0 }] }] }));
    const target = listed.status!.evals[0]!.cases[0]!.targets[0]!;
    target.withPlugin!.gradedTries = 3;
    target.withPlugin!.perfectRuns = 2;
    target.withoutPlugin = { ...target.withPlugin!, gradedTries: 2, perfectRuns: 2, tries: [] };
    const source = { set: "agent" as const, plugin: "", slug: "" };
    const test = listed.status!.evals[0]!.cases[0]!;
    expect(caseResultOf(test, source, "listed")).toMatchObject({ passed: false, tries: 3, triesPassed: 2, why: "" });
    expect(caseResultOf(test, source, "listed", "without")).toMatchObject({ passed: true, tries: 2, triesPassed: 2 });
  });

  it("names the runs whose failed results lack a reason, and takes each reason from its run read whole", () => {
    const whole = agentEvalRunWith([], { id: "failed", version: "v", evals: [{ slug: "own", cases: [{ name: "a", score: 0 }] }] });
    whole.status!.evals[0]!.cases[0]!.targets[0]!.withPlugin!.tries[0]!.failure = "put it in April";
    const results = latestFinishedEvalByVersion([asListed(whole)]);
    expect(failedRunIdsOf(results)).toEqual(["failed"]);
    expect(withReasonsFrom(results, new Map()).get("v")?.cases[0]?.why).toBe("");
    expect(withReasonsFrom(results, new Map([["failed", whole]])).get("v")?.cases[0]).toMatchObject({ passed: false, tries: 1, why: "put it in April" });
    expect(failedRunIdsOf(latestFinishedEvalByVersion([whole]))).toEqual([]);
  });

  it("takes a plugin's failed case's reason from that plugin's cases in the run read whole", () => {
    const whole = agentEvalRunWith([{ slug: "ledger-tools", cases: [{ name: "a", score: 0 }] }], { id: "plugged", version: "v", evals: [{ slug: "own", cases: [{ name: "a", score: 1 }] }] });
    whole.status!.plugins[0]!.cases[0]!.targets[0]!.withPlugin!.tries[0]!.failure = "looked up the wrong vendor";
    const results = withReasonsFrom(latestFinishedEvalByVersion([asListed(whole)]), new Map([["plugged", whole]]));
    expect(results.get("v")?.cases.map((result) => [result.set, result.caseName, result.why])).toEqual([
      ["agent", "a", ""],
      ["plugin", "a", "looked up the wrong vendor"],
    ]);
  });

  it("lists a case that ran and wasn't graded apart from every result, and owes its reason a whole read", () => {
    const whole = agentEvalRunWith([], { id: "unjudged", version: "v", evals: [{ slug: "own", cases: [{ name: "a", score: 0 }, { name: "b", score: 1 }] }] });
    for (const attempt of whole.status!.evals[0]!.cases[0]!.targets[0]!.withPlugin!.tries) {
      attempt.state = EvalRunTryState.not_graded;
      attempt.notGradedReason = "the judge's answer couldn't be read";
    }
    whole.status!.evals[0]!.cases[0]!.targets[0]!.withPlugin!.gradedTries = 0;
    const results = latestFinishedEvalByVersion([asListed(whole)]);
    // Counted in no rate, and never "not run": the case ran.
    expect(results.get("v")).toMatchObject({ rate: { rate: 1, count: 1 }, notGraded: [{ set: "agent", caseName: "a", why: "", runId: "unjudged" }] });
    expect(results.get("v")?.cases.map((result) => result.caseName)).toEqual(["b"]);
    expect(failedRunIdsOf(results)).toEqual(["unjudged"]);
    expect(withReasonsFrom(results, new Map([["unjudged", whole]])).get("v")?.notGraded).toEqual([
      { set: "agent", plugin: "", caseName: "a", why: "the judge's answer couldn't be read", runId: "unjudged" },
    ]);
  });

  it("keeps a version none of whose cases was graded, with no rate", () => {
    const whole = agentEvalRunWith([], { id: "unjudged", version: "v", evals: [{ slug: "own", cases: [{ name: "a", score: 0 }] }] });
    for (const attempt of whole.status!.evals[0]!.cases[0]!.targets[0]!.withPlugin!.tries) attempt.state = EvalRunTryState.not_graded;
    whole.status!.evals[0]!.cases[0]!.targets[0]!.withPlugin!.gradedTries = 0;
    expect(latestFinishedEvalByVersion([whole]).get("v")).toMatchObject({ rate: null, cases: [], notGraded: [{ caseName: "a" }] });
  });

  it("drops a not-graded listing whose tries the whole read shows only planned: it didn't run", () => {
    const whole = agentEvalRunWith([], { id: "stopped", version: "v", evals: [{ slug: "own", cases: [{ name: "a", score: 0 }] }] });
    for (const attempt of whole.status!.evals[0]!.cases[0]!.targets[0]!.withPlugin!.tries) attempt.state = EvalRunTryState.pending;
    whole.status!.evals[0]!.cases[0]!.targets[0]!.withPlugin!.gradedTries = 0;
    const results = latestFinishedEvalByVersion([asListed(whole)]);
    expect(results.get("v")?.notGraded).toHaveLength(1);
    expect(withReasonsFrom(results, new Map([["stopped", whole]])).get("v")?.notGraded).toEqual([]);
  });

  it("lists an own case and a plugin's that weren't graded, own first, the plugin's reason from that plugin's cases", () => {
    const whole = agentEvalRunWith([{ slug: "ledger-tools", cases: [{ name: "p", score: 0 }] }], { id: "both", version: "v", evals: [{ slug: "own", cases: [{ name: "a", score: 0 }] }] });
    for (const source of [whole.status!.plugins[0]!, whole.status!.evals[0]!]) {
      const side = source.cases[0]!.targets[0]!.withPlugin!;
      side.gradedTries = 0;
      for (const attempt of side.tries) {
        attempt.state = EvalRunTryState.not_graded;
        attempt.notGradedReason = source === whole.status!.evals[0] ? "the judge's answer couldn't be read" : "the try couldn't start";
      }
    }
    const results = latestFinishedEvalByVersion([asListed(whole)]);
    expect(results.get("v")?.notGraded?.map((unscored) => [unscored.set, unscored.caseName])).toEqual([
      ["agent", "a"],
      ["plugin", "p"],
    ]);
    expect(withReasonsFrom(results, new Map([["both", whole]])).get("v")?.notGraded?.map((unscored) => unscored.why)).toEqual([
      "the judge's answer couldn't be read",
      "the try couldn't start",
    ]);
  });

  it("keeps a not-graded case's reason once known, and the list's word for a run not read whole", () => {
    const known = { set: "agent" as const, plugin: "", caseName: "a", why: "the try couldn't start", runId: "read" };
    const unread = { set: "agent" as const, plugin: "", caseName: "b", why: "", runId: "unread" };
    const results = new Map([["v", { rate: null, cases: [], notGraded: [known, unread] }]]);
    const other = agentEvalRunWith([], { id: "read", version: "v" });
    expect(withReasonsFrom(results as never, new Map([["read", other]])).get("v")?.notGraded).toEqual([known, unread]);
  });

  it("calls a case not graded only when it ran: never one a run didn't reach, or one some try graded", () => {
    const source = { set: "agent" as const, plugin: "", slug: "own" };
    const run = agentEvalRunWith([], { id: "r", version: "v", evals: [{ slug: "own", cases: [{ name: "a", score: 0 }] }] });
    const test = run.status!.evals[0]!.cases[0]!;
    test.notRunReason = "the run was cancelled first";
    expect(caseNotGradedOf(test, source, "r")).toBeUndefined();
    test.notRunReason = "";
    test.targets[0]!.notRunReason = "not selected";
    expect(caseNotGradedOf(test, source, "r")).toBeUndefined();
    test.targets[0]!.notRunReason = "";
    const listed = asListed(run).status!.evals[0]!.cases[0]!;
    listed.targets[0]!.withPlugin!.gradedTries = 1;
    expect(caseNotGradedOf(listed, source, "r")).toBeUndefined();
  });

  it("counts no case of a source that didn't run as not graded", () => {
    const run = agentEvalRunWith([{ slug: "ledger-tools", cases: [{ name: "p", score: 0 }] }], { id: "r", version: "v" });
    const side = run.status!.plugins[0]!.cases[0]!.targets[0]!.withPlugin!;
    side.gradedTries = 0;
    for (const attempt of side.tries) attempt.state = EvalRunTryState.not_graded;
    expect(casesNotGradedIn(run)).toBe(1);
    run.status!.plugins[0]!.notRunReason = "not selected";
    expect(casesNotGradedIn(run)).toBe(0);
  });

  it("counts none for a run that stopped partway: its listing can't tell a case never reached from one not graded", () => {
    const stopped = agentEvalRunWith([], { id: "r", version: "v", phase: EvalRunPhase.partial, evals: [{ slug: "own", cases: [{ name: "a", score: 1 }, { name: "b", score: 0 }] }] });
    const side = stopped.status!.evals[0]!.cases[1]!.targets[0]!.withPlugin!;
    side.gradedTries = 0;
    for (const attempt of side.tries) attempt.state = EvalRunTryState.pending;
    expect(casesNotGradedIn(asListed(stopped))).toBe(0);
  });

  it("reads an older run's grade over a newer run that didn't grade the case", () => {
    const own = [{ slug: "own", cases: [{ name: "a", score: 1 }] }];
    const newer = agentEvalRunWith([], { id: "newer", version: "v", evals: own });
    for (const attempt of newer.status!.evals[0]!.cases[0]!.targets[0]!.withPlugin!.tries) attempt.state = EvalRunTryState.not_graded;
    newer.status!.evals[0]!.cases[0]!.targets[0]!.withPlugin!.gradedTries = 0;
    const older = agentEvalRunWith([], { id: "older", version: "v", evals: own });
    const latest = latestFinishedEvalByVersion([newer, older]).get("v");
    expect(latest?.cases.map((result) => [result.caseName, result.runId])).toEqual([["a", "older"]]);
    expect(latest?.notGraded).toBeUndefined();
  });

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

describe("runsAsTheVersion", () => {
  it("counts a going or finished run on the agent's own models, and none on another model or with a plugin it doesn't attach", () => {
    const own = { slug: "ledger", cases: [{ name: "a", score: 1 }] };
    expect(runsAsTheVersion(agentEvalRunWith([own], { phase: EvalRunPhase.running }))).toBe(true);
    expect(runsAsTheVersion(agentEvalRunWith([own], { phase: EvalRunPhase.completed }))).toBe(true);
    expect(
      runsAsTheVersion(agentEvalRunWith([own], { phase: EvalRunPhase.running, targets: [create(EvalRunTargetSchema, { modelName: "claude-opus-4.8" })] })),
    ).toBe(false);
    expect(runsAsTheVersion(agentEvalRunWith([{ ...own, attached: false }], { phase: EvalRunPhase.running, compared: "ledger" }))).toBe(false);
    expect(runsAsTheVersion(agentEvalRunWith([own], { phase: EvalRunPhase.running, compared: "ledger" }))).toBe(true);
  });
});
