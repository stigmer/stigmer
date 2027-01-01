/**
 * Pins Quality's words for one case: the rubric a case made here carries
 * split back into what a good answer does and what it must not do; every
 * other check said from its type, with what it reads when that is not the
 * final answer, and a kind it doesn't know still said rather than failing;
 * the tools a case may use in words, "off" when it lists none; where a
 * case came from, a conversation on its UTC day (the newest source for the
 * name), files in git, or a plugin; a case's name in words ("Late
 * invoice"), found by either form; a good or bad answer's sentence as the
 * end of "It passes if …"; a result as "Passed 3 of 3" or "Failed 2 of 3:
 * <why>"; a running case's tries; a server's sentence as a sentence; and
 * the version message a change to the cases writes, which History splits
 * back into the change and the conversation it came from.
 */
import { describe, expect, it } from "vitest";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { EvalCaseSourceSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/status_pb";
import type { EvalCase, EvalGrader } from "@stigmer/plugin-package";
import { EvalRunCaseSchema, EvalRunTryState } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import type { VersionCaseResult } from "../../../score/quality-view";
import {
  caseChangeMessageOf,
  caseMatches,
  caseTitleOf,
  clauseOf,
  historyWordsOf,
  ranIn,
  resultWordsOf,
  sentenceOf,
  tryProgressOf,
  checkLinesOf,
  checkWordsOf,
  ownCaseFromWords,
  pluginCaseFromWords,
  rubricOf,
  toolWordsOf,
  toolsSentenceOf,
  trimEnd,
} from "../case-words";

function grader(name: string, check: EvalGrader["check"]): EvalGrader {
  return { name, path: `evals/x/graders/${name}.md`, weight: 1, check };
}

function evalCase(graders: readonly EvalGrader[], allowedTools: readonly string[] = []): EvalCase {
  return {
    name: "late-invoice",
    dir: "evals/late-invoice",
    tags: [],
    prompt: "Accrue July's electricity.",
    runs: 3,
    maxTurns: 10,
    timeoutSeconds: 300,
    allowedTools,
    env: {},
    plugins: [],
    context: { addDirs: [] },
    files: [],
    graders,
    mocks: [],
    replays: false,
  };
}

const RUBRIC = grader("criteria", {
  type: "llm",
  criteria: "PASS if the response does this: Proposes one accrual for July.\nFAIL if the response does what the note said went wrong: Posts without asking.\n",
  focus: { kind: "last_message" },
});

describe("a case's rubric", () => {
  it("splits the rubric a case made here carries into its two sentences", () => {
    expect(rubricOf(evalCase([RUBRIC]))).toEqual({ good: "Proposes one accrual for July.", bad: "Posts without asking." });
  });

  it("reads a rubric with no FAIL line, and none on a case without it", () => {
    const passOnly = grader("criteria", { type: "llm", criteria: "PASS if the response does this: Names each trip once.", focus: { kind: "last_message" } });
    expect(rubricOf(evalCase([passOnly]))).toEqual({ good: "Names each trip once.", bad: "" });
    expect(rubricOf(evalCase([grader("tone", { type: "llm", criteria: "polite", focus: { kind: "last_message" } })]))).toBeNull();
  });

  it("lists the rubric's sentences first, then every other check", () => {
    const lines = checkLinesOf(evalCase([RUBRIC, grader("used-lookup", { type: "tool_used", tool: "lookup", min: 1 })]));
    expect(lines).toEqual([
      "An AI judge reads the final answer. It passes if it proposes one accrual for July.",
      "The same judge fails it if it posts without asking.",
      "It uses lookup.",
    ]);
  });
});

describe("a check in words", () => {
  it("says each kind of check as a sentence", () => {
    expect(checkWordsOf(grader("a", { type: "tool_used", tool: "Bash", min: 2 }))).toBe("It uses Bash at least 2 times.");
    expect(checkWordsOf(grader("b", { type: "tool_used", tool: "Bash", min: 0, max: 0 }))).toBe("It never uses Bash.");
    expect(checkWordsOf(grader("c", { type: "file_exists", path: "report.md", exists: true }))).toBe("It leaves a file that matches report.md.");
    expect(checkWordsOf(grader("d", { type: "file_exists", path: "*.tmp", exists: false }))).toBe("It leaves no file that matches *.tmp.");
    expect(
      checkWordsOf(grader("e", { type: "regex", pattern: "July", flags: "", match: { kind: "contains" }, target: { kind: "last_message" } })),
    ).toBe("Its final answer has the text \u201cJuly\u201d.");
    expect(
      checkWordsOf(grader("f", { type: "regex", pattern: "TODO", flags: "", match: { kind: "not_contains" }, target: { kind: "files" } })),
    ).toBe("The files it leaves don\u2019t have the text \u201cTODO\u201d.");
    expect(checkWordsOf(grader("g", { type: "tool_order", before: { tool: "Read" }, after: { tool: "Edit" } }))).toBe("It uses Read before Edit.");
  });

  it("names what a check reads when it is not the final answer", () => {
    expect(
      checkWordsOf(grader("h", { type: "regex", pattern: "approve", flags: "", match: { kind: "contains" }, target: { kind: "trace" } })),
    ).toBe("Its whole conversation has the text \u201capprove\u201d.");
    expect(
      checkWordsOf(grader("i", { type: "regex", pattern: "4100", flags: "", match: { kind: "count", count: 1 }, target: { kind: "file", path: "report.md" } })),
    ).toBe("The file report.md has the text \u201c4100\u201d exactly 1 time.");
    expect(
      checkWordsOf(grader("k", { type: "regex", pattern: "refund", flags: "", match: { kind: "contains" }, target: { kind: "mock_calls" } })),
    ).toBe("Its calls to the stand-ins have the text \u201crefund\u201d.");
    expect(
      checkWordsOf(grader("j", { type: "llm", criteria: "PASS if it posts one entry.", focus: { kind: "mock_calls" } })),
    ).toBe("An AI judge reads its calls to the stand-ins. It passes if it posts one entry.");
  });

  it("says an AI judge's check and a comparison with a past conversation", () => {
    expect(
      checkWordsOf(grader("k", { type: "llm", criteria: "PASS if the report names every account over 10%.\n", focus: { kind: "trace" } })),
    ).toBe("An AI judge reads its whole conversation. It passes if the report names every account over 10%.");
    expect(checkWordsOf(grader("m", { type: "llm", criteria: "PASS if the invoice is put in March, with the reason.", focus: { kind: "last_message" } }))).toBe(
      "An AI judge reads the final answer. It passes if the invoice is put in March, with the reason.",
    );
    expect(checkWordsOf(grader("l", { type: "baseline", baselineFile: "good-run.jsonl", criteria: " It asks before posting. " }))).toBe(
      "An AI judge compares it with a past conversation (good-run.jsonl). It asks before posting.",
    );
  });

  it("still says something for a check or a target of a kind it doesn't know, rather than failing", () => {
    const unknownCheck = { type: "screenshot", path: "page.png" } as unknown as EvalGrader["check"];
    expect(typeof checkWordsOf(grader("m", unknownCheck))).toBe("string");
    const unknownTarget = { kind: "screen" } as unknown as Extract<EvalGrader["check"], { type: "llm" }>["focus"];
    expect(checkWordsOf(grader("n", { type: "llm", criteria: "It is polite.", focus: unknownTarget }))).toMatch(/^An AI judge reads /);
  });
});

describe("what a case works with", () => {
  it("says its tools in words, and that they are off when it lists none", () => {
    expect(toolWordsOf("Read")).toBe("read files");
    expect(toolWordsOf("mcp__github__create_issue")).toBe("use github: create_issue");
    expect(toolWordsOf("mcp__github__*")).toBe("use every github action");
    expect(toolWordsOf("NotebookEdit")).toBe("use NotebookEdit");
    expect(toolsSentenceOf([])).toBe("Its tools are off.");
    expect(toolsSentenceOf(["Read", "Bash"])).toBe("It may read files and run commands.");
    expect(toolsSentenceOf(["Read", "Grep", "Bash"])).toBe("It may read files, search inside files and run commands.");
  });
});

describe("where a case came from", () => {
  it("names the conversation's UTC day for a case made from one, else files in git", () => {
    const sources = [
      create(EvalCaseSourceSchema, { caseName: "late-invoice", runId: "run_1", addedAt: timestampFromDate(new Date("2026-07-17T23:30:00Z")) }),
      create(EvalCaseSourceSchema, { caseName: "late-invoice", runId: "run_2", addedAt: timestampFromDate(new Date("2026-07-18T01:00:00Z")) }),
    ];
    expect(ownCaseFromWords("late-invoice", sources)).toBe("From a conversation, 2026-07-18");
    expect(ownCaseFromWords("two-currencies", sources)).toBe("From files in git");
    expect(pluginCaseFromWords("payroll")).toBe("Came with the plugin payroll");
  });
});

describe("a case's name in words", () => {
  it("reads its folder's name as words, the first capitalised", () => {
    expect(caseTitleOf("late-invoice")).toBe("Late invoice");
    expect(caseTitleOf("two_currencies--again")).toBe("Two currencies again");
    expect(caseTitleOf("x")).toBe("X");
  });

  it("finds a case by its words or its folder's name, whatever the case", () => {
    expect(caseMatches("late-invoice", "late inv")).toBe(true);
    expect(caseMatches("late-invoice", "LATE-INV")).toBe(true);
    expect(caseMatches("late-invoice", "")).toBe(true);
    expect(caseMatches("late-invoice", "rent")).toBe(false);
  });
});

describe("an answer's sentence as the end of It passes if", () => {
  it("puts it first before a verb, lower-cases the first letter, and ends it once", () => {
    expect(clauseOf("Gives the total, and says where each number came from.")).toBe("it gives the total, and says where each number came from.");
    expect(clauseOf("Never posts without asking")).toBe("it never posts without asking.");
    expect(clauseOf("The answer names account 4100.")).toBe("the answer names account 4100.");
    expect(clauseOf("GPT-style totals appear")).toBe("GPT-style totals appear.");
    expect(clauseOf("This is fine.")).toBe("this is fine.");
    expect(clauseOf("  ")).toBe("");
  });
});

describe("a result in words", () => {
  const result = (passed: boolean, triesPassed: number, why = ""): VersionCaseResult => ({
    set: "agent",
    plugin: "",
    caseName: "late-invoice",
    passed,
    tries: 3,
    triesPassed,
    why,
    runId: "evr_1",
  });

  it("says how many tries passed, or failed, with the first failure's why when asked", () => {
    expect(resultWordsOf(result(true, 3))).toBe("Passed 3 of 3");
    expect(resultWordsOf(result(false, 1, "put it in April"))).toBe("Failed 2 of 3");
    expect(resultWordsOf(result(false, 1, "put it in April"), { why: true })).toBe("Failed 2 of 3: put it in April");
    expect(resultWordsOf(result(false, 0), { why: true })).toBe("Failed 3 of 3");
  });

  it("puts a full stop, not a second colon, before a reason led by its check's own name", () => {
    expect(resultWordsOf(result(false, 1, "Posted before approval: used post_adjustment at step 3, where it must not be used"), { why: true })).toBe(
      "Failed 2 of 3. Posted before approval: used post_adjustment at step 3, where it must not be used",
    );
    expect(resultWordsOf(result(false, 1, "never used post_adjustment, which it must use"), { why: true })).toBe(
      "Failed 2 of 3: never used post_adjustment, which it must use",
    );
  });
});

describe("a running case's tries", () => {
  const test = (states: readonly EvalRunTryState[], notRunReason = "") =>
    create(EvalRunCaseSchema, {
      caseName: "late-invoice",
      notRunReason,
      targets: [{ withPlugin: { tries: states.map((state, index) => ({ index: index + 1, state })) } }],
    });

  it("says how many are done once one started, and waiting while all are pending", () => {
    expect(tryProgressOf(test([EvalRunTryState.graded, EvalRunTryState.running, EvalRunTryState.pending]))).toBe("Running, 1 of 3 tries done");
    expect(tryProgressOf(test([EvalRunTryState.pending, EvalRunTryState.pending]))).toBe("Waiting its turn");
    expect(tryProgressOf(test([]))).toBe("Waiting its turn");
    expect(tryProgressOf(test([EvalRunTryState.running]))).toBe("Running, 0 of 1 try done");
  });

  it("says nothing once every try is settled, or for a case that didn't run", () => {
    expect(tryProgressOf(test([EvalRunTryState.graded, EvalRunTryState.not_graded]))).toBe("");
    expect(tryProgressOf(test([EvalRunTryState.pending], "the plugin is gone"))).toBe("");
    expect(tryProgressOf(undefined)).toBe("");
  });
});

describe("whether a case of a run got to a try", () => {
  const tries = (states: readonly EvalRunTryState[]) => states.map((state, index) => ({ index: index + 1, state }));

  it("is false while every try is pending or unnamed, and true once one is running, graded or not graded", () => {
    expect(ranIn(create(EvalRunCaseSchema, { caseName: "late-invoice", targets: [{ withPlugin: { tries: tries([EvalRunTryState.pending, EvalRunTryState.pending]) } }] }))).toBe(false);
    expect(ranIn(create(EvalRunCaseSchema, { caseName: "late-invoice", targets: [{ withPlugin: { tries: [] } }] }))).toBe(false);
    expect(ranIn(create(EvalRunCaseSchema, { caseName: "late-invoice", targets: [{ withPlugin: { tries: tries([EvalRunTryState.unspecified]) } }] }))).toBe(false);
    expect(ranIn(create(EvalRunCaseSchema, { caseName: "late-invoice", targets: [{ withPlugin: { tries: tries([EvalRunTryState.running]) } }] }))).toBe(true);
    expect(ranIn(create(EvalRunCaseSchema, { caseName: "late-invoice", targets: [{ withPlugin: { tries: tries([EvalRunTryState.graded]) } }] }))).toBe(true);
    expect(ranIn(create(EvalRunCaseSchema, { caseName: "late-invoice", targets: [{ withPlugin: { tries: tries([EvalRunTryState.not_graded]) } }] }))).toBe(true);
    expect(ranIn(create(EvalRunCaseSchema, { caseName: "late-invoice", targets: [{ withoutPlugin: { tries: tries([EvalRunTryState.graded]) } }] }))).toBe(true);
    expect(ranIn(create(EvalRunCaseSchema, { caseName: "late-invoice" }))).toBe(false);
  });
});

describe("a server's sentence", () => {
  it("is capitalised and ends with one full stop", () => {
    expect(sentenceOf("the cases' files could not be read")).toBe("The cases' files could not be read.");
    expect(sentenceOf("the eval run's workflow ended without finishing.")).toBe("The eval run's workflow ended without finishing.");
    expect(sentenceOf(" ")).toBe("");
  });
});

describe("a change to the cases in words", () => {
  it("writes the version message for an added, written or removed case", () => {
    expect(caseChangeMessageOf({ act: "added", caseName: "never-wrote-the-report", conversation: "June close, first pass" })).toBe(
      "Added Never wrote the report, from the conversation June close, first pass",
    );
    expect(caseChangeMessageOf({ act: "added", caseName: "late-invoice", conversation: " " })).toBe("Added Late invoice, from a conversation");
    expect(caseChangeMessageOf({ act: "wrote", caseName: "late-invoice" })).toBe("Wrote Late invoice");
    expect(caseChangeMessageOf({ act: "removed", caseName: "late-invoice" })).toBe("Removed Late invoice");
  });

  it("splits a message back into the change and the conversation, sentence-cases another, and calls none Pushed", () => {
    expect(historyWordsOf("Added Never wrote the report, from the conversation June close, first pass")).toEqual({
      title: "Added Never wrote the report",
      from: "from the conversation June close, first pass",
    });
    expect(historyWordsOf("Added Posted without asking, from a conversation")).toEqual({
      title: "Added Posted without asking",
      from: "from a conversation",
    });
    expect(historyWordsOf("case never-wrote-the-report from run run_1")).toEqual({
      title: "Case never-wrote-the-report from run run_1",
      from: "",
    });
    expect(historyWordsOf("")).toEqual({ title: "Pushed", from: "" });
  });
});

describe("trimEnd", () => {
  it("takes off only the trailing characters it is told to, in time linear in a long run of them", () => {
    const isSlash = (character: string) => character === "/";
    expect(trimEnd("files///", isSlash)).toBe("files");
    expect(trimEnd("a/b", isSlash)).toBe("a/b");
    expect(trimEnd("///", isSlash)).toBe("");
    expect(trimEnd("", isSlash)).toBe("");
    // A long run inside the text, which an end-anchored pattern retries from each of its characters.
    const inside = `a${"\t".repeat(50_000)}b`;
    const started = performance.now();
    expect(sentenceOf(inside)).toBe(`A${"\t".repeat(50_000)}b.`);
    expect(clauseOf(inside).endsWith("b.")).toBe(true);
    expect(trimEnd(`a${"/".repeat(50_000)}b`, isSlash)).toHaveLength(50_002);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
