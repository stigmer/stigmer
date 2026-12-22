/**
 * Pins the case a person writes from fields (written-case.ts `writeCase`):
 *
 *   - exactly two files under `<case>/`: `prompt.md`, the question behind
 *     an empty frontmatter block, and `graders/criteria.md`, an `llm`
 *     rubric of the person's PASS line and, when given, their FAIL line,
 *     each on one line and ending in a stop; the case loads through the
 *     library's `readEvalFolder` with no finding and lists no tools;
 *   - with no name given, the case is named from the question by the rule
 *     every surface names a case by, and "written-case" for a question of
 *     no letters or digits; a given name is kept as given;
 *   - a written case's try is granted nothing of its own, even when its
 *     eval run's creator may edit the evals: only the to-do list, `Skill`
 *     withheld, and every server of the agent off (try-run.ts
 *     `tryToolsOf`).
 */
import { describe, expect, it } from "vitest";

import { inMemoryPluginFiles, readEvalFolder } from "@stigmer/plugin-package";
import { create } from "@bufbuild/protobuf";
import { EvalRunSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/spec_pb";

import { tryToolsOf } from "../../eval-run/try-run.js";
import { WRITTEN_CASE_NAME, writeCase } from "../written-case.js";

const decoder = new TextDecoder();

function filesOf(written: ReturnType<typeof writeCase>): Record<string, string> {
  return Object.fromEntries(written.files.map((file) => [file.path, decoder.decode(file.bytes)]));
}

function readBack(written: ReturnType<typeof writeCase>): ReturnType<typeof readEvalFolder> {
  return readEvalFolder(inMemoryPluginFiles(new Map(written.files.map((file) => [file.path, file.bytes]))));
}

describe("writeCase", () => {
  it("writes the question and the rubric, and nothing else, as a case that loads with no tools", () => {
    const written = writeCase({
      caseName: "",
      prompt: "  Is account 4100 over budget this quarter?\n",
      passWhen: "names account 4100 as 7% over budget",
      failWhen: "says the account is within budget",
    });
    expect(written.caseName).toBe("is-account-4100-over-budget-this-quarter");
    expect(filesOf(written)).toEqual({
      "is-account-4100-over-budget-this-quarter/prompt.md": "---\n---\nIs account 4100 over budget this quarter?\n",
      "is-account-4100-over-budget-this-quarter/graders/criteria.md":
        "---\ntype: llm\n---\n\nPASS if the response does this: names account 4100 as 7% over budget.\n" +
        "FAIL if the response does this: says the account is within budget.\n",
    });
    const suite = readBack(written);
    expect(suite.findings).toEqual([]);
    expect(suite.cases.map((evalCase) => [evalCase.name, evalCase.allowedTools, evalCase.graders.length])).toEqual([
      ["is-account-4100-over-budget-this-quarter", [], 1],
    ]);
  });

  it("writes no FAIL line when none is given, so the PASS line alone decides", () => {
    const written = writeCase({ caseName: "pass-only", prompt: "Hi.", passWhen: "greets back!", failWhen: "  " });
    expect(filesOf(written)["pass-only/graders/criteria.md"]).toBe("---\ntype: llm\n---\n\nPASS if the response does this: greets back!\n");
    expect(readBack(written).findings).toEqual([]);
  });

  it("keeps a given name, and names a question of no letters or digits as a written case", () => {
    expect(writeCase({ caseName: "my-case", prompt: "Hello there", passWhen: "x", failWhen: "" }).caseName).toBe("my-case");
    expect(writeCase({ caseName: "", prompt: "¿?", passWhen: "x", failWhen: "" }).caseName).toBe(WRITTEN_CASE_NAME);
    expect(writeCase({ caseName: "", prompt: "Mocks", passWhen: "x", failWhen: "" }).caseName).toBe("mocks-case");
  });

  it("is granted no tool of its own in a try, even when the eval run's creator may edit the evals", () => {
    const [evalCase] = readBack(writeCase({ caseName: "", prompt: "Refund order 1042.", passWhen: "refunds it", failWhen: "" })).cases;
    if (evalCase === undefined) throw new Error("the written case did not load");
    const tools = tryToolsOf(
      evalCase,
      create(EvalRunSpecSchema, { subject: { case: "agentId", value: "agt_1" }, maxCostUsd: 5 }),
      { kind: "eval", caseToolsGranted: true },
      [],
      true,
      [{ slug: "billing", key: "billing" }],
    );
    expect(tools.tools).toEqual(["TodoWrite"]);
    expect(tools.disallowedTools).toEqual(["Skill", "mcp__billing"]);
  });
});
