/**
 * Pins the pure rules of "Make a test case": the case name follows the
 * server's suggestion and steps past a taken one within a slug; the
 * agent's own eval is `<slug>-evals` within a slug; refusals read as who
 * may; what went wrong prefers the person's own thumbs-down note over the
 * judge; an eval run's one case reads as running, ended or not run, each
 * try with its reason.
 */
import { describe, expect, it } from "vitest";
import { create } from "@bufbuild/protobuf";
import { EvalRunSchema } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import {
  EvalRunPhase,
  EvalRunTryState,
} from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { StigmerError } from "@stigmer/client";
import {
  caseNameAttempt,
  caseRunViewOf,
  oneLine,
  ownEvalSlug,
  runRefusalText,
  saveRefusalText,
  suggestCaseName,
  wentWrongOf,
} from "../test-case-view.js";

describe("the case's name", () => {
  it("follows the server's suggestion from the request", () => {
    expect(suggestCaseName("Write the Q3 variance report!")).toBe(
      "write-the-q3-variance-report",
    );
    expect(suggestCaseName("¿?")).toBe("case-from-run");
    expect(suggestCaseName("mocks")).toBe("mocks-case");
    expect(suggestCaseName("a".repeat(60))).toBe("a".repeat(48));
    expect(
      suggestCaseName(
        "one two three four five six seven eight nine ten eleven",
      ),
    ).toBe("one-two-three-four-five-six-seven-eight-nine-ten");
  });

  it("steps past a taken name within a slug", () => {
    expect(caseNameAttempt("report", 0)).toBe("report");
    expect(caseNameAttempt("report", 1)).toBe("report-2");
    expect(caseNameAttempt(`${"a".repeat(62)}-`, 2)).toBe(
      `${"a".repeat(61)}-3`,
    );
    expect(caseNameAttempt(`${"a".repeat(60)}-b`, 1)).toBe(
      `${"a".repeat(60)}-2`,
    );
  });
});

describe("the agent's own eval", () => {
  it("is the agent's slug and -evals, cut to fit a slug", () => {
    expect(ownEvalSlug("variance-reporter")).toBe("variance-reporter-evals");
    expect(ownEvalSlug("a".repeat(63))).toBe(`${"a".repeat(57)}-evals`);
    expect(ownEvalSlug(`${"a".repeat(56)}-b`)).toBe(`${"a".repeat(56)}-evals`);
  });
});

describe("refusals", () => {
  it("say who may", () => {
    const denied = new StigmerError("permission-denied", "no", 7);
    expect(saveRefusalText(denied, "x-evals", true)).toBe(
      "Only people who may create agents in this organization can make an eval.",
    );
    expect(saveRefusalText(denied, "x-evals", false)).toBe(
      "Only editors of x-evals can add to it.",
    );
    expect(
      saveRefusalText(
        new StigmerError("already-exists", "taken", 6),
        "x-evals",
        false,
      ),
    ).toBe("x-evals already holds a case of that name.");
    expect(saveRefusalText(new Error("offline"), "x-evals", false)).toBe(
      "The test could not be saved: offline",
    );
    expect(runRefusalText(denied, "x")).toBe(
      "Only editors of x can run its tests.",
    );
    expect(runRefusalText(new Error("over the limit"), "x")).toBe(
      "The test could not be started: over the limit",
    );
  });
});

describe("what went wrong", () => {
  const judge = [
    { failed: false, reason: "fine" },
    { failed: true, reason: "  it wrote\nno report " },
  ];

  it("is the person's own thumbs-down note first, else the judge's first failing reason, on one line", () => {
    expect(
      wentWrongOf(
        { thumbsDown: true, comment: "asked instead of writing" },
        judge,
      ),
    ).toEqual({
      text: "asked instead of writing",
      from: "note",
    });
    expect(wentWrongOf({ thumbsDown: false, comment: "great" }, judge)).toEqual(
      { text: "it wrote no report", from: "judge" },
    );
    expect(wentWrongOf({ thumbsDown: true, comment: "  " }, judge)).toEqual({
      text: "it wrote no report",
      from: "judge",
    });
    expect(wentWrongOf(null, [])).toBeNull();
    expect(oneLine("x".repeat(600))).toHaveLength(500);
  });
});

describe("an eval run's one case", () => {
  function evalRun(
    phase: EvalRunPhase,
    tries: {
      state: EvalRunTryState;
      failure?: string;
      error?: string;
      notGradedReason?: string;
    }[],
    extra: { notRun?: string; passed?: boolean } = {},
  ) {
    return create(EvalRunSchema, {
      status: {
        phase,
        triesTotal: 3,
        evals: [
          {
            cases: [
              { caseName: "other", targets: [] },
              {
                caseName: "mine",
                notRunReason: extra.notRun ?? "",
                targets: [
                  {
                    passed: extra.passed ?? false,
                    withPlugin: {
                      tries: tries.map((t, index) => ({ index: index + 1, ...t })),
                    },
                  },
                ],
              },
            ],
          },
        ],
      },
    });
  }

  it("reads as running while the eval run runs, counting finished tries", () => {
    const view = caseRunViewOf(
      evalRun(EvalRunPhase.running, [
        { state: EvalRunTryState.graded },
        { state: EvalRunTryState.running },
        { state: EvalRunTryState.pending },
      ]),
      "mine",
    );
    expect(view).toMatchObject({ kind: "running", finished: 1, total: 3 });
  });

  it("reads each try's verdict and reason once it has ended", () => {
    const view = caseRunViewOf(
      evalRun(EvalRunPhase.completed, [
        { state: EvalRunTryState.graded },
        { state: EvalRunTryState.graded, failure: "criteria: no report" },
        {
          state: EvalRunTryState.not_graded,
          notGradedReason: "the judge's model has no key in this organization",
        },
        { state: EvalRunTryState.graded, error: "the sandbox did not start" },
      ]),
      "mine",
    );
    expect(view).toEqual({
      kind: "ended",
      passed: false,
      passedTries: 1,
      total: 4,
      tries: [
        { index: 1, runId: "", verdict: "passed", why: "" },
        { index: 2, runId: "", verdict: "failed", why: "criteria: no report" },
        {
          index: 3,
          runId: "",
          verdict: "not graded",
          why: "the judge's model has no key in this organization",
        },
        {
          index: 4,
          runId: "",
          verdict: "error",
          why: "the sandbox did not start",
        },
      ],
    });
  });

  it("reads as not run, with why, when the case never ran", () => {
    expect(
      caseRunViewOf(
        evalRun(EvalRunPhase.failed, [], { notRun: "the case did not load" }),
        "mine",
      ),
    ).toEqual({
      kind: "not-run",
      reason: "the case did not load",
    });
    expect(
      caseRunViewOf(evalRun(EvalRunPhase.completed, []), "absent"),
    ).toEqual({
      kind: "not-run",
      reason: "The eval run ended without running the case.",
    });
  });
});
