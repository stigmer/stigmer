/**
 * Pins the eval push's own pieces apart from a server: the write's
 * question (writeTargetsOf), can_edit on the agent when it has no evals
 * and on its evals when it has, with the one copy either way, and a broken
 * chain throwing; the hold to the version a push was prepared against
 * (HoldToReplaced), which refuses another than the current one, none onto
 * evals that exist and one onto an agent with none, naming both, and lets
 * a forced push through; the binding's level, the kind's default whatever
 * the evals held, and its "already as requested", which compares the tag
 * alone; the refusal of a folder with no case that loads, naming each
 * reason; and the status a reading becomes, bounded as a plugin's suite
 * summary is.
 */
import { create } from "@bufbuild/protobuf";
import type { MessageInitShape } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";

import type { EvalSuite } from "@stigmer/plugin-package";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import type { Eval } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { PushEvalRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import { IamPermission } from "@stigmer/apis/ai/stigmer/iam/v1/enum_pb";

import { defaultVisibilityFor } from "../../../pipeline/apiresource-meta.js";
import { testCallerIdentity } from "../../../pipeline/__tests__/support.js";
import { RequestContext } from "../../../pipeline/request-context.js";
import { EXISTING_PUSHED_RESOURCE_KEY } from "../../../pipeline/steps/archive-push.js";
import { EVAL_MAX_LISTED_MOCK_SERVERS, EVAL_PUSH_DENIED, evalReplacesStaleMessage } from "../constants.js";
import { EVAL_AGENT_KEY, EVAL_SUITE_KEY, evalPushBinding, newHoldToReplacedStep, noCaseRefusal, statusOf, writeTargetsOf } from "../push.js";

const CURRENT = "c".repeat(64);
const OLDER = "a".repeat(64);

const agent = create(AgentSchema, { metadata: { id: "agt_01support", org: "org_acme", slug: "support" } });
const existing = create(EvalSchema, {
  metadata: { id: "evs_01support", org: "org_acme", slug: "agt-01support", visibility: ApiResourceVisibility.visibility_org },
  spec: { agentId: "agt_01support", tag: "stable" },
  status: { digest: CURRENT },
});

function ctxFor(
  request: Omit<MessageInitShape<typeof PushEvalRequestSchema>, "$typeName"> = {},
  stored?: Eval,
): RequestContext<typeof PushEvalRequestSchema> {
  const ctx = new RequestContext(
    PushEvalRequestSchema,
    create(PushEvalRequestSchema, { agent: { kind: ApiResourceKind.agent, id: "agt_01support" }, ...request }),
    testCallerIdentity(),
    ApiResourceKind.eval,
  );
  ctx.set(EVAL_AGENT_KEY, agent);
  ctx.set(EVAL_SUITE_KEY, { dir: "", cases: [], findings: [], servers: [] } satisfies EvalSuite);
  ctx.set(EXISTING_PUSHED_RESOURCE_KEY, stored);
  return ctx;
}

async function refusalOf(run: () => unknown): Promise<ConnectError> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(ConnectError);
    return error as ConnectError;
  }
  throw new Error("expected the step to refuse");
}

describe("writeTargetsOf", () => {
  it("asks can_edit on the agent when it has no evals", () => {
    expect(writeTargetsOf(ctxFor())).toEqual([
      {
        permission: IamPermission.can_edit,
        resourceKind: ApiResourceKind.agent,
        resourceId: "agt_01support",
        deniedMessage: EVAL_PUSH_DENIED,
      },
    ]);
  });

  it("asks can_edit on the agent's evals when it has them", () => {
    expect(writeTargetsOf(ctxFor({}, existing))).toEqual([
      {
        permission: IamPermission.can_edit,
        resourceKind: ApiResourceKind.eval,
        resourceId: "evs_01support",
        deniedMessage: EVAL_PUSH_DENIED,
      },
    ]);
  });

  it("throws when no agent was resolved: a broken chain, not a question", () => {
    const ctx = ctxFor();
    ctx.set(EVAL_AGENT_KEY, undefined);
    expect(() => writeTargetsOf(ctx)).toThrow("ResolveEvalAgent must run first");
  });
});

describe("HoldToReplaced", () => {
  const step = newHoldToReplacedStep();

  it("lets a push prepared against the current version through, and one naming none onto an agent with none", async () => {
    await step.execute(ctxFor({ replaces: CURRENT }, existing));
    await step.execute(ctxFor());
  });

  it("refuses a push prepared against another version, against none onto evals that exist, or against one onto none", async () => {
    for (const [replaces, stored, current] of [
      [OLDER, existing, CURRENT],
      ["", existing, CURRENT],
      [OLDER, undefined, ""],
    ] as const) {
      const refused = await refusalOf(() => step.execute(ctxFor({ replaces }, stored)));
      expect(refused.code).toBe(Code.FailedPrecondition);
      expect(refused.rawMessage).toBe(evalReplacesStaleMessage(replaces, current));
    }
  });

  it("lets a forced push through whatever it was prepared against", async () => {
    await step.execute(ctxFor({ replaces: OLDER, force: true }, existing));
    await step.execute(ctxFor({ force: true }, existing));
    await step.execute(ctxFor({ replaces: OLDER, force: true }));
  });
});

describe("evalPushBinding", () => {
  it("writes the kind's default level, whatever the stored evals held", () => {
    expect(evalPushBinding.visibilityOf(ctxFor({}, existing))).toBe(defaultVisibilityFor(ApiResourceKind.eval));
    expect(evalPushBinding.visibilityOf(ctxFor())).toBe(defaultVisibilityFor(ApiResourceKind.eval));
  });

  it("finds the stored evals already as requested when the push names no tag or the tag they hold", () => {
    const asRequested = evalPushBinding.alreadyAsRequested;
    if (asRequested === undefined) {
      throw new Error("the eval binding answers whether a push is already as requested");
    }
    expect(asRequested(existing, ctxFor({}, existing))).toBe(true);
    expect(asRequested(existing, ctxFor({ tag: "stable" }, existing))).toBe(true);
    expect(asRequested(existing, ctxFor({ tag: "beta" }, existing))).toBe(false);
  });
});

describe("noCaseRefusal", () => {
  it("lists every finding of a folder where no case loads", () => {
    const suite: EvalSuite = {
      dir: "",
      cases: [],
      servers: [],
      findings: [
        { kind: "eval-case-invalid", path: "a", message: "a: the case has no graders" },
        { kind: "eval-case-invalid", path: "b", message: "b: the prompt is required" },
      ],
    };
    expect(noCaseRefusal(suite)).toBe(
      "eval cannot be pushed: no case in the folder loads, 2 problems found:\n  - a: the case has no graders\n  - b: the prompt is required",
    );
  });

  it("says what a case is when the folder holds none", () => {
    expect(noCaseRefusal({ dir: "", cases: [], servers: [], findings: [] })).toContain("the folder holds no case");
  });
});

describe("statusOf", () => {
  it("lists at most the bounded number of mocked servers", () => {
    const servers = Array.from({ length: EVAL_MAX_LISTED_MOCK_SERVERS + 5 }, (_, i) => `s${String(i).padStart(4, "0")}`);
    const status = statusOf({ dir: "", cases: [], findings: [], servers }, "d".repeat(64));
    expect(status.mockServers).toHaveLength(EVAL_MAX_LISTED_MOCK_SERVERS);
    expect(status.digest).toBe("d".repeat(64));
    expect(status.caseCount).toBe(0);
  });
});
