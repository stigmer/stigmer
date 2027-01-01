/**
 * The turn context — everything the runtime resolves for one agent turn
 * before any harness runs, as small named phases producing one typed record.
 *
 * A turn begins with a dozen reads and provisions that have nothing to do
 * with the engine that will run it: the execution and its session, the
 * agent blueprint, the run's values, the workspace and its lock, the undos
 * still owed to earlier turns, what the previous turn left waiting for
 * approval, the MCP servers with the
 * approval default and the agent's tool scope, the conversation's Files, the
 * standing context. Until #1070 each harness's orchestrator carried its own
 * copy of that sequence. This module is the one copy. Each phase is a function that reads its
 * inputs, reports its progress label, heartbeats once on entry, and returns
 * a typed slice of the contract's `TurnInput`; {@link resolveTurnContext}
 * sequences them, and the adapter runs its own harness-specific steps after
 * the whole record exists.
 *
 * Shape, chosen against the Stigmer orchestrator's `setup.ts` (deleted in
 * #1096): a typed record built from small functions (the `SetupResult` mold),
 * never one 775-line `performSetup`. The record is the adapter contract's `TurnInput`
 * (`types.ts`): every phase returns a named slice of it, and
 * {@link resolveTurnContext} composes the whole. There is no wider
 * "runtime-private" record beside it — the lock release and the write-back
 * coordinator a phase produces are the caller's `TurnFrame` resources, set
 * the instant they exist so a `finally` sees them on every path (a first cut
 * had a `TurnContext extends TurnInput` for them; once the groups lifted,
 * nothing read the extension after composition, so #1070 shipped without it).
 *
 * Three rules every phase obeys:
 *
 *  - It never persists and never returns a slim status. A phase that can end
 *    the turn (the lock, the reconcile turn's undo) returns a
 *    {@link TurnSettlement} naming WHAT was decided; the caller writes the
 *    status, persists once and returns. The lock golden pins that persist as
 *    the turn's one and only, which is why the rule is structural.
 *  - It imports nothing from `src/activities/` (pinned by
 *    `__tests__/import-direction.test.ts`). A fact only the harness knows
 *    (its file-review identity, its vision profile) arrives through
 *    `HarnessCapabilities`.
 *  - Its heartbeat pulse and its cold-start timing marks are its own: the
 *    step name it enters under is the mark name it emits, one vocabulary for
 *    "where in setup are we" in Temporal heartbeat details and the
 *    `execution_setup` log.
 *
 * What is deliberately NOT here, and where it is instead:
 *
 *  - The catalog validation of the requested model stays in each adapter:
 *    the runtime carries the REQUESTED model name so every harness validates
 *    against its own catalog. The skill mount reads the control plane,
 *    which only the runtime holds, so it is here ({@link mountSkills}).
 *  - The HITL gate and the engine itself are the adapter's.
 *  - The memory selection is a memoized thunk, not a value: whether a prompt
 *    carries standing context depends on how the ENGINE resolved (a resumed
 *    agent already holds it), which the runtime learns only after the
 *    adapter runs. The runtime prepares the selection once; the adapter
 *    pulls it when its prompt needs it.
 */

import { CancelledFailure } from "@temporalio/activity";
import { clone } from "@bufbuild/protobuf";
import { RunStatusSchema, type Run, type RunStatus } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import type { ContentBlock } from "@stigmer/apis/ai/stigmer/agentic/session/v1/event_content_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import type { RunSpec } from "@stigmer/apis/ai/stigmer/agentic/run/v1/spec_pb";
import type { RunConfig } from "@stigmer/apis/ai/stigmer/agentic/run/v1/invocation_pb";
import type { Session } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import type { SessionEvent } from "@stigmer/apis/ai/stigmer/agentic/session/v1/event_pb";

import type { Config } from "../config.js";
import type { StigmerClient } from "../client/stigmer-client.js";
import { scopedRunnerCredential } from "../client/token-claims.js";
import type { NormalizedActivityInput } from "../shared/activity-input.js";
import { APPROVAL_ANSWER_EVENT_TYPES, approvalAnswersOf, copyAnswersOntoRows, type ApprovalAsk } from "./approval-answers.js";
import { RESUME_SEED_EVENT_TYPES, resumeSeedOf } from "./transcript/resume-seed.js";
import { CUSTOM_TOOL_ANSWER_EVENT_TYPES, customToolAnswersOf, type CustomToolAnswer } from "./custom-tool-answers.js";
import { isContinuationNote } from "./terminal-table.js";
import type { ArtifactStorage } from "../shared/artifact-storage.js";
import type { TimingRecorder } from "../shared/cold-start-timing.js";
import { resolveBlueprint, type ResolvedBlueprint } from "../shared/blueprint-resolver.js";
import { fetchTurnValues, RunValuesRefusedError, type RepositoryToken, type RunValues } from "../shared/run-values.js";
import { provisionSessionWorkspace } from "../shared/workspace/session-provision.js";
import { WriteBackCoordinator } from "../shared/workspace/writeback-coordinator.js";
import { changeSetIdForInvocation } from "../shared/filereview/record.js";
import type { FileChangeSet } from "@stigmer/apis/ai/stigmer/agentic/run/v1/filereview_pb";
import { isGitWorkTree } from "../shared/filereview/git-substrate.js";
import { type CaseArchive, fetchCaseArchive } from "../shared/eval-case/case-archive.js";
import { prepareEvalCase, prepareEvalCaseWithoutDisk, type PreparedEvalCase } from "../shared/eval-case/prepare-case.js";
import { chatAgentMockModel } from "../shared/eval-case/agent-mock.js";
import type { MockEndpoint } from "../shared/eval-case/mock-endpoint.js";
import { formatTryStop } from "@stigmer/eval-runtime";
import { deriveCaptureMode, deriveCaptureSubstrate, type UndoOutcome } from "../shared/filereview/capture.js";
import {
  acquireDirectoryLock,
  acquireWorkspaceLock,
  WorkspaceLockCancelledError,
  WorkspaceLockTimeoutError,
  type AcquireWorkspaceLockOptions,
  type ReleaseWorkspaceLock,
} from "../shared/workspace/workspace-lock.js";
import {
  describeServerHome,
  DuplicateServerNameError,
  platformServerSlugsOf,
  resolveTurnServers,
  sameServerHome,
} from "../shared/mcp-resolver.js";
import { resolveMcpTransportPosture } from "../shared/mcp-transport-guard.js";
import { callerIdentityValues, resolveCallerIdentity } from "../shared/caller-identity.js";
import { discoverChannelMessaging, synthesizeChannelAttachment } from "../shared/channel-attachment.js";
import { readChannelConversationId, synthesizeConversationAttachment } from "../shared/conversation-attachment.js";
import { synthesizeMemoryAttachment } from "../shared/memory-attachment.js";
import { injectSynthesizedAttachment, platformBridge, platformToolsOffNotice } from "../shared/synthesized-attachment.js";
import { buildMcpApprovalDefault, deriveActiveLeases, NOTHING_LISTED, type LeaseGrant } from "../shared/approval-policy.js";
import { ToolScope } from "../shared/tool-lists.js";
import { SHELL_TOOL } from "@stigmer/tool-vocabulary";
import {
  fetchRunFileMounts,
  mountFiles,
  offerMountedImage,
  splitMessageFiles,
  UPLOADS_SUBDIR,
  type MessageFile,
  type MountedFile,
} from "../shared/file-mount.js";
import type { FileMount } from "@stigmer/apis/ai/stigmer/agentic/file/v1/run_files_pb";
import { resolveSkills, type ResolvedSkill, type SkillMetadata } from "../shared/skill-resolver.js";
import { prepareOutputsFolder } from "../shared/outputs.js";
import { newTurnInputs, offerStoredImage, type RunFileSets, type TurnInputs } from "../shared/inputs-reader.js";
import { newOutputsBuffer, type OutputsBuffer } from "../shared/outputs-buffer.js";
import { newTurnOffloads } from "../shared/offload-store.js";
import { holdPlatformMounts, mergeMounts, NO_MOUNTS, type PlatformMounts } from "../shared/platform-hold.js";
import { agentHasComputer, hasComputer, hasOwnHooks } from "../shared/computer.js";
import { credentialForTurn } from "../shared/run-credential-store.js";
import { refusalForServes } from "../runner-serves.js";
import { pluginTreeKey, sessionTreesDir } from "../shared/archive-tree.js";
import { newTurnArchives, type ArchiveSource, type TurnArchives } from "../shared/archive-reader.js";
import type { ApiResourceReference } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { loadedVersionsOf } from "./loaded-versions.js";
import { mountPlugin, PluginMountError } from "../shared/plugin-mount.js";
import { isTerminalError } from "../shared/grpc-retry.js";
import { hookServerNamesOf } from "../shared/hooks/tool-view.js";
import { getPlatformDir } from "../shared/workspace/platform-dir.js";
import { HookFormat } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/hooks_pb";
import type { HookSource } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import type { HookFormatName } from "../shared/hooks/hook-set.js";
import type { Plugin } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { join, posix } from "node:path";
import { PLUGINS_SUBDIR } from "../shared/plugin-mount.js";
import { ensureStigmerSymlink, STIGMER_LOCAL_STATE_DIR } from "../shared/workspace/stigmer-link.js";
import { pluginAgentName } from "../shared/blueprint-resolver.js";
import type { ResolvedMcpServer } from "../shared/mcp-resolver.js";
import { VisionBudget, type NotViewableEntry, type VisionImage, type VisionMimeType, type VisionOutcome } from "../shared/attachment-vision.js";
import { LLM_PROVIDERS, tryInferProvider } from "../shared/llm-proxy.js";
import { getDefaultModel, getModelVisionCapability, registrySectionOf } from "../shared/model-registry.js";
import { pluginSubagentScope, savedSubagentScope, subagentModel } from "../shared/subagents.js";
import { resolveEffectiveServiceTier } from "../shared/service-tier.js";
import { resolveEffectiveThinkingMode } from "../shared/thinking-mode.js";
import { readContextBridge } from "../shared/context-bridge.js";
import { readSenderIdentity } from "../shared/sender-identity.js";
import { readSessionContext } from "../shared/session-context.js";
import { readDeclaredPreferences } from "../shared/declared-preferences.js";
import { sessionIdOf } from "../shared/execution-target.js";
import { readConversationCatchup } from "../shared/conversation-catchup.js";
import { selectRecalledFacts } from "../shared/memory-retrieval.js";
import type { RecalledMemoriesContent } from "../shared/recalled-memories.js";
import type { HarnessCapabilities } from "./capabilities.js";
import { reconcileOwedUndos, type ReconciledUndo } from "./owed-undos.js";
import type { RunFacts } from "./run-span.js";
import type { TranscriptBuilder } from "./transcript/builder.js";
import type {
  TurnContinuation,
  TurnFiles,
  TurnHookSource,
  TurnHooks,
  TurnInput,
  TurnMcp,
  TurnModelPreferences,
  TurnSkills,
  TurnStandingContext,
  TurnSubagent,
  ComputerWorkspace,
  NoComputerWorkspace,
} from "./types.js";
import { ToolCallStatus, type ApprovalAction } from "../gen/turn/ai/stigmer/runner/turn/v1/enum_pb.js";
import type { AgentMessage, RecalledMemoriesReport, TurnRows } from "../gen/turn/ai/stigmer/runner/turn/v1/rows_pb.js";

// ---------------------------------------------------------------------------
// What the phases take
// ---------------------------------------------------------------------------

/**
 * What every phase reads from its caller. The activity's identity and the
 * runtime's own seams; nothing harness-specific. The four function members
 * are the caller's, injected so a test can drive a phase without a
 * Temporal activity context.
 */
export interface ResolutionDeps {
  /** The activity's own identity: execution id, engine state id, HITL cycle index. */
  readonly input: NormalizedActivityInput;
  readonly client: StigmerClient;
  /**
   * The whole runner config. The runtime is its rightful reader; a shared
   * helper that needs two fields is handed a narrowed view of it
   * (`SessionProvisionConfig`), never the other way round.
   */
  readonly config: Config;
  /**
   * The one execution status this turn writes. Phases write the runtime's
   * OWN fields here (the loaded versions, the status outputs a reinvocation
   * carries over); nothing else does.
   */
  readonly status: RunStatus;
  /**
   * The turn's rows, which the builder folds into and the session's log is
   * written from. Phases write only the runtime's own fields here (the
   * memory-selection report); rows arrive through the builder.
   */
  readonly rows: TurnRows;
  /**
   * The one transcript builder over `rows`, the caller's, born with them.
   * Two phases hand it on: the seed appends a reinvocation's asks through
   * it (so they are indexed as they land), and the workspace phase gives it
   * to the write-back coordinator as the place a write-back record is
   * registered. One phase folds a single event of its own: the MCP phase's
   * system note when the platform's tools are off for the turn
   * (`resolveMcpServersAndPolicies`). No engine has run yet.
   */
  readonly transcript: TranscriptBuilder;
  /** Resolved once by the caller before any phase; absent when no substrate works. */
  readonly artifactStorage: ArtifactStorage | undefined;
  /** The cold-start timeline; each phase marks its own segment(s) exactly as before. */
  readonly timing: TimingRecorder;
  /** Cancellation for the one wait a phase can block on (the workspace lock). */
  readonly signal: AbortSignal;
  /** The Temporal heartbeat, handed to helpers that pulse mid-call (the lock wait). */
  readonly heartbeat: () => void;
  /**
   * "Resolution is now at this step": labels the caller's periodic heartbeat
   * and pulses once. Every phase calls it first with its own step name.
   */
  readonly enterPhase: (step: string) => void;
  /** The user-visible setup label (`setupProgress`); the six strings are unchanged from the orchestrator. */
  readonly reportProgress: (label: string) => Promise<void>;
  /**
   * The run and its session are known: the turn's trace span takes its
   * name and facts from them (`run-span.ts`). Called once, right after the
   * blueprint resolves, so a turn that settles during resolution is named
   * too.
   */
  readonly identifyRun: (facts: RunFacts) => void;
  /**
   * Writes what the turn's start put back for earlier turns into the
   * session's log at once (`events/emitter.ts` `writeReconciled`), before the
   * workspace lock is released (`owed-undos.ts`).
   */
  readonly recordReconciled: (answers: readonly ReconciledUndo[]) => Promise<void>;
}

// ---------------------------------------------------------------------------
// What the reinvocation phase answers
// ---------------------------------------------------------------------------

/**
 * What the previous invocation left for this one (phase 3). Not part of
 * `TurnInput`: whether the engine resumes is the adapter's own derivation
 * from `threadId` and its engine's state (the contract carries no flag by
 * design, `types.ts` header), and the runtime reads `isReinvocation` only
 * inside {@link resolveTurnContext}; the decisions
 * and the asks ARE on the input. The seeded asks are on `sink.rows`
 * (`transcript/resume-seed.ts`), each carrying the log's answer to its call; an
 * adapter wraps them by reference.
 */
export interface TurnReinvocation {
  /** The engine already holds state for this execution: the log holds what it wrote ({@link runWroteEngineEvents}). */
  readonly isReinvocation: boolean;
  /**
   * The log holds what an earlier invocation of this run's engine did
   * ({@link runWroteEngineEvents}): the emitter's `resumed`, which reads
   * back what the run already wrote before writing on.
   */
  readonly runWroteEvents: boolean;
  /** The answered WAITING rows, keyed by tool-call id; empty when nothing was answered. */
  readonly approvalDecisions: ReadonlyMap<string, ApprovalAction>;
  /** The reason a person gave with each deny that carries one, by tool-call id. */
  readonly approvalDenyMessages: ReadonlyMap<string, string>;
  /** The host app's answers to the custom calls still waiting, by tool-call id (`custom-tool-answers.ts`). */
  readonly customToolResults: ReadonlyMap<string, CustomToolAnswer>;
  /** What each of the run's asked calls was asked under, by tool use id (`approval-answers.ts`). */
  readonly approvalAsks: ReadonlyMap<string, ApprovalAsk>;
  /** The run's grants, by the tool use id each was given on: the leases phase 4b arms. */
  readonly grants: ReadonlyMap<string, LeaseGrant>;
  /** The run's newest root `agent.message` an earlier invocation wrote: the run's answer when this one writes none. */
  readonly answerText: string | undefined;
  /** The memory selection an earlier invocation recorded (`stigmer.memory.recalled`): replayed, never re-selected. */
  readonly recalledMemoriesReport: RecalledMemoriesReport | undefined;
  /** What this invocation continues, when its engine began the turn (`TurnInput.continuation`). */
  readonly continuation: TurnContinuation | undefined;
  /**
   * The turn was stopped and nothing in its log says why: no continuation
   * note of the runtime's and no pause since its engine last wrote (a runner
   * killed outright, or one that stopped answering). The turn's start then
   * says so itself ({@link stopIsExplained}). False on an approval resume,
   * which is no interruption.
   */
  readonly lostRunner: boolean;
}

// ---------------------------------------------------------------------------
// Settlements
// ---------------------------------------------------------------------------

/**
 * A turn that ended during resolution, before any harness ran. Each arm
 * names what was decided and carries only the facts the caller's status
 * writes need; the copy, the phase flip, the persist and the slim return are
 * the caller's (the runtime's terminal table).
 *
 *  - `workspace-lock-timeout`: another turn held the primary tree past
 *    `Config.workspaceLockTimeoutMs`. FAILED, returned (a Temporal retry
 *    would queue behind the same holder).
 *  - `values-refused`: the run's value fetch was refused for a reason its
 *    person fixes (an entry gone from its vault, a vault the run may no
 *    longer use, a tool moved to another address, a sign-in that cannot be
 *    renewed). FAILED with the server's message, returned: a retry would
 *    read the same vaults.
 *  - `file-review-resolved`: a reconcile turn (`RunSpec.reconcile_file_review`),
 *    the run a person's Undo on an ended turn starts: putting back the undos
 *    still owed is the whole act, and no engine runs. COMPLETED, returned,
 *    with the write-back finalized first when every undo held.
 *  - `eval-scaffold-failed`: a eval-run try's scaffold exited non-zero or
 *    ran past its limit. TERMINATED with the try stop's sentence, returned:
 *    the eval scores the try 0, and a retry would run the same script.
 *  - `run-finished`: the run finished while this invocation waited for its
 *    workspace ({@link runFinishedWhileWaiting}). Returned with the phase
 *    the server holds, and nothing written: the server takes no more status
 *    and no more events of a finished run.
 *
 * A REJECTed tool is not a settlement: the run continues without it
 * (`approval-decisions.ts`).
 */
export type TurnSettlement =
  | { readonly kind: "workspace-lock-timeout"; readonly error: WorkspaceLockTimeoutError }
  | {
      readonly kind: "file-review-resolved";
      readonly failed: boolean;
      readonly failureDetail: string;
      readonly discardedPaths: readonly string[];
    }
  | {
      /**
       * The turn cannot be served as its agent is written (hooks the
       * harness does not run, or anything a conversation without a computer
       * cannot have); `message` names what and why, for the person who owns
       * the agent. Never run without it.
       */
      readonly kind: "turn-refused";
      readonly message: string;
    }
  | {
      /** The run's values could not be fetched; `message` is the server's, naming the key, its declarer and the vault. */
      readonly kind: "values-refused";
      readonly message: string;
    }
  | {
      /** A eval-run try's scaffold failed; `message` is the try stop's sentence (`@stigmer/eval-runtime` `formatTryStop`). */
      readonly kind: "eval-scaffold-failed";
      readonly message: string;
    }
  | {
      /** The run finished while the turn waited for its workspace; `status` is the run's as the server holds it. */
      readonly kind: "run-finished";
      readonly status: RunStatus;
    };

/** The values phase's answer: the run's values, or the settlement a refused fetch produces. */
export type ValuesOutcome =
  | { readonly kind: "ready"; readonly values: RunValues }
  | { readonly kind: "settled"; readonly settlement: Extract<TurnSettlement, { kind: "values-refused" }> };

/**
 * The lock phase's answer: the release handle (absent when there is no
 * primary tree) and whether another turn held the tree first, or the one
 * settlement a lock can produce.
 */
export type WorkspaceLockOutcome =
  | { readonly kind: "acquired"; readonly release: ReleaseWorkspaceLock | undefined; readonly waited: boolean }
  | { readonly kind: "settled"; readonly settlement: Extract<TurnSettlement, { kind: "workspace-lock-timeout" }> };

// ---------------------------------------------------------------------------
// Pure helpers (exported for their tests and for the adapter kit)
// ---------------------------------------------------------------------------

/**
 * The event types the runner writes from the rows its engine produced
 * (`events/emitter.ts` `writeMessage`, `writeToolUse`): a message, a
 * thinking, a tool use, a harness note. The other types a runner may write
 * say nothing about the engine: `stigmer.memory.recalled` is written at the
 * turn's first write whatever the engine did, and
 * `stigmer.file_review.reconciled` at the turn's start, before any engine;
 * the rest follow one of these, or come just before one in the same write
 * (an MCP tool's `stigmer.mcp.tool_definition`). A call of the host app's
 * own tools is the engine's too (`agent.custom_tool_use`); its result is the
 * host's (`user.custom_tool_result`, the server's), never the engine's.
 */
export const ENGINE_EVENT_TYPES = [
  "agent.message",
  "agent.thinking",
  "agent.tool_use",
  "agent.mcp_tool_use",
  "agent.custom_tool_use",
  "stigmer.harness.note",
] as const;

/**
 * Whether the session's log holds an event an earlier invocation of this
 * run wrote from its engine ({@link ENGINE_EVENT_TYPES}): one read of at
 * most one event. Throws when the log cannot be read, as the turn's other
 * control-plane reads do.
 *
 * This is the runtime's one reading of "this invocation resumes rather
 * than begins", for its phases (the seed, the reconcile). The engine's
 * state id exists on the FIRST turn too (the runtime derives it before
 * any engine runs), so the id cannot be the evidence; whether the
 * execution already has committed history is the ONE signal that behaves
 * identically across the engines' checkpointer backends: a durable saver
 * (sqlite locally, http in cloud) keeps the checkpoint and resumes from
 * it, while the test-only memory saver recreates it empty and replays from
 * scratch, so the live checkpoint cannot be the signal. Any event of the
 * run cannot be it either: the server writes the run's `user.message` when
 * it creates the run. A first run's engine has written nothing and starts
 * from empty. An adapter that needs create-vs-resume for its ENGINE
 * consults its engine's own state, so the contract carries no flag with
 * two meanings.
 */
export async function runWroteEngineEvents(
  client: Pick<StigmerClient, "hasRunSessionEvent">,
  sessionId: string,
  runId: string,
): Promise<boolean> {
  return client.hasRunSessionEvent(sessionId, runId, ENGINE_EVENT_TYPES);
}

/**
 * Carry the status's own outputs over on a resume (HITL approval,
 * pause/resume, transient recovery): the write-backs earlier invocations
 * registered, and the streaming usage so far. They are the run's outcomes
 * and cost, not its transcript, and the server takes each list a write
 * carries as the whole list, so a resumed turn that registers one write-back
 * sends every earlier one too. The persisted protos are cloned so
 * the input execution stays immutable. Nothing of the transcript is carried:
 * the asks a resumed engine resumes onto come from the session's log
 * (`transcript/resume-seed.ts`), and every other row is the invocation's own.
 */
export function seedStatusOutputs(status: RunStatus, execution: Run): void {
  const persisted = execution.status;
  if (!persisted) return;
  const seed = clone(RunStatusSchema, persisted);
  status.workspaceWriteBacks.push(...seed.workspaceWriteBacks);
  if (seed.streamingUsage !== undefined) status.streamingUsage = seed.streamingUsage;
}

/**
 * The log types a reinvocation reads, once: the seed's and the answers', and
 * the notes and phase changes that say why the turn was last stopped
 * ({@link stopIsExplained}).
 */
export const REINVOCATION_EVENT_TYPES: readonly string[] = [
  ...new Set<string>([...RESUME_SEED_EVENT_TYPES, ...APPROVAL_ANSWER_EVENT_TYPES, ...CUSTOM_TOOL_ANSWER_EVENT_TYPES, "stigmer.harness.note", "stigmer.run.status"]),
];

/**
 * Whether the run's log says why its engine last stopped: after the newest
 * event the engine wrote, a continuation note of the runtime's
 * (`terminal-table.ts`: the drained turn said it moved) or a pause (the
 * person stopped it). Anything the engine wrote after either means it ran
 * again since, and that later stop is the one to explain. Read in the log's
 * order; a note of the engine's own is engine output like a message.
 */
export function stopIsExplained(events: readonly SessionEvent[]): boolean {
  let explained = false;
  for (const { event } of events) {
    switch (event.case) {
      case "stigmerHarnessNote":
        explained = isContinuationNote(event.value.text);
        break;
      case "stigmerRunStatus":
        if (event.value.phase === "paused") explained = true;
        break;
      case "agentMessage":
      case "agentToolUse":
      case "agentMcpToolUse":
        explained = false;
        break;
      default:
        break;
    }
  }
  return explained;
}

// ---------------------------------------------------------------------------
// The phases, in the order the turn runs them
// ---------------------------------------------------------------------------

/** Phase 1: hydrate the execution from the control plane. */
export async function fetchExecution(deps: ResolutionDeps): Promise<{
  readonly execution: Run;
  /** `execution.spec`, asserted once here: the control plane never dispatches an execution without one. */
  readonly spec: RunSpec;
  readonly sessionId: string;
}> {
  deps.enterPhase("fetch_execution");
  await deps.reportProgress("Fetching execution");
  const execution = await deps.client.getExecution(deps.input.executionId);
  const spec = execution.spec!;
  deps.timing.mark("fetch_execution");
  return { execution, spec, sessionId: sessionIdOf(spec) };
}

/**
 * Phase 2: load the session and resolve the full agent blueprint: the agent
 * and version the execution recorded at create, merged with the session's
 * own tools.
 */
export async function resolveAgentBlueprint(
  deps: ResolutionDeps,
  execution: Run,
  sessionId: string,
): Promise<{ readonly session: Session; readonly blueprint: ResolvedBlueprint }> {
  deps.enterPhase("resolve_blueprint");
  await deps.reportProgress("Resolving agent blueprint");
  const session = await deps.client.getSession(sessionId);
  const blueprint = await resolveBlueprint(
    deps.client,
    session,
    execution.status,
    execution.metadata?.labels ?? {},
    execution.spec?.excludedPluginIds,
    execution.spec?.subagentPluginPins,
  );
  deps.timing.mark("resolve_blueprint");
  return { session, blueprint };
}

/**
 * Phase 2b: the run's values, fetched from their vaults now and grouped by
 * declarer (`shared/run-values.ts`). A fetch refused for a reason the
 * person fixes settles the turn with the server's message.
 */
export async function fetchValues(deps: ResolutionDeps): Promise<ValuesOutcome> {
  deps.enterPhase("fetch_values");
  await deps.reportProgress("Fetching values from vaults");
  let values: RunValues;
  try {
    values = await fetchTurnValues(deps.client, deps.input.executionId);
  } catch (err) {
    if (err instanceof RunValuesRefusedError) {
      return { kind: "settled", settlement: { kind: "values-refused", message: err.message } };
    }
    throw err;
  }
  deps.timing.mark("fetch_values");
  return { kind: "ready", values };
}

/**
 * Phase 2c, first half: provision the workspace (clone
 * git repos / mount local paths) so the LOCAL agent operates on the actual
 * repo, wire the git write-back coordinator, and decide the capture posture.
 *
 * Git provisioning is idempotent across multi-turn and HITL reinvocations.
 * The write-back coordinator pushes the session's tree to the session branch
 * (stigmer/<session-id>) and keeps one PR open; finalize runs at exactly two
 * seams (a reconcile turn, after it put undone files back, and terminal
 * completion), never mid-turn. Non-eligible workspaces (local paths, no
 * credentials) make it a no-op coordinator, here `null`.
 *
 * File review is opt-in (`review`: the session's `file_review`, or a
 * eval-run try). With it on, apply-then-review is the model: a git work
 * tree captures per-file from the git diff at the turn boundary; a NON-git
 * workspace captures every write via the path-scoped CAS substrate, which
 * needs artifact storage to persist blobs, and falls back to the classic
 * deny-gate without it. With it off, file edits flow and nothing is
 * captured. `gitWorkspace` selects the substrate, `captureSubstrate` says
 * whether one exists (the secret-path rule's input), `captureMode` whether
 * capture runs.
 *
 * The change-set id is the run's newest open set when this invocation
 * continues it (a recovery, a retry), else minted from the workflow-threaded
 * turn index, unique per turn (`shared/filereview/record.ts`
 * `changeSetIdForInvocation`); a "wasted" id on a turn that captures
 * nothing is harmless.
 */
export async function provisionWorkspace(
  deps: ResolutionDeps,
  args: {
    readonly session: Session;
    readonly sessionId: string;
    readonly repositories: readonly RepositoryToken[];
    /** Whether this turn's edits are offered for review ({@link fileReviewOn}). */
    readonly review: boolean;
    /** The run's file record as fetched (`RunStatus.file_changes`): which set this invocation captures into. */
    readonly fileRecord: readonly FileChangeSet[];
  },
): Promise<{ readonly workspace: ComputerWorkspace; readonly writeback: WriteBackCoordinator | null }> {
  deps.enterPhase("provision_workspace");
  await deps.reportProgress("Provisioning workspace");
  const provision = await provisionSessionWorkspace(deps.config, args.session, args.repositories, args.sessionId);
  deps.timing.mark("provision_workspace");

  const writeback = provision.provisionResults.length > 0
    ? new WriteBackCoordinator({
        writeBacks: deps.transcript,
        executionId: deps.input.executionId,
        sessionId: args.sessionId,
        repositories: args.repositories,
        provisionResults: provision.provisionResults,
        resources: args.session.spec?.resources ?? [],
        workspaceBackend: provision.workspaceBackend,
      })
    : null;

  const primaryDir = provision.workspaceDirs[0];
  const gitWorkspace = primaryDir ? await isGitWorkTree(primaryDir) : false;
  const captureSubstrate = deriveCaptureSubstrate(primaryDir, gitWorkspace, !!deps.artifactStorage);
  const captureMode = deriveCaptureMode(primaryDir, gitWorkspace, !!deps.artifactStorage, args.review);
  const changeSetId = changeSetIdForInvocation(deps.input.executionId, deps.input.turnSeq, args.fileRecord);

  return {
    workspace: {
      computer: true,
      dirs: provision.workspaceDirs,
      primaryDir,
      gitWorkspace,
      captureSubstrate,
      fileReview: args.review,
      captureMode,
      changeSetId,
      provision,
    },
    writeback,
  };
}

/**
 * Whether a turn's file edits are offered for review: the session asked
 * (`SessionSpec.file_review`, off unless set), or the run is an eval
 * run's try, whose file graders read the captured sets whatever the switch says.
 */
export function fileReviewOn(session: Session, spec: RunSpec): boolean {
  return (session.spec?.fileReview ?? false) || spec.evalCase !== undefined;
}

/**
 * Phase 2c, second half: serialize this turn against
 * every other execution sharing the primary working tree. Sessions declaring
 * the same localPath (or the shared runner root) resolve to ONE directory,
 * and an unserialized concurrent write lands inside this turn's
 * baseline→candidate window, misattributing another session's file to this
 * turn's review. Acquired before ANY tree mutation (the owed undos, gate
 * install, agent writes, capture); while another turn holds the lock this
 * surfaces a visible waiting state and heartbeats; a cancel aborts the wait
 * at once.
 *
 * Its own phase so the release handle reaches the caller the instant the
 * lock exists: nothing runs between acquisition and hand-over, so nothing
 * can throw and leave a held lock the caller's `finally` never sees.
 */
export async function acquireWorkspaceTurnLock(
  deps: ResolutionDeps,
  primaryDir: string,
): Promise<WorkspaceLockOutcome> {
  return acquireTurnLock(deps, primaryDir ? (options) => acquireWorkspaceLock(primaryDir, options) : undefined);
}

/**
 * The turn lock of a conversation without a computer: no tree to guard, but
 * the same serialization of its turns, so an invocation resumed while the
 * one it replaces still settles waits for it (and then reads its run again,
 * {@link runFinishedWhileWaiting}) instead of running the engine beside it
 * on the conversation's one saved thread. Keyed by the conversation; the
 * lock's file is the runner's own (`shared/workspace/workspace-lock.ts`),
 * never the agent's.
 */
export async function acquireConversationTurnLock(deps: ResolutionDeps, sessionId: string): Promise<WorkspaceLockOutcome> {
  return acquireTurnLock(deps, (options) => acquireDirectoryLock(`stigmer-conversation:${sessionId}`, options));
}

async function acquireTurnLock(
  deps: ResolutionDeps,
  acquire: ((options: AcquireWorkspaceLockOptions) => Promise<ReleaseWorkspaceLock>) | undefined,
): Promise<WorkspaceLockOutcome> {
  deps.enterPhase("acquire_workspace_lock");
  let release: ReleaseWorkspaceLock | undefined;
  let waited = false;
  if (acquire !== undefined) {
    try {
      release = await acquire({
        onWaiting: () => {
          waited = true;
          return deps.reportProgress("Waiting for workspace — in use by another session");
        },
        heartbeat: deps.heartbeat,
        signal: deps.signal,
        timeoutMs: deps.config.workspaceLockTimeoutMs,
      });
    } catch (lockErr) {
      if (lockErr instanceof WorkspaceLockCancelledError) {
        throw new CancelledFailure("Activity cancelled while waiting for the workspace lock");
      }
      if (lockErr instanceof WorkspaceLockTimeoutError) {
        return { kind: "settled", settlement: { kind: "workspace-lock-timeout", error: lockErr } };
      }
      throw lockErr;
    }
  }
  deps.timing.mark("acquire_workspace_lock");
  return { kind: "acquired", release, waited };
}

/**
 * A turn's lock taken, onto the frame the instant it exists, and the run
 * read again after a wait: the settlement that ends the turn instead (a
 * wait past its bound, or a run that finished meanwhile), or `undefined`
 * to go on. One step for a workspace's lock and a conversation's.
 */
export async function holdTurnLock(
  deps: ResolutionDeps,
  frame: Pick<TurnFrame, "releaseWorkspaceLock">,
  lock: WorkspaceLockOutcome,
): Promise<TurnSettlement | undefined> {
  if (lock.kind === "settled") return lock.settlement;
  frame.releaseWorkspaceLock = lock.release;
  return runFinishedWhileWaiting(deps, lock.waited);
}

/** The phases the server holds as finished: it takes no more status and no more events of such a run. */
const FINISHED_PHASES: ReadonlySet<RunPhase> = new Set([
  RunPhase.RUN_COMPLETED,
  RunPhase.RUN_FAILED,
  RunPhase.RUN_CANCELLED,
  RunPhase.RUN_TERMINATED,
]);

/**
 * Phase 2c, after the lock: a turn that waited for its workspace reads its
 * run again, and ends with the run when it finished meanwhile.
 *
 * The turn holding the workspace can be an earlier invocation of the same
 * run. A pause cancels the running activity, but the cancellation reaches
 * the runner only at its next heartbeat, so the paused invocation can
 * finish its turn, persist the run finished and only then let the resumed
 * one have the tree. The server takes nothing more of a finished run (no
 * status, no event), so an invocation that ran on would spend a model call
 * whose answer the log refuses, and leave the engine's checkpoint holding a
 * reply the session never shows. A turn that did not wait read its run
 * moments ago (phase 1), so only a wait costs the second read.
 */
export async function runFinishedWhileWaiting(
  deps: ResolutionDeps,
  waited: boolean,
): Promise<Extract<TurnSettlement, { kind: "run-finished" }> | undefined> {
  if (!waited) return undefined;
  const status = (await deps.client.getExecution(deps.input.executionId)).status;
  if (status === undefined || !FINISHED_PHASES.has(status.phase)) return undefined;
  return { kind: "run-finished", status };
}

/** The eval phase's answer: nothing to do, the prepared case, or the settlement a failed scaffold produces. */
export type EvalCaseOutcome =
  | {
      readonly kind: "ready";
      /** Absent on every run that is not a eval-run try. */
      readonly prepared:
        | {
            readonly case: PreparedEvalCase;
            /** The workspace with its capture substrate re-derived after the scaffold. */
            readonly workspace: ComputerWorkspace;
            /** The run's values with the case's `EVAL_*` variables over the agent's. */
            readonly values: RunValues;
            /** The plugin's archive at the eval's version, which the mocks answer from. */
            readonly archive: CaseArchive;
          }
        | undefined;
    }
  | { readonly kind: "settled"; readonly settlement: Extract<TurnSettlement, { kind: "eval-scaffold-failed" }> };

/**
 * Phase 2d: a eval-run try's own setup (`shared/eval-case/
 * prepare-case.ts`), after the workspace lock because the scaffold mutates
 * the tree. The scaffold may make the workspace a git repository, so the
 * capture substrate is derived again; the capture baseline is pinned after
 * every phase (`run-turn.ts`), so what the scaffold made is baseline, never
 * the try's change. The case's variables join the agent's run values, the
 * one path to the Stigmer harness's shell and the plugin's hooks.
 */
export async function prepareEvalCasePhase(
  deps: ResolutionDeps,
  args: {
    readonly spec: RunSpec;
    readonly sessionId: string;
    readonly workspace: ComputerWorkspace;
    readonly values: RunValues;
  },
): Promise<EvalCaseOutcome> {
  const context = args.spec.evalCase;
  if (context === undefined) return { kind: "ready", prepared: undefined };
  deps.enterPhase("prepare_eval_case");
  await deps.reportProgress("Preparing the eval case");
  const archive = await fetchCaseArchive(deps.client, context, deps.input.executionId);
  const outcome = await prepareEvalCase({ context, archive, sessionId: args.sessionId, primaryDir: args.workspace.primaryDir });
  deps.timing.mark("prepare_eval_case");
  if (outcome.kind === "scaffold-failed") {
    return {
      kind: "settled",
      settlement: { kind: "eval-scaffold-failed", message: formatTryStop({ kind: "scaffold-failed", detail: outcome.detail }) },
    };
  }
  const { primaryDir, fileReview } = args.workspace;
  const gitWorkspace = primaryDir ? await isGitWorkTree(primaryDir) : false;
  const hasStorage = !!deps.artifactStorage;
  return {
    kind: "ready",
    prepared: {
      case: outcome.prepared,
      workspace: {
        ...args.workspace,
        gitWorkspace,
        captureSubstrate: deriveCaptureSubstrate(primaryDir, gitWorkspace, hasStorage),
        captureMode: deriveCaptureMode(primaryDir, gitWorkspace, hasStorage, fileReview),
      },
      values: { ...args.values, agent: { ...args.values.agent, ...outcome.prepared.env } },
      archive,
    },
  };
}

/** The owner a turn without a computer names when it takes the shell out of a scope. */
export const NO_COMPUTER_SCOPE_OWNER = "A conversation without a computer";

/** `scope` with the shell out of it: a conversation without a computer runs no commands. */
export function withoutShell(scope: ToolScope): ToolScope {
  return scope.narrow(NO_COMPUTER_SCOPE_OWNER, { tools: [], disallowedTools: [SHELL_TOOL] });
}

/** The eval phase's answer for an agent without a computer: as {@link EvalCaseOutcome}, with the reference files the turn's reader serves and no workspace. */
export type EvalCaseWithoutComputerOutcome =
  | {
      readonly kind: "ready";
      readonly prepared:
        | {
            readonly case: PreparedEvalCase;
            readonly referenceFiles: ReadonlyMap<string, Uint8Array>;
            readonly values: RunValues;
            readonly archive: CaseArchive;
          }
        | undefined;
    }
  | { readonly kind: "settled"; readonly settlement: Extract<TurnSettlement, { kind: "eval-scaffold-failed" }> };

/**
 * Phase 2d for an agent without a computer (`shared/eval-case/prepare-case.ts`
 * `prepareEvalCaseWithoutDisk`): nothing is written; the reference folders
 * are served by the turn's reader, and a case with a scaffold ends as one
 * whose scaffold could not run, which the server never plans.
 */
export async function prepareEvalCaseWithoutComputerPhase(
  deps: ResolutionDeps,
  args: { readonly spec: RunSpec; readonly values: RunValues },
): Promise<EvalCaseWithoutComputerOutcome> {
  const context = args.spec.evalCase;
  if (context === undefined) return { kind: "ready", prepared: undefined };
  deps.enterPhase("prepare_eval_case");
  await deps.reportProgress("Preparing the eval case");
  const archive = await fetchCaseArchive(deps.client, context, deps.input.executionId);
  const outcome = prepareEvalCaseWithoutDisk({ context, archive });
  deps.timing.mark("prepare_eval_case");
  if (outcome.kind === "scaffold-failed") {
    return {
      kind: "settled",
      settlement: { kind: "eval-scaffold-failed", message: formatTryStop({ kind: "scaffold-failed", detail: outcome.detail }) },
    };
  }
  return {
    kind: "ready",
    prepared: {
      case: outcome.prepared,
      referenceFiles: outcome.referenceFiles ?? new Map(),
      values: { ...args.values, agent: { ...args.values.agent, ...outcome.prepared.env } },
      archive,
    },
  };
}

/**
 * Phase 4c: a eval-run try's MCP stand-ins (`shared/eval-case/
 * mock-endpoint.ts`). Each replaces the plugin's own server of the same
 * name in the turn's list, so the real one is never started; a stand-in
 * the turn's lists exclude whole is left out like any server (#2106). The
 * endpoint goes on the frame at once, so the turn's `finally` closes it
 * whatever happens next. Loaded only for a try with mocks: the MCP SDK's
 * HTTP server imports `node:http2`, which must stay out of the pre-boot
 * module graph (`src/__tests__/harness-boot-order.test.ts`).
 */
export async function startEvalMocks(
  deps: ResolutionDeps,
  args: {
    readonly spec: RunSpec;
    readonly archive: CaseArchive;
    readonly mcp: TurnMcp;
    readonly frame: TurnFrame;
  },
): Promise<TurnMcp> {
  const context = args.spec.evalCase;
  if (context === undefined || context.mocks.length === 0) return args.mcp;
  deps.enterPhase("start_eval_mocks");
  const { startMockEndpoint } = await import("../shared/eval-case/mock-endpoint.js");
  const endpoint = await startMockEndpoint({
    context,
    archive: args.archive,
    agentModel: chatAgentMockModel({ modelName: context.agentMockModel, config: deps.config, executionId: deps.input.executionId }),
  });
  if (endpoint === undefined) return args.mcp;
  args.frame.evalMocks = endpoint;
  const standIns = callableServers(endpoint.servers, args.mcp.toolScope, args.mcp.platformServerSlugs);
  const replaced = new Set(endpoint.servers.map((server) => server.slug));
  const kept = new Set(standIns.map((server) => server.slug));
  return {
    ...args.mcp,
    servers: [...args.mcp.servers.filter((server) => !replaced.has(server.slug)), ...standIns],
  };
}

/**
 * Phase 3: what the previous invocation left.
 *
 * Whether this invocation resumes is read first, from the log
 * ({@link runWroteEngineEvents}). On a reinvocation the run's
 * events are read once ({@link REINVOCATION_EVENT_TYPES}) and the asks the
 * engine resumes onto are seeded through the builder (`transcript/resume-seed.ts`),
 * before any harness runs; the status's own outputs are carried over
 * ({@link seedStatusOutputs}). Tool approvals (shell / MCP / a gated write)
 * resolve from the answers the server appended to the session's log, read
 * through the one door, `approval-answers.ts` `approvalAnswersOf`, and the
 * seed then copies each call's answer from the log onto its row
 * (`copyAnswersOntoRows`): every later reader of a row's `approval_action`
 * reads the log's answer.
 *
 * Any answer runs the agent: an
 * allowed call proceeds; a denied one is refused with the reason given, and
 * the run continues without it (the row is settled SKIPPED after the turn,
 * `approval-decisions.ts`). Until #1096 a REJECT failed the turn here with
 * its own FAILED arm; the proto (`APPROVAL_ACTION_REJECT`:
 * "does NOT fail the run"), the conformance suite and the Stigmer harness
 * said otherwise since stigmer#197, and the runtime agrees.
 *
 * File review is not here: a turn never waits on it, and the undos a person
 * made after a turn are done at every turn's start, under the lock
 * (`owed-undos.ts`). The step name is the wire's and stays.
 */
export async function reconcileReinvocation(
  deps: ResolutionDeps,
  args: {
    readonly execution: Run;
    readonly sessionId: string;
  },
): Promise<TurnReinvocation> {
  deps.enterPhase("reconcile_reinvocation");
  const runId = deps.input.executionId;
  const runWroteEvents = await runWroteEngineEvents(deps.client, args.sessionId, runId);
  if (!runWroteEvents) {
    return {
      isReinvocation: false,
      runWroteEvents,
      approvalDecisions: new Map(),
      approvalDenyMessages: new Map(),
      customToolResults: new Map(),
      approvalAsks: new Map(),
      grants: new Map(),
      answerText: undefined,
      recalledMemoriesReport: undefined,
      continuation: undefined,
      lostRunner: false,
    };
  }
  seedStatusOutputs(deps.status, args.execution);
  const events = await deps.client.listRunSessionEvents(args.sessionId, runId, REINVOCATION_EVENT_TYPES);
  const seed = resumeSeedOf(runId, events);
  deps.transcript.seed(seed.rows);
  const answers = approvalAnswersOf(runId, deps.rows, events);
  copyAnswersOntoRows(runId, deps.rows, answers);
  const customToolResults = waitingCustomAnswers(deps.rows, customToolAnswersOf(runId, events).results);
  // A continuation is an invocation whose engine already wrote to the log,
  // which every reinvocation is.
  const continuation: TurnContinuation = {};
  return {
    isReinvocation: true,
    runWroteEvents,
    approvalDecisions: answers.decisions,
    approvalDenyMessages: answers.denyMessages,
    customToolResults,
    approvalAsks: answers.asks,
    grants: answers.grants,
    answerText: seed.answerText,
    recalledMemoriesReport: seed.recalledMemoriesReport,
    continuation,
    lostRunner: answers.decisions.size === 0 && customToolResults.size === 0 && !stopIsExplained(events),
  };
}

/**
 * The host's answers to the custom calls the seed left waiting, by tool-call
 * id: the custom calls' counterpart of the decision map, read for the same
 * rows. An answer to a call the engine was already handed is no resume's.
 */
export function waitingCustomAnswers(
  rows: { readonly messages: readonly AgentMessage[] },
  results: ReadonlyMap<string, CustomToolAnswer>,
): ReadonlyMap<string, CustomToolAnswer> {
  const waiting = new Map<string, CustomToolAnswer>();
  for (const message of rows.messages) {
    for (const row of message.toolCalls) {
      if (!row.customTool || row.status !== ToolCallStatus.TOOL_CALL_WAITING_APPROVAL) continue;
      const answer = results.get(row.id);
      if (answer !== undefined) waiting.set(row.id, answer);
    }
  }
  return waiting;
}

/**
 * Phase 2c, third half: the undos still owed to earlier turns, done under
 * the lock before anything else touches the tree (`owed-undos.ts`), on every
 * turn: a message turn, a reinvocation, a reconcile turn.
 */
export async function reconcileOwedUndosPhase(
  deps: ResolutionDeps,
  args: { readonly sessionId: string; readonly workspace: ComputerWorkspace; readonly reconcileTurn: boolean },
): Promise<readonly UndoOutcome[]> {
  deps.enterPhase("reconcile_owed_undos");
  const outcomes = await reconcileOwedUndos({
    client: deps.client,
    runId: deps.input.executionId,
    sessionId: args.sessionId,
    workspace: args.workspace,
    artifactStorage: deps.artifactStorage,
    reconcileTurn: args.reconcileTurn,
    recordReconciled: deps.recordReconciled,
  });
  deps.timing.mark("reconcile_owed_undos");
  return outcomes;
}

/** A reconcile turn's settlement from what its start put back: COMPLETED, its rows naming what was undone or what failed. */
export function reconcileTurnSettlement(
  outcomes: readonly UndoOutcome[],
): Extract<TurnSettlement, { kind: "file-review-resolved" }> {
  const failures = outcomes.filter((outcome) => outcome.failure !== "");
  return {
    kind: "file-review-resolved",
    failed: failures.length > 0,
    failureDetail: failures.map((outcome) => outcome.failureDetail).join("; "),
    discardedPaths: outcomes.flatMap((outcome) => outcome.undonePaths),
  };
}

/** The transcript row a turn without the platform's own MCP servers carries (#2062). */
export const PLATFORM_TOOLS_OFF_NOTICE = platformToolsOffNotice("no credential scoped to this run could be had");

/**
 * Phases 4 to 4b: the tool surface.
 *
 * The MCP-bound env map (and ONLY it, never the agent process env) carries
 * the reserved caller-identity keys, so a server that declares them in
 * spec.env can template the platform-verified caller into its headers;
 * filterEnvToDeclaredKeys keeps every other server blind. Every server is a
 * plugin's (the turn's plugins, shared/mcp-resolver.ts), named as Claude
 * Code names it. Resolution fills a missing STIGMER_SERVER_ADDRESS per
 * server from `config`'s endpoints (shared/platform-server-address.ts). The
 * resolved list then gains three synthesized attachments, deliberately
 * AFTER resolve: an attachment is the platform's own server, never listed,
 * and its tools never ask:
 *
 *  - channel messaging: the discovery read IS the attachment
 *    decision, and every failure mode degrades to honest absence;
 *  - conversation participation: the
 *    channel-id session label IS the decision, a free local read;
 *  - memory capture: the recall snapshot's enabled bit IS the
 *    decision, server-stamped at execution create.
 *
 * Their credential story: the exchanged scoped runner token authenticates
 * the discovery reads per call and goes into the attachments. The runner's
 * own key never does (#2062): without a scoped token, a credential already
 * scoped below the runner (a cloud sandbox's session token) is used, a
 * runner holding none runs them without one, and otherwise the turn runs
 * without the platform's own servers and says so (\`PLATFORM_TOOLS_OFF_NOTICE\`).
 * The exchange is opportunistic, so a failed one never kills the run,
 * unlike the env read, where secrets are load-bearing. Where they connect
 * is `shared/synthesized-attachment.ts` `platformBridge`'s: a conversation
 * without a computer, which starts no program, reaches the Stigmer server's
 * own MCP lane when the runner was given no bridge. A conversation without a
 * computer also takes stdio from no server (`mcp-transport-guard.ts`).
 *
 * The approval default's MCP half is built last (which tools their servers
 * mark destructive, read live), with two bypasses shared with the Stigmer
 * harness (`shared/approval-policy.ts` `ActiveLeases`): the pre-armed
 * spec.auto_approve_all is the one whole-run global bypass; an interactive
 * APPROVE_ALL grants a run-lifetime lease scoped to that action's class,
 * read from the run's `stigmer.permission.grant` events (`grants`, the
 * reinvocation phase's read; none on a fresh turn). The engine loads the
 * tools itself and reads their marks from what it loaded, so the default
 * carries only the leases here and the engine completes it. The
 * agent's tool scope is resolved here too, from its two lists, so both
 * harnesses enforce one reading of them. The harness projects its SDK config
 * from `servers` after this returns, exactly once, so every mutation is
 * visible by construction.
 */
export async function resolveMcpServersAndPolicies(
  deps: ResolutionDeps,
  args: {
    readonly execution: Run;
    readonly session: Session;
    readonly sessionId: string;
    readonly blueprint: ResolvedBlueprint;
    readonly values: RunValues;
    /** The run's grants, from the reinvocation phase: the interactive leases. */
    readonly grants: ReadonlyMap<string, LeaseGrant>;
  },
): Promise<TurnMcp> {
  const { client, config } = deps;
  const { executionId } = deps.input;
  const { execution, session, sessionId, blueprint, values } = args;

  deps.enterPhase("resolve_mcp_servers");
  await deps.reportProgress("Resolving MCP servers");
  const computer = hasComputer(session);
  const transportPosture = resolveMcpTransportPosture(config.mode, computer);
  const platformValues = turnPlatformValues(blueprint, session, sessionId);
  let servers = resolveTurnServers({
    agent: blueprint.agent === undefined
      ? undefined
      : { agentId: blueprint.agent.id, subagent: null, servers: blueprint.agent.spec.mcpServers },
    plugins: blueprint.plugins,
    tools: values.tools,
    platformValues,
    transportPosture,
    platformEndpoints: config,
  }).resolvedServers;
  deps.timing.mark("resolve_mcp_servers");

  // The turn's tool scope (the agent's lists, then this turn's over them,
  // which can only narrow), and the servers it leaves standing, before
  // anything connects: a server the lists
  // exclude whole is never started or dialled, since no tool of it could be
  // called (#2106). A eval-run try's mocked servers are left out too:
  // their stand-ins take their names (`startEvalMocks`), and the real ones
  // must never start. The platform's own servers, added below, are always
  // kept.
  const toolScope = mainToolScope(blueprint, execution.spec);
  const standIns = new Set((execution.spec?.evalCase?.mocks ?? []).map((mock) => mock.segment));
  const resolved = servers;
  servers = callableServers(resolved, toolScope, new Set()).filter((server) => !standIns.has(server.slug));
  if (servers.length < resolved.length) {
    const left = resolved.filter((server) => !servers.includes(server)).map((server) => server.slug);
    console.log(`[turn-context] execution=${executionId}: not connecting ${left.join(", ")}: excluded whole by the turn's tool lists, or answered by a stand-in`);
  }

  let exchangedRunnerToken: string | undefined;
  try {
    exchangedRunnerToken =
      await client.acquireScopedRunnerToken({ agentExecutionId: executionId });
  } catch (err) {
    console.warn(
      "[turn-context] Scoped-token exchange failed for attachment/discovery " +
      `reads; the platform's own MCP servers use a credential scoped below the runner, or are off for this turn: ${err instanceof Error ? err.message : err}`,
    );
  }
  // The platform's own servers run on the agent's side of the turn, so they
  // never carry the runner's own key (#2062): a credential scoped to this
  // run when there is one; else an ambient credential already scoped below
  // the runner, a cloud sandbox's session token, until the cloud mints run
  // credentials (#2080); a runner holding no credential (a trusted-local
  // server) gives them none, as before; and a runner whose own key could
  // not be exchanged runs the turn without them, and says so.
  const attachmentCredential =
    exchangedRunnerToken ??
    scopedRunnerCredential(config.stigmerRunnerTokenRef?.current ?? config.stigmerTokenRef.current) ??
    (config.stigmerTokenRef.current ? undefined : null);
  if (attachmentCredential === undefined) {
    console.warn(`[turn-context] execution=${executionId}: no credential scoped to this run; the platform's own MCP servers are off for this turn`);
    deps.transcript.apply({ kind: "system_note", text: PLATFORM_TOOLS_OFF_NOTICE });
  }
  // A conversation without a computer starts no `stigmer mcp-server`
  // child: on a runner given no bridge, its attachments reach the Stigmer
  // server's own MCP lane (`synthesized-attachment.ts` `platformBridge`).
  const attachmentEndpoints = {
    ...platformBridge(config, computer),
    credential: attachmentCredential ?? null,
    backendEndpoint: config.stigmerBackendEndpoint,
  };
  const attachmentsOn = attachmentCredential !== undefined;

  // Phase 4a2: the channel messaging attachment.
  const channelMessaging = await discoverChannelMessaging(client, exchangedRunnerToken);
  if (attachmentsOn && channelMessaging.length > 0) {
    const attachment = synthesizeChannelAttachment(channelMessaging, attachmentEndpoints);
    if (attachment) {
      servers = injectSynthesizedAttachment(servers, attachment, "channel messaging");
    }
  }

  // Phase 4a4: the conversation participation attachment. HTTP-only:
  // synthesize answers undefined with no bridge endpoint by design.
  const conversationAttachment = attachmentsOn
    ? synthesizeConversationAttachment(readChannelConversationId(session.metadata?.labels), attachmentEndpoints)
    : undefined;
  if (conversationAttachment) {
    servers = injectSynthesizedAttachment(servers, conversationAttachment, "conversation participation");
  }

  // Phase 4a5: the memory capture attachment. The capture context is
  // attribution the server verifies or trusts per edition; the subject is
  // never threaded, it derives from the credential.
  const memoryAttachment = attachmentsOn && synthesizeMemoryAttachment(
    execution.status?.recalledMemories,
    {
      org: session.metadata?.org ?? "",
      // Provenance, not scope: empty for the built-in assistant, and the
      // carrier omits an empty field (memory-attachment.ts).
      agentId: blueprint.agent?.id ?? "",
      sessionId,
      agentExecutionId: executionId,
    },
    attachmentEndpoints,
  );
  if (memoryAttachment) {
    servers = injectSynthesizedAttachment(servers, memoryAttachment, "memory capture");
  }

  // Phase 4b: the approval default's MCP half: the leases alone, which the
  // engine completes from the tools it loads.
  const leases = deriveActiveLeases(args.grants.values(), execution.spec?.autoApproveAll ?? false);
  const mcpDefault = buildMcpApprovalDefault(NOTHING_LISTED, leases);

  // The platform's own servers, read from the homes the attachments carry
  // once every one is injected: one truth for hiding them from hooks,
  // keeping them outside the tool lists and marking their tools.
  const platformServerSlugs = platformServerSlugsOf(servers);

  return { servers, channelMessaging, leases, mcpDefault, platformServerSlugs, toolScope };
}

/** The caller-identity keys every plugin server of the turn may template (the main agent's and each subagent's). */
function turnPlatformValues(blueprint: ResolvedBlueprint, session: Session, sessionId: string): ReturnType<typeof callerIdentityValues> {
  return callerIdentityValues(
    resolveCallerIdentity(blueprint.sessionSpec.metadata, session.status?.audit?.specAudit?.createdBy),
    sessionId,
  );
}

/**
 * The servers a turn connects: every one whose tools the scope can reach at
 * all (`ToolScope.allowsMcpFamily`), and the platform's own. A server
 * excluded tool by tool still connects, since its other tools may remain.
 */
export function callableServers(
  servers: readonly ResolvedMcpServer[],
  toolScope: ToolScope,
  platformServerSlugs: ReadonlySet<string>,
): readonly ResolvedMcpServer[] {
  return servers.filter((server) => platformServerSlugs.has(server.slug) || toolScope.allowsMcpFamily(server.slug));
}

/**
 * The main agent's tool scope for one turn: the agent's two lists, then the
 * turn's own (`RunSpec.tools`, `RunSpec.disallowed_tools`) as one more layer,
 * so a turn narrows its agent's tools (or the built-in assistant's, which has
 * no lists) and never widens them (`shared/tool-lists.ts`). Unrestricted
 * when neither carries a list.
 */
export function mainToolScope(blueprint: ResolvedBlueprint, spec: RunSpec | undefined): ToolScope {
  const agentSpec = blueprint.agent?.spec;
  return ToolScope.ofMain([
    ...(agentSpec ? [{ owner: "The agent", lists: { tools: agentSpec.tools, disallowedTools: agentSpec.disallowedTools } }] : []),
    { owner: "The turn", lists: { tools: spec?.tools ?? [], disallowedTools: spec?.disallowedTools ?? [] } },
  ]);
}

/**
 * Phase 5 (between the tool surface and the Files): mount the skills
 * under the session's platform dir, reachable from the workspace through its
 * `.stigmer` link, and return what a prompt renders, per owner
 * (`shared/skill-resolver.ts`).
 * Reads the control plane, which is why it is the runtime's and not a
 * harness's; each harness places the returned metadata in its own prompt
 * shapes — the root's in its system prompt, a sub-agent's in that
 * sub-agent's, client-free.
 *
 * Each plugin of the turn is mounted once (shared/plugin-mount.ts, its
 * verified archive), and its skills are rendered from the mounted tree as
 * `<plugin>:<skill>`, never copied: the root gets every plugin's skills,
 * and a plugin's agent (`<plugin>:<agent>`) the ones its `skills:` names. A
 * plugin that cannot be mounted contributes no skills, warned, as a failed
 * skill does.
 *
 * The root's refs are the blueprint's merged set (agent plus session). A
 * ref that fails resolves to nothing, warned and never thrown, as the
 * root's always did. A plugin subagent's skills are mapped only for a
 * harness whose `capabilities.subAgents` is true: the blueprint's plugin
 * subagents are that harness's to compile, so their skills are its to
 * render. A saved subagent's skills are its own context's
 * ({@link resolveSubagents}). One progress label for the whole phase, as
 * before.
 *
 * A scope that denies `Skill` hides skills (`ToolScope.hidesSkills`): the
 * root's when the main scope denies it, a plugin subagent's when its own
 * lists narrowed from the main scope do. A hidden owner's skills are
 * neither fetched nor mounted, so no prompt lists them; the harness's
 * confined read refuses the skill files an earlier turn mounted.
 *
 * The `.stigmer` link this and the File mount create is removed in
 * the runtime's finally, after the harness's own teardown. Until #1096 the
 * Stigmer orchestrator fetched and mounted sub-agent skills itself
 * (`subagent-transformer.ts` with a client); this phase is where that read
 * lives now.
 *
 * Beside the skills it returns `loaded`: the root's mounted skills by id at
 * their version hash, for the run's record of what it loaded
 * (`loaded-versions.ts`). A plugin's skills are not listed; the plugin's
 * digest names them.
 */
export async function mountSkills(
  deps: ResolutionDeps,
  args: {
    readonly blueprint: ResolvedBlueprint;
    readonly sessionId: string;
    readonly primaryDir: string;
    readonly subAgents: boolean;
    /** The main scope ({@link mainToolScope}), which decides whether skills are hidden. */
    readonly toolScope: ToolScope;
  },
): Promise<{
  readonly skills: TurnSkills;
  readonly loaded: readonly ApiResourceReference[];
  readonly mounts: PlatformMounts;
  readonly sources: readonly ArchiveSource[];
}> {
  deps.enterPhase("resolve_skills");
  await deps.reportProgress("Resolving skills");
  const mount = hasComputer(args.blueprint.session);
  const options = { sessionId: args.sessionId, primaryWorkspaceDir: args.primaryDir, mount };
  const { toolScope } = args;
  if (toolScope.hidesSkills) {
    console.log(`[resolveSkills] execution=${deps.input.executionId}: the tool lists deny Skill; no skills this turn`);
  }
  const resolved = toolScope.hidesSkills ? [] : await resolveSkills(deps.client, args.blueprint.mergedSkillRefs, options);
  const root = resolved.map((skill) => skill.metadata);
  const sources: ArchiveSource[] = resolved.map((skill) => skill.source);
  const pluginDigests: string[] = [];
  const bySubAgent = new Map<string, readonly SkillMetadata[]>();
  for (const plugin of args.blueprint.plugins) {
    // The same rule for a plugin's skills: the root lists them unless the
    // main scope hides skills, and a plugin agent its own unless its lists,
    // narrowed from the main scope, do.
    const pluginName = plugin.metadata?.name ?? "";
    const agents = args.subAgents
      ? (plugin.status?.agents ?? []).filter(
          (agent) =>
            agent.skills.length > 0 &&
            !pluginSubagentScope(toolScope, { name: pluginAgentName(pluginName, agent.name), tools: agent.tools, disallowedTools: agent.disallowedTools }).hidesSkills,
        )
      : [];
    if (toolScope.hidesSkills && agents.length === 0) continue;
    const { skills, digest, source } = await mountPluginSkills(deps, plugin, args.sessionId, args.primaryDir, mount);
    if (digest !== undefined) pluginDigests.push(digest);
    if (source !== undefined) sources.push(source);
    if (!toolScope.hidesSkills) root.push(...skills.values());
    for (const agent of agents) {
      const own = agent.skills.flatMap((name) => skills.get(name) ?? []);
      if (own.length > 0) bySubAgent.set(pluginAgentName(pluginName, agent.name), own);
    }
  }
  deps.timing.mark("resolve_skills");
  return {
    skills: { root, bySubAgent },
    loaded: resolved.map((skill) => skill.loaded),
    mounts: mountsOf(resolved, pluginDigests),
    sources,
  };
}

/** What a phase mounted on disk, by the names the platform hold keeps: nothing for skills resolved without a computer. */
function mountsOf(skills: readonly ResolvedSkill[], pluginDigests: readonly string[]): PlatformMounts {
  const mounted = skills.filter((skill) => skill.mounted !== undefined);
  return {
    skills: mounted.map((skill) => skill.metadata.name),
    plugins: pluginDigests,
    archives: [...mounted.flatMap((skill) => (skill.mounted?.archive === undefined ? [] : [skill.mounted.archive])), ...pluginDigests],
    trees: [...mounted.map((skill) => skill.mounted!.treeKey), ...pluginDigests.map(pluginTreeKey)],
  };
}

/**
 * A plugin's skills by their name in the plugin, as a prompt renders them:
 * `<plugin>:<skill>`, with the path of the skill's SKILL.md inside the
 * plugin's tree, reached from the workspace through `.stigmer`, and the
 * plugin as a source of the turn's reader (`shared/archive-reader.ts`).
 * With a computer (`mount`) the tree is mounted on disk; a plugin that
 * cannot be mounted contributes none, warned. Without one nothing is
 * written, and the reader serves the same paths from the store.
 */
async function mountPluginSkills(
  deps: ResolutionDeps,
  plugin: Plugin,
  sessionId: string,
  primaryDir: string,
  mount: boolean,
): Promise<{ readonly skills: ReadonlyMap<string, SkillMetadata>; readonly digest: string | undefined; readonly source: ArchiveSource | undefined }> {
  const skills = plugin.status?.skills ?? [];
  if (skills.length === 0) return { skills: new Map(), digest: undefined, source: undefined };
  const pluginName = plugin.metadata?.name ?? "";
  const digest = plugin.status?.digest ?? "";
  if (digest === "") {
    // A head whose version failed to archive names no digest: nothing to
    // mount or read, as the mount itself refuses such a plugin.
    console.warn(`[turn-context] the skills of plugin '${pluginName}' are missing this turn: it records no installed archive`);
    return { skills: new Map(), digest: undefined, source: undefined };
  }
  if (mount) {
    try {
      const platformDir = getPlatformDir(sessionId);
      await ensureStigmerSymlink(primaryDir, platformDir);
      await mountPlugin(deps.client, plugin, platformDir, sessionId);
    } catch (err) {
      console.warn(
        `[turn-context] the skills of plugin '${pluginName}' are missing this turn: its archive could not be mounted: ${errorText(err)}`,
      );
      return { skills: new Map(), digest: undefined, source: undefined };
    }
  }
  return {
    source: pluginSourceOf(plugin),
    skills: new Map(
      skills.map((skill): [string, SkillMetadata] => [
        skill.name,
        {
          name: `${pluginName}:${skill.name}`,
          description: skill.description || `Skill: ${skill.name}`,
          path: join(STIGMER_LOCAL_STATE_DIR, PLUGINS_SUBDIR, digest, skill.path, "SKILL.md"),
        },
      ]),
    ),
    digest: mount ? digest : undefined,
  };
}

/** A plugin as a source of the turn's reader, at its installed digest. */
function pluginSourceOf(plugin: Plugin): ArchiveSource {
  const digest = plugin.status?.digest ?? "";
  return { kind: "plugin", dir: `${PLUGINS_SUBDIR}/${digest}`, id: plugin.metadata?.id ?? "", digest };
}

/** No hooks: the record of a turn whose plugins carry none and whose agent writes none. */
const NO_HOOKS: TurnHooks = { sources: [], serverNames: new Map() };

/** The digests of plugins the hook sources mounted: the names of their trees under `plugins/`. */
function pluginDigests(plugins: readonly Plugin[]): string[] {
  return plugins.map((plugin) => plugin.status?.digest ?? "");
}

/** What mounting `plugins` for their hooks put on disk: their trees and cached archives. */
function pluginMounts(plugins: readonly Plugin[]): PlatformMounts {
  const digests = pluginDigests(plugins);
  return { skills: [], plugins: digests, archives: digests, trees: digests.map(pluginTreeKey) };
}

/** The plugins among `plugins` that carry hooks. */
function pluginsWithHooks(plugins: readonly Plugin[]): Plugin[] {
  return plugins.filter((plugin) => (plugin.status?.hooks?.groups.length ?? 0) > 0);
}

/**
 * Phase 2b: refuse a turn this runner cannot serve as its agent is
 * written, right after the blueprint and before anything else is fetched
 * or provisioned. Run without what it names, the agent would silently lose
 * a policy or a tool; the refusal names each cause and what to do, one
 * sentence each.
 *
 *  - A hook (the turn's plugins', the agent's own, a subagent's or its
 *    plugins') when the harness does not run hooks. Both built harnesses
 *    run them, so this cause stays for the next harness that does not.
 *  - For a conversation without a computer: any hook, since a hook runs a
 *    program, and any subagent that has a computer. The server refuses
 *    both at the agent's save and at each turn's create, in the same words
 *    (stigmer-server `domain/run/computer.ts`); this is the runner's own
 *    wall, because the runner is what would start the program, and a
 *    plugin can gain a hook after the turn was created.
 */
export function refuseUnservableTurn(
  blueprint: ResolvedBlueprint,
  capabilities: Pick<HarnessCapabilities, "runsHooks">,
  computer: boolean,
): Extract<TurnSettlement, { kind: "turn-refused" }> | undefined {
  if (!computer) {
    const causes = withoutComputerCauses(blueprint);
    return causes.length === 0 ? undefined : { kind: "turn-refused", message: causes.join(" ") };
  }
  const described = [
    ...pluginsWithHooks(blueprint.plugins).map((plugin) => `the plugin '${plugin.metadata?.name ?? ""}'`),
    ...(blueprint.agent?.spec?.hooks ?? []).map(() => "the agent's own hooks block"),
    ...blueprint.subagents.flatMap((subagent) => [
      ...pluginsWithHooks(subagent.plugins).map((plugin) => `the plugin '${plugin.metadata?.name ?? ""}' of the subagent '${subagent.name}'`),
      ...subagent.spec.hooks.map(() => `the subagent '${subagent.name}''s own hooks block`),
    ]),
  ];
  if (described.length === 0 || capabilities.runsHooks) return undefined;
  return {
    kind: "turn-refused",
    message:
      `This conversation has hooks (${described.join(", ")}), and this harness does not run hooks yet. ` +
      "Run it on the Stigmer harness, or remove the hooks.",
  };
}

/** The remedy every refusal of a conversation without a computer ends with. */
const GIVE_IT_A_COMPUTER = "or give the agent a computer";

/**
 * What a conversation without a computer cannot have, one sentence a
 * cause, in the server's words (stigmer-server `domain/run/computer.ts`).
 */
function withoutComputerCauses(blueprint: ResolvedBlueprint): string[] {
  const prefix = "This conversation's agent has no computer";
  const pluginRunsHooks = (plugin: Plugin, of: string): string =>
    `${prefix}, so this conversation can't use plugin '${plugin.metadata?.name ?? ""}'${of}, which runs hooks; ` +
    `remove the plugin from the agent or the conversation, ${GIVE_IT_A_COMPUTER}.`;
  const causes = [
    ...pluginsWithHooks(blueprint.plugins).map((plugin) => pluginRunsHooks(plugin, "")),
    ...(blueprint.agent !== undefined && hasOwnHooks(blueprint.agent.spec)
      ? [`${prefix}, so it can't run its own hooks; remove its hooks, ${GIVE_IT_A_COMPUTER}.`]
      : []),
  ];
  for (const subagent of blueprint.subagents) {
    if (agentHasComputer(subagent.spec)) {
      causes.push(
        `${prefix}, so it can't list subagent '${subagent.name}', which has one; remove it from subagents, ` +
          `save '${subagent.name}' without a computer and list that version, ${GIVE_IT_A_COMPUTER}.`,
      );
      continue;
    }
    causes.push(...pluginsWithHooks(subagent.plugins).map((plugin) => pluginRunsHooks(plugin, ` of subagent '${subagent.name}'`)));
    if (hasOwnHooks(subagent.spec)) {
      causes.push(`${prefix}, so it can't run the hooks of subagent '${subagent.name}'; remove them, ${GIVE_IT_A_COMPUTER}.`);
    }
  }
  return causes;
}

/**
 * Phase 5a: resolve the turn's hooks for a harness that runs them.
 *
 * The sources, in order: each of the turn's plugins that records hooks (its
 * agent's plugins, then the conversation's, as the blueprint merged them),
 * mounted from its verified archive (`shared/plugin-mount.ts`), then the
 * agent's own block, taken as written. A chat with the built-in assistant
 * gets its plugins' hooks too. Each source keeps the format it is written
 * in, Claude Code's or Cursor's; both run on every engine that runs hooks.
 * Every server is named to a hook as Claude Code names it: a plugin's as
 * `plugin:<plugin>:<server>`, so a plugin's matchers find its tools, and
 * one the agent writes itself by its own name, with `source: "agent"`.
 *
 * A plugin whose archive cannot be fetched or verified refuses the turn
 * (`turn-refused`), naming it: a hook that does not run as written is a
 * policy that vanished, so this is deliberately stricter than a skill, whose
 * failed download degrades.
 */
export async function resolveHooks(
  deps: ResolutionDeps,
  args: {
    readonly blueprint: ResolvedBlueprint;
    readonly sessionId: string;
    readonly servers: readonly ResolvedMcpServer[];
  },
): Promise<
  | { readonly kind: "ready"; readonly hooks: TurnHooks; readonly mounts: PlatformMounts; readonly sources: readonly ArchiveSource[] }
  | { readonly kind: "settled"; readonly settlement: TurnSettlement }
> {
  const plugins = pluginsWithHooks(args.blueprint.plugins);
  const inline = args.blueprint.agent?.spec?.hooks ?? [];
  if (plugins.length === 0 && inline.length === 0) return { kind: "ready", hooks: NO_HOOKS, mounts: NO_MOUNTS, sources: [] };
  deps.enterPhase("resolve_hooks");
  await deps.reportProgress("Resolving hooks");

  const resolved = await hookSources(deps, plugins, inline, args.sessionId);
  if (resolved.kind === "settled") return resolved;

  deps.timing.mark("resolve_hooks");
  return {
    kind: "ready",
    hooks: { sources: resolved.sources, serverNames: hookServerNamesOf(args.servers) },
    mounts: pluginMounts(plugins),
    // Every plugin here mounted, so each records its digest.
    sources: plugins.map(pluginSourceOf),
  };
}

/**
 * The hook sources of one agent: each plugin that records hooks, mounted
 * from its verified archive, then its own inline block, taken as written.
 * A plugin that cannot be mounted for a reason its owner fixes settles the
 * turn naming it (`turn-refused`); a transient fault is thrown.
 */
async function hookSources(
  deps: ResolutionDeps,
  plugins: readonly Plugin[],
  inline: readonly HookSource[],
  sessionId: string,
): Promise<
  | { readonly kind: "ready"; readonly sources: TurnHookSource[] }
  | { readonly kind: "settled"; readonly settlement: TurnSettlement }
> {
  const platformDir = getPlatformDir(sessionId);
  const sources: TurnHookSource[] = [];
  for (const plugin of plugins) {
    const hooks = plugin.status!.hooks!;
    try {
      sources.push({ plugin: await mountPlugin(deps.client, plugin, platformDir, sessionId), format: formatOf(hooks.format), groups: hooks.groups });
    } catch (err) {
      if (!ownersToFix(err)) throw err;
      return {
        kind: "settled",
        settlement: { kind: "turn-refused", message: `The hooks of plugin '${plugin.metadata?.name ?? ""}' could not be prepared: ${errorText(err)}` },
      };
    }
  }
  for (const source of inline) {
    if (source.source.case !== "inline") continue;
    sources.push({ plugin: null, format: formatOf(source.source.value.format), groups: source.source.value.groups });
  }
  return { kind: "ready", sources };
}

/** Refuses a subagent's server that takes the name of a server already named, from another home. */
function refuseSharedServerNames(
  mainServers: readonly ResolvedMcpServer[],
  servers: readonly ResolvedMcpServer[],
): void {
  for (const server of servers) {
    const main = mainServers.find((candidate) => candidate.slug === server.slug);
    if (main !== undefined && !sameServerHome(main.home, server.home)) {
      throw new DuplicateServerNameError(
        server.slug,
        describeServerHome(main.home, main.slug),
        describeServerHome(server.home, server.slug),
      );
    }
  }
}

/**
 * Phase 5c: each saved agent the turn's agent lists, as an agent of its
 * own ({@link TurnSubagent}), for a harness whose `capabilities.subAgents`
 * is true. The phases the main agent's context came from, run again over
 * the subagent's own definition, with shared caches: a plugin mounts once
 * by digest (`shared/plugin-mount.ts`), a skill once by version hash, and
 * a server the main agent also has resolves to the same slug, which the
 * engine connects once.
 *
 *  - Its servers: the ones it writes itself, then its plugins'
 *    (`shared/mcp-resolver.ts`), with the run's tool values and the caller
 *    identity the main agent's get. None of the
 *    platform's own servers: a subagent reports to the main agent, which
 *    alone speaks to the person or the channel.
 *  - Its skills: its own refs and its plugins', unless its scope hides them.
 *  - Its hooks: its plugins', then its own block; the engine runs the
 *    conversation's hooks first on its calls.
 *  - Its model ({@link subagentModel}) and its values, by its name.
 *
 * A plugin of a subagent whose hooks cannot be prepared settles the turn
 * naming it, as the main agent's do. A subagent's server that would take
 * the name of a server the main agent or an earlier subagent has, from
 * another plugin or agent, refuses the turn
 * (`DuplicateServerNameError`): the engine connects one server per name,
 * so one would run with the other's values. Run planning refuses two
 * plugins of one name first; this is the backstop for a plugin that
 * appeared or changed since.
 *
 * Ready, it also returns `loadedSkills`: every subagent's own mounted
 * skills by id at their version hash, in subagent order, for the run's
 * record of what it loaded (`loaded-versions.ts`).
 */
export async function resolveSubagents(
  deps: ResolutionDeps,
  args: {
    readonly execution: Run;
    readonly session: Session;
    readonly sessionId: string;
    readonly blueprint: ResolvedBlueprint;
    readonly values: RunValues;
    readonly primaryDir: string;
    readonly capabilities: Pick<HarnessCapabilities, "harness" | "subAgents">;
    /** The main agent's resolved servers: a subagent's server of the same name must be the same plugin's. */
    readonly mainServers: readonly ResolvedMcpServer[];
  },
): Promise<
  | {
      readonly kind: "ready";
      readonly subagents: readonly TurnSubagent[];
      readonly loadedSkills: readonly ApiResourceReference[];
      readonly mounts: PlatformMounts;
      readonly sources: readonly ArchiveSource[];
    }
  | { readonly kind: "settled"; readonly settlement: TurnSettlement }
> {
  const { blueprint, values, sessionId } = args;
  if (blueprint.subagents.length === 0 || !args.capabilities.subAgents) {
    return { kind: "ready", subagents: [], loadedSkills: [], mounts: NO_MOUNTS, sources: [] };
  }
  deps.enterPhase("resolve_subagents");
  await deps.reportProgress("Resolving subagents");
  const mount = hasComputer(args.session);
  const transportPosture = resolveMcpTransportPosture(deps.config.mode, mount);
  const platformValues = turnPlatformValues(blueprint, args.session, sessionId);
  const options = { sessionId, primaryWorkspaceDir: args.primaryDir, mount };
  const subagents: TurnSubagent[] = [];
  const loadedSkills: ApiResourceReference[] = [];
  const resolvedSkills: ResolvedSkill[] = [];
  const mountedPlugins: string[] = [];
  const sources: ArchiveSource[] = [];
  const hookMounts: PlatformMounts[] = [];
  // Every server named so far: the main agent's, then each subagent's.
  const named: ResolvedMcpServer[] = [...args.mainServers];
  for (const subagent of blueprint.subagents) {
    const { spec } = subagent;
    const toolScope = savedSubagentScope(subagent.name, spec, args.execution.spec);
    const servers = resolveTurnServers({
      agent: { agentId: subagent.agentId, subagent: subagent.name, servers: spec.mcpServers },
      plugins: subagent.plugins,
      tools: values.tools,
      platformValues,
      transportPosture,
      platformEndpoints: deps.config,
    }).resolvedServers;
    refuseSharedServerNames(named, servers);
    named.push(...servers);
    const skills: SkillMetadata[] = [];
    if (!toolScope.hidesSkills) {
      const own = await resolveSkills(deps.client, spec.skillRefs, options);
      skills.push(...own.map((skill) => skill.metadata));
      loadedSkills.push(...own.map((skill) => skill.loaded));
      resolvedSkills.push(...own);
      sources.push(...own.map((skill) => skill.source));
      for (const plugin of subagent.plugins) {
        const mounted = await mountPluginSkills(deps, plugin, sessionId, args.primaryDir, mount);
        skills.push(...mounted.skills.values());
        if (mounted.digest !== undefined) mountedPlugins.push(mounted.digest);
        if (mounted.source !== undefined) sources.push(mounted.source);
      }
    }
    const hookPlugins = pluginsWithHooks(subagent.plugins);
    const hooks = await hookSources(deps, hookPlugins, spec.hooks, sessionId);
    if (hooks.kind === "settled") return hooks;
    hookMounts.push(pluginMounts(hookPlugins));
    sources.push(...hookPlugins.map(pluginSourceOf));
    subagents.push({
      name: subagent.name,
      description: spec.description,
      instructions: spec.instructions,
      model: await subagentModel(spec.runConfig?.modelName ?? "", args.capabilities.harness, spec.harness),
      toolScope,
      servers,
      skills,
      hooks: hooks.sources,
      values: values.subagents.get(subagent.name) ?? {},
      bringsOwn: {
        plugins: spec.plugins.length > 0,
        hooks: spec.hooks.length > 0,
        lists: spec.tools.length > 0 || spec.disallowedTools.length > 0,
        mcpServers: spec.mcpServers.length > 0,
      },
    });
  }
  deps.timing.mark("resolve_subagents");
  return { kind: "ready", subagents, loadedSkills, mounts: mergeMounts([mountsOf(resolvedSkills, mountedPlugins), ...hookMounts]), sources };
}

/** A recorded hook format as the evaluator names it; an unset format is Claude Code's, as apply fills it. */
function formatOf(format: HookFormat): HookFormatName {
  return format === HookFormat.CURSOR ? "cursor" : "claude-code";
}

/**
 * Whether a failure reading or mounting a hook's plugin is the agent owner's
 * to fix (the plugin is gone, not theirs to read, or its archive does not
 * verify), and so refuses the turn with a sentence naming it. A transient
 * fault (the server unreachable, a download that failed in transit) is the
 * infrastructure's: it is thrown and settles as any other failure there.
 */
function ownersToFix(err: unknown): boolean {
  if (err instanceof PluginMountError) return err.cause === undefined || isTerminalError(err.cause);
  return isTerminalError(err);
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * The outputs folder (`shared/outputs.ts`): made, with the workspace link
 * that reaches it, on every turn, after the workspace is final (an eval
 * case's included) and before skills, so `.stigmer/outputs/` is where the
 * prompt says it is whatever else the turn mounts.
 */
export async function prepareOutputsPhase(
  deps: ResolutionDeps,
  args: { readonly sessionId: string; readonly primaryDir: string },
): Promise<void> {
  deps.enterPhase("prepare_outputs");
  await prepareOutputsFolder(args.sessionId, args.primaryDir);
  deps.timing.mark("prepare_outputs");
}

/**
 * The platform folder held to this turn's skills and plugins
 * (`shared/platform-hold.ts`), once every phase that mounts them has run:
 * the link reaches the folder on every turn, so nothing an earlier turn
 * mounted stays in reach after the agent stopped listing it.
 */
export async function holdPlatformToTurnPhase(
  deps: ResolutionDeps,
  sessionId: string,
  mounts: readonly PlatformMounts[],
): Promise<void> {
  deps.enterPhase("hold_platform_mounts");
  await holdPlatformMounts(sessionId, getPlatformDir(sessionId), mergeMounts(mounts));
  deps.timing.mark("hold_platform_mounts");
}

/**
 * The turn's reader of its skill and plugin files (`shared/archive-reader.ts`):
 * the root's, its hooks' plugins' and each saved subagent's, the union the
 * platform hold keeps, each at the version the turn resolved, for a turn of
 * the run's organization. Undefined on a turn with none.
 */
export function turnArchivesOf(
  deps: ResolutionDeps,
  execution: Run,
  sources: readonly (readonly ArchiveSource[])[],
): TurnArchives | undefined {
  const all = sources.flat();
  return all.length === 0 ? undefined : newTurnArchives(deps.client, execution.metadata?.org ?? "", all);
}

/**
 * Phase 5b: mount the conversation's Files under the session's
 * `uploads/` (`shared/file-mount.ts`), fail-hard: a File is an explicit
 * input. The door is asked only when the session holds a File or the
 * message carries one; with neither, the mount still empties `uploads/`
 * of a File the conversation dropped. The Files are split into this
 * message's (`status.message_files`, in its order) and the rest.
 *
 * Each image this message carried is offered to the vision budget, read
 * from where the mount placed it (`shared/attachment-vision.ts` owns all
 * policy); a document is listed, never shown. The budget carries the vision
 * capability of the model the turn will run on, whether its provider refuses
 * a long image, and the types it reads. That is the model the turn's settings
 * name (`status.run_config`, which the control plane resolved once at
 * create), or the engine's own registry default when they name none —
 * the model the Stigmer and Claude engines build in that case, so the budget
 * asks about the model that will actually see the image. The registry is
 * asked only when the message carries an image. The vision
 * profile and the engine are the harness's (each engine accepts different
 * image shapes), so they arrive as arguments.
 */
export async function mountTurnFiles(
  deps: ResolutionDeps,
  args: {
    readonly execution: Run;
    readonly session: Session;
    readonly sessionId: string;
    readonly primaryDir: string;
    readonly capabilities: Pick<HarnessCapabilities, "harness" | "visionProfile">;
  },
): Promise<TurnFiles> {
  deps.enterPhase("mount_files");
  const blocks = args.execution.status?.messageFiles ?? [];
  const holdsFiles = blocks.length > 0 || (args.session.spec?.resources ?? []).some((resource) => resource.resource.case === "file");
  const entries = holdsFiles ? await fetchRunFileMounts(deps.client, deps.input.executionId) : [];
  const mounted = await mountFiles(entries, { sessionId: args.sessionId, primaryWorkspaceDir: args.primaryDir });
  const { message, conversation } = splitMessageFiles(blocks, mounted);
  const viewed = await viewMessageImages(deps.input.executionId, args, message, (image, budget) =>
    offerMountedImage(image, args.sessionId, budget),
  );
  deps.timing.mark("mount_files");
  return { conversation, references: [], ...viewed };
}

/**
 * Phase 5b for a conversation without a computer: nothing is written. The
 * turn's reader (`shared/inputs-reader.ts`) is built over what the server
 * answers (the conversation's Files and its earlier outputs) and an eval
 * try's reference files, and the Files are listed and split exactly as the
 * mount lists them, at the same `.stigmer/uploads/` paths, so the prompts
 * read the same. The door is asked on every turn: a conversation without
 * a Files may still hold what its agent saved before.
 */
export async function readTurnFiles(
  deps: ResolutionDeps,
  args: {
    readonly execution: Run;
    readonly sessionId: string;
    readonly capabilities: Pick<HarnessCapabilities, "harness" | "visionProfile">;
    readonly referenceFiles: ReadonlyMap<string, Uint8Array> | undefined;
  },
): Promise<{ readonly files: TurnFiles; readonly inputs: TurnInputs }> {
  deps.enterPhase("mount_files");
  const refetch = (): Promise<RunFileSets> => fetchRunFileSets(deps.client, deps.input.executionId);
  const sets = await refetch();
  const inputs = newTurnInputs({
    org: args.execution.metadata?.org ?? "",
    sets,
    ...(args.referenceFiles !== undefined && { references: args.referenceFiles }),
    refetch,
  });
  const { message, conversation } = splitMessageFiles(args.execution.status?.messageFiles ?? [], listedFiles(sets.entries));
  const viewed = await viewMessageImages(deps.input.executionId, args, message, (image, budget) => offerStoredImage(image, inputs, budget));
  deps.timing.mark("mount_files");
  return { files: { conversation, references: [], ...viewed }, inputs };
}

/** The run's Files and its conversation's earlier outputs, asked under the run's scoped credential, as the mount asks. */
async function fetchRunFileSets(client: StigmerClient, executionId: string): Promise<RunFileSets> {
  const scopedToken = await client.acquireScopedRunnerToken({ agentExecutionId: executionId });
  return client.mountRunFileSets(executionId, scopedToken);
}

/** The conversation's Files as the mount would list them, at their `.stigmer/uploads/` paths, none of them on a disk. */
function listedFiles(entries: readonly FileMount[]): MountedFile[] {
  return entries.map((entry) => {
    const mountPath = posix.normalize(entry.mountPath);
    return {
      fileId: entry.fileId,
      mountPath,
      filename: entry.filename || posix.basename(mountPath),
      mimeType: entry.mimeType,
      sizeBytes: Number(entry.sizeBytes),
      relativePath: posix.join(STIGMER_LOCAL_STATE_DIR, UPLOADS_SUBDIR, mountPath),
    };
  });
}

/** A message's files as a turn shows them: the files, and its images seen inline or degraded to their path. */
export type MessageFilesView = Pick<TurnFiles, "message" | "visionImages" | "visionNotViewable" | "visionTypes">;

/**
 * The files of a message a person sent while the turn worked
 * (`turn-input.ts`), as the turn's own message's are shown: the
 * conversation's Files mounted again, now holding the message's (the
 * server made them the conversation's own as it admitted the message),
 * each of its blocks named among them, and its images offered to a vision
 * budget of their own, by the same rules (`mountTurnFiles`).
 */
export async function mountMessageFiles(
  client: StigmerClient,
  turn: Pick<TurnInput, "executionId" | "execution" | "sessionId" | "workspace">,
  capabilities: Pick<HarnessCapabilities, "harness" | "visionProfile">,
  blocks: readonly ContentBlock[],
  inputs: TurnInputs | undefined,
): Promise<MessageFilesView> {
  const args = { execution: turn.execution, sessionId: turn.sessionId, capabilities };
  if (!turn.workspace.computer) {
    // Without a computer the turn's reader takes the message's Files
    // instead of a disk: the server made them the conversation's own as it
    // admitted the message.
    const sets = await fetchRunFileSets(client, turn.executionId);
    inputs?.replace(sets);
    const { message } = splitMessageFiles(blocks, listedFiles(sets.entries));
    return viewMessageImages(turn.executionId, args, message, (image, budget) =>
      inputs === undefined ? Promise.resolve(budget.offerBlind()) : offerStoredImage(image, inputs, budget),
    );
  }
  const entries = await fetchRunFileMounts(client, turn.executionId);
  const mounted = await mountFiles(entries, { sessionId: turn.sessionId, primaryWorkspaceDir: turn.workspace.primaryDir });
  const { message } = splitMessageFiles(blocks, mounted);
  return viewMessageImages(turn.executionId, args, message, (image, budget) => offerMountedImage(image, turn.sessionId, budget));
}

/**
 * A message's images offered to the turn's vision budget
 * (`shared/attachment-vision.ts` owns all policy), with the model the
 * turn runs on (the module's phase 5b says which).
 */
async function viewMessageImages(
  executionId: string,
  args: { readonly execution: Run; readonly capabilities: Pick<HarnessCapabilities, "harness" | "visionProfile"> },
  message: readonly MessageFile[],
  offer: (image: MessageFile, budget: VisionBudget) => Promise<VisionOutcome>,
): Promise<MessageFilesView> {
  const visionImages: VisionImage[] = [];
  const visionNotViewable: NotViewableEntry[] = [];
  let visionTypes: readonly VisionMimeType[] | undefined;
  const images = message.filter((file) => file.kind === "image");
  if (images.length > 0) {
    const { harness, visionProfile } = args.capabilities;
    const modelName = args.execution.status?.runConfig?.modelName || (await getDefaultModel(registrySectionOf(harness)));
    const provider = tryInferProvider(modelName);
    const budget = new VisionBudget(visionProfile, {
      modelVision: await getModelVisionCapability(modelName),
      refusesLongImages: provider !== null && LLM_PROVIDERS[provider].refusesLongImages,
      providerTypes: provider === null ? undefined : LLM_PROVIDERS[provider].imageTypes,
    });
    visionTypes = [...budget.types];
    for (const image of images) {
      const outcome = await offer(image, budget);
      if (outcome.kind === "accepted") visionImages.push(outcome.image);
      else if (outcome.kind === "degraded") visionNotViewable.push({ path: image.relativePath, reason: outcome.reason });
    }
    console.log(
      `[attachment-vision] execution=${executionId} inline=${visionImages.length} ` +
      `(${visionImages.reduce((n, v) => n + v.byteSize, 0)} bytes) ` +
      `degraded=${JSON.stringify(visionNotViewable.map((d) => `${d.path}:${d.reason}`))}`,
    );
  }
  return { message, visionImages, visionNotViewable, visionTypes };
}

/**
 * Phase 6, the harness-agnostic half: the model name the turn runs with, and
 * the effective service tier and thinking mode. All three come from
 * `execution.status.run_config`, the settings the control plane resolved
 * once at create from the message, the agent's defaults and the lane's
 * operator profile; the request's own `spec.run_config` is one input to that
 * resolution and is never read here, so a request can never bypass a cap or
 * a default the resolution applied. UNSPECIFIED → STANDARD (#357) and
 * UNSPECIFIED → DISABLED (#772) resolve here and nowhere else: the resolved
 * settings keep "no layer set it" as UNSPECIFIED. Validating the NAME against
 * a catalog is the harness's, so it is not here.
 */
export function resolveModelPreferences(runConfig: RunConfig | undefined): TurnModelPreferences {
  return {
    requested: runConfig?.modelName || "default",
    serviceTier: resolveEffectiveServiceTier(runConfig?.serviceTier),
    thinkingMode: resolveEffectiveThinkingMode(runConfig?.thinkingMode),
  };
}

/** Phase 9b: the structured-output schema this message asks for, if any (a per-message intent on the spec). */
export function structuredOutputSchemaOf(spec: RunSpec): Record<string, unknown> | undefined {
  return spec.structuredOutputSchema;
}

/**
 * Phase 9c:
 * the standing context, read once, and the memory selection prepared once.
 *
 * Selection runs against the frozen first message's semantics: above the
 * activation threshold it picks top-k for spec.message, otherwise (and on
 * any failure) it injects the full candidate set. The outcome report is
 * stamped on the turn's rows ONCE, written to the log by the next persist
 * as `stigmer.memory.recalled`; a re-invocation replays the report an
 * earlier invocation wrote there (`TurnReinvocation.recalledMemoriesReport`)
 * rather than re-selecting (the written-once rule). Memoized because a
 * resumed-agent primary send carries no memories, but a mid-send
 * poisoned-handle failure rebuilds on a FRESH agent whose recovery prompt
 * does, so every memory-carrying build site awaits this lazily.
 */
export function resolveStandingContext(
  deps: ResolutionDeps,
  args: {
    readonly execution: Run;
    readonly spec: RunSpec;
    readonly blueprint: ResolvedBlueprint;
    readonly priorReport: RecalledMemoriesReport | undefined;
  },
): TurnStandingContext {
  const { execution, spec, blueprint, priorReport } = args;
  let memorySelection: Promise<RecalledMemoriesContent | undefined> | undefined;
  const selectRecalledMemories = (): Promise<RecalledMemoriesContent | undefined> => {
    memorySelection ??= selectRecalledFacts(execution.status?.recalledMemories, spec.message, {
      proxyEndpoint: deps.config.proxyEndpoint,
      stigmerToken: credentialForTurn(deps.config.stigmerTokenRef) ?? null,
      executionId: deps.input.executionId,
      priorReport,
    }).then((selection) => {
      if (selection.report !== undefined) {
        deps.rows.recalledMemoriesReport = selection.report;
      }
      return selection.content;
    });
    return memorySelection;
  };
  return {
    contextBridge: readContextBridge(blueprint.sessionSpec.metadata),
    senderIdentity: readSenderIdentity(blueprint.sessionSpec.metadata),
    sessionContext: readSessionContext(blueprint.sessionSpec.metadata),
    declaredPreferences: readDeclaredPreferences(execution.status?.declaredPreferences),
    conversationCatchup: readConversationCatchup(spec.conversationCatchup),
    selectRecalledMemories,
  };
}

// ---------------------------------------------------------------------------
// The composer
// ---------------------------------------------------------------------------

/**
 * The resources a turn holds that outlive the phase that produced them and
 * must be released or finalized by the caller's `finally` and terminal
 * writes — set on this frame the instant they exist, so no throw between
 * acquisition and hand-over can leave a held lock the caller never sees.
 * Not part of `TurnInput`: an adapter never releases the lock or finalizes
 * the write-back.
 */
export interface TurnFrame {
  /** The primary tree once provisioned: the `.stigmer` link the skill and File phases create under it is removed at turn end. */
  primaryDir: string | undefined;
  /** Exclusive turn lock on the primary tree; released LAST, after the adapter's own teardown. */
  releaseWorkspaceLock: ReleaseWorkspaceLock | undefined;
  /** Finalizes at exactly two seams: a reconcile turn and terminal completion. `null` when nothing is eligible. */
  writeback: WriteBackCoordinator | null;
  /** A eval-run try's mock endpoint, bound when the engine's turn starts and closed when the turn ends. */
  evalMocks: MockEndpoint | undefined;
  /** The files a eval-run try's graders read, returned on the run as the turn leaves them (`read-files.ts`); set once its case is prepared. */
  evalReadFiles: readonly string[] | undefined;
  /**
   * The log holds what an earlier invocation of this run's engine did
   * (`TurnReinvocation.runWroteEvents`), set by the reinvocation phase: the
   * session event emitter's `resumed`.
   */
  runWroteEvents: boolean;
  /**
   * The run's session, set by the reinvocation phase once the person's
   * answers are on the rows: where the runtime writes a decided call it
   * settled when the run ends before any engine turn started the session's
   * log (`run-turn.ts`, `settleDecisionsOfAnEndedRun`).
   */
  answeredSessionId: string | undefined;
  /**
   * The run's answer as an earlier invocation wrote it
   * (`TurnReinvocation.answerText`), set by the reinvocation phase: what the
   * turn reports when this invocation writes no message.
   */
  priorAnswer: string | undefined;
  /**
   * The turn was stopped and its log does not say why
   * (`TurnReinvocation.lostRunner`), set by the reinvocation phase: the
   * engine's turn begins by saying so.
   */
  lostRunner: boolean;
  /** The turn's reader of its skill and plugin files, set once the skills are resolved: the runtime logs what it read when the turn ends. */
  archives?: TurnArchives;
  /** A turn without a computer: its reader of the conversation's inputs, which a message sent mid-turn extends. */
  inputs?: TurnInputs;
  /** A turn without a computer: its outputs, returned as Files when the turn ends instead of a folder walk. */
  outputs?: OutputsBuffer;
}

/** What the composer answers: the whole record, or a settlement the caller writes and returns. */
export type TurnResolution =
  | { readonly kind: "ready"; readonly input: TurnInput }
  | { readonly kind: "settled"; readonly settlement: TurnSettlement };

/**
 * Run the phases in order and compose the turn's `TurnInput`, or stop at
 * the first settlement.
 *
 * A reconcile turn (`RunSpec.reconcile_file_review`, no message) takes
 * {@link resolveReconcileTurn} instead, right after the execution is read:
 * it never reaches a phase that prepares an engine.
 *
 * The order is the orchestrator's, with its harness-specific steps gone
 * (they run inside `adapter.runTurn`, after this returns): the tool surface,
 * the skills, the Files, then the reads that need no network.
 */
export async function resolveTurnContext(
  deps: ResolutionDeps,
  capabilities: HarnessCapabilities,
  frame: TurnFrame,
): Promise<TurnResolution> {
  const { execution, spec, sessionId } = await fetchExecution(deps);
  if (spec.reconcileFileReview) return resolveReconcileTurn(deps, frame, sessionId);
  const { session, blueprint } = await resolveAgentBlueprint(deps, execution, sessionId);
  deps.identifyRun({ execution, session, sessionId, blueprint });
  // A runner that serves only conversations without a computer runs no turn
  // of one with a computer, whatever routed it here (`runner-serves.ts`).
  const offServing = refusalForServes(deps.config.serves, hasComputer(session));
  if (offServing !== undefined) return { kind: "settled", settlement: { kind: "turn-refused", message: offServing } };
  const unservable = refuseUnservableTurn(blueprint, capabilities, hasComputer(session));
  if (unservable !== undefined) return { kind: "settled", settlement: unservable };
  const fetched = await fetchValues(deps);
  if (fetched.kind === "settled") return { kind: "settled", settlement: fetched.settlement };
  let { values } = fetched;

  // The workspace and everything that keys on it: a conversation with a
  // computer gets today's tree, lock, undos and outputs folder; one without
  // gets none of them, and its files stand on the store (`NoComputerWorkspace`).
  const computer = hasComputer(session);
  let workspace: ComputerWorkspace | undefined;
  let prepared: { readonly case: PreparedEvalCase; readonly archive: CaseArchive } | undefined;
  let referenceFiles: ReadonlyMap<string, Uint8Array> | undefined;
  if (computer) {
    const provisioned = await provisionWorkspace(deps, {
      session,
      sessionId,
      repositories: values.repositories,
      review: fileReviewOn(session, spec),
      fileRecord: execution.status?.fileChanges ?? [],
    });
    workspace = provisioned.workspace;
    frame.primaryDir = workspace.primaryDir;
    frame.writeback = provisioned.writeback;
  }
  // The turn's lock: the workspace's, or the conversation's when it has none.
  const held = await holdTurnLock(
    deps,
    frame,
    workspace !== undefined ? await acquireWorkspaceTurnLock(deps, workspace.primaryDir) : await acquireConversationTurnLock(deps, sessionId),
  );
  if (held !== undefined) return { kind: "settled", settlement: held };
  if (workspace !== undefined) {
    await reconcileOwedUndosPhase(deps, { sessionId, workspace, reconcileTurn: false });

    const evalCase = await prepareEvalCasePhase(deps, { spec, sessionId, workspace, values });
    if (evalCase.kind === "settled") return { kind: "settled", settlement: evalCase.settlement };
    if (evalCase.prepared !== undefined) {
      prepared = evalCase.prepared;
      workspace = evalCase.prepared.workspace;
      values = evalCase.prepared.values;
      frame.evalReadFiles = spec.evalCase?.readFiles;
    }

    await prepareOutputsPhase(deps, { sessionId, primaryDir: workspace.primaryDir });
  } else {
    const evalCase = await prepareEvalCaseWithoutComputerPhase(deps, { spec, values });
    if (evalCase.kind === "settled") return { kind: "settled", settlement: evalCase.settlement };
    if (evalCase.prepared !== undefined) {
      prepared = evalCase.prepared;
      referenceFiles = evalCase.prepared.referenceFiles;
      values = evalCase.prepared.values;
    }
  }
  const primaryDir = workspace?.primaryDir ?? "";

  const reinvocation = await reconcileReinvocation(deps, {
    execution,
    sessionId,
  });
  frame.runWroteEvents = reinvocation.runWroteEvents;
  frame.answeredSessionId = sessionId;
  frame.priorAnswer = reinvocation.answerText;
  frame.lostRunner = reinvocation.lostRunner;

  const resolvedMcp = await resolveMcpServersAndPolicies(deps, {
    execution,
    session,
    sessionId,
    blueprint,
    values,
    grants: reinvocation.grants,
  });
  const mcpWithMocks =
    prepared === undefined ? resolvedMcp : await startEvalMocks(deps, { spec, archive: prepared.archive, mcp: resolvedMcp, frame });
  // Without a computer the shell is out of every graph's reach, so a call
  // the model makes anyway is refused as out of scope, ahead of the
  // approval gate, instead of asking a person to approve a tool the turn
  // does not have.
  const mcp = computer ? mcpWithMocks : { ...mcpWithMocks, toolScope: withoutShell(mcpWithMocks.toolScope) };
  const mounted = await mountSkills(deps, {
    blueprint,
    sessionId,
    primaryDir,
    subAgents: capabilities.subAgents,
    toolScope: mcp.toolScope,
  });
  const hookResolution = await resolveHooks(deps, { blueprint, sessionId, servers: mcp.servers });
  if (hookResolution.kind === "settled") return hookResolution;
  const subagentResolution = await resolveSubagents(deps, {
    execution,
    session,
    sessionId,
    blueprint,
    values,
    primaryDir,
    capabilities,
    mainServers: mcp.servers,
  });
  if (subagentResolution.kind === "settled") return subagentResolution;
  const subagents = computer
    ? subagentResolution.subagents
    : subagentResolution.subagents.map((subagent) => ({ ...subagent, toolScope: withoutShell(subagent.toolScope) }));
  // Without a computer nothing was mounted, and nothing is held: the
  // platform folder of a conversation that once had one is left as it is.
  if (computer) await holdPlatformToTurnPhase(deps, sessionId, [mounted.mounts, hookResolution.mounts, subagentResolution.mounts]);
  const archives = turnArchivesOf(deps, execution, [mounted.sources, hookResolution.sources, subagentResolution.sources]);
  frame.archives = archives;
  const treesDir = computer ? sessionTreesDir(sessionId) : undefined;
  let turnWorkspace: ComputerWorkspace | NoComputerWorkspace;
  let readFiles: TurnFiles;
  if (workspace !== undefined) {
    turnWorkspace = workspace;
    readFiles = await mountTurnFiles(deps, { execution, session, sessionId, primaryDir: workspace.primaryDir, capabilities });
  } else {
    const read = await readTurnFiles(deps, { execution, sessionId, capabilities, referenceFiles });
    const outputs = newOutputsBuffer();
    frame.inputs = read.inputs;
    frame.outputs = outputs;
    turnWorkspace = {
      computer: false,
      files: {
        inputs: read.inputs,
        outputs,
        ...(deps.artifactStorage !== undefined && { offloads: newTurnOffloads(deps.artifactStorage, deps.input.executionId, sessionId) }),
      },
    };
    readFiles = read.files;
  }
  const files: TurnFiles = prepared === undefined ? readFiles : { ...readFiles, references: prepared.case.referenceInputs };
  // What this turn loaded, recorded once it is ready to run; the
  // adapter's first persist carries it.
  const loadedVersions = loadedVersionsOf(
    [...mounted.loaded, ...subagentResolution.loadedSkills],
    blueprint,
    capabilities.subAgents,
  );
  if (loadedVersions !== undefined) deps.status.loadedVersions = loadedVersions;

  return {
    kind: "ready",
    input: {
      executionId: deps.input.executionId,
      threadId: deps.input.threadId,
      turnSeq: deps.input.turnSeq,
      sessionId,
      approvalDecisions: reinvocation.approvalDecisions,
      approvalDenyMessages: reinvocation.approvalDenyMessages,
      customToolResults: reinvocation.customToolResults,
      approvalAsks: reinvocation.approvalAsks,
      ...(reinvocation.continuation !== undefined ? { continuation: reinvocation.continuation } : {}),
      execution,
      session,
      blueprint,
      values,
      workspace: turnWorkspace,
      mcp,
      skills: {
        ...mounted.skills,
        ...(archives !== undefined && { archives }),
        ...(treesDir !== undefined && { treesDir }),
      },
      hooks: hookResolution.hooks,
      subagents,
      files,
      model: resolveModelPreferences(execution.status?.runConfig),
      structuredOutputSchema: structuredOutputSchemaOf(spec),
      appendSystemPrompt: spec.appendSystemPrompt,
      standing: resolveStandingContext(deps, { execution, spec, blueprint, priorReport: reinvocation.recalledMemoriesReport }),
      artifactStorage: deps.artifactStorage,
      ...(prepared?.case.history !== undefined && { resumedHistory: prepared.case.history }),
    },
  };
}

/**
 * A reconcile turn's whole resolution: the run a person's Undo on an ended
 * turn starts, with no message and nothing for an engine to do. Only what
 * putting the files back needs: the session (its repositories and folders; no
 * blueprint is resolved), the run's values (the repository tokens the
 * write-back pushes with), the workspace and its lock, then the undos owed
 * (`owed-undos.ts`). No hook, eval case, MCP server, skill, File or
 * engine is touched on any harness, and the session event emitter never
 * begins; the outcome is written as `stigmer.file_review.reconciled` and the
 * turn settles `file-review-resolved`, whose settle finalizes the write-back
 * and completes with stop cause `review_resolved`.
 */
export async function resolveReconcileTurn(
  deps: ResolutionDeps,
  frame: TurnFrame,
  sessionId: string,
): Promise<TurnResolution> {
  deps.enterPhase("load_session");
  const session = await deps.client.getSession(sessionId);
  deps.timing.mark("load_session");
  const fetched = await fetchValues(deps);
  if (fetched.kind === "settled") return { kind: "settled", settlement: fetched.settlement };
  const { workspace, writeback } = await provisionWorkspace(deps, {
    session,
    sessionId,
    repositories: fetched.values.repositories,
    review: false,
    fileRecord: [],
  });
  frame.primaryDir = workspace.primaryDir;
  frame.writeback = writeback;

  const lock = await acquireWorkspaceTurnLock(deps, workspace.primaryDir);
  if (lock.kind === "settled") return { kind: "settled", settlement: lock.settlement };
  frame.releaseWorkspaceLock = lock.release;
  const outcomes = await reconcileOwedUndosPhase(deps, { sessionId, workspace, reconcileTurn: true });
  return { kind: "settled", settlement: reconcileTurnSettlement(outcomes) };
}
