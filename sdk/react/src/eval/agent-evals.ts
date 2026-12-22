/**
 * What every hook over an agent's evals shares: the reference that names
 * the agent, the refusal that means it has no evals yet, the head a push
 * is prepared against, and the name a written case falls back to.
 *
 * An agent with no evals answers every read NotFound with the reason
 * `AGENT_HAS_NO_EVALS`; an agent that is gone answers NotFound without it.
 * The two are told apart by that reason, as the CLI tells them apart
 * (`client-apps/cli/src/resources/eval.ts`, `readEvalHead`).
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { create } from "@bufbuild/protobuf";
import { AgentEvalsRefSchema, type AgentEvalsRef } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { getErrorReason, type Stigmer } from "@stigmer/client";
import type { EvalHead } from "@stigmer/plugin-package/client";

/** The NotFound reason of an agent with no evals yet. */
export const AGENT_HAS_NO_EVALS = "AGENT_HAS_NO_EVALS";

/** The FailedPrecondition reason of a push prepared against a version that is no longer current. */
export const EVALS_CHANGED = "EVALS_CHANGED";

/** The name of a written case whose question has no letters or digits, as the server's `written-case.ts` names it. */
export const WRITTEN_CASE_NAME = "written-case";

/** The agent, by id, as every eval act names it. */
export function agentRefOf(agentId: string): { kind: ApiResourceKind; id: string } {
  return { kind: ApiResourceKind.agent, id: agentId };
}

/** The agent's evals at `version` ("" is the current version, else a tag or a digest). */
export function agentEvalsAt(agentId: string, version = ""): AgentEvalsRef {
  return create(AgentEvalsRefSchema, { agent: agentRefOf(agentId), version });
}

/** Whether `err` is the NotFound of an agent with no evals yet, never that of an agent not there. */
export function hasNoEvals(err: unknown): boolean {
  return getErrorReason(err)?.reason === AGENT_HAS_NO_EVALS;
}

/** Whether `err` refuses a push because the evals changed after it was prepared. */
export function evalsChanged(err: unknown): boolean {
  return getErrorReason(err)?.reason === EVALS_CHANGED;
}

/** The agent's evals as a push meets them, or `undefined` when it has none yet; an agent not there throws. */
export async function readEvalHead(stigmer: Stigmer, agentId: string): Promise<EvalHead | undefined> {
  try {
    const head = await stigmer.eval.getByAgent(agentEvalsAt(agentId));
    return {
      caseNames: (head.status?.cases ?? []).map((c) => c.caseName),
      caseCount: head.status?.caseCount ?? 0,
      digest: head.status?.digest ?? "",
    };
  } catch (err) {
    if (hasNoEvals(err)) return undefined;
    throw err;
  }
}
