/**
 * Session controller (command + query sides): the conversation thread a person has with an agent, or with
 * the built-in assistant when it names none. Create and update pin the
 * agent the session names, at the version it resolves to
 * (resolve-session-agent.ts); update keeps the harness, the execution
 * target and the conversation's own Environment once it has run
 * (has-run.ts); delete blocks while executions are active and
 * cascades the session's agent executions and its Files; updateSubject is a field-level
 * read-modify-write.
 *
 * Proven by session.conformance.test.ts (CONFORMANCE_TARGET=local) and
 * __tests__/session.test.ts.
 *
 * Every chain opens with Authorize, and create and update also ask
 * can_execute on an agent the write introduces (AuthorizeRunTarget, after
 * the pin); create and delete run the shared tuple-lifecycle steps against
 * the composed lifecycle; updateSubject evaluates its annotation through
 * authorizeDirect after the load (#224); list, listByAgent and
 * listByChannel narrow through
 * the composed list read scope. Per-RPC posture:
 * docs/authorization-coverage.md §8.
 *
 * Every session a read answers (get, list, listByAgent, listByChannel)
 * carries its state, computed from its event log and never stored
 * (events/state.ts).
 *
 * The session's event log (events/): listEvents and streamEvents read it
 * under can_view on the session, appendEvents is the runner's own lane
 * (events/append.ts carries its gate), claimInput the runner's take of the
 * session's queued messages through the same gate (events/claim-input.ts),
 * and delete removes the log before the row (DeleteSessionEvents).
 * streamAttention reads an organization's idles, under can_view on the
 * organization, for the conversations the caller created (events/attention.ts).
 *
 * reviewFileChanges keeps or undoes a turn's file edits under can_edit on
 * the session (filereview/review-file-changes.ts, deciding through
 * filereview/decide.ts). confirmToolUse and grantPermission answer a tool
 * use that waits, answerCustomToolUse answers a call of one of the host
 * app's own tools, and interrupt stops the session's unfinished turns, each
 * under can_edit on the session (hitl/).
 */
import type { ConnectRouter, HandlerContext } from "@connectrpc/connect";

import { SessionCommandController } from "@stigmer/apis/ai/stigmer/agentic/session/v1/command_pb";
import { SessionQueryController } from "@stigmer/apis/ai/stigmer/agentic/session/v1/query_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import type { Session } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import type {
  ListSessionsByAgentRequest,
  ListSessionsByChannelRequest,
  ListSessionsRequest,
  SessionId,
  SessionList,
  UpdateSessionSubjectRequest,
} from "@stigmer/apis/ai/stigmer/agentic/session/v1/io_pb";
import { SessionSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/spec_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { create } from "@bufbuild/protobuf";

import type { Logger } from "../../boot/logger.js";
import type { CredentialBinding } from "../../extensions/credential-binding.js";
import type { Authorizer } from "../../extensions/authorizer.js";
import type { ResourceAuthorizationLifecycle } from "../../extensions/resource-authorization.js";
import type { ResolvedGateSteps } from "../../extensions/gate-slots.js";
import { stepsForSlot } from "../../extensions/gate-slots.js";
import type { FileBlobs } from "../file/blobs.js";
import { discardQuietly, newFileInstances } from "../file/instances.js";
import type { FileInstances } from "../file/instances.js";
import { newResolveSessionResourcesStep } from "../file/session-resources.js";
import { newCascadeDeleteSessionFilesStep } from "../file/session-files.js";
import type { AgentExecutionTemporalConfig } from "../run/temporal/config.js";
import { apiResourceKindKey } from "../../pipeline/interceptors/apiresource.js";
import {
  internalError,
  invalidArgumentError,
  notFoundError,
} from "../../pipeline/errors.js";
import { newPipeline } from "../../pipeline/pipeline.js";
import type { CallerIdentity } from "../../extensions/identity.js";
import { callerIdentityOf } from "../../pipeline/interceptors/auth.js";
import { RequestContext } from "../../pipeline/request-context.js";
import {
  authorizeDirect,
  newAuthorizeStep,
} from "../../pipeline/steps/authorize.js";
import { newAuthorizeRunTargetStep } from "../../pipeline/steps/authorize-run-target.js";
import { newGuardReservedLabelsStep } from "../../pipeline/steps/guard-reserved-labels.js";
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
  newNormalizeReferencesStep,
  newValidateReferencesStep,
} from "../../pipeline/steps/references.js";
import {
  newCleanupGrantsStep,
  newCreateAuthorizationTuplesStep,
} from "../../pipeline/steps/authorization-tuples.js";
import { newClaimNameStep, newReleaseNamesStep, releaseNameOnFailure } from "../../pipeline/steps/names.js";
import { newPersistStep } from "../../pipeline/steps/persist.js";
import { newStampSessionRoutineStep } from "./routine-link.js";
import { runGuardedWrite } from "../../pipeline/guarded-write.js";
import { everyPathUpdate, updateContext } from "../../pipeline/steps/update-input.js";
import { newResolveSlugStep } from "../../pipeline/steps/slug.js";
import { newValidateProtoStep } from "../../pipeline/steps/validation.js";
import { newValidateVisibilityStep } from "../../pipeline/steps/validate-visibility.js";
import { ResourceNotFoundError } from "../../store/interface.js";
import type { Store } from "../../store/interface.js";
import type { SandboxLane } from "../../sandbox/lane.js";
import { deprovisionSessionSandboxBestEffort } from "../../sandbox/session-sandbox.js";
import type { RunScoreCascade } from "../score/cascade.js";
import { newResolveSessionAgentStep } from "./resolve-session-agent.js";
import { newAdmitSessionEnvironmentStep } from "./admit-session-environment.js";
import { newResolveSessionComputerStep } from "./resolve-session-computer.js";
import {
  newResolveSessionEnvironmentStep,
  newValidateEnvironmentImmutabilityStep,
} from "./resolve-session-environment.js";
import type { EnvironmentPolicy } from "../run/environment-admission.js";
import { newRefuseLocalProgramsStep } from "./refuse-local-programs.js";
import { newLocalProgramPolicy } from "../run/local-programs.js";
import { sessionRunTarget } from "./run-target.js";
import { sessionSearchExtractor } from "./search-extractor.js";
import type { ListReadScope } from "../../extensions/list-read-scope.js";
import {
  LIST_RESULT_KEY,
  newAuthorizeChannelAccessStep,
  newCascadeDeleteAgentExecutionsStep,
  newFilterByAgentStep,
  newFilterByChannelStep,
  newListAllSessionsStep,
  newRejectDeleteWithActiveExecutionsStep,
  newValidateExecutionTargetImmutabilityStep,
  newValidateHarnessImmutabilityStep,
} from "./steps.js";
import { newRefuseUnofferedHarnessStep, type NamedHarness } from "./harness.js";
import { newVaultAttachmentsStep } from "../vault/attachments.js";
import {
  newDestroyDroppedSessionValuesStep,
  newPreserveSessionValuesStep,
  newSealSessionValuesStep,
  redactSessionValues,
  sealedValuesOfSession,
} from "../vault/session-values.js";
import { newDestroySecretBackingStateStep } from "../../pipeline/steps/secret-cleanup.js";
import type { SecretService } from "../../encryption/encryption.js";
import type { VaultAttachmentOptions } from "../vault/attachments.js";
import type { RunnerCredentialProvider } from "../../runnerauth/runner-credential-provider.js";
import { appendSessionEvents } from "./events/append.js";
import { claimSessionInput } from "./events/claim-input.js";
import type { SessionEventBroker } from "./events/broker.js";
import { newDeleteSessionEventsStep } from "./events/delete-step.js";
import { listSessionEvents } from "./events/list.js";
import { newStampSessionStateStep } from "./events/state.js";
import { streamAttention } from "./events/attention.js";
import { streamSessionEvents } from "./events/stream.js";
import type { ReconcileTurnCreatorProvider } from "./filereview/decide.js";
import { reviewFileChanges } from "./filereview/review-file-changes.js";
import { newValidateCustomToolsImmutabilityStep, newValidateCustomToolsStep } from "./custom-tools.js";
import { answerCustomToolUse } from "./hitl/answer-custom-tool-use.js";
import { confirmToolUse } from "./hitl/confirm-tool-use.js";
import { grantPermission } from "./hitl/grant-permission.js";
import { interrupt } from "./hitl/interrupt.js";
import { stopBackgroundCommand } from "./hitl/stop-background-command.js";
import type { ExecutionEngineStateProvider } from "../run/engine.js";
import type { RunStatusObserver } from "../../extensions/status-hooks.js";
import { SessionStatusSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/status_pb";
import type { UpdateSessionInput } from "@stigmer/apis/ai/stigmer/agentic/session/v1/io_pb";
import { UpdateSessionInputSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/io_pb";

export interface SessionControllerDeps {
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
  /**
   * The agent-execution temporal config — the update pipeline's
   * execution-target immutability step resolves UNSPECIFIED through the
   * same deployment default dispatch uses (oss#397).
   */
  readonly temporalConfig: AgentExecutionTemporalConfig;
  /** The composed slot registrations — this domain's create slot. */
  readonly gateSteps: ResolvedGateSteps;
  /**
   * The sandbox lane: session delete tears the session's
   * sandbox down best-effort.
   */
  readonly sandboxLane: SandboxLane;
  /**
   * The deployment's Environment rule (domain/run/environment-admission.ts),
   * the one object compose hands every reader of it: the create and update
   * chains resolve and admit a conversation's Environment through it.
   */
  readonly environmentPolicy: EnvironmentPolicy;
  /**
   * The composed list read scope — the three list lanes narrow to the
   * caller's authorized sessions through it; undefined = the OSS full
   * scan (the guest rule rides the driver, the
   * org deliberately NOT intersected).
   */
  readonly listReadScope: ListReadScope | undefined;
  /** Seals the session's own values at rest; opens nothing (the run resolver does). */
  readonly secretService: SecretService;
  /** Removes each cascaded run's scores before the run's row (delete). */
  readonly runScores: RunScoreCascade;
  /** The File store's bytes: a session's delete removes its Files (domain/file/session-files.ts). */
  readonly fileBlobs: FileBlobs;
  /** The live fan-out of each session's events (streamEvents, appendEvents). */
  readonly sessionEventBroker: SessionEventBroker;
  /** Decides whose runner credential may append a run's events (appendEvents). */
  readonly runnerAuth: RunnerCredentialProvider;
  /** Creates the reconcile turn an undo on an ended turn starts (reviewFileChanges). */
  readonly reconcileTurns: ReconcileTurnCreatorProvider;
  /** Signals a turn its answers are in, and cancels a stopped turn's workflow (hitl/). */
  readonly engineState: ExecutionEngineStateProvider;
  /** A run an answer or an interrupt moves notifies the composed observers. */
  readonly statusObservers: ReadonlyArray<RunStatusObserver>;
}

/**
 * A conversation's vaults: a run with a person checks its person, a run
 * with none the account that attached each vault. A conversation can have
 * several people, so it never carries anyone's My vault.
 */
const SESSION_VAULT_ATTACHMENTS: VaultAttachmentOptions<typeof SessionSchema> = {
  surface: "a conversation (include My vault in it instead: each person who sends a turn then uses their own)",
  attachers: {
    get: (row) => row.status?.vaultAttachers,
    set: (row, attachers) => {
      (row.status ??= create(SessionStatusSchema)).vaultAttachers = attachers;
    },
  },
};

/** Registers both session services on the router (routes stage). */
export function registerSessionServices(
  router: ConnectRouter,
  deps: SessionControllerDeps,
): void {
  router.service(SessionCommandController, {
    apply: (session, ctx) => apply(deps, session, ctx),
    create: (session, ctx) => createSession(deps, session, ctx),
    update: (input, ctx) => update(deps, input, ctx),
    updateSubject: (req, ctx) =>
      updateSubject(deps, req, callerIdentityOf(ctx)),
    delete: (id, ctx) => deleteSession(deps, id, ctx),
    appendEvents: (input, ctx) => appendSessionEvents(deps, input, ctx),
    claimInput: (input, ctx) => claimSessionInput(deps, input, ctx),
    reviewFileChanges: (input, ctx) =>
      reviewFileChanges(deps, input, callerIdentityOf(ctx)),
    confirmToolUse: (input, ctx) => confirmToolUse(deps, input, callerIdentityOf(ctx)),
    grantPermission: (input, ctx) => grantPermission(deps, input, callerIdentityOf(ctx)),
    answerCustomToolUse: (input, ctx) => answerCustomToolUse(deps, input, callerIdentityOf(ctx)),
    interrupt: (input, ctx) => interrupt(deps, input, callerIdentityOf(ctx)),
    stopBackgroundCommand: (input, ctx) => stopBackgroundCommand(deps, input, callerIdentityOf(ctx)),
  });
  router.service(SessionQueryController, {
    get: (id, ctx) => get(deps, id, ctx),
    list: (req, ctx) => list(deps, req, ctx),
    listByAgent: (req, ctx) => listByAgent(deps, req, ctx),
    listByChannel: (req, ctx) => listByChannel(deps, req, ctx),
    listEvents: (req, ctx) => listSessionEvents(deps, req, ctx),
    streamEvents: (req, ctx) => streamSessionEvents(deps, req, ctx),
    streamAttention: (req, ctx) => streamAttention(deps, req, ctx),
  });
}

/** The engine a conversation names (harness.ts). */
function sessionHarnesses(session: Session): readonly NamedHarness[] {
  return [{ field: "spec.harness", harness: session.spec?.harness ?? Harness.UNSPECIFIED }];
}

function kindOf(ctx: HandlerContext): ApiResourceKind {
  return ctx.values.get(apiResourceKindKey);
}

/**
 * Create — the create chain, then the pin: the reference
 * rule judges spec.agent_ref (and records the agent it found),
 * ResolveSessionAgent pins that agent at the version the reference names,
 * and AuthorizeRunTarget (the run gate) asks can_execute on the pinned id —
 * a slug cannot be asked purely, so the gate follows the pin. The reference
 * rule's answer for a same-organization slug therefore comes before the
 * permission's ("missing" before "unauthorized"), its posture for every
 * reference; another organization's agent stays undisclosed (its clause
 * iii). An empty agent_ref is the built-in assistant, for which the gate
 * makes no target check: Authorize's can_create_session on the
 * organization already admitted the conversation (sessionRunTarget's
 * header).
 *
 * The pre-side-effect gate slot splices before Persist, after the last
 * pure step and after the pin, so an edition gate reads the pinned agent.
 * Every
 * step above it is pure, so a gate refusal leaves nothing behind.
 */
async function createSession(
  deps: SessionControllerDeps,
  session: Session,
  ctx: HandlerContext,
): Promise<Session> {
  const reqCtx = new RequestContext(
    SessionSchema,
    session,
    callerIdentityOf(ctx),
    kindOf(ctx),
  );
  const instances = fileInstancesOf(deps);
  const builder = newPipeline<typeof SessionSchema>(
    "session-create",
    deps.logger,
  )
    .addStep(
      newAuthorizeStep(SessionCommandController.method.create, deps.authorizer),
    )
    .addStep(newValidateProtoStep())
    .addStep(newValidateCustomToolsStep())
    .addStep(newNormalizeReferencesStep(deps.store))
    .addStep(newValidateVisibilityStep())
    .addStep(newResolveSlugStep())
    .addStep(newCheckDuplicateStep(deps.store))
    .addStep(newBuildNewStateStep())
    .addStep(newStampSessionRoutineStep())
    .addStep(newGuardReservedLabelsStep(deps.authorizer))
    .addStep(newValidateReferencesStep(deps.store, deps.authorizer))
    .addStep(newVaultAttachmentsStep(deps.store, deps.authorizer, SESSION_VAULT_ATTACHMENTS))
    .addStep(newPreserveSessionValuesStep())
    .addStep(
      newResolveSessionAgentStep(deps.store, deps.logger, deps.authorizer),
    )
    .addStep(newResolveSessionComputerStep(deps.store, deps.temporalConfig))
    .addStep(newResolveSessionEnvironmentStep(deps.store, deps.environmentPolicy))
    .addStep(newRefuseUnofferedHarnessStep(sessionHarnesses))
    .addStep(newAuthorizeRunTargetStep(deps.authorizer, sessionRunTarget))
    .addStep(
      newRefuseLocalProgramsStep(
        deps.store,
        newLocalProgramPolicy(deps.sandboxLane, deps.temporalConfig),
      ),
    )
    .addStep(newAdmitSessionEnvironmentStep(deps.store, deps.environmentPolicy));
  // The pre-side-effect gate slot (see the create doc comment). Empty in
  // OSS.
  for (const step of stepsForSlot<typeof SessionSchema>(
    deps.gateSteps,
    "session-create:pre-side-effect-gate",
  )) {
    builder.addStep(step);
  }
  await builder
    .addStep(newResolveSessionResourcesStep(instances))
    .addStep(newSealSessionValuesStep(deps.secretService, deps.logger))
    .addStep(newClaimNameStep(deps.store, ApiResourceKind.session))
    .addStep(newPersistStep(deps.store, deps.credentialBinding))
    .addStep(
      newCreateAuthorizationTuplesStep(
        deps.authorizationLifecycle,
        deps.logger,
      ),
    )
    .addStep(
      newIndexSearchStep(deps.store, sessionSearchExtractor, deps.logger),
    )
    .build()
    .execute(reqCtx)
    .catch(async (error: unknown) => {
      await discardQuietly(instances, reqCtx.callerIdentity, deps.logger);
      return releaseNameOnFailure(deps.store, deps.logger, reqCtx)(error);
    });
  return redacted(reqCtx.newState);
}

/** The File copies one session write makes (domain/file/instances.ts). */
function fileInstancesOf(deps: SessionControllerDeps): FileInstances {
  return newFileInstances({
    store: deps.store,
    blobs: deps.fileBlobs,
    authorizer: deps.authorizer,
    lifecycle: deps.authorizationLifecycle,
    logger: deps.logger,
  });
}

/**
 * Update — the immutability sentinels
 * run after LoadExisting, the server-owned history append after
 * BuildUpdateState (it mutates the merged state). The reference rule, the
 * pin and the run gate run as on create, so changing a session's agent is
 * gated like choosing it, and skills and MCP servers an update adds are
 * judged like those a create names. The rule judges only what the update
 * introduces: the runner writes the session's harness state back with the
 * whole row, and a skill deleted since the session named it must not stop
 * that write (the runner skips a skill it cannot read). A stale update,
 * built on a read older than the stored row, keeps the stored vaults,
 * include_my_vault and every repository token it omits
 * (domain/vault/session-values.ts).
 */
async function update(
  deps: SessionControllerDeps,
  input: UpdateSessionInput,
  ctx: HandlerContext,
): Promise<Session> {
  // Held across the guarded write's attempts, so a retry reuses the
  // copies the lost attempt made (domain/file/instances.ts).
  const instances = fileInstancesOf(deps);
  const caller = callerIdentityOf(ctx);
  return runGuardedWrite(async () => {
    const reqCtx = updateContext(
      SessionSchema,
      input,
      caller,
      kindOf(ctx),
    );
    await newPipeline<typeof SessionSchema>("session-update", deps.logger)
      .addStep(
        newAuthorizeStep(SessionCommandController.method.update, deps.authorizer,
        input,
      ),
      )
      .addStep(newResolveSlugStep({ update: true }))
      .addStep(newLoadExistingStep(deps.store))
      .addStep(newBuildUpdateStateStep())
      .addStep(newValidateProtoStep({ of: "state" }))
      .addStep(newRefuseUnofferedHarnessStep(sessionHarnesses))
      .addStep(newValidateHarnessImmutabilityStep(deps.store))
      .addStep(newValidateExecutionTargetImmutabilityStep(deps.temporalConfig, deps.store))
      .addStep(newValidateCustomToolsStep())
      .addStep(newValidateCustomToolsImmutabilityStep(deps.store))
      .addStep(newNormalizeReferencesStep(deps.store))
      .addStep(newValidateEnvironmentImmutabilityStep(deps.store))
      .addStep(newGuardReservedLabelsStep(deps.authorizer))
      .addStep(
        newValidateReferencesStep(deps.store, deps.authorizer, {
          judge: "introduced",
        }),
      )
      .addStep(newVaultAttachmentsStep(deps.store, deps.authorizer, SESSION_VAULT_ATTACHMENTS))
      .addStep(newPreserveSessionValuesStep())
      .addStep(
        newResolveSessionAgentStep(deps.store, deps.logger, deps.authorizer),
      )
      .addStep(newResolveSessionComputerStep(deps.store, deps.temporalConfig))
      .addStep(newResolveSessionEnvironmentStep(deps.store, deps.environmentPolicy))
      .addStep(newAuthorizeRunTargetStep(deps.authorizer, sessionRunTarget))
      .addStep(newResolveSessionResourcesStep(instances))
      .addStep(newSealSessionValuesStep(deps.secretService, deps.logger))
      .addStep(newPersistStep(deps.store, deps.credentialBinding))
      .addStep(
        newDestroyDroppedSessionValuesStep(deps.secretService, deps.logger),
      )
      .addStep(
        newIndexSearchStep(deps.store, sessionSearchExtractor, deps.logger),
      )
      .build()
      .execute(reqCtx);
    return redacted(reqCtx.newState);
  }).catch(async (error: unknown) => {
    await discardQuietly(instances, caller, deps.logger);
    throw error;
  });
}

/**
 * Apply — kubectl-style create-or-update: a minimal probe pipeline decides
 * existence, then delegates to Create or Update with the ORIGINAL request
 * message, not the probe pipeline's mutated clone;
 * the update arm carries the resolved id via withResolvedApplyId.
 */
async function apply(
  deps: SessionControllerDeps,
  session: Session,
  ctx: HandlerContext,
): Promise<Session> {
  const reqCtx = new RequestContext(
    SessionSchema,
    session,
    callerIdentityOf(ctx),
    kindOf(ctx),
  );
  await newPipeline<typeof SessionSchema>("session-apply", deps.logger)
    .addStep(
      newAuthorizeStep(SessionCommandController.method.apply, deps.authorizer),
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
    ? createSession(deps, session, ctx)
    : update(
        deps,
        everyPathUpdate(
          UpdateSessionInputSchema,
          withResolvedApplyId(SessionSchema, session, reqCtx),
        ),
        ctx,
      );
}

/**
 * Delete — blocks while any execution in the session is active, then
 * cascades the session's agent executions before the session row
 * (children before parent, so a mid-failure retry converges). Returns the
 * deleted session (the audit-trail convention).
 */
async function deleteSession(
  deps: SessionControllerDeps,
  sessionId: SessionId,
  ctx: HandlerContext,
): Promise<Session> {
  const reqCtx = new RequestContext(
    SessionCommandController.method.delete.input,
    sessionId,
    callerIdentityOf(ctx),
    kindOf(ctx),
  );
  await newPipeline<typeof SessionCommandController.method.delete.input>(
    "session-delete",
    deps.logger,
  )
    .addStep(
      newAuthorizeStep(SessionCommandController.method.delete, deps.authorizer),
    )
    .addStep(newValidateProtoStep())
    .addStep(newExtractResourceIdStep())
    .addStep(newLoadExistingForDeleteStep(deps.store, SessionSchema))
    .addStep(newRejectDeleteWithActiveExecutionsStep(deps.store, deps.logger))
    .addStep(
      newCascadeDeleteAgentExecutionsStep(
        deps.store,
        deps.authorizationLifecycle,
        deps.logger,
        deps.runScores,
      ),
    )
    .addStep(
      newCascadeDeleteSessionFilesStep(
        deps.store,
        deps.fileBlobs,
        deps.authorizationLifecycle,
        deps.logger,
      ),
    )
    .addStep(newDeleteSessionEventsStep(deps.store))
    .addStep(newDeleteResourceStep(deps.store))
    // Again once the row is gone, for an upload that landed in between
    // (domain/file/session-files.ts).
    .addStep(
      newCascadeDeleteSessionFilesStep(
        deps.store,
        deps.fileBlobs,
        deps.authorizationLifecycle,
        deps.logger,
      ),
    )
    .addStep(newReleaseNamesStep(deps.store, deps.logger, ApiResourceKind.session))
    .addStep(
      newCleanupGrantsStep(deps.authorizationLifecycle, deps.logger),
    )
    .addStep(
      newDestroySecretBackingStateStep<
        typeof SessionCommandController.method.delete.input,
        typeof SessionSchema
      >(deps.secretService, deps.logger, sealedValuesOfSession),
    )
    .addStep(newDeleteSearchIndexStep(deps.store, deps.logger))
    .build()
    .execute(reqCtx);

  const deleted = reqCtx.get(EXISTING_RESOURCE_KEY);
  if (deleted === undefined) {
    throw internalError(
      new Error("deleted session not found in context"),
      "deleted session not found in context",
    );
  }
  // The session's sandbox tears down AFTER the row is gone —
  // best-effort, never failing the delete (the helper carries the
  // leak-logging rationale).
  await deprovisionSessionSandboxBestEffort(
    deps.sandboxLane,
    deps.logger,
    (deleted as Session).metadata?.id ?? "",
  );
  return redacted(deleted as Session);
}

/**
 * UpdateSubject — a field-level read-modify-write, NO
 * pipeline. The server loads the current session, modifies only the
 * subject field, stamps the SPEC audit slot (a definition change, unlike
 * the visibility RPCs' status slot), persists, and refreshes the search
 * index best-effort. Because the read-modify-write happens entirely on
 * the server, concurrent callers (e.g., GenerateSessionSubject and
 * sandbox_manager) cannot overwrite each other's unrelated fields.
 *
 * The annotation's can_edit check runs AFTER the load
 * (load-before-authorize, stigmer#224: a missing id answers NOT_FOUND,
 * never PERMISSION_DENIED).
 */
async function updateSubject(
  deps: SessionControllerDeps,
  req: UpdateSessionSubjectRequest,
  identity: CallerIdentity,
): Promise<Session> {
  // Field validation is guaranteed at the transport boundary by the
  // protovalidate interceptor; this guard covers the direct-call path
  // (unit tests) with the same InvalidArgument contract.
  if (req.id === "") {
    throw invalidArgumentError("id is required");
  }

  const kind = ApiResourceKind.session;

  let session: Session;
  try {
    session = await deps.store.getResource(kind, req.id, SessionSchema);
  } catch (error) {
    if (error instanceof ResourceNotFoundError) {
      throw notFoundError("session", req.id);
    }
    throw internalError(error, "failed to load session");
  }

  await authorizeDirect(
    SessionCommandController.method.updateSubject,
    deps.authorizer,
    identity,
    req,
  );

  // The subject and its audit stamp, written onto the live row inside the
  // store's atomic write: the row read above was read to answer NOT_FOUND
  // and to authorize, and a turn may have written the session since.
  try {
    session = await deps.store.updateResource(
      kind,
      req.id,
      SessionSchema,
      (live) => {
        live.spec ??= create(SessionSpecSchema, {});
        live.spec.subject = req.subject;
        setAuditFieldsForUpdate(SessionSchema, live, "spec_audit", identity);
      },
    );
  } catch (error) {
    if (error instanceof ResourceNotFoundError) {
      throw notFoundError("session", req.id);
    }
    throw internalError(error, "failed to persist session");
  }

  await indexSessionSearch(deps, kind, session);

  return redacted(session);
}

/**
 * Refreshes the search index for a session. Best-effort: logs on
 * failure but does not propagate. A session that search leaves out (an
 * eval run's try) has no entry, and nothing is written.
 */
async function indexSessionSearch(
  deps: SessionControllerDeps,
  kind: ApiResourceKind,
  session: Session,
): Promise<void> {
  const entry = sessionSearchExtractor.getSearchIndexEntry(session);
  if (entry === undefined) {
    return;
  }
  try {
    await deps.store.upsertSearchIndex(kind, session.metadata?.id ?? "", entry);
  } catch (error) {
    deps.logger.warn(
      "UpdateSubject: failed to update search index (best-effort)",
      {
        id: session.metadata?.id ?? "",
        error: error instanceof Error ? error.message : String(error),
      },
    );
  }
}

/** Get — LoadTarget by id (no ExtractResourceId step). */
async function get(
  deps: SessionControllerDeps,
  id: SessionId,
  ctx: HandlerContext,
): Promise<Session> {
  const reqCtx = new RequestContext(
    SessionQueryController.method.get.input,
    id,
    callerIdentityOf(ctx),
    kindOf(ctx),
  );
  await newPipeline<typeof SessionQueryController.method.get.input>(
    "session-get",
    deps.logger,
  )
    .addStep(
      newAuthorizeStep(SessionQueryController.method.get, deps.authorizer),
    )
    .addStep(newValidateProtoStep())
    .addStep(newLoadTargetStep(deps.store, SessionSchema))
    .addStep(
      newStampSessionStateStep(deps.store, (ctx) => [
        ctx.get(TARGET_RESOURCE_KEY) as Session,
      ]),
    )
    .build()
    .execute(reqCtx);
  return redacted(reqCtx.get(TARGET_RESOURCE_KEY) as Session);
}

/** List — all sessions, newest first. */
async function list(
  deps: SessionControllerDeps,
  req: ListSessionsRequest,
  ctx: HandlerContext,
): Promise<SessionList> {
  const reqCtx = new RequestContext(
    SessionQueryController.method.list.input,
    req,
    callerIdentityOf(ctx),
    kindOf(ctx),
  );
  await newPipeline<typeof SessionQueryController.method.list.input>(
    "session-list",
    deps.logger,
  )
    .addStep(
      newAuthorizeStep(SessionQueryController.method.list, deps.authorizer),
    )
    .addStep(newValidateProtoStep())
    .addStep(
      newListAllSessionsStep(deps.store, deps.logger, deps.listReadScope),
    )
    .addStep(newStampSessionStateStep(deps.store, listedSessions))
    .build()
    .execute(reqCtx);
  return requireListResult(reqCtx.get(LIST_RESULT_KEY));
}

/** ListByAgent — the pinned agent (status.agent_id) equality filter. */
async function listByAgent(
  deps: SessionControllerDeps,
  req: ListSessionsByAgentRequest,
  ctx: HandlerContext,
): Promise<SessionList> {
  const reqCtx = new RequestContext(
    SessionQueryController.method.listByAgent.input,
    req,
    callerIdentityOf(ctx),
    kindOf(ctx),
  );
  await newPipeline<typeof SessionQueryController.method.listByAgent.input>(
    "session-list-by-agent",
    deps.logger,
  )
    .addStep(
      newAuthorizeStep(
        SessionQueryController.method.listByAgent,
        deps.authorizer,
      ),
    )
    .addStep(newValidateProtoStep())
    .addStep(newFilterByAgentStep(deps.store, deps.logger, deps.listReadScope))
    .addStep(newStampSessionStateStep(deps.store, listedSessions))
    .build()
    .execute(reqCtx);
  return requireListResult(reqCtx.get(LIST_RESULT_KEY));
}

/** ListByChannel — stigmer.ai/channel-id label filter (contract parity). */
async function listByChannel(
  deps: SessionControllerDeps,
  req: ListSessionsByChannelRequest,
  ctx: HandlerContext,
): Promise<SessionList> {
  const reqCtx = new RequestContext(
    SessionQueryController.method.listByChannel.input,
    req,
    callerIdentityOf(ctx),
    kindOf(ctx),
  );
  await newPipeline<typeof SessionQueryController.method.listByChannel.input>(
    "session-list-by-channel",
    deps.logger,
  )
    .addStep(
      newAuthorizeStep(
        SessionQueryController.method.listByChannel,
        deps.authorizer,
      ),
    )
    .addStep(newValidateProtoStep())
    .addStep(newAuthorizeChannelAccessStep(deps.authorizer))
    .addStep(
      newFilterByChannelStep(deps.store, deps.logger, deps.listReadScope),
    )
    .addStep(newStampSessionStateStep(deps.store, listedSessions))
    .build()
    .execute(reqCtx);
  return requireListResult(reqCtx.get(LIST_RESULT_KEY));
}

/** The sessions a list chain's step left in its context; none before it ran. */
function listedSessions(ctx: { get(key: string): unknown }): ReadonlyArray<Session> {
  return (ctx.get(LIST_RESULT_KEY) as SessionList | undefined)?.entries ?? [];
}

function requireListResult(result: unknown): SessionList {
  if (result === undefined) {
    throw internalError(
      new Error("session list not found in context"),
      "session list not found in context",
    );
  }
  const list = result as SessionList;
  for (const session of list.entries) {
    redactSessionValues(session);
  }
  return list;
}

/**
 * Every session leaving this controller shows the redaction marker in
 * place of its own values (domain/vault/session-values.ts): they are
 * write-only, and a writer that sends the marker back keeps them.
 */
function redacted(session: Session): Session {
  redactSessionValues(session);
  return session;
}
