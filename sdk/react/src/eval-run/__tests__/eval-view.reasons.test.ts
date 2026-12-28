/**
 * Why a case failed, and that a case not run yet never reads as failed,
 * as the Evals tab's results read them: a failing case's line names the
 * server's reading of its first failing check (`EvalRunTry.failure`) with
 * how many of its tries did not pass, every try counted as the panel that
 * ran it counts them ("Failed on 3 of 3 tries"), each try says its own,
 * and the judge's vote tally the server writes between the grader's name
 * and its reason is lifted out for display, the name kept; a case none of whose
 * tries has finished reads "Running" or "Not run yet" while the eval run
 * goes on and "Not run" once it ended, never failed; a passing case says
 * nothing more; and how many cases have finished is counted for the
 * results line.
 */
import { describe, expect, it } from "vitest";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import {
  EvalRunPhase,
  EvalRunTryState,
} from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { CASE_RUBRIC_GRADER, caseProgressOf, evalRunSectionsOf, failureReasonOf } from "../eval-view.js";
import { evalRunOf, graded, pending } from "./eval-fixture.reasons.js";

function cellOf(evalRun: EvalRun, name: string) {
  const row = evalRunSectionsOf(evalRun)[0]!.rows.find((each) => each.name === name);
  return row!.cells[0]!;
}

describe("why a case failed", () => {
  const evalRun = evalRunOf(EvalRunPhase.completed, [
    {
      name: "never-wrote-the-report",
      tries: [
        graded(0, "criteria: answered in chat and wrote no report file"),
        graded(0, "criteria: asked which option to use; no report file"),
        graded(0.5, "criteria: wrote a summary in chat and no report file"),
      ],
    },
    { name: "rent-over-budget", passed: true, tries: [graded(1), graded(1), graded(1)] },
  ]);

  it("says a failing case failed, on how many of its tries, and its first try's failure", () => {
    expect(cellOf(evalRun, "never-wrote-the-report").line).toEqual({
      status: "Failed on 3 of 3 tries",
      detail: "answered in chat and wrote no report file",
    });
  });

  it("lists each try with its own result and failure, a partial score before it", () => {
    expect(cellOf(evalRun, "never-wrote-the-report").tries.map((t) => t.summary)).toEqual([
      "failed · answered in chat and wrote no report file",
      "failed · asked which option to use; no report file",
      "failed · 0.50 · wrote a summary in chat and no report file",
    ]);
  });

  it("says nothing more of a case that passed, and each of its tries passed", () => {
    const cell = cellOf(evalRun, "rent-over-budget");
    expect(cell.line).toBeNull();
    expect(cell.tries.map((t) => t.summary)).toEqual(["passed", "passed", "passed"]);
  });

  it("reads a try that scored 1 with a run error as passed, the error a note, as the server counts it", () => {
    const timedOut = evalRunOf(EvalRunPhase.completed, [
      {
        name: "rent-over-budget",
        passed: true,
        tries: [{ ...graded(1), error: "timed out after 300s" }, graded(1), graded(1)],
      },
      { name: "late-invoice", tries: [{ ...graded(0), error: "timed out after 300s" }] },
    ]);
    const passed = cellOf(timedOut, "rent-over-budget");
    expect(passed.line).toBeNull();
    expect(passed.tries.map((t) => t.summary)).toEqual(["passed · timed out after 300s", "passed", "passed"]);
    expect(cellOf(timedOut, "late-invoice").line).toEqual({ status: "Failed on 1 of 1 try", detail: "timed out after 300s" });
  });

  it("counts only the tries that failed, when some passed", () => {
    const mixed = evalRunOf(EvalRunPhase.completed, [
      { name: "late-invoice", tries: [graded(1), graded(0, "criteria: no report file"), graded(1)] },
    ]);
    expect(cellOf(mixed, "late-invoice").line).toEqual({
      status: "Failed on 1 of 3 tries",
      detail: "no report file",
    });
  });

  it("lifts the judge's vote tally off its reason, in the case's line and each try", () => {
    const judged = evalRunOf(EvalRunPhase.completed, [
      {
        name: "budget-status",
        tries: [
          graded(0, "criteria: 0 of 3 votes passed: the reply named no figure for March"),
          graded(0, "criteria: 1 of 3 votes passed: the reply gave no total"),
        ],
      },
    ]);
    const cell = cellOf(judged, "budget-status");
    expect(cell.line).toEqual({ status: "Failed on 2 of 2 tries", detail: "the reply named no figure for March" });
    expect(cell.tries.map((t) => t.summary)).toEqual([
      "failed · the reply named no figure for March",
      "failed · the reply gave no total",
    ]);
  });

  it("counts every try, as the panel that ran it does, a try not graded among those that did not pass", () => {
    const partly = evalRunOf(EvalRunPhase.completed, [
      {
        name: "late-invoice",
        tries: [graded(0, "criteria: no report file"), { state: EvalRunTryState.not_graded, notGradedReason: "platform busy" }],
      },
    ]);
    expect(cellOf(partly, "late-invoice").line).toEqual({
      status: "Failed on 2 of 2 tries",
      detail: "no report file",
    });
  });

  it("says a case whose tries were all not graded was not graded, and why", () => {
    const notGraded = evalRunOf(EvalRunPhase.completed, [
      { name: "late-invoice", tries: [{ state: EvalRunTryState.not_graded, notGradedReason: "platform busy" }] },
    ]);
    expect(cellOf(notGraded, "late-invoice").line).toEqual({ status: "Not graded", detail: "platform busy" });
    const same = evalRunOf(EvalRunPhase.completed, [
      { name: "late-invoice", tries: [1, 2, 3].map(() => ({ state: EvalRunTryState.not_graded, notGradedReason: "the judge's answer couldn't be read" })) },
    ]);
    expect(cellOf(same, "late-invoice").line).toEqual({ status: "Not graded on all 3 tries", detail: "the judge's answer couldn't be read" });
    const mixed = evalRunOf(EvalRunPhase.completed, [
      {
        name: "late-invoice",
        tries: [
          { state: EvalRunTryState.not_graded, notGradedReason: "the judge's answer couldn't be read." },
          { state: EvalRunTryState.not_graded, notGradedReason: "the judge's answer couldn't be read" },
          { state: EvalRunTryState.not_graded, notGradedReason: "the try couldn't start" },
        ],
      },
    ]);
    expect(cellOf(mixed, "late-invoice").line).toEqual({
      status: "Not graded",
      detail: "the judge's answer couldn't be read (2 tries); the try couldn't start (1 try)",
    });
  });
});

describe("a case not run yet is not failed", () => {
  it("reads Running while the eval run runs and no try of the case has finished", () => {
    const evalRun = evalRunOf(EvalRunPhase.running, [{ name: "rent-over-budget", tries: [pending, pending, pending] }]);
    const cell = cellOf(evalRun, "rent-over-budget");
    expect(cell.finishedTries).toBe(0);
    expect(cell.line).toEqual({ status: "Running", detail: "No try finished yet: 3 tries waiting or running." });
  });

  it("counts running tries apart from waiting ones when the server marks them", () => {
    const evalRun = evalRunOf(EvalRunPhase.running, [
      { name: "rent-over-budget", tries: [{ state: EvalRunTryState.running }, { state: EvalRunTryState.running }, pending] },
    ]);
    expect(cellOf(evalRun, "rent-over-budget").line?.detail).toBe("No try finished yet: 2 running, 1 waiting.");
  });

  it("reads Not run yet while the eval run is starting", () => {
    const evalRun = evalRunOf(EvalRunPhase.pending, [{ name: "late-invoice", tries: [pending] }]);
    expect(cellOf(evalRun, "late-invoice").line).toEqual({ status: "Not run yet", detail: "Waiting for a turn." });
  });

  it("reads Not run once the eval run ended before any try of the case finished", () => {
    const evalRun = evalRunOf(EvalRunPhase.partial, [{ name: "late-invoice", tries: [pending, pending] }]);
    expect(cellOf(evalRun, "late-invoice").line).toEqual({
      status: "Not run",
      detail: "No try finished before the eval run ended.",
    });
  });

  it("says how many tries finished while some still run, with the failure so far", () => {
    const evalRun = evalRunOf(EvalRunPhase.running, [
      { name: "never-wrote-the-report", tries: [graded(0, "criteria: no report file"), pending, pending] },
    ]);
    expect(cellOf(evalRun, "never-wrote-the-report").line).toEqual({
      status: "Running, 1 of 3 tries finished",
      detail: "no report file",
    });
  });
});

describe("caseProgressOf", () => {
  it("counts the cases every try of which has finished, of the cases the eval run runs", () => {
    const evalRun = evalRunOf(EvalRunPhase.running, [
      { name: "never-wrote-the-report", tries: [graded(0, "criteria: no report file"), graded(0), graded(0)] },
      { name: "rent-over-budget", tries: [pending, pending, pending] },
      { name: "late-invoice", tries: [graded(1), pending] },
    ]);
    expect(caseProgressOf(evalRunSectionsOf(evalRun))).toEqual({ finished: 1, listed: 3 });
  });
});

describe("failureReasonOf", () => {
  it("lifts the vote tally out of a judge's reason, keeping a grader's name", () => {
    expect(failureReasonOf("tone: 1 of 3 votes passed: too curt")).toBe("tone: too curt");
  });

  it("keeps a grader's name that holds spaces, so two judges stay apart", () => {
    expect(failureReasonOf("tone check: 1 of 3 votes passed: too curt")).toBe("tone check: too curt");
    expect(failureReasonOf("one vote: 0 of 1 vote passed: no total")).toBe("one vote: no total");
  });

  it("drops the name of the rubric a test made from an answer writes, judged or not", () => {
    expect(CASE_RUBRIC_GRADER).toBe("criteria");
    expect(failureReasonOf("criteria: 0 of 3 votes passed: no figure for March")).toBe("no figure for March");
    expect(failureReasonOf("criteria: no report file")).toBe("no report file");
  });

  it("keeps every other grader's name, and leaves the rest as the server wrote it", () => {
    expect(failureReasonOf("skill-fired: Skill was never used")).toBe("skill-fired: Skill was never used");
    expect(failureReasonOf("criteria check: no report file")).toBe("criteria check: no report file");
    expect(failureReasonOf("timed out after 300s")).toBe("timed out after 300s");
    expect(failureReasonOf("")).toBe("");
  });

  it("leads with a check's own name, and reads an unnamed check's reason alone", () => {
    expect(failureReasonOf("Posted before approval: used post_adjustment at step 3, where it must not be used")).toBe(
      "Posted before approval: used post_adjustment at step 3, where it must not be used",
    );
    expect(failureReasonOf("grader-2: used post_adjustment at step 3, where it must not be used")).toBe(
      "used post_adjustment at step 3, where it must not be used",
    );
    expect(failureReasonOf("grader-2b: kept")).toBe("grader-2b: kept");
  });
});
