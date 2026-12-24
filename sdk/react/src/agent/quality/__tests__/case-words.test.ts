/**
 * Pins Quality's words for one case: the rubric a case made here carries
 * split back into what a good answer does and what it must not do; every
 * other check said from its type, with what it reads when that is not the
 * final answer, and a kind it doesn't know still said rather than failing;
 * the tools a case may use in words, "off" when it lists none; and where a
 * case came from, a conversation on its UTC day (the newest source for the
 * name), files in git, or a plugin.
 */
import { describe, expect, it } from "vitest";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { EvalCaseSourceSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/status_pb";
import type { EvalCase, EvalGrader } from "@stigmer/plugin-package";
import {
  checkLinesOf,
  checkWordsOf,
  ownCaseFromWords,
  pluginCaseFromWords,
  rubricOf,
  toolWordsOf,
  toolsSentenceOf,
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
      "An AI judge reads the final answer. It passes if the answer does this: Proposes one accrual for July.",
      "The same judge fails it if it does this: Posts without asking.",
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
