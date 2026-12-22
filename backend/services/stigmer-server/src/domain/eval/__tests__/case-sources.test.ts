/**
 * Pins the two pure rules of an eval's case sources:
 *
 *   - caseSourcesOf (push.ts): a push keeps the stored sources whose case
 *     the folder still holds, by every case it reads and not only the
 *     listed summary; adds the one an add from a run hands in; keeps one
 *     source per case name, the latest; and keeps the newest 200;
 *   - ranCase (cases-by-session.ts): an eval run ran a case when its status
 *     names the agent's evals with the case; while pending, when its spec
 *     runs the agent's evals (names them, or names no source, which runs
 *     them) and its case glob takes the case; one naming only plugins, or
 *     that ended before planning, ran nothing;
 *   - mayView (cases-by-session.ts): a row is asked can_view on itself, an
 *     authorizer that cannot decide is an internal fault, and the server
 *     acting as itself is let through unasked;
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
import { writeArchive } from "../../../archive/write.js";
import type { Authorizer, AuthzCheck, AuthzDecision } from "../../../extensions/authorizer.js";
import type { CallerIdentity } from "../../../extensions/identity.js";
import { DEFAULT_CASE_NAME, defaultCaseName } from "../case-from-run.js";
import { mayView, ranCase } from "../cases-by-session.js";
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

const ENTRY = { evalId: "evl_1", caseName: "overall-budget-status-check" };

describe("ranCase", () => {
  it("reads a started run from its status: the eval by id, with the case", () => {
    expect(ranCase(evalRun({ status: { evals: [{ evalId: "evl_1", cases: [{ caseName: ENTRY.caseName }] }] } }), ENTRY)).toBe(true);
    expect(ranCase(evalRun({ status: { evals: [{ evalId: "evl_1", cases: [{ caseName: "another" }] }] } }), ENTRY)).toBe(false);
    expect(ranCase(evalRun({ status: { evals: [{ evalId: "evl_2", cases: [{ caseName: ENTRY.caseName }] }] } }), ENTRY)).toBe(false);
  });

  it("reads a pending run from its spec: the agent's evals named or no source named, and a glob that takes the case", () => {
    const own = { case: "agentEvals" as const, value: { version: "" } };
    const plugin = { case: "plugin" as const, value: { slug: "budget-plugin" } };
    const pending = { phase: EvalRunPhase.pending };
    expect(ranCase(evalRun({ spec: { cases: [{ source: own }], caseGlob: ENTRY.caseName }, status: pending }), ENTRY)).toBe(true);
    expect(ranCase(evalRun({ spec: { cases: [{ source: plugin }, { source: own }], caseGlob: "overall-*" }, status: pending }), ENTRY)).toBe(true);
    expect(ranCase(evalRun({ spec: { cases: [{ source: { case: "agentEvals", value: { version: "stable" } } }] }, status: pending }), ENTRY)).toBe(true);
    expect(ranCase(evalRun({ spec: {}, status: pending }), ENTRY)).toBe(true);
    expect(ranCase(evalRun({ spec: { caseGlob: "overall-*" }, status: pending }), ENTRY)).toBe(true);
    expect(ranCase(evalRun({ spec: { cases: [{ source: own }], caseGlob: "other-*" }, status: pending }), ENTRY)).toBe(false);
    expect(ranCase(evalRun({ spec: { cases: [{ source: plugin }] }, status: pending }), ENTRY)).toBe(false);
  });

  it("counts no run that ended before it planned a case, whatever its spec asked for", () => {
    const asked = { cases: [{ source: { case: "agentEvals" as const, value: { version: "" } } }], caseGlob: ENTRY.caseName };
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

describe("mayView", () => {
  const person: CallerIdentity = { identityId: "acc_1", callerClass: "user", issuer: "https://issuer.test", rawToken: "t" };
  const answering = (decision: AuthzDecision): { authorizer: Authorizer; asked: AuthzCheck[] } => {
    const asked: AuthzCheck[] = [];
    return { asked, authorizer: { authorize: (_caller, check) => { asked.push(check); return Promise.resolve(decision); } } };
  };

  it("asks can_view on the row itself, of the kind named, and answers the authorizer's allow or deny", async () => {
    const allow = answering({ kind: "allow" });
    expect(await mayView(allow.authorizer, person, ApiResourceKind.eval_run, "evr_1")).toBe(true);
    expect(await mayView(allow.authorizer, person, ApiResourceKind.eval, "evs_1")).toBe(true);
    expect(allow.asked).toEqual([
      { permission: IamPermission.can_view, resourceKind: ApiResourceKind.eval_run, resourceId: "evr_1" },
      { permission: IamPermission.can_view, resourceKind: ApiResourceKind.eval, resourceId: "evs_1" },
    ]);
    expect(await mayView(answering({ kind: "deny", reason: "no" }).authorizer, person, ApiResourceKind.eval_run, "evr_1")).toBe(false);
  });

  it("answers an authorizer that cannot decide as an internal fault, never a denial", async () => {
    const down: Authorizer = { authorize: () => Promise.reject(new Error("engine down")) };
    const failure = await mayView(down, person, ApiResourceKind.eval_run, "evr_1").catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ConnectError);
    expect((failure as ConnectError).code).toBe(Code.Internal);
  });

  it("lets the server acting as itself through without asking", async () => {
    const never: Authorizer = { authorize: () => Promise.reject(new Error("not asked")) };
    expect(await mayView(never, { ...person, callerClass: "internal" }, ApiResourceKind.eval, "evs_1")).toBe(true);
  });
});
