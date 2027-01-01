/**
 * Agent controller (command + query sides): the agent BLUEPRINT surface. A conversation names an agent
 * directly (session spec.agent_ref); delete is refused while another
 * agent lists this one as a subagent, cascades its eval runs, its evals,
 * its same-org channels, its routines and its scoring rule before the
 * agent row, and leaves the sessions that pin it, whose next turn fails
 * naming the agent that is gone. Create and update pin each subagent the
 * agent lists (subagents.ts), and let only an organization's admins add
 * or change the agent's own MCP servers (guard-mcp-servers.ts). There is
 * no default agent to serve: a session with no agent runs the built-in
 * assistant.
 *
 * Agents are versioned (versions.ts): every create and update hashes the
 * stored spec, records a version when the spec is new to the agent, points
 * back at an earlier one when it reproduces it, and archives nothing when
 * it is unchanged; delete drops the version rows with the agent.
 * getByReference resolves a tag or hash through the shared ladder;
 * listVersions, getVersion and tagVersion serve the history.
 *
 * Proven by agent.conformance.test.ts (CONFORMANCE_TARGET=local),
 * __tests__/agent.test.ts and __tests__/store-faults.test.ts.
 *
 * Every chain opens with Authorize; create, delete and updateVisibility run
 * the shared tuple-lifecycle steps against the composed lifecycle;
 * getByReference loads, then authorizes the loaded agent exactly as `get`
 * would (AuthorizeResolvedTarget); list, listBySubagent and listBySkill
 * narrow one organization's agents through the list read scope; listVersions authorizes the resolved
 * agent as `get` would; getVersion evaluates its annotation through
 * authorizeDirect; checkEmbeddingCoverage loads and authorizes the agent
 * exactly as getByReference does, then asks the run's vault resolver what
 * the organization's embedding settings fill for the calling app user (by
 * name only; empty for any other caller). Per-RPC posture:
 * docs/authorization-coverage.md §6.
 */
import type { ConnectRouter, HandlerContext } from "@connectrpc/connect";
import { create } from "@bufbuild/protobuf";

import { AgentCommandController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/command_pb";
import { AgentQueryController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/query_pb";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { OutboundFetch } from "@stigmer/outbound/egress";
import { AgentStatusSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/status_pb";
import { ApiResourceAuditSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/status_pb";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import type { AgentId, UpdateAgentInput } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/io_pb";
import { UpdateAgentInputSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/io_pb";
import type {
  AgentVersionEntry,
  GetAgentVersionInput,
  ListAgentVersionsInput,
  ListAgentVersionsResponse,
  TagAgentVersionInput,
} from "@stigmer/apis/ai/stigmer/agentic/agent/v1/version_pb";
import type {
  ApiResourceReference,
  RenameInput,
  UpdateVisibilityInput,
} from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { AgentListSchema, EmbeddingCoverageSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/io_pb";
import type {
  AgentList,
  CheckEmbeddingCoverageInput,
  EmbeddingCoverage,
  ListAgentsBySkillRequest,
  ListAgentsBySubagentRequest,
  ListAgentsRequest,
} from "@stigmer/apis/ai/stigmer/agentic/agent/v1/io_pb";

import type { Logger } from "../../boot/logger.js";
import type { CredentialBinding } from "../../extensions/credential-binding.js";
import type { Authorizer } from "../../extensions/authorizer.js";
import type { ListReadScope } from "../../extensions/list-read-scope.js";
import type { ResourceAuthorizationLifecycle } from "../../extensions/resource-authorization.js";
import { apiResourceKindKey } from "../../pipeline/interceptors/apiresource.js";
import { internalError, notFoundError } from "../../pipeline/errors.js";
import {
  newRequireChildOrgsAuthorityOnUpdateStep,
  newRequireChildOrgsAuthorityStep,
} from "./child-orgs-authority.js";
import { newPipeline } from "../../pipeline/pipeline.js";
import type { PipelineStep } from "../../pipeline/pipeline.js";
import type { CallerIdentity } from "../../extensions/identity.js";
import { callerIdentityOf } from "../../pipeline/interceptors/auth.js";
import { RequestContext } from "../../pipeline/request-context.js";
import {
  authorizeDirect,
  newAuthorizeStep,
} from "../../pipeline/steps/authorize.js";
import {
  loadedTargetAsMethod,
  newAuthorizeResolvedTargetStep,
} from "../../pipeline/steps/authorize-resolved-target.js";
import { newGuardReservedLabelsStep } from "../../pipeline/steps/guard-reserved-labels.js";
import {
  UNLISTED_AGENT,
  newGuardUnlistedStep,
} from "../../pipeline/steps/guard-unlisted.js";
import {
  newBuildNewStateStep,
  setAuditFieldsForUpdate,
} from "../../pipeline/steps/defaults.js";
import { newBuildUpdateStateStep } from "../../pipeline/steps/build-update-state.js";
import { newCheckDuplicateStep } from "../../pipeline/steps/duplicate.js";
import {
  newDeleteResourceStep,
  newExtractResourceIdStep,
  newLoadExistingForDeleteStep,
} from "../../pipeline/steps/delete.js";
import {
  newDeleteSearchIndexStep,
  newIndexSearchStep,
} from "../../pipeline/steps/index-search.js";
import {
  EXISTING_RESOURCE_KEY,
  newLoadExistingStep,
} from "../../pipeline/steps/load-existing.js";
import {
  SHOULD_CREATE_KEY,
  newLoadForApplyStep,
  withResolvedApplyId,
} from "../../pipeline/steps/load-for-apply.js";
import {
  TARGET_RESOURCE_KEY,
  newLoadTargetStep,
} from "../../pipeline/steps/load-target.js";
import {
  collectSpecReferences,
  newGuardReferenceFloorOnEscalationStep,
  newNormalizeReferencesStep,
  newValidateReferencesStep,
} from "../../pipeline/steps/references.js";
import {
  newCleanupGrantsStep,
  newCreateAuthorizationTuplesStep,
  newRecordVisibilityBeforeUpdateStep,
  newUpdateVisibilityTuplesStep,
} from "../../pipeline/steps/authorization-tuples.js";
import { newClaimNameStep, newReleaseNamesStep, releaseNameOnFailure } from "../../pipeline/steps/names.js";
import { newPersistStep } from "../../pipeline/steps/persist.js";
import { runGuardedWrite } from "../../pipeline/guarded-write.js";
import { everyPathUpdate, updateContext } from "../../pipeline/steps/update-input.js";
import { renameResource, storeRenameRows } from "../../pipeline/steps/rename.js";
import { newResolveSlugStep } from "../../pipeline/steps/slug.js";
import { newValidateProtoStep } from "../../pipeline/steps/validation.js";
import { readOrgListPage } from "../../pipeline/steps/org-list-page.js";
import { agentListIndex } from "./list-index.js";
import {
  LIST_VERSIONS_RESPONSE_KEY,
  getVersionEntry,
  versionHistoryTarget,
} from "../../pipeline/steps/version-history.js";
import {
  newRefuseChildOrgsVisibilityInChildStep,
  newRefuseChildOrgsVisibilityInChildUpdateStep,
  newValidateVisibilityStep,
  newValidateVisibilityUpdateStep,
} from "../../pipeline/steps/validate-visibility.js";
import { ResourceNotFoundError } from "../../store/interface.js";
import type { Store } from "../../store/interface.js";
import { agentSearchExtractor } from "./search-extractor.js";
import { newGuardMcpServersStep } from "./guard-mcp-servers.js";
import {
  newRefuseWhatNeedsAComputerStep,
  newResolveAgentComputerStep,
  newValidateHooksStep,
  newValidateMcpServersStep,
  newValidatePluginListStep,
} from "./steps.js";
import { newRecordAgentWarningsStep } from "./skill-warnings.js";
import { newRecordAgentServerSignInsStep } from "./server-sign-ins.js";
import type { AgentWarningReads } from "./skill-warnings.js";
import { newCascadeDeleteAgentEvalStep } from "../eval/agent-evals.js";
import { newCascadeDeleteScoringRulesStep } from "../scoring-rule/cascade.js";
import { loadRunPlugins, runPluginReferences } from "../run/run-plugins.js";
import { runSubagents } from "../run/run-subagents.js";
import type { VaultResolver } from "../vault/resolve.js";
import type { ClockProvider } from "../routine/clock.js";
import { newCascadeDeleteRoutinesStep } from "../routine/cascade.js";
import { newCascadeDeleteChannelsStep } from "../channel/cascade.js";
import type { ChannelRuntime } from "../channel/channel-runtime.js";
import { newCascadeDeleteEvalRunsStep } from "../eval-run/cascade.js";
import type { EvalRunCascadeDeps } from "../eval-run/cascade.js";
import {
  TAG_VERSION_RESULT_KEY,
  agentVersionBinding,
  newComputeAgentVersionHashStep,
  newDeleteAgentVersionsStep,
  newLoadAgentByReferenceStep,
  newLoadAgentForTagVersionStep,
  newLoadAndMapAgentVersionsStep,
  newPopulateAgentVersionStep,
  newResolveAgentBySlugStep,
  newSaveAgentVersionStep,
  newTagAgentVersionStep,
} from "./versions.js";
import type { ModelCatalogProvider } from "../../modelcatalog/model-catalog-provider.js";
import { newValidateAgentRunConfigStep } from "./validate-run-config.js";
import type { ServerToolsDeps } from "../server-tools/list.js";
import { listAgentServerTools } from "./list-server-tools.js";
import { newRefuseUnofferedHarnessStep, type NamedHarness } from "../session/harness.js";
import {
  newPinSubagentsStep,
  newValidateSubagentListStep,
  newValidateSubagentNamesStep,
} from "./subagents.js";

export interface AgentControllerDeps {
  readonly store: Store;
  readonly logger: Logger;
  /** The composed authorization seam — the Authorize step at position 1 of every chain calls it. */
  readonly authorizer: Authorizer;
  /**
   * The composed credential binding: the persist and rename backstops
   * refuse a credential that does not reach the row's organization
   * (pipeline/steps/refuse-bound-elsewhere.ts).
   */
  readonly credentialBinding: CredentialBinding;
  /** The composed tuple-lifecycle driver — undefined = the shared steps no-op. */
  readonly authorizationLifecycle: ResourceAuthorizationLifecycle | undefined;
  /** The composed list read scope — list narrows through it; undefined = the OSS full scan. */
  readonly listReadScope: ListReadScope | undefined;
  /**
   * The model registry — ValidateAgentRunConfig judges an agent's run
   * defaults against the engine they name.
   */
  readonly modelRegistry: ModelCatalogProvider;
  /** The eval runs the delete removes with the agent; absent, it removes none (a composition serving no eval runs). */
  readonly evalRuns?: EvalRunCascadeDeps;
  /**
   * The composed channel runtime: the delete tears down the agent's Slack
   * and WhatsApp channels through it before their rows go. Explicitly
   * `| undefined` (the storing edition has none).
   */
  readonly channelRuntime: ChannelRuntime | undefined;
  /** The routine clock the delete tears the agent's routines' artifacts down through. */
  readonly routineClock: ClockProvider;
  /**
   * The skills' and plugins' file reads: the save reads their indexes for
   * the warnings it records on an agent without a computer
   * (skill-warnings.ts).
   */
  readonly archiveFileReads: AgentWarningReads;
  /**
   * The guarded fetch user-supplied URLs are dialled with: the save asks
   * each new or changed MCP server of the agent's own whether it wants a
   * sign-in (server-sign-ins.ts).
   */
  readonly outboundFetch: OutboundFetch;
  /**
   * The run's vault resolver: checkEmbeddingCoverage asks it what the
   * organization's embedding settings fill for an app user's run.
   */
  readonly vaultResolver: Pick<VaultResolver, "planEmbeddingCoverage">;
  /** The tools listing's lane: listServerTools lists one of the agent's own servers through it. */
  readonly tools: ServerToolsDeps;
}

/** Registers both agent services on the router (routes stage). */
export function registerAgentServices(
  router: ConnectRouter,
  deps: AgentControllerDeps,
): void {
  router.service(AgentCommandController, {
    apply: (agent, ctx) => apply(deps, agent, ctx),
    create: (agent, ctx) => createAgent(deps, agent, ctx),
    update: (input, ctx) => update(deps, input, ctx),
    updateVisibility: (input, ctx) => updateVisibility(deps, input, ctx),
    rename: (input, ctx) => rename(deps, input, ctx),
    delete: (id, ctx) => deleteAgent(deps, id, ctx),
    tagVersion: (input, ctx) => tagVersion(deps, input, ctx),
    listServerTools: (input, ctx) => listAgentServerTools(deps.tools, input, callerIdentityOf(ctx)),
  });
  router.service(AgentQueryController, {
    get: (id, ctx) => get(deps, id, ctx),
    getByReference: (ref, ctx) => getByReference(deps, ref, ctx),
    list: (req, ctx) => list(deps, req, ctx),
    listBySubagent: (req, ctx) => listBySubagent(deps, req, ctx),
    listBySkill: (req, ctx) => listBySkill(deps, req, ctx),
    listVersions: (input, ctx) => listVersions(deps, input, ctx),
    getVersion: (input, ctx) => getVersion(deps, input, callerIdentityOf(ctx)),
    checkEmbeddingCoverage: (input, ctx) => checkEmbeddingCoverage(deps, input, ctx),
  });
}

/** The engine an agent version names (domain/session/harness.ts). */
function agentHarnesses(agent: Agent): readonly NamedHarness[] {
  return [{ field: "spec.harness", harness: agent.spec?.harness ?? Harness.UNSPECIFIED }];
}

function kindOf(ctx: HandlerContext): ApiResourceKind {
  return ctx.values.get(apiResourceKindKey);
}

/**
 * Create. The run defaults are judged
 * against the engine they name before the version is hashed
 * (validate-run-config.ts). The first version is hashed before Persist and
 * archived after it, so its snapshot carries the persisted row; the archive
 * re-persists a revert because no write follows it.
 */
async function createAgent(
  deps: AgentControllerDeps,
  agent: Agent,
  ctx: HandlerContext,
): Promise<Agent> {
  const reqCtx = new RequestContext(
    AgentSchema,
    agent,
    callerIdentityOf(ctx),
    kindOf(ctx),
  );
  await newPipeline<typeof AgentSchema>("agent-create", deps.logger)
    .addStep(
      newAuthorizeStep(AgentCommandController.method.create, deps.authorizer),
    )
    .addStep(newValidateProtoStep())
    .addStep(newNormalizeReferencesStep(deps.store))
    .addStep(newValidateVisibilityStep())
    .addStep(newRefuseChildOrgsVisibilityInChildStep(deps.store))
    .addStep(newRequireChildOrgsAuthorityStep(deps.authorizer))
    .addStep(newResolveSlugStep())
    .addStep(newCheckDuplicateStep(deps.store))
    .addStep(newBuildNewStateStep())
    .addStep(newGuardReservedLabelsStep(deps.authorizer))
    .addStep(newGuardMcpServersStep(deps.authorizer))
    .addStep(newValidateHooksStep())
    .addStep(newValidateMcpServersStep())
    .addStep(newValidateSubagentListStep())
    .addStep(newValidateReferencesStep(deps.store, deps.authorizer))
    .addStep(newValidatePluginListStep(deps.store))
    .addStep(newValidateSubagentNamesStep(deps.store))
    .addStep(newPinSubagentsStep(deps.store, deps.authorizer))
    .addStep(newResolveAgentComputerStep(deps.store))
    .addStep(newRefuseWhatNeedsAComputerStep(deps.store))
    .addStep(newRecordAgentWarningsStep(deps.store, deps.archiveFileReads, deps.logger))
    .addStep(newRecordAgentServerSignInsStep({ outboundFetch: deps.outboundFetch, logger: deps.logger }))
    .addStep(newRefuseUnofferedHarnessStep(agentHarnesses))
    .addStep(newValidateAgentRunConfigStep(deps.modelRegistry))
    .addStep(newComputeAgentVersionHashStep())
    .addStep(newPopulateAgentVersionStep())
    .addStep(newClaimNameStep(deps.store, ApiResourceKind.agent))
    .addStep(newPersistStep(deps.store, deps.credentialBinding))
    .addStep(
      newCreateAuthorizationTuplesStep(
        deps.authorizationLifecycle,
        deps.logger,
      ),
    )
    .addStep(newSaveAgentVersionStep(deps.store, deps.logger))
    .addStep(newIndexSearchStep(deps.store, agentSearchExtractor, deps.logger))
    .build()
    .execute(reqCtx)
    .catch(releaseNameOnFailure(deps.store, deps.logger, reqCtx));
  return reqCtx.newState;
}

/**
 * Update. The stored spec is hashed
 * after the run-defaults check; a new spec records a version, a reproduced one
 * points back at it, an unchanged one records none and still moves a newly
 * named tag. The archive follows Persist, so a write that loses its swap
 * and runs again from a fresh read (runGuardedWrite) archives nothing.
 */
async function update(
  deps: AgentControllerDeps,
  input: UpdateAgentInput,
  ctx: HandlerContext,
): Promise<Agent> {
  return runGuardedWrite(async () => {
    const reqCtx = updateContext(
      AgentSchema,
      input,
      callerIdentityOf(ctx),
      kindOf(ctx),
    );
    await newPipeline<typeof AgentSchema>("agent-update", deps.logger)
      .addStep(
        newAuthorizeStep(
          AgentCommandController.method.update,
          deps.authorizer,
          input,
        ),
      )
      .addStep(newResolveSlugStep({ update: true }))
      .addStep(newLoadExistingStep(deps.store))
      .addStep(newBuildUpdateStateStep())
      .addStep(newValidateProtoStep({ of: "state" }))
      .addStep(newNormalizeReferencesStep(deps.store))
      .addStep(newGuardReservedLabelsStep(deps.authorizer))
      .addStep(newGuardMcpServersStep(deps.authorizer))
      .addStep(newValidateHooksStep())
      .addStep(newValidateMcpServersStep())
      .addStep(newValidateSubagentListStep())
      .addStep(newValidateReferencesStep(deps.store, deps.authorizer))
      .addStep(newValidatePluginListStep(deps.store))
      .addStep(newValidateSubagentNamesStep(deps.store))
      .addStep(newPinSubagentsStep(deps.store, deps.authorizer))
      .addStep(newResolveAgentComputerStep(deps.store))
      .addStep(newRefuseWhatNeedsAComputerStep(deps.store))
      .addStep(newRecordAgentWarningsStep(deps.store, deps.archiveFileReads, deps.logger))
      .addStep(newRecordAgentServerSignInsStep({ outboundFetch: deps.outboundFetch, logger: deps.logger }))
      .addStep(newRefuseUnofferedHarnessStep(agentHarnesses))
      .addStep(newValidateAgentRunConfigStep(deps.modelRegistry))
      .addStep(newComputeAgentVersionHashStep())
      .addStep(newPopulateAgentVersionStep())
      .addStep(newPersistStep(deps.store, deps.credentialBinding))
      .addStep(newSaveAgentVersionStep(deps.store, deps.logger))
      .addStep(newIndexSearchStep(deps.store, agentSearchExtractor, deps.logger))
      .build()
      .execute(reqCtx);
    return reqCtx.newState;
  });
}

/**
 * Rename — the only writer of an agent's slug (pipeline/steps/rename.ts):
 * the name moves, then the live row's slug; the old slug keeps leading to
 * it for reading for 30 days.
 */
async function rename(
  deps: AgentControllerDeps,
  input: RenameInput,
  ctx: HandlerContext,
): Promise<Agent> {
  return renameResource(
    {
      method: AgentCommandController.method.rename,
      names: deps.store,
      rows: storeRenameRows(deps.store, ApiResourceKind.agent, AgentSchema),
      authorizer: deps.authorizer,
      credentialBinding: deps.credentialBinding,
      logger: deps.logger,
    },
    input,
    callerIdentityOf(ctx),
    kindOf(ctx),
  );
}

/**
 * Apply — kubectl-style create-or-update: a minimal probe pipeline decides
 * existence, then delegates to Create or Update with the ORIGINAL request
 * message, not the probe pipeline's mutated clone;
 * the update arm carries the resolved id via withResolvedApplyId.
 */
async function apply(
  deps: AgentControllerDeps,
  agent: Agent,
  ctx: HandlerContext,
): Promise<Agent> {
  const reqCtx = new RequestContext(
    AgentSchema,
    agent,
    callerIdentityOf(ctx),
    kindOf(ctx),
  );
  await newPipeline<typeof AgentSchema>("agent-apply", deps.logger)
    .addStep(
      newAuthorizeStep(AgentCommandController.method.apply, deps.authorizer),
    )
    .addStep(newValidateProtoStep())
    .addStep(newResolveSlugStep())
    .addStep(newLoadForApplyStep(deps.store))
    .build()
    .execute(reqCtx);

  const shouldCreate = reqCtx.get(SHOULD_CREATE_KEY);
  if (typeof shouldCreate !== "boolean") {
    throw internalError(
      new Error("apply pipeline did not set shouldCreate flag"),
      "apply operation failed to determine create vs update",
    );
  }
  return shouldCreate
    ? createAgent(deps, agent, ctx)
    : update(
        deps,
        everyPathUpdate(
          UpdateAgentInputSchema,
          withResolvedApplyId(AgentSchema, agent, reqCtx),
        ),
        ctx,
      );
}

/**
 * Delete — refused while another agent of the organization lists this
 * one in its subagents (GuardUnlisted, naming them); then cascades
 * children before the parent: the agent's eval runs,
 * refused while one runs (so a refused delete tears down no Slack or
 * WhatsApp install), then the agent's evals (its test cases, every
 * version), then the agent's same-org channels (cascade.ts in the
 * channel domain), the routines that run it (cascade.ts in the routine
 * domain) and the agent's scoring rule,
 * each one's access cleaned with its row, then the agent's version rows (best-effort), the agent row, its
 * access and its index entry. Returns the deleted agent (the audit-trail
 * convention).
 */
async function deleteAgent(
  deps: AgentControllerDeps,
  agentId: AgentId,
  ctx: HandlerContext,
): Promise<Agent> {
  const reqCtx = new RequestContext(
    AgentCommandController.method.delete.input,
    agentId,
    callerIdentityOf(ctx),
    kindOf(ctx),
  );
  await newPipeline<typeof AgentCommandController.method.delete.input>(
    "agent-delete",
    deps.logger,
  )
    .addStep(
      newAuthorizeStep(AgentCommandController.method.delete, deps.authorizer),
    )
    .addStep(newValidateProtoStep())
    .addStep(newExtractResourceIdStep())
    .addStep(newLoadExistingForDeleteStep(deps.store, AgentSchema))
    .addStep(
      newGuardUnlistedStep<typeof AgentCommandController.method.delete.input>(
        deps.store,
        UNLISTED_AGENT,
      ),
    )
    .addStep(
      newCascadeDeleteEvalRunsStep<typeof AgentCommandController.method.delete.input>("agent", deps.evalRuns),
    )
    .addStep(
      newCascadeDeleteAgentEvalStep<typeof AgentCommandController.method.delete.input>(
        deps.store,
        deps.authorizationLifecycle,
        deps.logger,
      ),
    )
    .addStep(
      newCascadeDeleteChannelsStep<typeof AgentCommandController.method.delete.input>({
        store: deps.store,
        logger: deps.logger,
        authorizationLifecycle: deps.authorizationLifecycle,
        channelRuntime: deps.channelRuntime,
      }),
    )
    .addStep(
      newCascadeDeleteRoutinesStep<typeof AgentCommandController.method.delete.input>({
        store: deps.store,
        logger: deps.logger,
        authorizationLifecycle: deps.authorizationLifecycle,
        clock: deps.routineClock,
      }),
    )
    .addStep(
      newCascadeDeleteScoringRulesStep(
        deps.store,
        deps.authorizationLifecycle,
        deps.logger,
      ),
    )
    .addStep(newDeleteAgentVersionsStep(deps.store, deps.logger))
    .addStep(newDeleteResourceStep(deps.store))
    .addStep(newReleaseNamesStep(deps.store, deps.logger, ApiResourceKind.agent))
    .addStep(
      newCleanupGrantsStep(deps.authorizationLifecycle, deps.logger),
    )
    .addStep(newDeleteSearchIndexStep(deps.store, deps.logger))
    .build()
    .execute(reqCtx);

  const deleted = reqCtx.get(EXISTING_RESOURCE_KEY);
  if (deleted === undefined) {
    throw internalError(
      new Error("deleted agent not found in context"),
      "deleted agent not found in context",
    );
  }
  return deleted as Agent;
}

// ---------------------------------------------------------------------------
// updateVisibility — a targeted metadata update (only
// metadata.visibility changes; spec/status untouched). The level check runs
// AFTER load, preserving the cross-edition error precedence: unknown id +
// bad level = NOT_FOUND on both editions.
// ---------------------------------------------------------------------------

const UPDATE_VISIBILITY_AGENT_KEY = "updateVisibilityAgent";

type UpdateVisibilityDesc =
  typeof AgentCommandController.method.updateVisibility.input;

async function updateVisibility(
  deps: AgentControllerDeps,
  input: UpdateVisibilityInput,
  ctx: HandlerContext,
): Promise<Agent> {
  const reqCtx = new RequestContext(
    AgentCommandController.method.updateVisibility.input,
    input,
    callerIdentityOf(ctx),
    kindOf(ctx),
  );
  await newPipeline<UpdateVisibilityDesc>(
    "agent-update-visibility",
    deps.logger,
  )
    .addStep(
      newAuthorizeStep(
        AgentCommandController.method.updateVisibility,
        deps.authorizer,
      ),
    )
    .addStep(newValidateProtoStep())
    .addStep(newLoadAgentForVisibilityUpdateStep(deps.store))
    .addStep(newRecordVisibilityBeforeUpdateStep(UPDATE_VISIBILITY_AGENT_KEY))
    .addStep(newValidateVisibilityUpdateStep())
    .addStep(newRefuseChildOrgsVisibilityInChildUpdateStep(deps.store, UPDATE_VISIBILITY_AGENT_KEY))
    .addStep(
      newRequireChildOrgsAuthorityOnUpdateStep(
        deps.authorizer,
        UPDATE_VISIBILITY_AGENT_KEY,
      ),
    )
    // The reference floor's second door: an agent may not be raised above
    // the skills and plugins it runs with.
    .addStep(
      newGuardReferenceFloorOnEscalationStep(
        deps.store,
        UPDATE_VISIBILITY_AGENT_KEY,
        [(row) => collectSpecReferences(AgentSchema, row)],
      ),
    )
    .addStep(newSetAgentVisibilityStep())
    .addStep(newPersistAgentForVisibilityUpdateStep(deps.store))
    .addStep(
      newUpdateVisibilityTuplesStep(
        deps.authorizationLifecycle,
        UPDATE_VISIBILITY_AGENT_KEY,
      ),
    )
    .addStep(newIndexAgentAfterVisibilityUpdateStep(deps.store, deps.logger))
    .build()
    .execute(reqCtx);

  return reqCtx.get(UPDATE_VISIBILITY_AGENT_KEY) as Agent;
}

/** Loads the agent by resource_id; a missing one answers NotFound, a store fault Internal. */
function newLoadAgentForVisibilityUpdateStep(
  store: Store,
): PipelineStep<UpdateVisibilityDesc> {
  return {
    name: "LoadAgentForVisibilityUpdate",
    async execute(ctx: RequestContext<UpdateVisibilityDesc>): Promise<void> {
      const input = ctx.input;
      let agent: Agent;
      try {
        agent = await store.getResource(
          ApiResourceKind.agent,
          input.resourceId,
          AgentSchema,
        );
      } catch (error) {
        if (error instanceof ResourceNotFoundError) {
          throw notFoundError("agent", input.resourceId);
        }
        throw internalError(error, "failed to load agent");
      }
      ctx.set(UPDATE_VISIBILITY_AGENT_KEY, agent);
    },
  };
}

/** Sets metadata.visibility and stamps the StatusAudit slot (#540). */
function newSetAgentVisibilityStep(): PipelineStep<UpdateVisibilityDesc> {
  return {
    name: "SetAgentVisibility",
    execute(ctx: RequestContext<UpdateVisibilityDesc>): void {
      const agent = ctx.get(UPDATE_VISIBILITY_AGENT_KEY) as Agent;
      if (agent.metadata !== undefined) {
        agent.metadata.visibility = ctx.input.visibility;
      }
      setAuditFieldsForUpdate(
        AgentSchema,
        agent,
        "status_audit",
        ctx.callerIdentity,
      );
    },
  };
}

/**
 * Persists the visibility change: the visibility and status audit the
 * chain set on the loaded agent, applied to the live row inside the
 * store's atomic read-modify-write, so an edit or a rename that landed
 * since the load stays (the vault's PersistVaultVisibility). The written
 * row replaces the loaded one under the key.
 */
function newPersistAgentForVisibilityUpdateStep(
  store: Store,
): PipelineStep<UpdateVisibilityDesc> {
  return {
    name: "PersistAgentForVisibilityUpdate",
    async execute(ctx: RequestContext<UpdateVisibilityDesc>): Promise<void> {
      const agent = ctx.get(UPDATE_VISIBILITY_AGENT_KEY) as Agent;
      const id = agent.metadata?.id ?? "";
      let written: Agent;
      try {
        written = await store.updateResource(
          ApiResourceKind.agent,
          id,
          AgentSchema,
          (row) => {
            if (row.metadata !== undefined) {
              row.metadata.visibility = agent.metadata?.visibility ?? row.metadata.visibility;
            }
            const audit = ((row.status ??= create(AgentStatusSchema)).audit ??=
              create(ApiResourceAuditSchema));
            audit.statusAudit = agent.status?.audit?.statusAudit;
          },
        );
      } catch (error) {
        if (error instanceof ResourceNotFoundError) {
          throw notFoundError("agent", id);
        }
        throw internalError(error, "failed to save agent");
      }
      ctx.set(UPDATE_VISIBILITY_AGENT_KEY, written);
    },
  };
}

/**
 * Re-indexes after the visibility change (visibility is an indexed field).
 * Domain-local because the shared IndexSearch reads newState, which is the
 * UpdateVisibilityInput here, not the agent. Best-effort by contract.
 */
function newIndexAgentAfterVisibilityUpdateStep(
  store: Store,
  logger: Logger,
): PipelineStep<UpdateVisibilityDesc> {
  return {
    name: "IndexAgentAfterVisibilityUpdate",
    async execute(ctx: RequestContext<UpdateVisibilityDesc>): Promise<void> {
      const agent = ctx.get(UPDATE_VISIBILITY_AGENT_KEY) as Agent;
      const entry = agentSearchExtractor.getSearchIndexEntry(agent);
      if (entry === undefined) {
        logger.warn(
          "IndexAgentAfterVisibilityUpdate: extractor returned nil, skipping",
          { id: agent.metadata?.id ?? "" },
        );
        return;
      }
      try {
        await store.upsertSearchIndex(
          ApiResourceKind.agent,
          agent.metadata?.id ?? "",
          entry,
        );
      } catch (error) {
        logger.warn("IndexAgentAfterVisibilityUpdate: failed (best-effort)", {
          id: agent.metadata?.id ?? "",
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
  };
}

/** Get — LoadTarget by id (no ExtractResourceId step). */
async function get(
  deps: AgentControllerDeps,
  id: AgentId,
  ctx: HandlerContext,
): Promise<Agent> {
  const reqCtx = new RequestContext(
    AgentQueryController.method.get.input,
    id,
    callerIdentityOf(ctx),
    kindOf(ctx),
  );
  await newPipeline<typeof AgentQueryController.method.get.input>(
    "agent-get",
    deps.logger,
  )
    .addStep(newAuthorizeStep(AgentQueryController.method.get, deps.authorizer))
    .addStep(newValidateProtoStep())
    .addStep(newLoadTargetStep(deps.store, AgentSchema))
    .build()
    .execute(reqCtx);
  return reqCtx.get(TARGET_RESOURCE_KEY) as Agent;
}

/**
 * GetByReference — slug+org lookup with the version ladder (empty or
 * "latest" is the head, a 64-hex hash or a tag an archived version), then
 * the loaded row authorized exactly as `get` is; an archived snapshot
 * shares the head's id.
 */
async function getByReference(
  deps: AgentControllerDeps,
  ref: ApiResourceReference,
  ctx: HandlerContext,
): Promise<Agent> {
  const reqCtx = new RequestContext(
    AgentQueryController.method.getByReference.input,
    ref,
    callerIdentityOf(ctx),
    kindOf(ctx),
  );
  await newPipeline<typeof AgentQueryController.method.getByReference.input>(
    "agent-get-by-reference",
    deps.logger,
  )
    .addStep(
      newAuthorizeStep(
        AgentQueryController.method.getByReference,
        deps.authorizer,
      ),
    )
    .addStep(newValidateProtoStep())
    .addStep(newLoadAgentByReferenceStep(deps.store))
    .addStep(
      newAuthorizeResolvedTargetStep(
        deps.authorizer,
        loadedTargetAsMethod(AgentQueryController.method.get),
      ),
    )
    .build()
    .execute(reqCtx);
  return reqCtx.get(TARGET_RESOURCE_KEY) as Agent;
}

/**
 * CheckEmbeddingCoverage — what the organization's embedding settings fill
 * for a run of the agent by the calling app user, by name only. The input
 * is validated, the agent loaded and authorized exactly as getByReference
 * does (a caller who cannot view it is refused as that read refuses them),
 * and the run's inputs gathered as the run's planner gathers them (its
 * subagents at their pinned versions, the plugins they list;
 * domain/run/plan-run-values-step.ts), at the agent's current version: no
 * conversation exists yet, so it lists no plugins or repositories of its
 * own. The surface is found from the service account that minted the
 * caller's verified token, as the run's audit stamps it
 * (pipeline/steps/defaults.ts), so a caller no service account minted gets
 * an empty answer (domain/vault/resolve.ts planEmbeddingCoverage).
 */
async function checkEmbeddingCoverage(
  deps: AgentControllerDeps,
  input: CheckEmbeddingCoverageInput,
  ctx: HandlerContext,
): Promise<EmbeddingCoverage> {
  const caller = callerIdentityOf(ctx);
  const reqCtx = new RequestContext(
    AgentQueryController.method.checkEmbeddingCoverage.input,
    input,
    caller,
    kindOf(ctx),
  );
  await newPipeline<typeof AgentQueryController.method.checkEmbeddingCoverage.input>(
    "agent-check-embedding-coverage",
    deps.logger,
  )
    .addStep(
      newAuthorizeStep(
        AgentQueryController.method.checkEmbeddingCoverage,
        deps.authorizer,
      ),
    )
    .addStep(newValidateProtoStep())
    .build()
    .execute(reqCtx);
  // ValidateProto requires the reference.
  const agent = await getByReference(deps, input.agent!, ctx);
  if ((caller.mintedBy ?? "") === "") {
    // No run of this caller reads the embedding settings.
    return create(EmbeddingCoverageSchema);
  }
  const orgId = input.org;
  const spec = agent.spec;
  const subagents = await runSubagents(deps.store, spec, orgId);
  const plugins = await loadRunPlugins(
    deps.store,
    runPluginReferences(spec, undefined, orgId, subagents),
    orgId,
  );
  const answer = await deps.vaultResolver.planEmbeddingCoverage({
    orgId,
    mintedBy: caller.mintedBy,
    agentSpec: spec,
    agentName: agent.metadata?.slug ?? "",
    agentId: agent.metadata?.id ?? "",
    agentVersion: "",
    agentOrg: agent.metadata?.org,
    agentServerSignIns: agent.status?.serverSignIns ?? [],
    subagents,
    plugins,
  });
  return create(EmbeddingCoverageSchema, {
    keys: [...answer.keys],
    signInAddresses: [...answer.signInAddresses],
  });
}

// ---------------------------------------------------------------------------
// Versions — the history, one version by hash, and the tag move, on the
// shared version machinery (versions.ts).
// ---------------------------------------------------------------------------

type ListVersionsDesc = typeof AgentQueryController.method.listVersions.input;

/**
 * listVersions — the version history, newest first, offset-paginated.
 * is_current marks the version whose hash is the live head's. The input
 * names org+slug, so the annotation skips and the resolved agent is
 * authorized mid-chain as `get` would be; an unknown slug is NotFound
 * first.
 */
async function listVersions(
  deps: AgentControllerDeps,
  input: ListAgentVersionsInput,
  ctx: HandlerContext,
): Promise<ListAgentVersionsResponse> {
  const reqCtx = new RequestContext(
    AgentQueryController.method.listVersions.input,
    input,
    callerIdentityOf(ctx),
    kindOf(ctx),
  );
  await newPipeline<ListVersionsDesc>("agent-list-versions", deps.logger)
    .addStep(
      newAuthorizeStep(
        AgentQueryController.method.listVersions,
        deps.authorizer,
      ),
    )
    .addStep(newValidateProtoStep())
    .addStep(newResolveAgentBySlugStep(deps.store))
    .addStep(
      newAuthorizeResolvedTargetStep(
        deps.authorizer,
        versionHistoryTarget(
          ApiResourceKind.agent,
          "unauthorized to view agent version history",
        ),
        "AuthorizeResolvedAgent",
      ),
    )
    .addStep(newLoadAndMapAgentVersionsStep(deps.store))
    .build()
    .execute(reqCtx);
  return reqCtx.get(LIST_VERSIONS_RESPONSE_KEY) as ListAgentVersionsResponse;
}

/**
 * getVersion — one version by hash, with its full spec: what a turn
 * recorded on that version runs. The validation interceptor has already
 * refused an empty agent_id and a hash that is not 64 hex characters (the
 * input's field rules); the annotation's can_view on agent_id is evaluated
 * here (the lane has no pipeline).
 */
async function getVersion(
  deps: AgentControllerDeps,
  req: GetAgentVersionInput,
  identity: CallerIdentity,
): Promise<AgentVersionEntry> {
  await authorizeDirect(
    AgentQueryController.method.getVersion,
    deps.authorizer,
    identity,
    req,
  );
  return getVersionEntry(deps.store, agentVersionBinding, {
    resourceId: req.agentId,
    versionHash: req.versionHash,
  });
}

type TagVersionDesc = typeof AgentCommandController.method.tagVersion.input;

/**
 * tagVersion — moves a tag single-holder onto a version the agent has, then
 * reconciles the head's live tag with its version's.
 */
async function tagVersion(
  deps: AgentControllerDeps,
  input: TagAgentVersionInput,
  ctx: HandlerContext,
): Promise<Agent> {
  const reqCtx = new RequestContext(
    AgentCommandController.method.tagVersion.input,
    input,
    callerIdentityOf(ctx),
    kindOf(ctx),
  );
  await newPipeline<TagVersionDesc>("agent-tag-version", deps.logger)
    .addStep(
      newAuthorizeStep(AgentCommandController.method.tagVersion, deps.authorizer),
    )
    .addStep(newValidateProtoStep())
    .addStep(newLoadAgentForTagVersionStep(deps.store))
    .addStep(newTagAgentVersionStep(deps.store))
    .build()
    .execute(reqCtx);
  return reqCtx.get(TAG_VERSION_RESULT_KEY) as Agent;
}

const AGENT_LIST_KEY = "agentList";

/**
 * List — one page of an organization's agents, newest first, through the
 * agent list index; the read scope keeps the agents the caller could get by
 * id, as every organization list does. Search finds agents by their
 * words; this browses them.
 */
async function list(
  deps: AgentControllerDeps,
  req: ListAgentsRequest,
  ctx: HandlerContext,
): Promise<AgentList> {
  const reqCtx = new RequestContext(
    AgentQueryController.method.list.input,
    req,
    callerIdentityOf(ctx),
    kindOf(ctx),
  );
  await newPipeline<typeof AgentQueryController.method.list.input>(
    "agent-list",
    deps.logger,
  )
    .addStep(
      newAuthorizeStep(AgentQueryController.method.list, deps.authorizer),
    )
    .addStep(newValidateProtoStep())
    .addStep({
      name: "ListByOrg",
      async execute(step): Promise<void> {
        const page = await readOrgListPage({
          store: deps.store,
          logger: deps.logger,
          listReadScope: deps.listReadScope,
          caller: step.callerIdentity,
          kind: ApiResourceKind.agent,
          schema: AgentSchema,
          declaration: agentListIndex,
          request: step.input,
        });
        step.set(
          AGENT_LIST_KEY,
          create(AgentListSchema, {
            entries: page.entries,
            nextPageToken: page.nextPageToken,
          }),
        );
      },
    })
    .build()
    .execute(reqCtx);
  return reqCtx.get(AGENT_LIST_KEY) as AgentList;
}

/**
 * ListBySubagent — one page of an organization's agents that list the
 * request's agent as a subagent, newest first: the organization's agent
 * list (the same index and read scope as `list`), narrowed per row to the
 * agents whose spec names the agent, the agent itself never among them.
 * The test runs before the read scope, so the scope is asked only about
 * the rows that list the agent. The delete guard asks the same of the
 * agent's own organization (guard-unlisted.ts).
 */
async function listBySubagent(
  deps: AgentControllerDeps,
  req: ListAgentsBySubagentRequest,
  ctx: HandlerContext,
): Promise<AgentList> {
  const reqCtx = new RequestContext(
    AgentQueryController.method.listBySubagent.input,
    req,
    callerIdentityOf(ctx),
    kindOf(ctx),
  );
  await newPipeline<typeof AgentQueryController.method.listBySubagent.input>(
    "agent-list-by-subagent",
    deps.logger,
  )
    .addStep(
      newAuthorizeStep(AgentQueryController.method.listBySubagent, deps.authorizer),
    )
    .addStep(newValidateProtoStep())
    .addStep({
      name: "ListBySubagent",
      async execute(step): Promise<void> {
        const agentId = step.input.agentId;
        const page = await readOrgListPage({
          store: deps.store,
          logger: deps.logger,
          listReadScope: deps.listReadScope,
          caller: step.callerIdentity,
          kind: ApiResourceKind.agent,
          schema: AgentSchema,
          declaration: agentListIndex,
          request: step.input,
          narrowing: {
            lane: "agent.listBySubagent",
            fields: { agentId },
            keep: (agent) => listsSubagent(agent, agentId),
          },
        });
        step.set(
          AGENT_LIST_KEY,
          create(AgentListSchema, {
            entries: page.entries,
            nextPageToken: page.nextPageToken,
          }),
        );
      },
    })
    .build()
    .execute(reqCtx);
  return reqCtx.get(AGENT_LIST_KEY) as AgentList;
}

/**
 * ListBySkill — one page of an organization's agents that name the
 * request's skill among their skills, newest first: the organization's
 * agent list (the same index and read scope as `list`), narrowed per row to
 * the agents whose spec names the skill. The test runs before the read
 * scope, so the scope is asked only about the rows that name it. The skill
 * delete's guard asks the same of the skill's own organization
 * (guard-unlisted.ts).
 */
async function listBySkill(
  deps: AgentControllerDeps,
  req: ListAgentsBySkillRequest,
  ctx: HandlerContext,
): Promise<AgentList> {
  const reqCtx = new RequestContext(
    AgentQueryController.method.listBySkill.input,
    req,
    callerIdentityOf(ctx),
    kindOf(ctx),
  );
  await newPipeline<typeof AgentQueryController.method.listBySkill.input>(
    "agent-list-by-skill",
    deps.logger,
  )
    .addStep(
      newAuthorizeStep(AgentQueryController.method.listBySkill, deps.authorizer),
    )
    .addStep(newValidateProtoStep())
    .addStep({
      name: "ListBySkill",
      async execute(step): Promise<void> {
        const skillId = step.input.skillId;
        const page = await readOrgListPage({
          store: deps.store,
          logger: deps.logger,
          listReadScope: deps.listReadScope,
          caller: step.callerIdentity,
          kind: ApiResourceKind.agent,
          schema: AgentSchema,
          declaration: agentListIndex,
          request: step.input,
          narrowing: {
            lane: "agent.listBySkill",
            fields: { skillId },
            keep: (agent) => namesSkill(agent, skillId),
          },
        });
        step.set(
          AGENT_LIST_KEY,
          create(AgentListSchema, {
            entries: page.entries,
            nextPageToken: page.nextPageToken,
          }),
        );
      },
    })
    .build()
    .execute(reqCtx);
  return reqCtx.get(AGENT_LIST_KEY) as AgentList;
}

/** Whether `agent` names the skill `skillId` among its skills. */
function namesSkill(agent: Agent, skillId: string): boolean {
  return collectSpecReferences(AgentSchema, agent).some(
    (ref) => ref.kind === ApiResourceKind.skill && ref.id === skillId,
  );
}

/** Whether `agent`, another agent than `agentId`, names it among its subagents. */
function listsSubagent(agent: Agent, agentId: string): boolean {
  if (agent.metadata?.id === agentId) {
    return false;
  }
  return collectSpecReferences(AgentSchema, agent).some(
    (ref) => ref.kind === ApiResourceKind.agent && ref.id === agentId,
  );
}
