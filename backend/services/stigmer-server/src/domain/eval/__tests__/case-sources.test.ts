/**
 * Pins the two pure rules of an eval's case sources:
 *
 *   - caseSourcesOf (push.ts): a push keeps the stored sources whose case
 *     the folder still holds, by every case it reads and not only the
 *     listed summary; adds the one an add from a run hands in; keeps one
 *     source per case name, the latest; and keeps the newest 200;
 *   - ranCase (cases-by-session.ts): an eval run ran a case when its status
 *     names the eval with the case; while pending, when its spec asks for
 *     the eval (by id, or by slug with no id) and its case glob takes the
 *     case; one that ended before planning ran nothing;
 *   - mayViewEvalRun (cases-by-session.ts): an eval run is asked can_view
 *     on itself, an authorizer that cannot decide is an internal fault, and
 *     the server acting as itself is let through unasked;
 *   - defaultCaseName (case-from-run.ts): an unnamed case is named after the
 *     conversation's title, else, when there is none or it has no letters
 *     or digits, after the request.
 */
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";

import { readEvalFolder } from "@stigmer/plugin-package";
import { EvalCaseSourceSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/status_pb";
import type { EvalCaseSource } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/status_pb";
import { EvalRunSchema } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunPhase } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";

import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { IamPermission } from "@stigmer/apis/ai/stigmer/iam/v1/enum_pb";

import { openArchiveFiles } from "../../../archive/open-files.js";
import type { Authorizer, AuthzCheck, AuthzDecision } from "../../../extensions/authorizer.js";
import type { CallerIdentity } from "../../../extensions/identity.js";
import { writeArchive } from "../../../archive/write.js";
import { DEFAULT_CASE_NAME, defaultCaseName } from "../case-from-run.js";
import { mayViewEvalRun, ranCase } from "../cases-by-session.js";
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
    const pending = { phase: EvalRunPhase.pending };
    expect(ranCase(evalRun({ spec: { cases: [{ source: byId }], caseGlob: ENTRY.caseName }, status: pending }), ENTRY)).toBe(true);
    expect(ranCase(evalRun({ spec: { cases: [{ source: bySlug }], caseGlob: "overall-*" }, status: pending }), ENTRY)).toBe(true);
    expect(ranCase(evalRun({ spec: { cases: [{ source: bySlug }] }, status: pending }), ENTRY)).toBe(true);
    expect(ranCase(evalRun({ spec: { cases: [{ source: byId }], caseGlob: "other-*" }, status: pending }), ENTRY)).toBe(false);
    expect(ranCase(evalRun({ spec: { cases: [{ source: { case: "eval", value: { id: "evl_2", slug: "budget-evals" } } }] }, status: pending }), ENTRY)).toBe(false);
    expect(ranCase(evalRun({ spec: { cases: [{ source: { case: "plugin", value: { slug: "budget-evals" } } }] }, status: pending }), ENTRY)).toBe(false);
    expect(ranCase(evalRun({ spec: {}, status: pending }), ENTRY)).toBe(false);
  });

  it("counts no run that ended before it planned a case, whatever its spec asked for", () => {
    const asked = { cases: [{ source: { case: "eval" as const, value: { id: "evl_1" } } }], caseGlob: ENTRY.caseName };
    for (const phase of [EvalRunPhase.failed, EvalRunPhase.partial]) {
      expect(ranCase(evalRun({ spec: asked, status: { phase } }), ENTRY)).toBe(false);
    }
  });
});

describe("defaultCaseName", () => {
  it("names a case after the conversation's title, else after the request", () => {
    expect(defaultCaseName("Overall Budget Status Check", "How is the budget doing?")).toBe("overall-budget-status-check");
    expect(defaultCaseName("", "How is the budget doing?")).toBe("how-is-the-budget-doing");
    expect(defaultCaseName("   ", "How is the budget doing?")).toBe("how-is-the-budget-doing");
    expect(defaultCaseName("✓ ✓", "How is the budget doing?")).toBe("how-is-the-budget-doing");
    expect(defaultCaseName("", "")).toBe(DEFAULT_CASE_NAME);
  });
});

describe("mayViewEvalRun", () => {
  const person: CallerIdentity = { identityId: "acc_1", callerClass: "user", issuer: "https://issuer.test", rawToken: "t" };
  const answering = (decision: AuthzDecision): { authorizer: Authorizer; asked: AuthzCheck[] } => {
    const asked: AuthzCheck[] = [];
    return { asked, authorizer: { authorize: (_caller, check) => { asked.push(check); return Promise.resolve(decision); } } };
  };

  it("asks can_view on the eval run itself, and answers the authorizer's allow or deny", async () => {
    const allow = answering({ kind: "allow" });
    expect(await mayViewEvalRun(allow.authorizer, person, "evr_1")).toBe(true);
    expect(allow.asked).toEqual([{ permission: IamPermission.can_view, resourceKind: ApiResourceKind.eval_run, resourceId: "evr_1" }]);
    expect(await mayViewEvalRun(answering({ kind: "deny", reason: "no" }).authorizer, person, "evr_1")).toBe(false);
  });

  it("answers an authorizer that cannot decide as an internal fault, never a denial", async () => {
    const down: Authorizer = { authorize: () => Promise.reject(new Error("engine down")) };
    const failure = await mayViewEvalRun(down, person, "evr_1").catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ConnectError);
    expect((failure as ConnectError).code).toBe(Code.Internal);
  });

  it("lets the server acting as itself through without asking", async () => {
    const never: Authorizer = { authorize: () => Promise.reject(new Error("not asked")) };
    expect(await mayViewEvalRun(never, { ...person, callerClass: "internal" }, "evr_1")).toBe(true);
  });
});

