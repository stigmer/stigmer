/**
 * Pins the two pure rules of an eval's case sources:
 *
 *   - caseSourcesOf (push.ts): a push keeps the stored sources whose case
 *     the folder still holds, by every case it reads and not only the
 *     listed summary; adds the one an add from a run hands in; keeps one
 *     source per case name, the latest; and keeps the newest 200;
 *   - ranCase (cases-by-session.ts): an eval run ran a case when its status
 *     names the eval with the case; before its status names any eval, when
 *     its spec asks for the eval (by id, or by slug with no id) and its case
 *     glob takes the case.
 */
import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import { readEvalFolder } from "@stigmer/plugin-package";
import { EvalCaseSourceSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/status_pb";
import type { EvalCaseSource } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/status_pb";
import { EvalRunSchema } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";

import { openArchiveFiles } from "../../../archive/open-files.js";
import { writeArchive } from "../../../archive/write.js";
import { ranCase } from "../cases-by-session.js";
import { EVAL_MAX_CASE_SOURCES, caseSourcesOf } from "../push.js";

const encoder = new TextEncoder();
const JUDGE = "---\ntype: llm\n---\n\nPASS if the reply answers.\n";

function suiteOf(...names: string[]) {
  const archive = writeArchive(
    names.flatMap((name) => [
      { path: `${name}/prompt.md`, bytes: encoder.encode(`The ${name} case.\n`) },
      { path: `${name}/graders/judge.md`, bytes: encoder.encode(JUDGE) },
    ]),
  );
  return readEvalFolder(openArchiveFiles(archive, "eval").files);
}

function source(caseName: string, runId = `run_${caseName}`): EvalCaseSource {
  return create(EvalCaseSourceSchema, { caseName, runId, sessionId: "ses_1" });
}

describe("caseSourcesOf", () => {
  it("keeps the stored sources the folder still holds, drops the rest, and adds the new one last", () => {
    const kept = caseSourcesOf([source("a"), source("gone"), source("b")], source("c"), suiteOf("a", "b", "c"));
    expect(kept.map((s) => s.caseName)).toEqual(["a", "b", "c"]);
  });

  it("keeps a client's push's sources unchanged when every case stays", () => {
    const stored = [source("a"), source("b")];
    expect(caseSourcesOf(stored, undefined, suiteOf("a", "b", "other"))).toEqual(stored);
  });

  it("keeps one source per case name, the latest", () => {
    const kept = caseSourcesOf([source("a", "run_old"), source("b")], source("a", "run_new"), suiteOf("a", "b"));
    expect(kept.map((s) => [s.caseName, s.runId])).toEqual([
      ["b", "run_b"],
      ["a", "run_new"],
    ]);
  });

  it("checks against every case the folder reads, past the summary's 200, and keeps the newest 200 sources", () => {
    const names = Array.from({ length: EVAL_MAX_CASE_SOURCES + 5 }, (_, i) => `case-${String(i).padStart(3, "0")}`);
    const suite = suiteOf(...names);
    const kept = caseSourcesOf(names.slice(0, -1).map((name) => source(name)), source(names[names.length - 1]!), suite);
    expect(kept).toHaveLength(EVAL_MAX_CASE_SOURCES);
    expect(kept[kept.length - 1]?.caseName).toBe(names[names.length - 1]);
    expect(kept[0]?.caseName).toBe(names[5]);
  });
});

function evalRun(init: Parameters<typeof create<typeof EvalRunSchema>>[1]): EvalRun {
  return create(EvalRunSchema, init);
}

const ENTRY = { evalId: "evl_1", evalSlug: "budget-evals", caseName: "overall-budget-status-check" };

describe("ranCase", () => {
  it("reads a started run from its status: the eval by id, with the case", () => {
    expect(ranCase(evalRun({ status: { evals: [{ evalId: "evl_1", cases: [{ caseName: ENTRY.caseName }] }] } }), ENTRY)).toBe(true);
    expect(ranCase(evalRun({ status: { evals: [{ evalId: "evl_1", cases: [{ caseName: "another" }] }] } }), ENTRY)).toBe(false);
    expect(ranCase(evalRun({ status: { evals: [{ evalId: "evl_2", cases: [{ caseName: ENTRY.caseName }] }] } }), ENTRY)).toBe(false);
  });

  it("reads a pending run from its spec: the eval by id or slug, and a glob that takes the case", () => {
    const byId = { case: "eval" as const, value: { id: "evl_1" } };
    const bySlug = { case: "eval" as const, value: { slug: "budget-evals" } };
    expect(ranCase(evalRun({ spec: { cases: [{ source: byId }], caseGlob: ENTRY.caseName } }), ENTRY)).toBe(true);
    expect(ranCase(evalRun({ spec: { cases: [{ source: bySlug }], caseGlob: "overall-*" } }), ENTRY)).toBe(true);
    expect(ranCase(evalRun({ spec: { cases: [{ source: bySlug }] } }), ENTRY)).toBe(true);
    expect(ranCase(evalRun({ spec: { cases: [{ source: byId }], caseGlob: "other-*" } }), ENTRY)).toBe(false);
    expect(ranCase(evalRun({ spec: { cases: [{ source: { case: "eval", value: { id: "evl_2", slug: "budget-evals" } } }] } }), ENTRY)).toBe(false);
    expect(ranCase(evalRun({ spec: { cases: [{ source: { case: "plugin", value: { slug: "budget-evals" } } }] } }), ENTRY)).toBe(false);
    expect(ranCase(evalRun({ spec: {} }), ENTRY)).toBe(false);
  });
});
