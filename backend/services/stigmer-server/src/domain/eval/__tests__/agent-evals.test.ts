/**
 * Pins the arms of the agent-to-evals lookup (../agent-evals.ts) and of the
 * push steps built on it (../push.ts) that the composed suites cannot
 * reach, each against a store faked for the one answer it needs:
 *   - resolveEvalAgent refuses a reference that names no agent as
 *     InvalidArgument, before any read;
 *   - agentOrUndefined answers a row that is gone as undefined and any other
 *     store fault as Internal;
 *   - evalOfAgent skips a row that does not decode, logging it, and of two
 *     sets for one agent reads the oldest by id, logging both;
 *   - the agent's delete cascade, run before its row was loaded, is a broken
 *     chain (Internal), not a question;
 *   - FindEvalOfAgent reads evals gone between the lookup and the read for
 *     the write as none, and any other fault there as Internal;
 *   - the empty archive a removal of the last case builds lists nothing and
 *     refuses a read of any path.
 * The composed paths are eval.test.ts's and faults.test.ts's.
 */
import { create, toBinary } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it, vi } from "vitest";

import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { PushEvalRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import type { OpenedArchive } from "../../../archive/open-files.js";
import { writeArchive } from "../../../archive/write.js";
import type { Logger } from "../../../boot/logger.js";
import { testCallerIdentity } from "../../../pipeline/__tests__/support.js";
import { RequestContext } from "../../../pipeline/request-context.js";
import { EXISTING_PUSHED_RESOURCE_KEY, OPENED_ARCHIVE_KEY } from "../../../pipeline/steps/archive-push.js";
import { ARTIFACT_BYTES_KEY } from "../../../pipeline/steps/resolve-artifact-source.js";
import { ResourceNotFoundError } from "../../../store/interface.js";
import type { Store } from "../../../store/interface.js";
import { agentOrUndefined, evalOfAgent, newCascadeDeleteAgentEvalStep, resolveEvalAgent } from "../agent-evals.js";
import { EVAL_AGENT_REFERENCE_REQUIRED } from "../constants.js";
import { ALLOW_NO_CASES_KEY, EVAL_AGENT_KEY, newFindEvalOfAgentStep, newGateEvalArchiveStep } from "../push.js";

const AGENT_ID = "agt_01support";
const agent = create(AgentSchema, { metadata: { id: AGENT_ID, org: "org_acme", slug: "support" } });

function logger(): Logger & { warn: ReturnType<typeof vi.fn> } {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

function evalRow(id: string, agentId = AGENT_ID): { id: string; data: Uint8Array } {
  return { id, data: toBinary(EvalSchema, create(EvalSchema, { metadata: { id, org: "org_acme" }, spec: { agentId } })) };
}

/** A store whose eval list index answers `rows`, and nothing else. */
function listing(rows: ReadonlyArray<{ id: string; data: Uint8Array }>, extra: Partial<Record<keyof Store, unknown>> = {}): Store {
  return { queryResources: () => Promise.resolve(rows), ...extra } as unknown as Store;
}

async function failure(promise: Promise<unknown>): Promise<ConnectError> {
  try {
    await promise;
  } catch (error) {
    return ConnectError.from(error);
  }
  throw new Error("expected a failure");
}

function pushContext(): RequestContext<typeof PushEvalRequestSchema> {
  return new RequestContext(PushEvalRequestSchema, create(PushEvalRequestSchema, {}), testCallerIdentity(), ApiResourceKind.eval);
}

describe("resolveEvalAgent", () => {
  it("refuses no reference, and one naming neither an id nor both an org and a slug, before any read", async () => {
    const store = { getResource: vi.fn() } as unknown as Store;
    for (const ref of [undefined, { kind: ApiResourceKind.agent, id: "", org: "org_acme", slug: "" }]) {
      const refused = await failure(resolveEvalAgent(store, ref as Parameters<typeof resolveEvalAgent>[1]));
      expect(refused.code).toBe(Code.InvalidArgument);
      expect(refused.rawMessage).toBe(EVAL_AGENT_REFERENCE_REQUIRED);
    }
    expect((store as unknown as { getResource: ReturnType<typeof vi.fn> }).getResource).not.toHaveBeenCalled();
  });
});

describe("agentOrUndefined", () => {
  it("answers a row that is gone as undefined and any other store fault as Internal", async () => {
    const gone = { getResource: () => Promise.reject(new ResourceNotFoundError(AGENT_ID)) } as unknown as Store;
    expect(await agentOrUndefined(gone, AGENT_ID)).toBeUndefined();
    const faulty = { getResource: () => Promise.reject(new Error("disk unavailable")) } as unknown as Store;
    const refused = await failure(agentOrUndefined(faulty, AGENT_ID));
    expect(refused.code).toBe(Code.Internal);
    expect(refused.rawMessage).toBe("failed to load the agent");
  });
});

describe("evalOfAgent", () => {
  it("skips a row that does not decode, saying which, and reads the agent's own", async () => {
    const log = logger();
    const found = await evalOfAgent(listing([{ id: "evs_broken", data: new Uint8Array([0xff, 0xff, 0xff]) }, evalRow("evs_01b")]), log, AGENT_ID);
    expect(found?.metadata?.id).toBe("evs_01b");
    expect(log.warn).toHaveBeenCalledWith("skipped an eval row that does not decode", expect.objectContaining({ evalId: "evs_broken", agentId: AGENT_ID }));
  });

  it("reads the oldest of two sets one agent holds, naming both, and leaves out a row of another agent", async () => {
    const log = logger();
    const found = await evalOfAgent(listing([evalRow("evs_01c"), evalRow("evs_01a"), evalRow("evs_01b", "agt_other")]), log, AGENT_ID);
    expect(found?.metadata?.id).toBe("evs_01a");
    expect(log.warn).toHaveBeenCalledWith("an agent holds more than one set of evals; the oldest is read", {
      agentId: AGENT_ID,
      evalIds: ["evs_01a", "evs_01c"],
    });
  });
});

describe("CascadeDeleteAgentEvals", () => {
  it("is a broken chain when the agent's row was not loaded first", async () => {
    const step = newCascadeDeleteAgentEvalStep<typeof PushEvalRequestSchema>(listing([]), undefined, logger());
    const refused = await failure(Promise.resolve().then(() => step.execute(pushContext())));
    expect(refused.code).toBe(Code.Internal);
  });
});

describe("FindEvalOfAgent", () => {
  it("reads evals gone between the lookup and the read for the write as none", async () => {
    const store = listing([evalRow("evs_01a")], { readResourceForWrite: () => Promise.reject(new ResourceNotFoundError("evs_01a")) });
    const ctx = pushContext();
    ctx.set(EVAL_AGENT_KEY, agent);
    await newFindEvalOfAgentStep<typeof PushEvalRequestSchema>(store, logger()).execute(ctx);
    expect(ctx.get(EXISTING_PUSHED_RESOURCE_KEY)).toBeUndefined();
  });

  it("answers any other fault reading the evals for the write as Internal", async () => {
    const store = listing([evalRow("evs_01a")], { readResourceForWrite: () => Promise.reject(new Error("disk unavailable")) });
    const ctx = pushContext();
    ctx.set(EVAL_AGENT_KEY, agent);
    const refused = await failure(Promise.resolve().then(() => newFindEvalOfAgentStep<typeof PushEvalRequestSchema>(store, logger()).execute(ctx)));
    expect(refused.code).toBe(Code.Internal);
    expect(refused.rawMessage).toBe("failed to read the agent's evals");
  });
});

describe("GateEvalArchive", () => {
  it("lets a removal's empty archive through listing nothing, and refuses a read of any path", async () => {
    const ctx = pushContext();
    ctx.set(ALLOW_NO_CASES_KEY, true);
    ctx.set(ARTIFACT_BYTES_KEY, writeArchive([]));
    await newGateEvalArchiveStep().execute(ctx);
    const opened = ctx.get(OPENED_ARCHIVE_KEY) as OpenedArchive;
    expect(opened.files.entries).toEqual([]);
    expect(opened.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(() => opened.files.read("case/prompt.md")).toThrow("eval file 'case/prompt.md' is not listed");
  });
});
