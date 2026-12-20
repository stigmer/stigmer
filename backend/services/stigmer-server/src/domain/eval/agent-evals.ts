/**
 * An agent's one set of evals: how every eval act finds them, asks who may
 * read or change them, and removes them with the agent.
 *
 * Every act names the agent, never the evals (a push, an upload mint, a
 * read, a download, a version list, a case removed), or is handed it (a
 * case from a run, through the run's conversation). `resolveEvalAgent`
 * reads the agent the request names; `evalOfAgent` reads its evals through
 * the eval list index's `agent` key. The evals made for an agent claim the
 * name `evalSlugOfAgent` derives from the agent's id, so two first pushes
 * or first cases racing to one agent cannot make two: the push chain's own
 * name claim refuses the second, which then runs again onto the first. The
 * name is the server's alone: no request takes it, and an eval linked to
 * its agent by the store's upgrade keeps the slug it was pushed under.
 *
 * Who may: reads ask can_view on the evals, writes can_edit on them, and
 * when the agent has none yet the same question is asked of the agent
 * (the model's eval type reads both from the agent). Always in the
 * handler, never a declared can_view on the agent: a child organization's
 * viewer of a shared agent holds that, and the evals copy the agent
 * organization's conversations. An agent with no evals answers NotFound
 * once the caller may view the agent, so such a viewer learns only that.
 *
 * Removal: the evals go with their agent (`newCascadeDeleteAgentEvalStep`,
 * in the agent's delete chain), with their organization (purge.ts), and,
 * when the agent was deleted while its first case was being saved, right
 * after the write that made them (`ensureEvalAgentStillExists`).
 * All three run `evalDeleteSteps`: the version history, the row, the names
 * and the access.
 *
 * Proven by __tests__/eval.test.ts (the reads, the delete cascade),
 * __tests__/eval-authorization-composed.test.ts (who reaches the evals),
 * __tests__/faults.test.ts (the store's faults) and the eval conformance
 * suite.
 */
import { create, fromBinary } from "@bufbuild/protobuf";
import type { DescMessage } from "@bufbuild/protobuf";

import type { ConnectError } from "@connectrpc/connect";

import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import type { Eval } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { EvalIdSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import type { ApiResourceReference } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { IamPermission } from "@stigmer/apis/ai/stigmer/iam/v1/enum_pb";

import type { Logger } from "../../boot/logger.js";
import type { Authorizer } from "../../extensions/authorizer.js";
import type { CallerIdentity } from "../../extensions/identity.js";
import type { ResourceAuthorizationLifecycle } from "../../extensions/resource-authorization.js";
import { internalError, invalidArgumentError, notFoundError, notFoundWithReasonError } from "../../pipeline/errors.js";
import { newPipeline } from "../../pipeline/pipeline.js";
import type { PipelineStep } from "../../pipeline/pipeline.js";
import { RequestContext } from "../../pipeline/request-context.js";
import { newCleanupGrantsStep } from "../../pipeline/steps/authorization-tuples.js";
import { authorizeResolvedResource } from "../../pipeline/steps/authorize.js";
import { RESOURCE_ID_KEY, newDeleteResourceStep } from "../../pipeline/steps/delete.js";
import { EXISTING_RESOURCE_KEY } from "../../pipeline/steps/load-existing.js";
import { newReleaseNamesStep } from "../../pipeline/steps/names.js";
import { findByReference } from "../../pipeline/steps/references.js";
import { newDeleteVersionArchivesStep } from "../../pipeline/steps/version-archive.js";
import { ResourceNotFoundError } from "../../store/interface.js";
import type { Store } from "../../store/interface.js";
import { AGENT_HAS_NO_EVALS, EVAL_AGENT_REFERENCE_REQUIRED, EVAL_NOUN, agentHasNoEvalsMessage } from "./constants.js";
import { evalListIndex } from "./list-index.js";

/**
 * The slug the evals made for an agent claim: the agent's id with its
 * prefix's underscore turned to a hyphen and its ULID lowercased, as in
 * `agt-01jf…` (30 characters, within the slug pattern).
 */
export function evalSlugOfAgent(agentId: string): string {
  return agentId.toLowerCase().replace("_", "-");
}

/**
 * The agent a request names, by id or by organization and slug; NotFound
 * naming it when there is none. Asks no authorization: each act asks its
 * own question once it knows whether the agent has evals.
 */
export async function resolveEvalAgent(
  store: Store,
  ref: ApiResourceReference | undefined,
): Promise<Agent> {
  if (ref === undefined || (ref.id === "" && (ref.org === "" || ref.slug === ""))) {
    throw invalidArgumentError(EVAL_AGENT_REFERENCE_REQUIRED);
  }
  let agent: Agent | undefined;
  try {
    agent = await findByReference(store, ApiResourceKind.agent, AgentSchema, ref);
  } catch (error) {
    throw internalError(error, "failed to load the agent");
  }
  if (agent === undefined) {
    throw notFoundError("agent", ref.slug !== "" ? ref.slug : ref.id);
  }
  return agent;
}

/** The agent an id names, or undefined once it is gone. */
export async function agentOrUndefined(store: Store, agentId: string): Promise<Agent | undefined> {
  try {
    return await store.getResource(ApiResourceKind.agent, agentId, AgentSchema);
  } catch (error) {
    if (error instanceof ResourceNotFoundError) {
      return undefined;
    }
    throw internalError(error, "failed to load the agent");
  }
}

/**
 * The agent's evals, or undefined when it has none, read through the eval
 * list index's `agent` key and re-checked against the agent asked for.
 * The name claim keeps it to one; were two ever found, the oldest is the
 * agent's and the others are logged.
 */
export async function evalOfAgent(store: Store, logger: Logger, agentId: string): Promise<Eval | undefined> {
  let rows: Awaited<ReturnType<Store["queryResources"]>>;
  try {
    rows = await store.queryResources(evalListIndex, { anyKey: [{ name: "agent", value: agentId }] });
  } catch (error) {
    throw internalError(error, "failed to read the agent's evals");
  }
  const found: Eval[] = [];
  for (const row of rows) {
    let read: Eval;
    try {
      read = fromBinary(EvalSchema, row.data);
    } catch (error) {
      logger.warn("skipped an eval row that does not decode", {
        evalId: row.id,
        agentId,
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    if (read.spec?.agentId === agentId) {
      found.push(read);
    }
  }
  found.sort((a, b) => compareIds(a.metadata?.id ?? "", b.metadata?.id ?? ""));
  if (found.length > 1) {
    logger.warn("an agent holds more than one set of evals; the oldest is read", {
      agentId,
      evalIds: found.map((row) => row.metadata?.id ?? ""),
    });
  }
  return found[0];
}

/** What an eval act asks: to read the evals, or to change them. */
export type EvalAccess = "view" | "edit";

/**
 * The act's question, asked of the agent's evals, or of the agent when it
 * has none: can_view to read, can_edit to change. `denied` is the copy a
 * refusal carries.
 */
export async function authorizeAgentEvals(
  authorizer: Authorizer,
  caller: CallerIdentity,
  agent: Agent,
  evals: Eval | undefined,
  access: EvalAccess,
  denied: string,
): Promise<void> {
  await authorizeResolvedResource(
    authorizer,
    caller,
    {
      permission: access === "view" ? IamPermission.can_view : IamPermission.can_edit,
      resourceKind: evals === undefined ? ApiResourceKind.agent : ApiResourceKind.eval,
      resourceId: evals === undefined ? (agent.metadata?.id ?? "") : (evals.metadata?.id ?? ""),
    },
    denied,
  );
}

/**
 * The NotFound answering an agent with no evals yet, carrying
 * AGENT_HAS_NO_EVALS so a client can tell it from an agent not there.
 */
export function agentHasNoEvalsError(agent: Agent): ConnectError {
  const agentId = agent.metadata?.id ?? "";
  return notFoundWithReasonError(EVAL_NOUN, agentHasNoEvalsMessage(agent.metadata?.slug || agentId), {
    reason: AGENT_HAS_NO_EVALS,
    metadata: { agent: agentId },
  });
}

/**
 * The agent's evals for a read, once the caller may view them: NotFound
 * when it has none, after the caller may view the agent.
 */
export async function viewableEvalOfAgent(
  store: Store,
  logger: Logger,
  authorizer: Authorizer,
  caller: CallerIdentity,
  agent: Agent,
  denied: string,
): Promise<Eval> {
  const evals = await evalOfAgent(store, logger, agent.metadata?.id ?? "");
  await authorizeAgentEvals(authorizer, caller, agent, evals, "view", denied);
  if (evals === undefined) {
    throw agentHasNoEvalsError(agent);
  }
  return evals;
}

type EvalIdDesc = typeof EvalIdSchema;

/** The steps that remove one set of evals: its version history, its row, its names and its access. */
export function evalDeleteSteps(
  store: Store,
  logger: Logger,
  lifecycle: ResourceAuthorizationLifecycle | undefined,
): PipelineStep<EvalIdDesc>[] {
  return [
    newDeleteVersionArchivesStep<EvalIdDesc>(store, logger, {
      stepName: "DeleteEvalArchives",
      noun: EVAL_NOUN,
    }),
    newDeleteResourceStep(store),
    newReleaseNamesStep(store, logger, ApiResourceKind.eval),
    newCleanupGrantsStep(lifecycle, logger),
  ];
}

/** Removes one set of evals through {@link evalDeleteSteps}, as its agent's delete or its own guard does. */
export async function removeEvals(
  store: Store,
  logger: Logger,
  lifecycle: ResourceAuthorizationLifecycle | undefined,
  evals: Eval,
  caller: CallerIdentity,
): Promise<void> {
  const id = evals.metadata?.id ?? "";
  const ctx = new RequestContext(EvalIdSchema, create(EvalIdSchema, { value: id }), caller, ApiResourceKind.eval);
  ctx.set(RESOURCE_ID_KEY, id);
  ctx.set(EXISTING_RESOURCE_KEY, evals);
  const builder = newPipeline<EvalIdDesc>("eval-remove", logger);
  for (const step of evalDeleteSteps(store, logger, lifecycle)) {
    builder.addStep(step);
  }
  await builder.build().execute(ctx);
}

/**
 * CascadeDeleteAgentEvals: an agent's delete removes its evals before the
 * agent row goes, while the agent still links them to their organization.
 * Runs after the eval runs' cascade, which refuses the delete while an
 * eval run is active (a try reads the evals' archive) before anything is
 * removed.
 */
export function newCascadeDeleteAgentEvalStep<Desc extends DescMessage>(
  store: Store,
  lifecycle: ResourceAuthorizationLifecycle | undefined,
  logger: Logger,
): PipelineStep<Desc> {
  return {
    name: "CascadeDeleteAgentEvals",
    async execute(ctx: RequestContext<Desc>): Promise<void> {
      const agent = ctx.get(EXISTING_RESOURCE_KEY) as Agent | undefined;
      if (agent === undefined) {
        throw internalError(
          new Error("agent not found in context (LoadExistingForDelete must run first)"),
          "agent not found in context (LoadExistingForDelete must run first)",
        );
      }
      const evals = await evalOfAgent(store, logger, agent.metadata?.id ?? "");
      if (evals !== undefined) {
        await removeEvals(store, logger, lifecycle, evals, ctx.callerIdentity);
      }
    },
  };
}

/**
 * After a write that made an agent's evals, the agent is read again: one
 * deleted meanwhile (its cascade ran before the evals existed) leaves
 * evals no act reaches, so they are removed and the write answers
 * NotFound naming the agent, as an eval run made during its subject's
 * delete removes itself (domain/eval-run/steps.ts).
 */
export async function ensureEvalAgentStillExists(
  store: Store,
  logger: Logger,
  lifecycle: ResourceAuthorizationLifecycle | undefined,
  evals: Eval,
  caller: CallerIdentity,
): Promise<void> {
  const agentId = evals.spec?.agentId ?? "";
  if ((await agentOrUndefined(store, agentId)) !== undefined) {
    return;
  }
  logger.warn("an agent was deleted while its evals were made; removing the evals", {
    evalId: evals.metadata?.id ?? "",
    agentId,
  });
  await removeEvals(store, logger, lifecycle, evals, caller);
  throw notFoundError("agent", agentId);
}

/** Byte order, as the stores order ids. */
function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
