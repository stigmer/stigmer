/**
 * Eval controller — the Eval kind's command and query sides. Every agent
 * keeps one set of evals, an evals/ folder pushed whole, reached through
 * the agent (agent-evals.ts): `push` reads the folder and stores it as the
 * agent's evals' new version (push.ts holds the steps), refused when it
 * was prepared against another version unless forced; `getByAgent` and
 * `listVersions` read them at a version, through the shared
 * content-addressed version steps bound to the digest and tag
 * (versions.ts); `download` and `getDownloadUrl` hand back one version's
 * archive; `get` reads them by the id eval runs, runs and conversations
 * stamp. `buildCaseFromRun` answers a run's turn as a case archive and
 * `addCaseFromRun` adds that case to the evals of the agent the run's
 * conversation ran, both over the one builder (case-from-run.ts), after
 * can_view on the run; `addCase` adds a case a person wrote from fields
 * (written-case.ts), both adds through one `addBuiltCase`; `removeCase`
 * takes one case out. The adds and the removal run the push's own chain
 * held to the version they built on, so they ask what a push asks, and the
 * first case an agent gets makes its evals. The conversation's files reach the case as the caller reads them:
 * each File's own can_view, then its bytes. The add hands the push its
 * case's source (the run and its conversation), which the status keeps,
 * and `listCasesBySession` reads those sources back for one conversation
 * (cases-by-session.ts).
 *
 * Every read asks can_view on the agent's evals before a byte or a URL
 * leaves the server: they copy the agent organization's conversations, so
 * a person who can no longer view them can download no version, whatever
 * digest they remember. A plugin's and a skill's archives are fetched by
 * storage key instead, the capability a runner holds; nothing here serves
 * a key. These are a person's lanes, so getDownloadUrl's link is signed for
 * a person's address; a runner fetching its run's eval case asks its own
 * door, RunEvalCaseController (run-case.ts).
 *
 * Wiring mirrors the plugin controller's: the store and the archive store
 * are required; the transfer lane is OPTIONAL (absent, the upload mint and
 * the download URL answer FailedPrecondition, push takes inline bytes and
 * download returns them inline).
 *
 * Proven by __tests__/eval.test.ts (composed-server round trips) and
 * eval.conformance.test.ts.
 */
import { create } from "@bufbuild/protobuf";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import type { ConnectRouter, HandlerContext } from "@connectrpc/connect";

import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import type { Eval } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { EvalCommandController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/command_pb";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import {
  EvalArchiveDownloadUrlSchema,
  EvalArchiveSchema,
  EvalArtifactUploadUrlSchema,
  PushEvalRequestSchema,
} from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import type {
  AddEvalCaseFromRunRequest,
  AddEvalCaseRequest,
  AgentEvalsRef,
  BuildEvalCaseFromRunRequest,
  CreateEvalArtifactUploadUrlRequest,
  EvalArchive,
  EvalCaseArchive,
  EvalArchiveDownloadUrl,
  EvalArtifactUploadUrl,
  EvalId,
  ListEvalVersionsInput,
  ListEvalVersionsResponse,
  PushEvalRequest,
  RemoveEvalCaseRequest,
} from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { EvalQueryController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/query_pb";
import { EvalCaseSourceSchema, EvalStatusSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/status_pb";
import type { EvalCaseSource } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/status_pb";
import { FileSchema } from "@stigmer/apis/ai/stigmer/agentic/file/v1/api_pb";
import type { File } from "@stigmer/apis/ai/stigmer/agentic/file/v1/api_pb";
import { FileIdSchema } from "@stigmer/apis/ai/stigmer/agentic/file/v1/io_pb";
import { FileQueryController } from "@stigmer/apis/ai/stigmer/agentic/file/v1/query_pb";
import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import type { Run } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import type { Session } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiResourceReferenceSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { IamPermission } from "@stigmer/apis/ai/stigmer/iam/v1/enum_pb";
import { RESERVED_CASE_NAMES, readEvalFolder } from "@stigmer/plugin-package";

import type { CallerIdentity } from "../../extensions/identity.js";

import { ArtifactNotFoundError } from "../../archive/content-store.js";
import type { SignedUrlReader } from "../../artifactstorage/artifact-storage.js";
import type { ContentAddressedArchiveStore } from "../../archive/content-store.js";
import { MAX_ZIP_SIZE } from "../../archive/limits.js";
import { openArchiveFiles } from "../../archive/open-files.js";
import { writeArchive } from "../../archive/write.js";
import type { ArchiveFile } from "../../archive/write.js";
import type { Logger } from "../../boot/logger.js";
import type { Authorizer } from "../../extensions/authorizer.js";
import type { ResourceAuthorizationLifecycle } from "../../extensions/resource-authorization.js";
import {
  failedPreconditionError,
  internalError,
  invalidArgumentError,
  notFoundError,
} from "../../pipeline/errors.js";
import { runGuardedWrite, writeConflictError } from "../../pipeline/guarded-write.js";
import { apiResourceKindKey } from "../../pipeline/interceptors/apiresource.js";
import { callerIdentityOf } from "../../pipeline/interceptors/auth.js";
import { newPipeline } from "../../pipeline/pipeline.js";
import type { PipelineStep } from "../../pipeline/pipeline.js";
import { RequestContext } from "../../pipeline/request-context.js";
import {
  CONVERGED_KEY,
  EXISTING_PUSHED_RESOURCE_KEY,
  PUSHED_RESOURCE_KEY,
  SHOULD_CREATE_KEY,
  newCheckAndStoreArtifactStep,
  newClaimPushedNameStep,
  newGenerateIdIfNeededStep,
  newPushAuthorizationTuplesStep,
  newResolveConvergenceStep,
  newStorePushedStep,
} from "../../pipeline/steps/archive-push.js";
import { authorizeDirect, authorizeResolvedResource, newAuthorizeStep } from "../../pipeline/steps/authorize.js";
import { newAuthorizeResolvedTargetStep } from "../../pipeline/steps/authorize-resolved-target.js";
import { TARGET_RESOURCE_KEY, newLoadTargetStep } from "../../pipeline/steps/load-target.js";
import { releaseNameOnFailure } from "../../pipeline/steps/names.js";
import {
  ARTIFACT_BYTES_KEY,
  newResolveArtifactSourceStep,
} from "../../pipeline/steps/resolve-artifact-source.js";
import { newValidateProtoStep } from "../../pipeline/steps/validation.js";
import {
  LIST_VERSIONS_HEAD_HASH_KEY,
  LIST_VERSIONS_RESOURCE_ID_KEY,
  LIST_VERSIONS_RESPONSE_KEY,
  loadByReferenceWithVersion,
  newLoadAndMapVersionsStep,
} from "../../pipeline/steps/version-history.js";
import { ResourceNotFoundError } from "../../store/interface.js";
import type { Store } from "../../store/interface.js";
import type { FileBlobs } from "../file/blobs.js";
import { sessionIdOf } from "../run/target.js";
import type { ArchiveStaging, DownloadCapability, StagedUpload } from "../skill/transfer/staging.js";
import {
  agentHasNoEvalsError,
  authorizeAgentEvals,
  agentOrUndefined,
  ensureEvalAgentStillExists,
  evalOfAgent,
  resolveEvalAgent,
  viewableEvalOfAgent,
} from "./agent-evals.js";
import { buildCaseFromRun, caseArchiveOf, caseSkillOf } from "./case-from-run.js";
import type { CaseFileReader } from "./case-from-run.js";
import {
  EVAL_CASE_NO_AGENT,
  EVAL_CASE_OTHER_ORGANIZATION,
  EVAL_CASE_RUN_DENIED,
  EVAL_NOUN,
  EVAL_PUSH_DENIED,
  EVAL_TRANSFER_LANE_NOT_CONFIGURED,
  EVAL_VIEW_DENIED,
  evalCaseBlankFieldMessage,
  evalCaseExistsMessage,
  evalCaseMissingMessage,
  evalCaseRemovedMessage,
  evalCaseReservedNameMessage,
  evalCaseRunNotEndedMessage,
  evalCaseVersionMessage,
  evalCaseWrittenMessage,
} from "./constants.js";
import {
  ALLOW_NO_CASES_KEY,
  EVAL_AGENT_KEY,
  evalPushBinding,
  newArchiveCurrentEvalStep,
  newFindEvalOfAgentStep,
  newGateEvalArchiveStep,
  newHoldToReplacedStep,
  newPopulateEvalFieldsStep,
  newReadEvalFolderStep,
  newResolveEvalAgentStep,
  NEW_CASE_SOURCE_KEY,
  writeTargetsOf,
} from "./push.js";
import { listCasesBySession } from "./cases-by-session.js";
import { evalVersionBinding } from "./versions.js";
import { oneLine } from "./case-files.js";
import { writeCase } from "./written-case.js";

export interface EvalControllerDeps {
  readonly store: Store;
  readonly logger: Logger;
  readonly authorizer: Authorizer;
  readonly authorizationLifecycle: ResourceAuthorizationLifecycle | undefined;
  /** The eval archives (`evals/<digest>.zip`), on the blob driver every archive kind shares. */
  readonly artifactStorage: ContentAddressedArchiveStore;
  /** The one staging port every archive kind uploads and downloads through; absent, the lane answers FailedPrecondition. */
  readonly staging?: ArchiveStaging;
  /** The Files' bytes: a case keeps the files its conversation was sent. */
  readonly fileBlobs: FileBlobs;
}

/** Registers both eval services on the router (routes stage). */
export function registerEvalServices(router: ConnectRouter, deps: EvalControllerDeps): void {
  router.service(EvalCommandController, {
    push: (req, ctx) => push(deps, req, ctx),
    addCaseFromRun: (req, ctx) => addCaseFromRun(deps, req, ctx),
    addCase: (req, ctx) => addCase(deps, req, ctx),
    removeCase: (req, ctx) => removeCase(deps, req, ctx),
    createArtifactUploadUrl: (req, ctx) => createArtifactUploadUrl(deps, req, ctx),
  });
  router.service(EvalQueryController, {
    get: (id, ctx) => get(deps, id, ctx),
    getByAgent: (ref, ctx) => getByAgent(deps, ref, ctx),
    listVersions: (req, ctx) => listVersions(deps, req, ctx),
    download: (ref, ctx) => download(deps, ref, ctx),
    getDownloadUrl: (ref, ctx) => getDownloadUrl(deps, ref, ctx),
    buildCaseFromRun: (req, ctx) => buildCaseFromRunHandler(deps, req, ctx),
    listCasesBySession: (req, ctx) => listCasesBySession(deps, req, ctx),
  });
}

function kindOf(ctx: HandlerContext): ApiResourceKind {
  return ctx.values.get(apiResourceKindKey);
}

// ─── push ────────────────────────────────────────────────────────────────

type PushDesc = typeof PushEvalRequestSchema;

/**
 * Push — the plan chain, then the install chain unless the plan found the
 * agent's evals already this push (push.ts holds the shape). Authorization
 * is the chain's own (AuthorizeEvalWrite), before the upload is consumed.
 */
async function push(deps: EvalControllerDeps, req: PushEvalRequest, ctx: HandlerContext): Promise<Eval> {
  // A retried attempt keeps the artifact bytes the first one consumed: an
  // upload reference is single-use (ResolveArtifactSource).
  let previous: RequestContext<PushDesc> | undefined;
  return runGuardedWrite(async () => {
    const reqCtx = new RequestContext(PushEvalRequestSchema, req, callerIdentityOf(ctx), kindOf(ctx));
    const consumed = previous?.get(ARTIFACT_BYTES_KEY);
    if (consumed !== undefined) {
      reqCtx.set(ARTIFACT_BYTES_KEY, consumed);
    }
    previous = reqCtx;
    return runPushChains(deps, reqCtx, undefined);
  });
}

/**
 * The version of the agent's evals an in-process push built its archive
 * from, or {@link NO_EVAL_YET} for one that makes them.
 */
type BuiltOnVersion = { readonly id: string; readonly digest: string } | typeof NO_EVAL_YET;

/** What an in-process push that makes the agent's evals was built on: none. */
const NO_EVAL_YET = "no-eval-yet";

/**
 * One push attempt: the plan chain, then the install chain unless the plan
 * found the agent's evals already this push. `builtOn` holds an in-process
 * push (a case added or removed) to the version its archive was built
 * from: the evals must still be that one at that version, else the attempt
 * loses as a lost swap does and its caller builds again on the new head.
 * Evals the attempt made are re-checked against their agent, which a
 * delete may have removed meanwhile (agent-evals.ts).
 */
async function runPushChains(
  deps: EvalControllerDeps,
  reqCtx: RequestContext<PushDesc>,
  builtOn: BuiltOnVersion | undefined,
): Promise<Eval> {
  await newPipeline<PushDesc>("eval-push-plan", deps.logger)
    .addStep(newAuthorizeStep(EvalCommandController.method.push, deps.authorizer))
    .addStep(newValidateProtoStep())
    .addStep(newResolveEvalAgentStep<PushDesc>(deps.store, (input) => input.agent))
    .addStep(newFindEvalOfAgentStep<PushDesc>(deps.store, deps.logger))
    .addStep(newAuthorizeResolvedTargetStep<PushDesc>(deps.authorizer, writeTargetsOf, "AuthorizeEvalWrite"))
    .addStep(newHoldToReplacedStep())
    .addStep(
      newResolveArtifactSourceStep<PushDesc>(deps.staging, {
        source: (input) => ({ artifact: input.artifact, artifactUploadRef: input.artifactUploadRef }),
        laneNotConfigured: EVAL_TRANSFER_LANE_NOT_CONFIGURED,
      }),
    )
    .addStep(newGateEvalArchiveStep())
    .addStep(newReadEvalFolderStep())
    .addStep(newGenerateIdIfNeededStep<PushDesc>())
    .addStep(newResolveConvergenceStep(evalPushBinding))
    .build()
    .execute(reqCtx);

  if (builtOn !== undefined) {
    holdToVersion(reqCtx, builtOn);
  }
  if (reqCtx.get(CONVERGED_KEY) === true) {
    return reqCtx.get(EXISTING_PUSHED_RESOURCE_KEY) as Eval;
  }

  await newPipeline<PushDesc>("eval-push-install", deps.logger)
    .addStep(newCheckAndStoreArtifactStep<PushDesc>(deps.artifactStorage))
    .addStep(newPopulateEvalFieldsStep())
    .addStep(newClaimPushedNameStep(deps.store, evalPushBinding))
    .addStep(newStorePushedStep(deps.store, evalPushBinding, "StoreEval"))
    .addStep(newArchiveCurrentEvalStep(deps.store, deps.logger))
    .addStep(
      newPushAuthorizationTuplesStep<typeof EvalSchema, PushDesc>(
        deps.authorizationLifecycle,
        deps.logger,
        "EvalPushAuthorizationTuples",
      ),
    )
    .build()
    .execute(reqCtx)
    .catch(async (error: unknown) => {
      // Another first push or first case for the same agent claimed the
      // derived name first: run again, onto the evals it made. Its evals
      // may not be stored yet (the claim and the row are separate writes),
      // so the retry does not wait to find them: the next attempt reads
      // again, and runGuardedWrite bounds the attempts.
      if (reqCtx.get(SHOULD_CREATE_KEY) === true && error instanceof ConnectError && error.code === Code.AlreadyExists) {
        await releaseNameOnFailure(deps.store, deps.logger, reqCtx)(error).catch(() => undefined);
        throw writeConflictError(ApiResourceKind.eval, orgOf(reqCtx), slugOf(reqCtx));
      }
      return releaseNameOnFailure(deps.store, deps.logger, reqCtx)(error);
    });
  const pushed = reqCtx.get(PUSHED_RESOURCE_KEY) as Eval;
  if (reqCtx.get(SHOULD_CREATE_KEY) === true) {
    await ensureEvalAgentStillExists(deps.store, deps.logger, deps.authorizationLifecycle, pushed, reqCtx.callerIdentity);
  }
  return pushed;
}

function orgOf(reqCtx: RequestContext<PushDesc>): string {
  return (reqCtx.get(PUSHED_RESOURCE_KEY) as Eval | undefined)?.metadata?.org ?? "";
}

function slugOf(reqCtx: RequestContext<PushDesc>): string {
  return (reqCtx.get(PUSHED_RESOURCE_KEY) as Eval | undefined)?.metadata?.slug ?? "";
}

/**
 * The evals the plan found must be the ones the archive was built from, at
 * that version: gone, or others, is NotFound; a version pushed meanwhile
 * is a write conflict, retried on the new head. An archive built to make
 * the evals finds none, else evals made meanwhile are a write conflict
 * too, retried as an add to them.
 */
function holdToVersion(reqCtx: RequestContext<PushDesc>, builtOn: BuiltOnVersion): void {
  const existing = reqCtx.get(EXISTING_PUSHED_RESOURCE_KEY) as Eval | undefined;
  if (builtOn === NO_EVAL_YET) {
    if (existing !== undefined) {
      throw writeConflictError(ApiResourceKind.eval, orgOf(reqCtx), slugOf(reqCtx));
    }
    return;
  }
  if (existing?.metadata?.id !== builtOn.id) {
    throw notFoundError("eval", builtOn.id);
  }
  if ((existing.status?.digest ?? "") !== builtOn.digest) {
    throw writeConflictError(ApiResourceKind.eval, orgOf(reqCtx), slugOf(reqCtx));
  }
}

// ─── a case from a run ───────────────────────────────────────────────────

/** The phases a run has ended in: its events are the whole turn. */
const ENDED_RUN_PHASES: ReadonlySet<RunPhase> = new Set([
  RunPhase.RUN_COMPLETED,
  RunPhase.RUN_FAILED,
  RunPhase.RUN_CANCELLED,
  RunPhase.RUN_TERMINATED,
]);

/**
 * BuildCaseFromRun — the run's turn as a case archive (case-from-run.ts),
 * after can_view on the run, the permission its events and scores are read
 * under; refused while the run has not ended, and past what one answer
 * carries.
 */
async function buildCaseFromRunHandler(
  deps: EvalControllerDeps,
  req: BuildEvalCaseFromRunRequest,
  ctx: HandlerContext,
): Promise<EvalCaseArchive> {
  const caller = await validatedCaller(deps, EvalQueryController.method.buildCaseFromRun, req, ctx);
  refuseReservedName(req.caseName);
  const skill = caseSkillOf(req.skill);
  const run = await viewableEndedRun(deps, caller, req.runId);
  return caseArchiveOf(
    await buildCaseFromRun(deps.store, deps.logger, {
      run,
      caseName: req.caseName,
      skill,
      callerId: caller.identityId,
      passWhen: req.passWhen,
      failWhen: req.failWhen,
      files: caseFileReader(deps, caller, run.metadata?.org ?? ""),
    }),
  );
}

/**
 * AddCaseFromRun — the run's turn built as a case, added to the evals of
 * the agent the run's conversation ran, as a new version: the current
 * files and the case, through the push's own chain (its version archive,
 * its tag). The agent comes from the conversation (its status.agent_id);
 * one that ran no agent, or ran in another organization than the agent's
 * (a customer organization's conversation with a parent's shared agent),
 * keeps no case: its case can be downloaded instead. The current version
 * is read and the case and the archive built in each attempt, the case
 * over that version's files (its `_tools.json` lists the suite's tools
 * too, case-from-run.ts), and the push held to that version, so a push
 * landing meanwhile makes the attempt run again on it rather than be
 * overwritten. An agent with no evals gets them, holding the case alone,
 * held to there being none: evals made meanwhile (another first case for
 * the same agent) make the attempt run again as an add to them, so both
 * cases are kept.
 */
async function addCaseFromRun(deps: EvalControllerDeps, req: AddEvalCaseFromRunRequest, ctx: HandlerContext): Promise<Eval> {
  const caller = await validatedCaller(deps, EvalCommandController.method.addCaseFromRun, req, ctx);
  refuseReservedName(req.caseName);
  const skill = caseSkillOf(req.skill);
  const run = await viewableEndedRun(deps, caller, req.runId);
  const agent = await agentOfRun(deps, run);
  const files = caseFileReader(deps, caller, run.metadata?.org ?? "");
  return addBuiltCase(deps, ctx, caller, agent, {
    build: (suiteText) =>
      buildCaseFromRun(deps.store, deps.logger, {
        run,
        caseName: req.caseName,
        skill,
        callerId: caller.identityId,
        passWhen: req.passWhen,
        failWhen: req.failWhen,
        files,
        ...(suiteText === undefined ? {} : { suiteText }),
      }),
    message: (caseName) => (req.message !== "" ? req.message : evalCaseVersionMessage(caseName, req.runId)),
    tag: req.tag,
    source: (caseName) =>
      create(EvalCaseSourceSchema, {
        caseName,
        runId: run.metadata?.id ?? "",
        sessionId: sessionIdOf(run.spec),
        addedAt: timestampNow(),
      }),
  });
}

/**
 * AddCase — a case written from fields (written-case.ts: the question as
 * its prompt with no tools, the PASS and FAIL lines as its rubric) added to
 * the agent's evals as a new version, as a case from a run is added
 * ({@link addBuiltCase}). A prompt or PASS line with nothing left once
 * written on one line (spaces and control characters only, `oneLine`, the
 * rule the files are written by) is refused: the rubric would be a line to
 * fill in, and the case would ask nothing. No case source is kept: a written case comes from no
 * conversation, so no conversation lists it.
 */
async function addCase(deps: EvalControllerDeps, req: AddEvalCaseRequest, ctx: HandlerContext): Promise<Eval> {
  const caller = await validatedCaller(deps, EvalCommandController.method.addCase, req, ctx);
  refuseReservedName(req.caseName);
  if (oneLine(req.prompt) === "") throw invalidArgumentError(evalCaseBlankFieldMessage("prompt"));
  if (oneLine(req.passWhen) === "") throw invalidArgumentError(evalCaseBlankFieldMessage("pass_when"));
  const agent = await resolveEvalAgent(deps.store, req.agent);
  return addBuiltCase(deps, ctx, caller, agent, {
    build: async () => writeCase({ caseName: req.caseName, prompt: req.prompt, passWhen: req.passWhen, failWhen: req.failWhen }),
    message: (caseName) => (req.message !== "" ? req.message : evalCaseWrittenMessage(caseName)),
    tag: req.tag,
  });
}

/** A case an add builds, once it knows the evals it joins. */
interface CaseToAdd {
  /**
   * Builds the case: its name and its files under `<case>/`. `suiteText`
   * reads the current version's files by path, undefined when the case
   * makes the evals; a case from a run lists the suite's own tools in its
   * stand-ins' `_tools.json` (case-from-run.ts).
   */
  readonly build: (suiteText: ((path: string) => string | undefined) | undefined) => Promise<{
    readonly caseName: string;
    readonly files: ReadonlyArray<ArchiveFile>;
  }>;
  /** The new version's message, once the case's name is known. */
  readonly message: (caseName: string) => string;
  /** The tag to move to the new version; "" moves none. */
  readonly tag: string;
  /** Where the case came from, kept in the evals' status; absent for a case that came from no conversation. */
  readonly source?: (caseName: string) => EvalCaseSource;
}

/**
 * One add of a built case to the agent's evals, as a new version: the
 * current files and the case, through the push's own chain (its version
 * archive, its tag). The current version is read and the case built in each
 * attempt of the guarded write, after the push's own question (a caller
 * who may not edit the evals learns nothing of what they hold), and the
 * push held to that version, so a push landing meanwhile makes the attempt
 * run again on it rather than be overwritten. A name the evals hold is
 * refused: a folder of that path, or a case the format's reader names so
 * (a nested case's folder, another case's frontmatter `name`), since the
 * reader keeps one case per name and the new one would displace or be
 * displaced by it. An agent with no evals gets them, holding the case alone, held
 * to there being none: evals made meanwhile (another first case for the
 * same agent, written or from a run) make the attempt run again as an add
 * to them, so both cases are kept (runPushChains).
 */
async function addBuiltCase(
  deps: EvalControllerDeps,
  ctx: HandlerContext,
  caller: CallerIdentity,
  agent: Agent,
  add: CaseToAdd,
): Promise<Eval> {
  return runGuardedWrite(async () => {
    const head = await evalOfAgent(deps.store, deps.logger, agent.metadata?.id ?? "");
    await authorizeAgentEvals(deps.authorizer, caller, agent, head, "edit", EVAL_PUSH_DENIED);
    if (head === undefined) {
      const built = await add.build(undefined);
      const pushReq = inProcessPush(agent, writeArchive(built.files), add.message(built.caseName), add.tag);
      return runPushChains(deps, addPushContext(pushReq, caller, ctx, add.source?.(built.caseName)), NO_EVAL_YET);
    }
    const digest = head.status?.digest ?? "";
    const suite = await openEvalArchive(deps, digest);
    const held = new Set(suite.entries.map((entry) => entry.path));
    const built = await add.build((path) => (held.has(path) ? new TextDecoder().decode(suite.read(path)) : undefined));
    const prefix = `${built.caseName}/`;
    const named = readEvalFolder(suite).cases.some((evalCase) => evalCase.name === built.caseName);
    if (named || suite.entries.some((entry) => entry.path === built.caseName || entry.path.startsWith(prefix))) {
      throw new ConnectError(evalCaseExistsMessage(built.caseName), Code.AlreadyExists);
    }
    const artifact = writeArchive([...suite.entries.map((entry) => ({ path: entry.path, bytes: suite.read(entry.path) })), ...built.files]);
    const pushReq = inProcessPush(agent, artifact, add.message(built.caseName), add.tag);
    return runPushChains(deps, addPushContext(pushReq, caller, ctx, add.source?.(built.caseName)), {
      id: head.metadata?.id ?? "",
      digest,
    });
  });
}

/**
 * The agent a run's case belongs to: the one its conversation ran, in the
 * conversation's organization. A conversation with no agent, or one in
 * another organization than the agent's, is refused; an agent deleted
 * since is NotFound.
 */
async function agentOfRun(deps: EvalControllerDeps, run: Run): Promise<Agent> {
  const sessionId = sessionIdOf(run.spec);
  let session: Session | undefined;
  try {
    session = await deps.store.getResource(ApiResourceKind.session, sessionId, SessionSchema);
  } catch (error) {
    if (!(error instanceof ResourceNotFoundError)) {
      throw internalError(error, "failed to load the run's conversation");
    }
  }
  const agentId = session?.status?.agentId ?? "";
  if (agentId === "") {
    throw failedPreconditionError(EVAL_CASE_NO_AGENT);
  }
  const agent = await agentOrUndefined(deps.store, agentId);
  if (agent === undefined) {
    throw notFoundError("agent", agentId);
  }
  if ((agent.metadata?.org ?? "") !== (run.metadata?.org ?? "")) {
    throw failedPreconditionError(EVAL_CASE_OTHER_ORGANIZATION);
  }
  return agent;
}

/**
 * RemoveCase — one case's folder taken out of the agent's evals, as a new
 * version holding every other file, through the push's own chain held to
 * the version it was built on, as an add is. The last case may go: the
 * version then holds no case, and the history is kept.
 */
async function removeCase(deps: EvalControllerDeps, req: RemoveEvalCaseRequest, ctx: HandlerContext): Promise<Eval> {
  const caller = callerIdentityOf(ctx);
  const reqCtx = new RequestContext(EvalCommandController.method.removeCase.input, req, caller, kindOf(ctx));
  await newPipeline("eval-remove-case", deps.logger)
    .addStep(newAuthorizeStep(EvalCommandController.method.removeCase, deps.authorizer))
    .addStep(newValidateProtoStep())
    .build()
    .execute(reqCtx);
  const agent = await resolveEvalAgent(deps.store, req.agent);
  return runGuardedWrite(async () => {
    const head = await evalOfAgent(deps.store, deps.logger, agent.metadata?.id ?? "");
    await authorizeAgentEvals(deps.authorizer, caller, agent, head, "edit", EVAL_PUSH_DENIED);
    if (head === undefined) {
      throw agentHasNoEvalsError(agent);
    }
    const digest = head.status?.digest ?? "";
    const suite = await openEvalArchive(deps, digest);
    const read = readEvalFolder(suite);
    const removed = read.cases.find((evalCase) => evalCase.name === req.caseName);
    if (removed === undefined) {
      throw notFoundError("eval case", evalCaseMissingMessage(req.caseName));
    }
    const dir = `${removed.dir}/`;
    const kept = suite.entries.filter((entry) => entry.path !== removed.dir && !entry.path.startsWith(dir));
    const artifact = writeArchive(kept.map((entry) => ({ path: entry.path, bytes: suite.read(entry.path) })));
    const pushReq = inProcessPush(agent, artifact, req.message !== "" ? req.message : evalCaseRemovedMessage(req.caseName), "");
    const pushCtx = new RequestContext(PushEvalRequestSchema, pushReq, caller, kindOf(ctx));
    pushCtx.set(ALLOW_NO_CASES_KEY, true);
    return runPushChains(deps, pushCtx, { id: head.metadata?.id ?? "", digest });
  });
}

/**
 * The push an in-process act runs: the agent by id, the archive inline,
 * and force, since the act holds to the version it built on instead.
 */
function inProcessPush(agent: Agent, artifact: Uint8Array, message: string, tag: string): PushEvalRequest {
  return create(PushEvalRequestSchema, {
    agent: create(ApiResourceReferenceSchema, {
      kind: ApiResourceKind.agent,
      org: agent.metadata?.org ?? "",
      id: agent.metadata?.id ?? "",
    }),
    artifact,
    message,
    tag,
    force: true,
  });
}

/** One version's archive, opened: a missing archive is NotFound naming the version. */
async function openEvalArchive(deps: EvalControllerDeps, digest: string): Promise<ReturnType<typeof openArchiveFiles>["files"]> {
  let bytes: Uint8Array;
  try {
    bytes = await deps.artifactStorage.get(deps.artifactStorage.getStorageKey(digest));
  } catch (error) {
    throw archiveReadError(error, digest, "failed to load eval archive");
  }
  return openArchiveFiles(bytes, EVAL_NOUN).files;
}

/**
 * The request context of an add's push: the push request, carrying the new
 * case's source when it has one (which run's answer it was made from, in
 * which conversation) for PopulateEvalFields to keep in the eval's status.
 */
function addPushContext(
  pushReq: PushEvalRequest,
  caller: CallerIdentity,
  ctx: HandlerContext,
  source: EvalCaseSource | undefined,
): RequestContext<PushDesc> {
  const reqCtx = new RequestContext(PushEvalRequestSchema, pushReq, caller, kindOf(ctx));
  if (source !== undefined) {
    reqCtx.set(NEW_CASE_SOURCE_KEY, source);
  }
  return reqCtx;
}

/**
 * The conversation's files as the caller reads them: a File of the run's
 * organization that the caller may view (the File's own get question), its
 * bytes read through the server; one that is gone, of another
 * organization or not theirs to view is undefined, so the case says only
 * that a file was left out.
 */
function caseFileReader(deps: EvalControllerDeps, caller: CallerIdentity, org: string): CaseFileReader {
  return async (fileId) => {
    let file: File;
    try {
      file = await deps.store.getResource(ApiResourceKind.file, fileId, FileSchema);
    } catch (error) {
      if (error instanceof ResourceNotFoundError) return undefined;
      throw internalError(error, "failed to load file");
    }
    if ((file.metadata?.org ?? "") !== org) return undefined;
    try {
      await authorizeDirect(FileQueryController.method.get, deps.authorizer, caller, create(FileIdSchema, { value: fileId }));
    } catch (error) {
      if (error instanceof ConnectError && error.code === Code.PermissionDenied) return undefined;
      throw error;
    }
    const sizeBytes = Number(file.status?.sizeBytes ?? 0n);
    return {
      filename: file.spec?.filename ?? fileId,
      sizeBytes,
      // The blob store answers its own faults as a sanitized Internal.
      read: () => deps.fileBlobs.readHead(fileId, sizeBytes),
    };
  };
}

/** The request through its method's Authorize step and its proto rules; the caller it was made as. */
async function validatedCaller(
  deps: EvalControllerDeps,
  method:
    | typeof EvalQueryController.method.buildCaseFromRun
    | typeof EvalCommandController.method.addCaseFromRun
    | typeof EvalCommandController.method.addCase,
  req: BuildEvalCaseFromRunRequest | AddEvalCaseFromRunRequest | AddEvalCaseRequest,
  ctx: HandlerContext,
): Promise<CallerIdentity> {
  const caller = callerIdentityOf(ctx);
  const reqCtx = new RequestContext(method.input, req, caller, kindOf(ctx));
  await newPipeline(`eval-${method.localName}`, deps.logger)
    .addStep(newAuthorizeStep(method, deps.authorizer))
    .addStep(newValidateProtoStep())
    .build()
    .execute(reqCtx);
  return caller;
}

/** A case name a suite's root keeps for itself (its mocks, its run output) is refused. */
function refuseReservedName(caseName: string): void {
  if (RESERVED_CASE_NAMES.has(caseName)) {
    throw invalidArgumentError(evalCaseReservedNameMessage(caseName));
  }
}

/** The run, once the caller may view it and it has ended. */
async function viewableEndedRun(deps: EvalControllerDeps, caller: CallerIdentity, runId: string): Promise<Run> {
  await authorizeResolvedResource(
    deps.authorizer,
    caller,
    { permission: IamPermission.can_view, resourceKind: ApiResourceKind.run, resourceId: runId },
    EVAL_CASE_RUN_DENIED,
  );
  let run: Run;
  try {
    run = await deps.store.getResource(ApiResourceKind.run, runId, RunSchema);
  } catch (error) {
    if (error instanceof ResourceNotFoundError) {
      throw notFoundError("run", runId);
    }
    throw internalError(error, "failed to load run");
  }
  if (!ENDED_RUN_PHASES.has(run.status?.phase ?? RunPhase.RUN_PHASE_UNSPECIFIED)) {
    throw failedPreconditionError(evalCaseRunNotEndedMessage(runId));
  }
  return run;
}

// ─── createArtifactUploadUrl ─────────────────────────────────────────────

type MintDesc = typeof EvalCommandController.method.createArtifactUploadUrl.input;

/**
 * Mints a short-lived, single-use upload URL through the shared staging
 * port, after asking exactly what the push naming the same agent will
 * ask; an over-limit declaration is refused with the limit before any
 * bytes move.
 */
async function createArtifactUploadUrl(
  deps: EvalControllerDeps,
  req: CreateEvalArtifactUploadUrlRequest,
  ctx: HandlerContext,
): Promise<EvalArtifactUploadUrl> {
  const staging = deps.staging;
  if (staging === undefined) {
    throw failedPreconditionError(EVAL_TRANSFER_LANE_NOT_CONFIGURED);
  }
  const reqCtx = new RequestContext(
    EvalCommandController.method.createArtifactUploadUrl.input,
    req,
    callerIdentityOf(ctx),
    kindOf(ctx),
  );
  await newPipeline<MintDesc>("eval-create-artifact-upload-url", deps.logger)
    .addStep(newAuthorizeStep(EvalCommandController.method.createArtifactUploadUrl, deps.authorizer))
    .addStep(newValidateProtoStep())
    .addStep(newResolveEvalAgentStep<MintDesc>(deps.store, (input) => input.agent))
    .addStep(newFindEvalOfAgentStep<MintDesc>(deps.store, deps.logger))
    .addStep(newAuthorizeResolvedTargetStep<MintDesc>(deps.authorizer, writeTargetsOf, "AuthorizeEvalWrite"))
    .build()
    .execute(reqCtx);

  if (req.sizeBytes > BigInt(MAX_ZIP_SIZE)) {
    throw invalidArgumentError(
      `eval archive size ${req.sizeBytes} bytes exceeds the ${MAX_ZIP_SIZE}-byte (100MB) archive limit`,
    );
  }
  let minted: StagedUpload;
  try {
    minted = await staging.mint(Number(req.sizeBytes));
  } catch (error) {
    throw internalError(error, "failed to mint upload reference");
  }
  return create(EvalArtifactUploadUrlSchema, {
    url: minted.url,
    artifactUploadRef: minted.ref,
    ttlSeconds: Math.trunc(minted.ttlMs / 1000),
  });
}

// ─── queries ─────────────────────────────────────────────────────────────

async function get(deps: EvalControllerDeps, id: EvalId, ctx: HandlerContext): Promise<Eval> {
  const reqCtx = new RequestContext(EvalQueryController.method.get.input, id, callerIdentityOf(ctx), kindOf(ctx));
  await newPipeline<typeof EvalQueryController.method.get.input>("eval-get", deps.logger)
    .addStep(newAuthorizeStep(EvalQueryController.method.get, deps.authorizer))
    .addStep(newValidateProtoStep())
    .addStep(newLoadTargetStep(deps.store, EvalSchema))
    .build()
    .execute(reqCtx);
  return reqCtx.get(TARGET_RESOURCE_KEY) as Eval;
}

/** The methods that read the agent's evals at a version. */
type AtVersionMethod = (typeof EvalQueryController.method)["getByAgent" | "download" | "getDownloadUrl"];

/**
 * The agent's evals at the version a reference names, once the caller may
 * view them: the agent, then its evals (NotFound when it has none, after
 * can_view on the agent), then can_view on them, then the version ladder
 * on them. getByAgent and both downloads run it, so a download is never
 * laxer than a read.
 */
async function loadViewableAtVersion(
  deps: EvalControllerDeps,
  method: AtVersionMethod,
  ref: AgentEvalsRef,
  ctx: HandlerContext,
): Promise<Eval> {
  const caller = callerIdentityOf(ctx);
  const reqCtx = new RequestContext(method.input, ref, caller, kindOf(ctx));
  await newPipeline(`eval-${method.localName}`, deps.logger)
    .addStep(newAuthorizeStep(method, deps.authorizer))
    .addStep(newValidateProtoStep())
    .build()
    .execute(reqCtx);
  const agent = await resolveEvalAgent(deps.store, ref.agent);
  const head = await viewableEvalOfAgent(deps.store, deps.logger, deps.authorizer, caller, agent, EVAL_VIEW_DENIED);
  return loadByReferenceWithVersion(
    deps.store,
    evalVersionBinding,
    create(ApiResourceReferenceSchema, {
      kind: ApiResourceKind.eval,
      org: head.metadata?.org ?? "",
      id: head.metadata?.id ?? "",
      version: ref.version,
    }),
  );
}

async function getByAgent(deps: EvalControllerDeps, ref: AgentEvalsRef, ctx: HandlerContext): Promise<Eval> {
  return loadViewableAtVersion(deps, EvalQueryController.method.getByAgent, ref, ctx);
}

/**
 * Download — one version's archive bytes over gRPC (≤10MB messages; larger
 * archives ride getDownloadUrl), after can_view on the agent's evals.
 */
async function download(deps: EvalControllerDeps, ref: AgentEvalsRef, ctx: HandlerContext): Promise<EvalArchive> {
  const version = await loadViewableAtVersion(deps, EvalQueryController.method.download, ref, ctx);
  return evalArchiveOf(deps.artifactStorage, version);
}

/** One version's archive bytes and digest; a missing archive is NotFound naming the version. */
export async function evalArchiveOf(artifactStorage: ContentAddressedArchiveStore, version: Eval): Promise<EvalArchive> {
  const digest = digestOf(version);
  let artifact: Uint8Array;
  try {
    artifact = await artifactStorage.get(artifactStorage.getStorageKey(digest));
  } catch (error) {
    throw archiveReadError(error, digest, "failed to load eval archive");
  }
  return create(EvalArchiveSchema, { artifact, digest });
}

/**
 * GetDownloadUrl — the transfer-lane twin of Download: after can_view on
 * the agent's evals, mints the version's link for a person
 * (archiveDownloadUrl).
 */
async function getDownloadUrl(
  deps: EvalControllerDeps,
  ref: AgentEvalsRef,
  ctx: HandlerContext,
): Promise<EvalArchiveDownloadUrl> {
  const staging = deps.staging;
  if (staging === undefined) {
    throw failedPreconditionError(EVAL_TRANSFER_LANE_NOT_CONFIGURED);
  }
  const version = await loadViewableAtVersion(deps, EvalQueryController.method.getDownloadUrl, ref, ctx);
  // A person asks this lane; a runner fetching its run's case asks
  // RunEvalCaseController (run-case.ts), whose link is signed for it.
  return archiveDownloadUrl(deps.artifactStorage, staging, version, "person");
}

/**
 * The download link of one eval version's archive, signed for `reader`:
 * stats (never loads) the archive, then asks the shared staging port for
 * its URL. ttl_seconds is the floor of the URL's validity, as on the skill
 * lane. A missing archive is NotFound naming the version; any other fault
 * an Internal. Asks no authorization: each lane decides who may ask
 * before it gets here.
 */
export async function archiveDownloadUrl(
  artifactStorage: ContentAddressedArchiveStore,
  staging: ArchiveStaging,
  version: Eval,
  reader: SignedUrlReader,
): Promise<EvalArchiveDownloadUrl> {
  const digest = digestOf(version);
  const storageKey = artifactStorage.getStorageKey(digest);
  let size: number;
  try {
    size = await artifactStorage.size(storageKey);
  } catch (error) {
    throw archiveReadError(error, digest, "failed to stat eval archive");
  }
  let capability: DownloadCapability;
  try {
    capability = await staging.downloadUrl(storageKey, reader);
  } catch (error) {
    throw internalError(error, "failed to mint eval archive download URL");
  }
  return create(EvalArchiveDownloadUrlSchema, {
    url: capability.url,
    ttlSeconds: Math.trunc(capability.ttlMs / 1000),
    sizeBytes: BigInt(size),
    digest,
  });
}

/**
 * The digest of the version a reference resolved to. Every stored version
 * has one; one without would name no archive, and its read answers
 * NotFound as a missing archive does.
 */
function digestOf(version: Eval): string {
  return version.status?.digest ?? "";
}

/** A missing archive is NotFound naming the version; any other failure is an infrastructure fault. */
function archiveReadError(error: unknown, digest: string, message: string): Error {
  if (error instanceof ArtifactNotFoundError) {
    return notFoundError("eval archive", digest);
  }
  return internalError(error, message);
}

type ListVersionsDesc = typeof EvalQueryController.method.listVersions.input;

/**
 * ListVersions — the agent, its evals once the caller may view them (as
 * getByAgent asks), then the shared steps map their audit records to
 * entries, a page at a time.
 */
async function listVersions(
  deps: EvalControllerDeps,
  req: ListEvalVersionsInput,
  ctx: HandlerContext,
): Promise<ListEvalVersionsResponse> {
  const caller = callerIdentityOf(ctx);
  const reqCtx = new RequestContext(EvalQueryController.method.listVersions.input, req, caller, kindOf(ctx));
  await newPipeline<ListVersionsDesc>("eval-list-versions", deps.logger)
    .addStep(newAuthorizeStep(EvalQueryController.method.listVersions, deps.authorizer))
    .addStep(newValidateProtoStep())
    .addStep({
      name: "ResolveEvalOfAgent",
      async execute(step): Promise<void> {
        const agent = await resolveEvalAgent(deps.store, step.input.agent);
        const head = await viewableEvalOfAgent(deps.store, deps.logger, deps.authorizer, caller, agent, EVAL_VIEW_DENIED);
        step.set(LIST_VERSIONS_RESOURCE_ID_KEY, head.metadata?.id ?? "");
        step.set(LIST_VERSIONS_HEAD_HASH_KEY, head.status?.digest ?? "");
      },
    })
    .addStep(newLoadAndMapVersionsStep(deps.store, evalVersionBinding, "LoadAndMapVersions"))
    .build()
    .execute(reqCtx);
  return reqCtx.get(LIST_VERSIONS_RESPONSE_KEY) as ListEvalVersionsResponse;
}
