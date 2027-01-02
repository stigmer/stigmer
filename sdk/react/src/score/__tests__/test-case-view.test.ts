/**
 * Pins the pure rules of "Make a test case": the case name follows the
 * server's suggestion and steps past a taken one within a slug; a test
 * from a conversation that ran no agent, or ran in another organization
 * than its agent's, is download only, and says why; refusals read as who
 * may; what went wrong prefers the person's own thumbs-down note over the
 * judge; an eval run's one case reads as running, ended or not run, each
 * try with its reason, including a mock abort or a graded timeout.
 * The case is named after the conversation's title
 * when it has one and called by it; a running test shows one mark per try;
 * a finished one's first reason is its first failed try's. What a
 * conversation holds up to a turn lists each file sent so far once, in the
 * order sent, and counts the turns before it.
 */
import { describe, expect, it } from "vitest";
import { create } from "@bufbuild/protobuf";
import { EvalRunSchema } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import {
  EvalRunPhase,
  EvalRunTryState,
} from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { PENDING_SUBJECT, StigmerError } from "@stigmer/client";
import {
  caseNameAttempt,
  conversationUpTo,
  defaultCaseNameOf,
  caseRunViewOf,
  firstReasonOf,
  downloadOnlyReason,
  oneLine,
  runRefusalText,
  saveRefusalText,
  suggestCaseName,
  testNameOf,
  tryMarksLabel,
  tryMarksOf,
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

describe("where a test may be saved", () => {
  it("joins the agent's cases from a conversation in the agent's own organization", () => {
    expect(downloadOnlyReason("agt_1", "org_acme", "org_acme")).toBeNull();
  });

  it("is download only from a conversation that ran no agent", () => {
    expect(downloadOnlyReason("", "org_acme", "")).toMatch(/^This conversation ran no agent/);
  });

  it("is download only from a conversation in another organization than the agent's", () => {
    expect(downloadOnlyReason("agt_1", "org_customer", "org_acme")).toMatch(
      /^This conversation ran in another organization than the agent's/,
    );
  });

  it("waits on the agent's organization while it is unknown, and leaves the refusal to the permission check", () => {
    expect(downloadOnlyReason("agt_1", "org_acme", "")).toBeNull();
  });
});

describe("refusals", () => {
  it("say who may", () => {
    const denied = new StigmerError("permission-denied", "no", 7);
    expect(saveRefusalText(denied, "x")).toBe(
      "Only editors of x can add tests to it.",
    );
    expect(
      saveRefusalText(new StigmerError("already-exists", "taken", 6), "x"),
    ).toBe("This agent's cases already hold one of that name.");
    expect(saveRefusalText(new Error("offline"), "x")).toBe(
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
      score?: number;
      aborted?: { server: string; tool: string; reason: string };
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
        { state: EvalRunTryState.graded, score: 1 },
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
        { state: EvalRunTryState.graded, score: 1 },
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
        { index: 2, runId: "", verdict: "failed", why: "no report" },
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

  it("counts a graded timeout that passed and explains a mock abort and an ungraded try", () => {
    const view = caseRunViewOf(
      evalRun(EvalRunPhase.completed, [
        { state: EvalRunTryState.graded, score: 1, error: "timed out" },
        { state: EvalRunTryState.graded, aborted: { server: "tracker", tool: "create", reason: "missing title" } },
        { state: EvalRunTryState.graded, score: 0.5 },
        { state: EvalRunTryState.not_graded, error: "timed out", notGradedReason: "judge unavailable" },
      ]),
      "mine",
    );
    expect(view).toMatchObject({
      kind: "ended",
      passedTries: 1,
      tries: [
        { verdict: "passed", why: "" },
        { verdict: "failed", why: "aborted by tracker.create: missing title" },
        { verdict: "failed", why: "" },
        { verdict: "not graded", why: "judge unavailable" },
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

describe("the test is named after its conversation (stigmer/stigmer#3741)", () => {
  it("names the case as the server does: from the title, else (no title, the placeholder, or no letters or digits) from the request", () => {
    expect(defaultCaseNameOf("Overall Budget Status Check", "Just tell me in one sentence whether we are over budget overall.")).toBe(
      "overall-budget-status-check",
    );
    expect(defaultCaseNameOf("  ", "Just tell me.")).toBe("just-tell-me");
    expect(defaultCaseNameOf(PENDING_SUBJECT, "Just tell me.")).toBe("just-tell-me");
    expect(defaultCaseNameOf("!!! ???", "Just tell me.")).toBe("just-tell-me");
    expect(defaultCaseNameOf("", "")).toBe("case-from-run");
  });

  it("calls the test by the title when the case is the title's own, else the title with its case name, else the case name", () => {
    expect(testNameOf("Overall Budget Status Check", "overall-budget-status-check")).toBe("Overall Budget Status Check");
    expect(testNameOf("Overall Budget Status Check", "overall-budget-status-check-2")).toBe(
      "Overall Budget Status Check (overall-budget-status-check-2)",
    );
    expect(testNameOf("", "overall-budget-status-check")).toBe("overall-budget-status-check");
    expect(testNameOf(PENDING_SUBJECT, "just-tell-me")).toBe("just-tell-me");
  });
});

describe("a running test's marks", () => {
  it("names each try as done, running or waiting, one mark per try", () => {
    const tries = [
      { index: 1, verdict: "passed", why: "", runId: "run_t1" },
      { index: 2, verdict: "failed", why: "no file", runId: "run_t2" },
      { index: 3, verdict: "running", why: "", runId: "run_t3" },
    ] as const;
    expect(tryMarksOf(tries, 3)).toEqual(["done", "done", "running"]);
    expect(tryMarksLabel(tryMarksOf(tries, 3))).toBe("Try 1 done, try 2 done, try 3 running");
    expect(tryMarksOf([], 3)).toEqual(["waiting", "waiting", "waiting"]);
    expect(tryMarksLabel(["waiting", "waiting"])).toBe("Try 1 waiting, try 2 waiting");
  });

  it("reads a finished test's first reason from its failed tries", () => {
    expect(
      firstReasonOf([
        { index: 1, verdict: "passed", why: "", runId: "" },
        { index: 2, verdict: "failed", why: "The response writes no variance-report.md file at all.", runId: "" },
        { index: 3, verdict: "failed", why: "Mixed currencies.", runId: "" },
      ]),
    ).toBe("The response writes no variance-report.md file at all.");
    expect(firstReasonOf([{ index: 1, verdict: "failed", why: "criteria: 0 of 3 votes passed: no report file", runId: "" }])).toBe(
      "no report file",
    );
    expect(firstReasonOf([{ index: 1, verdict: "passed", why: "", runId: "" }])).toBe("");
  });
});

describe("conversationUpTo", () => {
  it("lists each file sent so far once, in the order sent, with the turns before each run", () => {
    const run = (id: string, fileIds: string[]) => create(RunSchema, { metadata: { id }, spec: { fileIds } });
    const map = conversationUpTo([run("run_1", ["f1"]), run("run_2", ["f2", "f1"]), run("", ["f3"]), run("run_4", [])]);
    expect(map.get("run_1")).toEqual({ fileIds: ["f1"], earlierTurns: 0 });
    expect(map.get("run_2")).toEqual({ fileIds: ["f1", "f2"], earlierTurns: 1 });
    expect(map.get("run_4")).toEqual({ fileIds: ["f1", "f2", "f3"], earlierTurns: 3 });
    expect(map.size).toBe(3);
  });
});
