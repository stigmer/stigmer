/**
 * The agent-execution orchestrator workflow
 * (registered as "stigmer/agent-execution/invoke"; proven by the
 * agentexecution execution suites on local-execution and the
 * co-located TestWorkflowEnvironment tests).
 *
 * Orchestration only — the TS unified runner owns the agent activities
 * (EnsureThread/ExecuteDeepAgent/ExecuteClaude) on the memo-pinned
 * activity queue; this workflow's own activities run on the stigmer
 * queue or in-process (local activities).
 *
 * Its shape:
 *   - A sandbox with room first: on a CLOUD target the workflow ensures the
 *     session's sandbox itself (the EnsureSessionSandbox activity) before
 *     the turn's first runner activity, and while the sandbox fleet answers
 *     "no room" it keeps the run PENDING with the waiting phase text and
 *     asks again, until room comes or the limit the input carries runs out
 *     (../sandbox-wait.ts). A wait that runs out fails the run as
 *     `infrastructure` / `no_sandbox_room` with a person's sentence. A pause
 *     while it waits is honoured there (the run takes no sandbox, and the
 *     wait starts over on resume); a cancel ends it as any cancel does. The
 *     wait is behind `patched()` and only on a CLOUD target whose input
 *     carries the caller's class, so every other history replays as before.
 *   - A sandbox before every runner invocation after the first: after an
 *     approval (IN_PROGRESS written first), after a resume, and before a
 *     recovery attempt, the workflow asks for the sandbox again, waiting
 *     for room as the first ask does, inside the attempt's cancellable
 *     scope so a pause there is the attempt's. A turn parked on a person's
 *     answer or a pause is not busy for the idle sweep, so its sandbox may
 *     have gone to sleep while it waited (stigmer#3122); without the
 *     ask, the runner activity would wait out its schedule-to-start on a
 *     queue nobody polls. Behind its own `patched()` id and the same
 *     conditions; the cloud HITL and pause histories recorded before it
 *     replay as recorded.
 *   - A sandbox that cannot be carried: an ask answered `not_carried` (the
 *     sandbox was started under another configuration and its files cannot
 *     be moved to this server's runner, stigmer#1843) ends the turn at once
 *     as `failed` / `internal` with a person's sentence, before any runner
 *     work. Behind its own `patched()` id, so a turn that went on to the
 *     runner on that answer before the end existed replays as recorded.
 *   - A sandbox killed for its memory: an ask answered `out_of_memory` (the
 *     sandbox was killed for exceeding its memory limit and is asleep
 *     again, stigmer#3347) after the turn's first ask (a recovery, a resume,
 *     an approval) ends the turn as `failed` / `sandbox_out_of_memory` with
 *     a person's sentence, rather than recover into the same command. At
 *     the turn's first ask the kill came before this turn: it asks once
 *     more and goes on, and only a second `out_of_memory` there ends it.
 *     Behind its own `patched()` id, for the same reason as `not_carried`.
 *   - A place on a shared runner: a turn a shared runner serves (the input's
 *     `runner: "shared"`, domain/run/placement.ts) asks for no sandbox. It
 *     asks the AdmitSharedTurn activity for a place where a sandboxed turn
 *     asks for its sandbox (before the first runner invocation and before
 *     every one after it), waits on "no room" with the same loop and limit
 *     under its own phase text and sentence, and releases its place
 *     (ReleaseSharedTurn) when it parks on a person's answer or a pause and
 *     when the workflow ends, before the session's queued turn starts
 *     (../shared-turn.ts). A server with nothing bounding shared turns
 *     answers `unbounded`, and nothing is released. The field is input,
 *     read deterministically, so an input without it replays as recorded
 *     and no `patched()` id is needed.
 *   - The run credential: the input's `execution_context_token`, or, for a
 *     turn on a shared runner, `sealed_execution_context_token` (sealed by
 *     the server with its payload key, so it is the one value its history
 *     does not show in the clear), carried unopened to every runner
 *     activity that presents it.
 *   - Harness dispatch, one exhaustive switch: STIGMER/UNSPECIFIED and
 *     CLAUDE → the deterministic-state flow (EnsureThread once, thread
 *     stable across re-invocations; the engine derives its own state from
 *     the thread id), each with its own Execute* activity. A number no
 *     harness owns fails the run, naming it, never runs as Stigmer.
 *   - Pause/resume: each attempt runs in a cancellable scope with a
 *     monitor that consumes ONE pause signal and cancels the scope; a
 *     pause queued while no attempt is running pauses the next attempt
 *     immediately (buffered signal semantics).
 *   - HITL loop: while the runner reports WAITING_FOR_APPROVAL, persist
 *     the phase, count the turn's open gates in its session's log
 *     (CountOpenGates), and either wait for approvalGateResolved or, on
 *     an empty gate, carry on. An empty gate is the fast path when an
 *     answer arrived since the last cycle (a person, or
 *     `--approve-default`, answered before the workflow looked:
 *     stigmer#3637); with no answer it is an inconsistency, failed fast
 *     after MAX_ZERO_GATE_CYCLES such cycles. The signal buffer is also an
 *     answer ledger (every approvalGateResolved received, never taken
 *     back), and a wait takes only an answer that arrived after its read
 *     began, so a quick answer's signal never lets a later ask skip its
 *     wait; that wait is behind `patched()` (HITL_FRESH_ANSWER_PATCH_ID),
 *     and the fast path changes no command a history recorded, so it
 *     needs none. File review never holds a turn (stigmer#1471): a turn
 *     with review on ends with its edits applied, and its change sets are
 *     decided after it.
 *   - The turn's length (../turn-length.ts, stigmer#3663, stigmer#3703):
 *     no count of a person's acts ends a turn, neither answered asks nor
 *     pauses. Before the turn does more work after one (before each
 *     approval round, and on each resume, in the main loop and in the wait
 *     for room, before the resumed or waiting status is written), it reads
 *     its history (`workflowInfo()`, endIfTurnIsFull), and a history at
 *     about 80% of Temporal's default limits ends the turn as a deliberate
 *     limit: RUN_TERMINATED, `budget_reached` / `turn_length`, with a
 *     person's sentence; the workflow then releases its place, starts the
 *     session's queued turn and completes, as it does when the runner ends
 *     a turn at its cost cap. A pause is always written PAUSED: the check
 *     is at the resume, not the pause. No `patched()` id is needed: the
 *     check differs from the counts it replaced only past round 100 of an
 *     attempt or pause 100 of a turn (histories that already failed
 *     there) or past 40,000 events (no history of 100 rounds or pauses is
 *     near: about 1,400 and 1,450, measured), the history's length and size
 *     come with each activation so a replay reads what the run read, and
 *     the ending's write is on a path no recorded history took.
 *   - The previous turn's file review closes first: a message turn's
 *     workflow runs the CloseFileReview local activity before the runner,
 *     keeping the previous turn's undecided edits now that this message
 *     was sent. A reconcile turn (`reconcile_file_review`: a run that puts
 *     back undone files and sends no message) runs neither it nor the
 *     session-subject generation.
 *   - Bounded auto-recovery: heartbeat-timeout / infra-cancellation /
 *     worker-shutdown (#776) interruptions, and a turn that stopped itself
 *     to continue (a drained runner's yield, stigmer#2428), re-invoke from
 *     persisted checkpoint state with linear backoff, IN_PROGRESS persisted
 *     so the UI never flashes FAILED. Recoveries are counted within a
 *     sliding hour (../recovery-window.ts), so a turn that crosses many
 *     deploys over hours is not ended by their sum.
 *   - Cancellation cleanup on a non-cancellable scope: the CANCELLED
 *     persist (quiet terminal, NO status.error — stigmer#282).
 *   - Stops and failures: the runner cannot tell a Pause from a Cancel
 *     (both reach its activity as the same cancellation), so this
 *     workflow, which knows which stop it runs, writes the phase and the
 *     stop's cause. What the turn said is the session's log; a tool call
 *     it never finished is read as stopped from the turn's end, so these
 *     writes carry no transcript lines. The runner-failed, user-cancel and
 *     pause-resume replay histories pin the activities these stops
 *     schedule.
 *   - Recovery is terminate-and-start-fresh ONLY (stigmer#200).
 *   - The session's queue: however the workflow ends (it completes, fails
 *     or is cancelled), its last act is StartQueuedTurn, which starts the
 *     turn the session's queued messages wait for, if any
 *     (domain/run/queued-turn.ts): a retried activity on a non-cancellable
 *     scope, so messages sent while the turn worked are read even across a
 *     server restart. A failure after
 *     its retries is logged; the workflow ends as it would have.
 *
 * Payload-boundary rule: proto
 * Message instances never cross activity payloads — statuses travel as
 * proto-JSON (toJson/fromJson).
 *
 * WORKFLOW-BUNDLE IMPORT DISCIPLINE: this file runs in Temporal's
 * deterministic sandbox. Only @temporalio/workflow, @temporalio/common,
 * @bufbuild/protobuf, generated protos, and verified-pure modules
 * (../recovery-window.js, ../runner-result.js, ../sandbox-wait.js,
 * ../turn-length.js, ../../runner-failure.js) may be imported. The SDK bundler hard-fails otherwise.
 */
import { create, toJson } from "@bufbuild/protobuf";
import type { JsonValue } from "@bufbuild/protobuf";
import {
  ApplicationFailure,
  CancelledFailure,
  TimeoutFailure,
  TimeoutType,
} from "@temporalio/common";
import {
  CancellationScope,
  condition,
  defineSignal,
  isCancellation,
  log,
  patched,
  proxyActivities,
  proxyLocalActivities,
  setHandler,
  sleep,
  workflowInfo,
} from "@temporalio/workflow";

import { RunStatusSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import type { RunStatus } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { ExecutionTarget, Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import {
  ENSURE_THREAD_ACTIVITY_NAME,
  EXECUTE_CLAUDE_ACTIVITY_NAME,
  EXECUTE_DEEP_AGENT_ACTIVITY_NAME,
  GENERATE_SESSION_SUBJECT_ACTIVITY_NAME,
} from "@stigmer/temporal-codecs/activity-names";

import {
  endsAsWorkerShutdown,
  isScheduleToStartTimeout,
  modelStallCopyOf,
  isTurnContinuation,
  isWorkerShutdown,
  WORKER_SHUTDOWN_STATUS_ERROR,
} from "../../runner-failure.js";
import { countRecovery } from "../recovery-window.js";
import {
  CLOSE_FILE_REVIEW_ACTIVITY_NAME,
  COUNT_OPEN_GATES_ACTIVITY_NAME,
  DEFAULT_ACTIVITY_TASK_QUEUE,
  ADMIT_SHARED_TURN_ACTIVITY_NAME,
  ENSURE_SESSION_SANDBOX_ACTIVITY_NAME,
  MEMO_ACTIVITY_TASK_QUEUE,
  RELEASE_SHARED_TURN_ACTIVITY_NAME,
  SIGNAL_APPROVAL_GATE_RESOLVED,
  SIGNAL_PAUSE,
  SIGNAL_RESUME,
  START_QUEUED_TURN_ACTIVITY_NAME,
  UPDATE_EXECUTION_STATUS_ACTIVITY_NAME,
} from "../names.js";
import {
  getErrorFromResult,
  getPhaseFromResult,
  RunnerReportedFailure,
  type RunnerActivityResult,
} from "../runner-result.js";
import {
  DEFAULT_SANDBOX_WAIT_SECONDS,
  SANDBOX_NOT_CARRIED_PATCH_ID,
  SANDBOX_OUT_OF_MEMORY_PATCH_ID,
  SANDBOX_OUT_OF_MEMORY_STOP_CAUSE,
  SANDBOX_OUT_OF_MEMORY_STOP_KIND,
  SANDBOX_REENSURE_PATCH_ID,
  SANDBOX_WAIT_PATCH_ID,
  SANDBOX_WAIT_STOP_CAUSE,
  SANDBOX_WAIT_STOP_KIND,
  SANDBOX_WAITING_PHASE_TEXT,
  SandboxNotCarried,
  SandboxOutOfMemory,
  SandboxWaitRanOut,
  sandboxWaitBackoffMs,
  type EnsureSessionSandboxInput,
  type SandboxEnsureOutcome,
} from "../sandbox-wait.js";
import {
  SHARED_WAITING_PHASE_TEXT,
  sharedWaitRanOutCopy,
  type SharedTurnAdmissionOutcome,
  type SharedTurnInput,
} from "../shared-turn.js";
import {
  TURN_LENGTH_STOP_CAUSE,
  TURN_LENGTH_STOP_KIND,
  TurnTooLong,
  turnHistoryFull,
} from "../turn-length.js";
import type { InvokeAgentExecutionWorkflowInput } from "../workflow-input.js";

// ─── Loop-safety bounds (values are contract) ───────────────────────────

/**
 * Bounds consecutive HITL cycles tolerated with phase=WAITING_FOR_APPROVAL,
 * an EMPTY gate and no answer since the last cycle. A gate answered before
 * the workflow read it is empty because it was answered, and resets the
 * count (stigmer#3637); an answer that lands during the read counts on the
 * next cycle. With no answer, the state is unreachable once the
 * runner↔backend finalize contract holds; if it occurs the workflow fails
 * fast rather than tight-looping the full agent activity until the turn's
 * history is full (the production "RUNNING↔WAITING" churn). It is the
 * loop's only guard: a round with an answer is real work, however many
 * there are (stigmer#3663). The small
 * tolerance absorbs a transient read race between the runner's WAITING
 * persist and this workflow's DB read.
 */
const MAX_ZERO_GATE_CYCLES = 3;

/**
 * The `patched()` id that gates a HITL wait taking only an answer that
 * arrived after its read began (module header), instead of any signal the
 * buffer holds. Wire constant: a history that took the patched path
 * records it.
 */
export const HITL_FRESH_ANSWER_PATCH_ID = "hitl-wait-for-fresh-answer";

/**
 * Bounds auto-resume attempts for interrupted activities (worker died /
 * machine slept / worker shut down mid-run, #776) before surfacing the
 * failure. Mirrors the other caps as a loop-safety bound. Counted within
 * the sliding hour of `../recovery-window.ts`.
 */
const MAX_RECOVERY_CYCLES = 10;

/**
 * Delay before re-invoking an interrupted activity: a short, capped,
 * LINEAR backoff (n×5s, max 60s) gives a worker time to reappear (e.g.
 * the user reopening the session re-adds it) without hot-looping; the
 * activity's own ScheduleToStart timeout (5m) bounds the wait for that
 * worker.
 */
function recoveryBackoffMs(cycle: number): number {
  return Math.min(cycle * 5_000, 60_000);
}

// ─── Signals (byte-pinned names; see names.ts) ──────────────────────────

const pauseSignal = defineSignal<[string?]>(SIGNAL_PAUSE);
const resumeSignal = defineSignal(SIGNAL_RESUME);
const approvalGateResolvedSignal = defineSignal(SIGNAL_APPROVAL_GATE_RESOLVED);

// ─── Activity proxies (options are contract; see the census table) ──────

/**
 * The typed input of ExecuteDeepAgent and ExecuteClaude — the runner's
 * ExecuteActivityInput (shared/activity-input.ts), snake_case keys, a
 * cross-component wire contract. `execution_context_token` is the run
 * credential the workflow input carries (workflow-input.ts), handed on
 * so the activity can present it on the run's own RPCs; omitted when the
 * dispatch carried none (zero values are omitted). The key is optional: a
 * history whose input has no token generates the same commands.
 * `sealed_execution_context_token` is the same credential sealed with the
 * server's payload key (a turn on a shared runner); at most one of the two
 * is present.
 */
interface ExecuteActivityInput {
  readonly execution_id: string;
  readonly thread_id: string;
  readonly invoker_identity_account_id: string;
  readonly turn_seq: number;
  readonly execution_context_token?: string;
  readonly sealed_execution_context_token?: string;
}

/**
 * The typed input of GenerateSessionSubject — the runner's
 * GenerateSessionSubjectInput (activities/generate-session-subject.ts),
 * snake_case keys. `execution_context_token` is the run credential, omitted
 * when the dispatch carried none (the cloud's: its runner credential is
 * provisioned, not dispatched), as on ExecuteActivityInput.
 */
interface GenerateSessionSubjectInput {
  readonly execution_id: string;
  readonly execution_context_token?: string;
  readonly sealed_execution_context_token?: string;
}

interface RunnerActivities {
  [ENSURE_THREAD_ACTIVITY_NAME]: (
    sessionId: string,
    agentId: string,
  ) => Promise<string>;
  [EXECUTE_DEEP_AGENT_ACTIVITY_NAME]: (
    input: ExecuteActivityInput,
  ) => Promise<RunnerActivityResult | null>;
  [EXECUTE_CLAUDE_ACTIVITY_NAME]: (
    input: ExecuteActivityInput,
  ) => Promise<RunnerActivityResult | null>;
  [GENERATE_SESSION_SUBJECT_ACTIVITY_NAME]: (
    input: GenerateSessionSubjectInput,
  ) => Promise<void>;
}

/**
 * The ONE builder of an Execute* input for every harness and both
 * invocations (first turn and every HITL re-invocation): the run's
 * coordinates from the workflow input, the harness thread and the turn
 * from the caller.
 */
function executeActivityInput(
  input: InvokeAgentExecutionWorkflowInput,
  threadId: string,
  turnSeq: number,
): ExecuteActivityInput {
  return {
    execution_id: input.execution_id,
    thread_id: threadId,
    invoker_identity_account_id: input.invoker_identity_account_id ?? "",
    turn_seq: turnSeq,
    ...runCredentialFields(input),
  };
}

/** The run credential as the input carries it, clear or sealed, omitted when it carries none (module header). */
function runCredentialFields(
  input: InvokeAgentExecutionWorkflowInput,
): Pick<ExecuteActivityInput, "execution_context_token" | "sealed_execution_context_token"> {
  const sealed = input.sealed_execution_context_token ?? "";
  if (sealed !== "") {
    return { sealed_execution_context_token: sealed };
  }
  const clear = input.execution_context_token ?? "";
  return clear !== "" ? { execution_context_token: clear } : {};
}

function newEnsureThreadProxy(taskQueue: string) {
  return proxyActivities<Pick<RunnerActivities, typeof ENSURE_THREAD_ACTIVITY_NAME>>({
    taskQueue,
    startToCloseTimeout: "30s",
    scheduleToStartTimeout: "5m",
    retry: {
      maximumAttempts: 3,
      initialInterval: "5s",
      backoffCoefficient: 2.0,
    },
  });
}

/**
 * The long-running agent turn: 24h StartToClose (a turn can legitimately
 * run for hours), 2m heartbeat (worker-death detection), and
 * MaximumAttempts 1 — ALL retry semantics live in the workflow's own
 * bounded recovery loop, never in Temporal's retry policy (a blind retry
 * would re-run a turn whose side effects already streamed to the user).
 */
function newExecuteAgentProxy(taskQueue: string) {
  return proxyActivities<
    Pick<
      RunnerActivities,
      | typeof EXECUTE_DEEP_AGENT_ACTIVITY_NAME
      | typeof EXECUTE_CLAUDE_ACTIVITY_NAME
    >
  >({
    taskQueue,
    startToCloseTimeout: "24h",
    scheduleToStartTimeout: "5m",
    heartbeatTimeout: "2m",
    retry: {
      maximumAttempts: 1,
      initialInterval: "10s",
      backoffCoefficient: 2.0,
    },
  });
}

/** Best-effort, fire-and-forget (issue #665) — never retried. */
function newSubjectProxy(taskQueue: string) {
  return proxyActivities<
    Pick<RunnerActivities, typeof GENERATE_SESSION_SUBJECT_ACTIVITY_NAME>
  >({
    taskQueue,
    startToCloseTimeout: "60s",
    scheduleToStartTimeout: "30s",
    retry: { maximumAttempts: 1 },
  });
}

interface ServerActivities {
  [UPDATE_EXECUTION_STATUS_ACTIVITY_NAME]: (
    executionId: string,
    statusJson: JsonValue,
    preserveExistingError?: boolean,
  ) => Promise<void>;
  [START_QUEUED_TURN_ACTIVITY_NAME]: (sessionId: string) => Promise<void>;
  [ENSURE_SESSION_SANDBOX_ACTIVITY_NAME]: (
    input: EnsureSessionSandboxInput,
  ) => Promise<SandboxEnsureOutcome>;
  [ADMIT_SHARED_TURN_ACTIVITY_NAME]: (
    input: SharedTurnInput,
  ) => Promise<SharedTurnAdmissionOutcome>;
  [RELEASE_SHARED_TURN_ACTIVITY_NAME]: (input: SharedTurnInput) => Promise<void>;
}

/**
 * Status persists on the FAILURE and CANCELLATION paths run as REGULAR
 * activities on the workflow's own (stigmer) queue, not as local
 * activities (which would record RECORD_MARKER events in the same
 * workflow task as a remote-activity failure). The history SHAPE is
 * contract — recovery semantics were tuned against it.
 */
const failurePathActivities = proxyActivities<
  Pick<ServerActivities, typeof UPDATE_EXECUTION_STATUS_ACTIVITY_NAME>
>({
  startToCloseTimeout: "30s",
  retry: { maximumAttempts: 3, initialInterval: "2s" },
});

/**
 * The queue's start runs a whole run create, so it is a regular activity
 * on the workflow's own (stigmer) queue, retried with backoff: a server
 * restart between the turn's end and the start loses nothing.
 */
const queuedTurnActivities = proxyActivities<
  Pick<ServerActivities, typeof START_QUEUED_TURN_ACTIVITY_NAME>
>({
  startToCloseTimeout: "2m",
  retry: { maximumAttempts: 10, initialInterval: "2s", backoffCoefficient: 2, maximumInterval: "1m" },
});

/**
 * The turn's sandbox ensure, a regular activity on the workflow's own
 * (stigmer) queue. An ensure may rightly take minutes (a template being
 * built, an actor settling), so the window is long and the activity
 * heartbeats: a server that dies mid-ensure is noticed within 30 s and the
 * ensure retried, which is safe because it is idempotent. Retries are few:
 * the workflow's own loop asks again on "no room"; a failure after them is
 * treated as any provisioning failure (logged, the turn goes on).
 */
const sandboxActivities = proxyActivities<
  Pick<ServerActivities, typeof ENSURE_SESSION_SANDBOX_ACTIVITY_NAME>
>({
  startToCloseTimeout: "10m",
  heartbeatTimeout: "30s",
  retry: { maximumAttempts: 3, initialInterval: "2s" },
});

/**
 * A shared turn's place: asked for and released on the workflow's own
 * (stigmer) queue. An ask is a short database read and write, retried a
 * few times; a failure after them is logged and the turn goes on, as a
 * failed sandbox ensure does. A release is retried longer, on a
 * non-cancellable scope, because a lost release holds a place until the
 * composition's own freshness rule frees it.
 */
const sharedTurnActivities = proxyActivities<
  Pick<ServerActivities, typeof ADMIT_SHARED_TURN_ACTIVITY_NAME | typeof RELEASE_SHARED_TURN_ACTIVITY_NAME>
>({
  startToCloseTimeout: "30s",
  retry: { maximumAttempts: 5, initialInterval: "2s", backoffCoefficient: 2, maximumInterval: "30s" },
});

interface LocalActivities {
  [UPDATE_EXECUTION_STATUS_ACTIVITY_NAME]: (
    executionId: string,
    statusJson: JsonValue,
  ) => Promise<void>;
  [CLOSE_FILE_REVIEW_ACTIVITY_NAME]: (
    executionId: string,
    sessionId: string,
  ) => Promise<void>;
  [COUNT_OPEN_GATES_ACTIVITY_NAME]: (
    executionId: string,
    sessionId: string,
  ) => Promise<number>;
}

const localActivities = proxyLocalActivities<LocalActivities>({
  scheduleToCloseTimeout: "30s",
  retry: { maximumAttempts: 3, initialInterval: "2s" },
});

// ─── The workflow ───────────────────────────────────────────────────────

export async function invokeAgentExecution(
  input: InvokeAgentExecutionWorkflowInput,
): Promise<void> {
  const executionId = input.execution_id;
  log.info("Starting workflow for execution", { executionId });

  // External workflow cancellation is told apart from internal pause-scope
  // cancels by observing the root scope's cancellation request. The dangling rejection is the designed
  // API shape (cancelRequested is a Promise<never>).
  let workflowCancelled = false;
  CancellationScope.current().cancelRequested.catch(() => {
    workflowCancelled = true;
  });

  const signals = installSignalBuffers();
  const place: SharedPlace = { held: false };

  const activityTaskQueue = getActivityTaskQueue();

  let flowError: unknown;
  try {
    await closePreviousFileReview(input);
    const harness: Harness = input.harness ?? Harness.UNSPECIFIED;
    switch (harness) {
      case Harness.UNSPECIFIED:
      case Harness.STIGMER:
        await executeDeterministicStateFlow(
          input,
          EXECUTE_DEEP_AGENT_ACTIVITY_NAME,
          activityTaskQueue,
          signals,
          place,
          () => workflowCancelled,
        );
        break;
      case Harness.CLAUDE:
        await executeDeterministicStateFlow(
          input,
          EXECUTE_CLAUDE_ACTIVITY_NAME,
          activityTaskQueue,
          signals,
          place,
          () => workflowCancelled,
        );
        break;
      default: {
        // Admission refuses a number no harness owns; one that still
        // arrives fails the run here rather than running as Stigmer.
        const unknown: never = harness;
        throw ApplicationFailure.nonRetryable(
          `harness ${String(unknown)} names no harness this workflow runs`,
        );
      }
    }
  } catch (error) {
    flowError = error;
  }

  if (flowError !== undefined) {
    // Cancellation path — keyed on the WORKFLOW's cancel state alone:
    // the flow wraps activity errors, so the flowError itself may not
    // read as a cancellation. Cleanup runs on a non-cancellable scope and
    // the workflow must end CANCELLED, not FAILED — so the underlying
    // CancelledFailure is what propagates.
    if (workflowCancelled) {
      log.info("Workflow cancelled, running cancellation cleanup", { executionId });
      await handleCancellation(executionId);
      await releaseSharedPlace(input, place);
      await startQueuedTurn(input);
      throw (
        findInCauseChain(flowError, CancelledFailure) ??
        new CancelledFailure("Workflow cancelled")
      );
    }

    if (flowError instanceof TurnTooLong) {
      // A deliberate limit, not a failure (../turn-length.ts): the turn's
      // ending is written, and the workflow completes, as it does when the
      // runner ends a turn at its cost cap.
      log.warn("The turn ended at its length limit", { executionId });
      await persistTurnLengthEnd(executionId, flowError);
      await releaseSharedPlace(input, place);
      await startQueuedTurn(input);
      return;
    }

    log.error("Workflow execution failed", {
      executionId,
      error: errorMessage(flowError),
    });

    try {
      await updateStatusOnFailure(executionId, flowError);
    } catch (error) {
      log.error("Failed to update execution status", {
        error: errorMessage(error),
      });
    }

    await releaseSharedPlace(input, place);
    await startQueuedTurn(input);
    throw ApplicationFailure.create({
      message: "Workflow execution failed",
      cause: flowError instanceof Error ? flowError : new Error(String(flowError)),
    });
  }

  log.info(
    "Workflow completed for execution (status updates were sent progressively via gRPC)",
    { executionId },
  );

  await releaseSharedPlace(input, place);
  await startQueuedTurn(input);
}

/**
 * The workflow's last act, however it ends (module header): starts the
 * turn the session's queued messages wait for. Never throws: the workflow
 * ends as it would have, and the queue's own status observer started or
 * will start the turn where this could not.
 */
async function startQueuedTurn(input: InvokeAgentExecutionWorkflowInput): Promise<void> {
  const sessionId = input.session_id ?? "";
  if (sessionId === "") {
    return;
  }
  try {
    await CancellationScope.nonCancellable(() =>
      queuedTurnActivities[START_QUEUED_TURN_ACTIVITY_NAME](sessionId),
    );
  } catch (error) {
    log.warn("The session's queued turn could not be started", {
      executionId: input.execution_id,
      sessionId,
      error: errorMessage(error),
    });
  }
}

// ─── Signal buffering ───────────────────────────────────────────────────

interface SignalBuffers {
  /** Pending pause reasons; each monitor consumes exactly one. */
  readonly pauseQueue: string[];
  consumeResume(): Promise<void>;
  /**
   * Takes one buffered approvalGateResolved, waiting for one if none is
   * buffered: the wait a history recorded before HITL_FRESH_ANSWER_PATCH_ID.
   */
  consumeApprovalGateResolved(): Promise<void>;
  /** The approvalGateResolved signals received so far: the answer ledger, never taken back. */
  answers(): number;
  /** Resolves once the ledger holds more than `after` answers. */
  waitForAnswer(after: number): Promise<void>;
}

/**
 * The workflow's signal buffers, installed once per workflow so they span
 * its attempts (pause, recovery). approvalGateResolved is kept twice: as
 * a count each recorded wait takes one from, and as a ledger the HITL
 * loop reads by position, so it can tell an answer that arrived since it
 * last looked from one an earlier ask already had.
 */
function installSignalBuffers(): SignalBuffers {
  const pauseQueue: string[] = [];
  let resumePending = 0;
  let approvalPending = 0;
  let approvalsReceived = 0;
  setHandler(pauseSignal, (reason?: string) => {
    pauseQueue.push(reason ?? "");
  });
  setHandler(resumeSignal, () => {
    resumePending++;
  });
  setHandler(approvalGateResolvedSignal, () => {
    approvalPending++;
    approvalsReceived++;
  });
  return {
    pauseQueue,
    async consumeResume() {
      await condition(() => resumePending > 0);
      resumePending--;
    },
    async consumeApprovalGateResolved() {
      await condition(() => approvalPending > 0);
      approvalPending--;
    },
    answers() {
      return approvalsReceived;
    },
    async waitForAnswer(after: number) {
      await condition(() => approvalsReceived > after);
    },
  };
}

// ─── The two harness flows ──────────────────────────────────────────────

/** The Execute* activities whose engine derives its state from the thread id. */
type DeterministicStateActivityName =
  | typeof EXECUTE_DEEP_AGENT_ACTIVITY_NAME
  | typeof EXECUTE_CLAUDE_ACTIVITY_NAME;

/**
 * The deterministic-state flow, the Stigmer harness's and Claude's:
 * EnsureThread ONCE (the thread is the conversation's identity — for
 * Stigmer the LangGraph checkpoint thread, for Claude the id its engine
 * derives its session from — stable across pause/recovery re-invocations),
 * then the shared pause/recovery loop around the HITL loop. The engines
 * differ only in the Execute* activity the loop calls; the Stigmer
 * harness's commands are the ones this flow scheduled before Claude shared
 * it, which the replay histories pin.
 */
async function executeDeterministicStateFlow(
  input: InvokeAgentExecutionWorkflowInput,
  executeActivity: DeterministicStateActivityName,
  activityTaskQueue: string,
  signals: SignalBuffers,
  place: SharedPlace,
  isWorkflowCancelled: () => boolean,
): Promise<RunnerActivityResult> {
  const executionId = input.execution_id;
  const sessionId = input.session_id;

  await waitForSandboxRoom(input, signals, place);

  log.info("Step 1: Ensuring thread", { sessionId, agentId: input.agent_id });
  const ensureThread = newEnsureThreadProxy(activityTaskQueue);
  let threadId: string;
  try {
    threadId = await ensureThread[ENSURE_THREAD_ACTIVITY_NAME](
      sessionId,
      input.agent_id,
    );
  } catch (error) {
    throw wrapActivityError("EnsureThread", error);
  }
  log.info("Thread ensured", { threadId });

  fireGenerateSessionSubject(activityTaskQueue, input);

  log.info("Step 2: Executing agent", { executionId, threadId, executeActivity });
  const agentProxy = newExecuteAgentProxy(activityTaskQueue);

  // Every invocation after the first asks for the sandbox again
  // (askBeforeCarryingOn): an attempt after a resume or a recovery has
  // its IN_PROGRESS written already; a re-invocation after an approval
  // writes it first.
  let attempts = 0;
  return runWithPauseAndRecovery({
    executionId,
    activityLabel: executeActivity,
    signals,
    isWorkflowCancelled,
    // A parked turn holds no place on a shared runner (../shared-turn.ts).
    onPark: () => releaseSharedPlace(input, place),
    executeWithHitl: () =>
      executeWithHitlLoop({
        executionId,
        sessionId,
        signals,
        onPark: () => releaseSharedPlace(input, place),
        firstInvoke: async () => {
          attempts++;
          if (attempts > 1) {
            await askBeforeCarryingOn(input, signals, false, place);
          }
          return agentProxy[executeActivity](
            executeActivityInput(input, threadId, 0),
          );
        },
        // The thread id is stable — re-invocations reuse it.
        reinvoke: async (turnSeq) => {
          await askBeforeCarryingOn(input, signals, true, place);
          return agentProxy[executeActivity](
            executeActivityInput(input, threadId, turnSeq),
          );
        },
        nullResultMessage: "activity returned null status - this should never happen",
        nullResultAfterApprovalMessage:
          "activity returned null status after approval - this should never happen",
      }),
  });
}

/**
 * The wait for a sandbox with room (module header): asks for the turn's
 * sandbox and, while the fleet answers "no room", keeps the run PENDING
 * with the waiting phase text and asks again `sandboxWaitBackoffMs` apart,
 * until another answer or the input's limit. Any answer but "no room" goes
 * on exactly as before the wait existed: `failed` keeps its stamped root
 * cause and the runner activity's own window.
 *
 * A pause while it waits is taken in the sleep: the run is written PAUSED
 * with cause `user` and takes no sandbox; on resume the turn checks its
 * history (endIfTurnIsFull), is written waiting again and the wait starts
 * over, so a pause spends none of the limit. The
 * waiting write repeats on every "no room" (a session event is appended
 * only when the phase changes, so repeats are quiet), which also heals a
 * recover's IN_PROGRESS write that lands after the first one. `Date.now()`
 * is workflow time, so a replay measures the same wait.
 */
async function waitForSandboxRoom(
  input: InvokeAgentExecutionWorkflowInput,
  signals: SignalBuffers,
  place: SharedPlace,
): Promise<void> {
  const ask = placeAskOf(input);
  if (ask === undefined || (ask.kind === "sandbox" && !patched(SANDBOX_WAIT_PATCH_ID))) {
    return;
  }
  await askForRoom(input, ask, signals, "here", place);
}

/**
 * The ask before every runner invocation after the turn's first (module
 * header): after an approval, after a resume, before a recovery attempt.
 * A parked turn is not busy for the idle sweep, so its sandbox may have
 * gone to sleep while it waited; the ask wakes it, and waits for room as
 * the first ask does. `writeWorking` writes IN_PROGRESS before the ask, for
 * the approval path, whose answer writes no working phase of its own: the
 * sweeps read "a turn's run reads busy before its ensure runs" to close
 * the race with a suspend in flight (sandbox/substrate/sweep.ts). A resume
 * and a recovery have written it already. A wait that saw no room wrote
 * the run PENDING, so IN_PROGRESS is written again once room comes.
 *
 * It runs inside the attempt's cancellable scope, so a pause while it
 * waits is the attempt's monitor's to take: the scope is cancelled, the
 * pause branch writes PAUSED and waits for resume, and the next attempt
 * asks again. Behind its own `patched()` id and the first ask's conditions,
 * so a history from before it replays as recorded.
 */
async function askBeforeCarryingOn(
  input: InvokeAgentExecutionWorkflowInput,
  signals: SignalBuffers,
  writeWorking: boolean,
  place: SharedPlace,
): Promise<void> {
  const ask = placeAskOf(input);
  if (ask === undefined || (ask.kind === "sandbox" && !patched(SANDBOX_REENSURE_PATCH_ID))) {
    return;
  }
  if (writeWorking) {
    await persistResumedStatus(input.execution_id);
  }
  const wait = await askForRoom(input, ask, signals, "in-attempt", place);
  if (wait.waited) {
    await persistResumedStatus(input.execution_id);
  }
}

/**
 * The caller's class when the turn's sandbox is the workflow's to ask
 * for: a CLOUD target whose input carries it. Undefined otherwise.
 */
function sandboxCallerClassOf(input: InvokeAgentExecutionWorkflowInput): string | undefined {
  return input.execution_target === ExecutionTarget.CLOUD ? input.caller_class : undefined;
}

/** What a turn asks for before a runner invocation: its sandbox, or a place on a shared runner. */
type PlaceAsk =
  | { readonly kind: "sandbox"; readonly callerClass: string }
  | { readonly kind: "shared"; readonly callerClass: string };

/**
 * The ask a turn makes before its runner invocations (module header): a
 * place for a turn a shared runner serves, which never asks for a sandbox;
 * a sandbox when `sandboxCallerClassOf` says so; nothing otherwise.
 */
function placeAskOf(input: InvokeAgentExecutionWorkflowInput): PlaceAsk | undefined {
  if (input.runner === "shared") {
    return { kind: "shared", callerClass: input.caller_class ?? "" };
  }
  const callerClass = sandboxCallerClassOf(input);
  return callerClass === undefined ? undefined : { kind: "sandbox", callerClass };
}

/** Whether the turn holds a place on a shared runner, which it gives back when it parks or ends. */
interface SharedPlace {
  held: boolean;
}

/**
 * Gives back a shared turn's place (../shared-turn.ts), if it holds one: on
 * a non-cancellable scope, so a pause, a cancel or the workflow's end
 * cannot skip it. A failure after the activity's retries is logged; the
 * composition's freshness rule frees the place.
 */
async function releaseSharedPlace(
  input: InvokeAgentExecutionWorkflowInput,
  place: SharedPlace,
): Promise<void> {
  if (!place.held) {
    return;
  }
  place.held = false;
  try {
    await CancellationScope.nonCancellable(() =>
      sharedTurnActivities[RELEASE_SHARED_TURN_ACTIVITY_NAME]({
        execution_id: input.execution_id,
        caller_class: input.caller_class ?? "",
      }),
    );
  } catch (error) {
    log.warn("Releasing a shared turn's place failed (non-critical)", {
      executionId: input.execution_id,
      error: errorMessage(error),
    });
  }
}

/** What one wait for room came to. */
interface RoomWait {
  /** Whether the last ask followed a "no room", so the run was written PENDING. */
  readonly waited: boolean;
}

/**
 * Asks for the turn's sandbox until any answer but "no room" or the
 * input's limit (waitForSandboxRoom's doc). `pauses` says who takes a
 * pause while it waits: "here", before the turn's first attempt, where no
 * pause monitor runs; or "in-attempt", inside an attempt's scope, whose
 * monitor takes it and cancels the backoff's sleep. It also says whose
 * memory kill an `out_of_memory` answer is (module header): in an attempt,
 * this turn's, which ends it; before the first attempt, an earlier one's,
 * so it asks once more, and a second such answer ends the turn.
 */
async function askForRoom(
  input: InvokeAgentExecutionWorkflowInput,
  ask: PlaceAsk,
  signals: SignalBuffers,
  pauses: "here" | "in-attempt",
  place: SharedPlace,
): Promise<RoomWait> {
  const executionId = input.execution_id;
  const limitSeconds = input.sandbox_wait_seconds ?? DEFAULT_SANDBOX_WAIT_SECONDS;
  let pauseCycles = 0;
  let since: number | undefined;
  let attempt = 0;
  let askedAgainAfterKill = false;

  for (;;) {
    const outcome =
      ask.kind === "shared"
        ? await admitSharedTurn(input, ask.callerClass, since, place)
        : await ensureTurnSandbox(input, ask.callerClass, since);
    if (outcome === "out_of_memory" && patched(SANDBOX_OUT_OF_MEMORY_PATCH_ID)) {
      if (pauses === "here" && !askedAgainAfterKill) {
        // Killed before this turn ran anything: the driver left it asleep,
        // so one more ask wakes it, and this turn is never blamed for it.
        askedAgainAfterKill = true;
        log.info("A run's sandbox was killed for its memory before the turn; asking for it again", {
          executionId,
          sessionId: input.session_id,
        });
        continue;
      }
      log.info("A run's sandbox was killed for exceeding its memory limit; ending the turn", {
        executionId,
        sessionId: input.session_id,
      });
      throw new SandboxOutOfMemory();
    }
    if (outcome === "not_carried" && patched(SANDBOX_NOT_CARRIED_PATCH_ID)) {
      log.info("A run's sandbox cannot be carried to this server's runner; ending the turn", {
        executionId,
        sessionId: input.session_id,
      });
      throw new SandboxNotCarried();
    }
    if (outcome !== "no_room") {
      if (since !== undefined) {
        log.info("A run's wait for a sandbox ended", {
          executionId,
          waitedMs: Date.now() - since,
          outcome,
        });
      }
      return { waited: since !== undefined };
    }

    const now = Date.now();
    if (since === undefined) {
      since = now;
      log.info("A run is waiting for a sandbox", {
        executionId,
        sessionId: input.session_id,
        limitSeconds,
      });
    }
    const waitedMs = now - since;
    if (waitedMs >= limitSeconds * 1000) {
      log.info("A run's wait for a sandbox ended", {
        executionId,
        waitedMs,
        outcome: "ran_out",
      });
      throw ask.kind === "shared"
        ? new SandboxWaitRanOut(limitSeconds, waitedMs, sharedWaitRanOutCopy(limitSeconds))
        : new SandboxWaitRanOut(limitSeconds, waitedMs);
    }

    if (signals.pauseQueue.length === 0) {
      await persistWaitingStatus(executionId, waitingPhaseText(ask));
    }
    attempt++;
    if (pauses === "in-attempt") {
      // The attempt's pause monitor takes a pause and cancels this sleep.
      await sleep(sandboxWaitBackoffMs(attempt));
      continue;
    }
    const pauseRequested = await condition(
      () => signals.pauseQueue.length > 0,
      sandboxWaitBackoffMs(attempt),
    );
    if (!pauseRequested) {
      continue;
    }

    const reason = signals.pauseQueue.shift() ?? "";
    pauseCycles++;
    log.info("Paused while waiting for a sandbox; waiting for resume signal", {
      executionId,
      reason,
      pauseCycle: pauseCycles,
    });
    await persistFinalStatus(
      executionId,
      create(RunStatusSchema, {
        phase: RunPhase.RUN_PAUSED,
        stopCause: "user",
      }),
      "Failed to persist PAUSED status (non-fatal)",
    );
    await signals.consumeResume();
    endIfTurnIsFull(executionId, "a resume", pauseCycles);
    log.info("Resumed; waiting for a sandbox again", { executionId, pauseCycle: pauseCycles });
    await persistWaitingStatus(executionId, waitingPhaseText(ask));
    since = undefined;
    attempt = 0;
  }
}

/** The run's phase text while the turn waits (../sandbox-wait.ts, ../shared-turn.ts). */
function waitingPhaseText(ask: PlaceAsk): string {
  return ask.kind === "shared" ? SHARED_WAITING_PHASE_TEXT : SANDBOX_WAITING_PHASE_TEXT;
}

/**
 * One ask for a place on a shared runner (../shared-turn.ts), answered in
 * the sandbox ensure's words so the wait loop reads both alike: `ready`
 * and `unbounded` go on (only `ready` holds a place to give back),
 * `no_room` waits, and a failure after the activity's retries is logged
 * and goes on, as a failed sandbox ensure does; a cancellation propagates.
 */
async function admitSharedTurn(
  input: InvokeAgentExecutionWorkflowInput,
  callerClass: string,
  waitingSince: number | undefined,
  place: SharedPlace,
): Promise<SandboxEnsureOutcome> {
  let outcome: SharedTurnAdmissionOutcome;
  try {
    outcome = await sharedTurnActivities[ADMIT_SHARED_TURN_ACTIVITY_NAME]({
      execution_id: input.execution_id,
      caller_class: callerClass,
      ...(waitingSince !== undefined ? { waiting_since_ms: waitingSince } : {}),
    });
  } catch (error) {
    if (isCancellation(error)) {
      throw error;
    }
    log.warn("Asking for a shared turn's place failed (non-critical)", {
      executionId: input.execution_id,
      error: errorMessage(error),
    });
    return "failed";
  }
  switch (outcome) {
    case "ready":
      place.held = true;
      return "ready";
    case "unbounded":
      return "skipped";
    case "no_room":
      return "no_room";
    case "failed":
      return "failed";
    default: {
      const unknown: never = outcome;
      log.warn("A shared turn's place was answered with an unknown word; going on", {
        executionId: input.execution_id,
        outcome: String(unknown),
      });
      return "failed";
    }
  }
}

/**
 * One ask for the turn's sandbox. A failure after the activity's retries
 * is a provisioning failure like any other (`failed`: logged, and the turn
 * goes on); a cancellation propagates.
 */
async function ensureTurnSandbox(
  input: InvokeAgentExecutionWorkflowInput,
  callerClass: string,
  waitingSince: number | undefined,
): Promise<SandboxEnsureOutcome> {
  try {
    return await sandboxActivities[ENSURE_SESSION_SANDBOX_ACTIVITY_NAME]({
      execution_id: input.execution_id,
      caller_class: callerClass,
      ...(input.routine_id !== undefined ? { routine_id: input.routine_id } : {}),
      ...(input.caller_identity_id !== undefined
        ? { caller_identity_id: input.caller_identity_id }
        : {}),
      ...(waitingSince !== undefined ? { waiting_since_ms: waitingSince } : {}),
    });
  } catch (error) {
    if (isCancellation(error)) {
      throw error;
    }
    log.warn("Ensuring the turn's sandbox failed (non-critical)", {
      executionId: input.execution_id,
      error: errorMessage(error),
    });
    return "failed";
  }
}

/**
 * GenerateSessionSubject: fire-and-forget, non-blocking (issue #665). A
 * reconcile turn sends no message, so it has nothing to title the session
 * from and schedules nothing.
 */
function fireGenerateSessionSubject(
  activityTaskQueue: string,
  input: InvokeAgentExecutionWorkflowInput,
): void {
  if (input.reconcile_file_review === true) {
    return;
  }
  const executionId = input.execution_id;
  const argument: GenerateSessionSubjectInput = {
    execution_id: executionId,
    ...runCredentialFields(input),
  };
  const subjectProxy = newSubjectProxy(activityTaskQueue);
  void (async () => {
    try {
      await subjectProxy[GENERATE_SESSION_SUBJECT_ACTIVITY_NAME](argument);
    } catch (error) {
      log.warn("Session subject generation failed (non-critical)", {
        executionId,
        error: errorMessage(error),
      });
    }
  })();
}

/**
 * CloseFileReview, first in a message turn's workflow (module header):
 * the previous turn's still-undecided edits are kept. Non-critical: a
 * failure is logged and the turn runs, because the previous turn's sets
 * are already outside the decision window (the decision refuses them once
 * this message is the newest) and the close only records it. A
 * cancellation propagates, so the cancellation path runs as for any
 * other step. A reconcile turn closes nothing: it sends no message, so no
 * window moved.
 */
async function closePreviousFileReview(
  input: InvokeAgentExecutionWorkflowInput,
): Promise<void> {
  if (input.reconcile_file_review === true) {
    return;
  }
  try {
    await localActivities[CLOSE_FILE_REVIEW_ACTIVITY_NAME](
      input.execution_id,
      input.session_id,
    );
  } catch (error) {
    if (isCancellation(error)) {
      throw error;
    }
    log.warn("Closing the previous turn's file review failed (non-critical)", {
      executionId: input.execution_id,
      error: errorMessage(error),
    });
  }
}

// ─── The shared pause/recovery loop ─────────────────────────────────────

/**
 * The one rule of the turn's length (module header, ../turn-length.ts):
 * before the turn does more work after a person's act (`after`: an
 * answered ask or a resume), it checks that its history has room, and a
 * full one throws TurnTooLong, which the flow's ending writes as the
 * limit. The turn is about to outgrow what Temporal keeps for one
 * workflow, so it ends itself before the engine terminates it with no
 * ending at all. `cycle` is the act's number, for the log only.
 */
function endIfTurnIsFull(
  executionId: string,
  after: "an answer" | "a resume",
  cycle: number,
): void {
  const history = workflowInfo();
  if (!turnHistoryFull(history)) {
    return;
  }
  log.error("The turn's history is full; ending it at its length limit", {
    executionId,
    after,
    cycle,
    historyLength: history.historyLength,
    historySize: history.historySize,
  });
  throw new TurnTooLong();
}

interface PauseRecoveryOptions {
  readonly executionId: string;
  readonly activityLabel: DeterministicStateActivityName;
  readonly signals: SignalBuffers;
  readonly isWorkflowCancelled: () => boolean;
  /** Runs when the turn parks on a pause, before it waits for resume (a shared turn gives back its place). */
  readonly onPark: () => Promise<void>;
  readonly executeWithHitl: () => Promise<RunnerActivityResult>;
}

/**
 * The outer loop of every harness's turn, parameterized by harness: each
 * attempt runs the HITL loop in a cancellable scope with a
 * pause monitor; pause → persist PAUSED, wait for resume, re-invoke;
 * recoverable interruption → persist IN_PROGRESS, linear backoff,
 * re-invoke; anything else → wrapped failure. On completion, an
 * RUN_FAILED result persists the fallback FAILED status and
 * propagates as an error.
 */
async function runWithPauseAndRecovery(
  options: PauseRecoveryOptions,
): Promise<RunnerActivityResult> {
  const { executionId, activityLabel, signals, isWorkflowCancelled } = options;

  let finalResult: RunnerActivityResult;
  let pauseCycle = 0;
  let recoveryCycle = 0;
  const recoveryInstants: number[] = [];

  for (;;) {
    const attempt = await runPausableAttempt(
      executionId,
      signals,
      options.executeWithHitl,
    );

    if (attempt.error !== undefined && attempt.pauseRequested) {
      // Activity (or HITL wait) was cancelled FOR PAUSE — the checkpoint
      // is saved; block on resume, then re-invoke from it. A person's
      // pauses are never counted: the turn's history bounds them.
      pauseCycle++;

      log.info("Execution paused — checkpoint saved, waiting for resume signal", {
        executionId,
        pauseCycle,
      });

      // Defense-in-depth for the phase (the Pause RPC already set PAUSED)
      // and the stop's cause, which the runner cannot tell from a cancel's.
      await persistFinalStatus(
        executionId,
        create(RunStatusSchema, {
          phase: RunPhase.RUN_PAUSED,
          stopCause: "user",
        }),
        "Failed to persist PAUSED status (non-fatal)",
      );

      await options.onPark();
      await signals.consumeResume();
      endIfTurnIsFull(executionId, "a resume", pauseCycle);
      log.info("Resume signal received — restarting activity from checkpoint", {
        executionId,
        pauseCycle,
      });
      // Re-assert IN_PROGRESS after resume (a correcting write in the safe
      // direction; oss#869 tracks the root cause).
      // The PAUSED persist above carries no ordering
      // information: on a fast pause→resume it can land AFTER the Resume
      // RPC's IN_PROGRESS write and resurrect PAUSED — and no later
      // writer exists until the turn's terminal persist, so the
      // execution SHOWS paused while running. Because this workflow's
      // writes are sequential (the PAUSED persist completed before the
      // resume wait), this write always lands after the stale one and
      // heals it — the same defense idiom as persistInterruptedStatus.
      await persistResumedStatus(executionId);
      continue;
    }

    if (
      attempt.error instanceof SandboxWaitRanOut ||
      attempt.error instanceof SandboxNotCarried ||
      attempt.error instanceof SandboxOutOfMemory ||
      attempt.error instanceof TurnTooLong
    ) {
      // A resumed turn's wait for room ran out, its sandbox cannot be
      // carried, its sandbox was killed for its memory
      // (askBeforeCarryingOn), or the turn grew too long for one turn
      // (executeWithHitlLoop): it ends with its own cause and sentence,
      // never recovered into or wrapped as the runner activity's failure.
      throw attempt.error;
    }

    if (attempt.error !== undefined) {
      // Transient interruption: auto-resume from the persisted checkpoint
      // instead of dead-ending. Guarded on the workflow NOT being
      // cancelled so external cancellation is never swallowed.
      if (!isWorkflowCancelled() && isRecoverableActivityError(attempt.error)) {
        recoveryCycle++;
        // `Date.now()` is workflow time here, so a replay counts the same.
        const counted = countRecovery(recoveryInstants, Date.now());
        if (counted > MAX_RECOVERY_CYCLES) {
          log.error("Max recovery cycles reached, surfacing failure", {
            executionId,
            cycles: recoveryCycle,
            counted,
          });
          throw wrapActivityError(activityLabel, attempt.error);
        }
        log.warn("Execution interrupted (recoverable), resuming from checkpoint", {
          executionId,
          recoveryCycle,
          counted,
          error: errorMessage(attempt.error),
        });
        await persistInterruptedStatus(executionId);
        try {
          await sleep(recoveryBackoffMs(counted));
        } catch {
          // Sleep only rejects on cancellation — surface the ORIGINAL
          // interruption.
          throw wrapActivityError(activityLabel, attempt.error);
        }
        continue;
      }
      throw wrapActivityError(activityLabel, attempt.error);
    }

    finalResult = attempt.result!;
    break;
  }

  const finalPhase = getPhaseFromResult(finalResult);
  log.info("Agent execution completed - final slim status received", {
    executionId,
    phase: RunPhase[finalPhase],
    pauseCycles: pauseCycle,
  });

  if (finalPhase === RunPhase.RUN_FAILED) {
    const finalError = getErrorFromResult(finalResult);
    log.warn("Activity returned EXECUTION_FAILED -- failing the workflow", {
      executionId,
      error: finalError,
    });
    await persistFinalStatus(
      executionId,
      create(RunStatusSchema, {
        phase: RunPhase.RUN_FAILED,
        error: finalError,
      }),
      "Failed to persist fallback FAILED status",
    );
    throw new RunnerReportedFailure(finalError);
  }

  return finalResult;
}

interface AttemptOutcome {
  readonly result?: RunnerActivityResult;
  readonly error?: unknown;
  readonly pauseRequested: boolean;
}

/**
 * One cancellable attempt with a pause monitor: the monitor consumes ONE
 * queued pause signal and cancels the scope — cancelling both the
 * running activity AND any HITL approval wait inside it. If the attempt
 * finishes first, the monitor is released WITHOUT consuming, so a pause
 * that raced completion stays queued for the next attempt.
 */
async function runPausableAttempt(
  executionId: string,
  signals: SignalBuffers,
  execute: () => Promise<RunnerActivityResult>,
): Promise<AttemptOutcome> {
  let pauseRequested = false;
  let attemptDone = false;
  const scope = new CancellationScope();

  const monitor = (async () => {
    try {
      await condition(() => signals.pauseQueue.length > 0 || attemptDone);
    } catch {
      // EXTERNAL workflow cancellation rejects this condition in the
      // cancel activation itself, while the attempt's activity await
      // rejects only in a LATER activation (after the server processes
      // the cancel request). An uncaught rejection here would fail the
      // workflow task at the activation boundary and the server would
      // retry it forever.
      // The attempt's own rejection carries the cancellation signal.
      return;
    }
    if (!attemptDone && signals.pauseQueue.length > 0) {
      const reason = signals.pauseQueue.shift() ?? "";
      log.info("Pause signal received", { executionId, reason });
      pauseRequested = true;
      scope.cancel();
    }
  })();

  let result: RunnerActivityResult | undefined;
  let error: unknown;
  try {
    result = await scope.run(execute);
  } catch (e) {
    error = e;
  }
  attemptDone = true;
  await monitor;

  return error !== undefined
    ? { error, pauseRequested }
    : { result, pauseRequested };
}

// ─── The HITL loop ──────────────────────────────────────────────────────

interface HitlLoopOptions {
  readonly executionId: string;
  /** The run's session, whose log holds the turn's open gates. */
  readonly sessionId: string;
  readonly signals: SignalBuffers;
  /** Runs before the turn waits for a person's answer (a shared turn gives back its place). */
  readonly onPark: () => Promise<void>;
  readonly firstInvoke: () => Promise<RunnerActivityResult | null>;
  readonly reinvoke: (turnSeq: number) => Promise<RunnerActivityResult | null>;
  readonly nullResultMessage: string;
  readonly nullResultAfterApprovalMessage: string;
}

/**
 * Runs the agent activity and re-invokes it while the runner reports
 * WAITING_FOR_APPROVAL. The gate is the turn's open asks in its session's
 * log alone: file review never holds a turn (filereview/gate.ts). TurnSeq is the approvalCycle:
 * the runner mints the deterministic change-set id `executionId:turnSeq`
 * from it, so the file record stays idempotent across Temporal retries.
 *
 * The loop keeps its own position in the answer ledger (`answersCounted`):
 * an empty gate with an answer past it was answered before the workflow
 * looked, and an open gate waits for an answer past the read's own
 * position. Both rest on the one signal the answer pipeline sends, once the
 * run's last open ask is answered (domain/session/hitl/answer.ts,
 * `signalWhenResolved`): the runner has stopped when the loop reads, so if
 * the read finds an ask open, every answer before it was an earlier ask's.
 */
async function executeWithHitlLoop(
  options: HitlLoopOptions,
): Promise<RunnerActivityResult> {
  const { executionId, signals } = options;

  let answersCounted = signals.answers();
  let result = await options.firstInvoke();
  if (result === null || result === undefined) {
    log.error("Agent activity returned NULL status", { executionId });
    throw new Error(options.nullResultMessage);
  }

  let phase = getPhaseFromResult(result);
  log.info("Activity returned slim status", {
    executionId,
    phase: RunPhase[phase],
  });

  let approvalCycle = 0;
  let zeroGateCycles = 0;
  while (phase === RunPhase.RUN_WAITING_FOR_APPROVAL) {
    approvalCycle++;
    endIfTurnIsFull(executionId, "an answer", approvalCycle);

    await persistFinalStatus(
      executionId,
      create(RunStatusSchema, {
        phase: RunPhase.RUN_WAITING_FOR_APPROVAL,
      }),
      "Failed to persist WAITING_FOR_APPROVAL status before signal wait (non-fatal)",
    );

    // Re-read the gate from the system of record; a read failure counts
    // as an open gate (wait for the signal — failing open would re-invoke
    // against an undecided gate).
    const answersBeforeRead = signals.answers();
    const gateCount = await readGateCount(executionId, options.sessionId);

    log.info("Execution waiting at HITL gate — waiting for approvalGateResolved signal", {
      executionId,
      cycle: approvalCycle,
      gateCount: gateCount ?? 1,
    });

    if (gateCount === 0) {
      if (signals.answers() > answersCounted) {
        // Answered before the turn waited (stigmer#3637): the gate is
        // empty because its asks were answered, which is the fast path.
        log.info("The gate was answered before the turn waited", {
          executionId,
          cycle: approvalCycle,
        });
        zeroGateCycles = 0;
      } else {
        // WAITING_FOR_APPROVAL with an empty gate and no answer is an
        // inconsistency the finalize contract should make impossible.
        // Tolerate a few consecutive occurrences (transient read race)
        // then fail fast, rather than tight-looping the full activity
        // until the turn's history is full.
        zeroGateCycles++;
        if (zeroGateCycles > MAX_ZERO_GATE_CYCLES) {
          log.error(
            "WAITING_FOR_APPROVAL with empty HITL gate across consecutive cycles — failing fast to avoid a tight re-invocation loop",
            { executionId, cycle: approvalCycle, zeroGateCycles },
          );
          throw new Error(
            `execution stuck in WAITING_FOR_APPROVAL with an empty HITL gate after ${zeroGateCycles} consecutive cycles - gate propagation is broken`,
          );
        }
        log.warn(
          "HITL gate is empty but phase is WAITING_FOR_APPROVAL — re-invoking (bounded) to resolve inconsistency",
          { executionId, cycle: approvalCycle, zeroGateCycles },
        );
      }
    } else {
      zeroGateCycles = 0;
      await options.onPark();
      if (!patched(HITL_FRESH_ANSWER_PATCH_ID)) {
        await signals.consumeApprovalGateResolved();
      } else if (gateCount === undefined) {
        // An unread gate may have been answered before the read: an
        // answer since the last cycle is taken, not waited for again.
        await signals.waitForAnswer(answersCounted);
      } else {
        // An open ask: every answer before the read was an earlier ask's.
        await signals.waitForAnswer(answersBeforeRead);
      }
      log.info("Received approvalGateResolved signal", {
        executionId,
        cycle: approvalCycle,
      });
    }
    answersCounted = signals.answers();

    log.info("Re-invoking agent after HITL gate resolved", {
      executionId,
      cycle: approvalCycle,
    });

    result = await options.reinvoke(approvalCycle);
    if (result === null || result === undefined) {
      log.error("Agent activity returned NULL status after approval", { executionId });
      throw new Error(options.nullResultAfterApprovalMessage);
    }

    phase = getPhaseFromResult(result);
    log.info("Activity returned slim status after approval", {
      executionId,
      phase: RunPhase[phase],
      cycle: approvalCycle,
    });
  }

  return result;
}

// ─── Failure/cancellation cleanup ───────────────────────────────────────

/**
 * FAILED persist on the system-error path. The worker-shutdown shapes
 * persist the honest platform-failure copy instead of raw Temporal
 * internals ("Worker is shutting down and this activity did not complete
 * in time" reached users in the 2026-08-08 incident, #776) — the raw text
 * stays in the workflow log; status.error is a user surface, and the
 * phase with its stop's cause is the turn's end in the session's log. A
 * drained turn the workflow gave up continuing ends the same way: the
 * runner wrote no ending of its own (stigmer#2428), so this is it.
 */
async function updateStatusOnFailure(
  executionId: string,
  originalError: unknown,
): Promise<void> {
  log.info("Updating execution status to FAILED", { executionId });

  if (originalError instanceof SandboxWaitRanOut) {
    // No sandbox had room within the limit: the person's sentence, under
    // the platform's cause and its own kind (../sandbox-wait.ts).
    await failurePathActivities[UPDATE_EXECUTION_STATUS_ACTIVITY_NAME](
      executionId,
      toJson(
        RunStatusSchema,
        create(RunStatusSchema, {
          phase: RunPhase.RUN_FAILED,
          error: originalError.message,
          stopCause: SANDBOX_WAIT_STOP_CAUSE,
          stopDetail: { kind: SANDBOX_WAIT_STOP_KIND },
        }),
      ),
    );
    log.info("Updated execution status to FAILED", { executionId });
    return;
  }

  if (originalError instanceof SandboxNotCarried) {
    // The sandbox's files could not be carried to this server's runner:
    // the person's sentence, as the platform's fault (../sandbox-wait.ts).
    await failurePathActivities[UPDATE_EXECUTION_STATUS_ACTIVITY_NAME](
      executionId,
      toJson(
        RunStatusSchema,
        create(RunStatusSchema, {
          phase: RunPhase.RUN_FAILED,
          error: originalError.message,
          stopCause: "failed",
          stopDetail: { kind: "internal" },
        }),
      ),
    );
    log.info("Updated execution status to FAILED", { executionId });
    return;
  }

  if (originalError instanceof SandboxOutOfMemory) {
    // The sandbox was killed for exceeding its memory limit while the turn
    // was alive: the person's sentence, as the turn's own failure, under its
    // own kind (../sandbox-wait.ts).
    await failurePathActivities[UPDATE_EXECUTION_STATUS_ACTIVITY_NAME](
      executionId,
      toJson(
        RunStatusSchema,
        create(RunStatusSchema, {
          phase: RunPhase.RUN_FAILED,
          error: originalError.message,
          stopCause: SANDBOX_OUT_OF_MEMORY_STOP_CAUSE,
          stopDetail: { kind: SANDBOX_OUT_OF_MEMORY_STOP_KIND },
        }),
      ),
    );
    log.info("Updated execution status to FAILED", { executionId });
    return;
  }

  const shutdown = endsAsWorkerShutdown(originalError);
  // A stall the model owed, given up: the runner's own stall copy and the
  // stall's cause, as a stall the runner ended itself would read.
  const modelStall = modelStallCopyOf(originalError);
  const statusError = shutdown
    ? WORKER_SHUTDOWN_STATUS_ERROR
    : modelStall ?? errorMessage(originalError);

  // The runner's own failure already carries its cause (its terminal
  // table's stop_cause); every other failure is the workflow's to name.
  const stopCause =
    originalError instanceof RunnerReportedFailure
      ? ""
      : shutdown
        ? "infrastructure"
        : modelStall !== undefined
          ? "timeout"
          : "failed";
  // The cause's kind, as the runner's terminal table names its own: a lost
  // runner, a stall, or the platform's fault.
  const stopKind = stopCause === "infrastructure" ? "runner_lost" : stopCause === "timeout" ? "stalled" : "internal";
  const failedStatus = create(RunStatusSchema, {
    phase: RunPhase.RUN_FAILED,
    error: statusError,
    stopCause,
    ...(stopCause !== "" ? { stopDetail: { kind: stopKind } } : {}),
  });

  const preserveExistingError = isScheduleToStartTimeout(originalError);
  await failurePathActivities[UPDATE_EXECUTION_STATUS_ACTIVITY_NAME](
    executionId,
    toJson(RunStatusSchema, failedStatus),
    preserveExistingError,
  );
  log.info("Updated execution status to FAILED", { executionId });
}

/**
 * The ending of a turn that grew too long for one turn (../turn-length.ts):
 * RUN_TERMINATED, `budget_reached` / `turn_length`, the person's sentence
 * as status.error, through the failure path's activity as
 * updateStatusOnFailure writes. A write that fails after its retries is
 * logged, and the workflow ends as it would have.
 */
async function persistTurnLengthEnd(
  executionId: string,
  ending: TurnTooLong,
): Promise<void> {
  try {
    await failurePathActivities[UPDATE_EXECUTION_STATUS_ACTIVITY_NAME](
      executionId,
      toJson(
        RunStatusSchema,
        create(RunStatusSchema, {
          phase: RunPhase.RUN_TERMINATED,
          error: ending.message,
          stopCause: TURN_LENGTH_STOP_CAUSE,
          stopDetail: { kind: TURN_LENGTH_STOP_KIND },
        }),
      ),
    );
    log.info("Updated execution status to TERMINATED at the turn's length limit", { executionId });
  } catch (error) {
    log.error("Failed to update execution status", {
      error: errorMessage(error),
    });
  }
}

/**
 * Cancellation cleanup on a non-cancellable scope: the persist is
 * best-effort, and the execution must reach CANCELLED regardless.
 */
async function handleCancellation(executionId: string): Promise<void> {
  await CancellationScope.nonCancellable(async () => {
    await updateStatusOnCancellation(executionId);
  });
}

/**
 * CANCELLED persist. Deliberately sets NO status.error: a user-initiated
 * cancel is a quiet terminal state, not a failure (stigmer#282) — display
 * layers key error styling on phase, so a sentinel here would render the
 * stop as a red failure. The stop's cause, `user`, is what the session's
 * log says of it. Regular activity for the same replay-safety reasons as
 * updateStatusOnFailure.
 */
async function updateStatusOnCancellation(executionId: string): Promise<void> {
  const cancelledStatus = create(RunStatusSchema, {
    phase: RunPhase.RUN_CANCELLED,
    stopCause: "user",
  });

  try {
    await failurePathActivities[UPDATE_EXECUTION_STATUS_ACTIVITY_NAME](
      executionId,
      toJson(RunStatusSchema, cancelledStatus),
    );
    log.info("Updated execution status to CANCELLED", { executionId });
  } catch (error) {
    log.warn("Failed to update execution status to CANCELLED", {
      executionId,
      error: errorMessage(error),
    });
  }
}

// ─── Local-activity helpers ─────────────────────────────────────────────

/**
 * Fallback status persist (LOCAL activity — the regular/local split is
 * part of the history contract): safe to call when the runner already persisted
 * via gRPC — the merge is idempotent for identical data.
 */
async function persistFinalStatus(
  executionId: string,
  status: RunStatus,
  warnMessage: string,
): Promise<void> {
  try {
    await localActivities[UPDATE_EXECUTION_STATUS_ACTIVITY_NAME](
      executionId,
      toJson(RunStatusSchema, status),
    );
    log.info("Persisted final status via fallback", {
      executionId,
      phase: RunPhase[status.phase],
    });
  } catch (error) {
    log.warn(warnMessage, { executionId, error: errorMessage(error) });
  }
}

/**
 * Re-asserts IN_PROGRESS while the workflow re-invokes an interrupted
 * turn. A runner writes no ending for an interruption the workflow
 * continues (stigmer#2428); this write is the defence for one that does
 * (runner and server are released apart), and the server's merge keeps a terminal
 * phase it already holds. Phase-only (no appended message) to stay
 * idempotent across recovery cycles.
 */
async function persistInterruptedStatus(executionId: string): Promise<void> {
  await persistFinalStatus(
    executionId,
    create(RunStatusSchema, {
      phase: RunPhase.RUN_IN_PROGRESS,
    }),
    "Failed to persist interrupted/resuming status (non-fatal)",
  );
}

/**
 * The run while its turn waits for a sandbox with room: PENDING, with the
 * waiting phase text as its setup progress (the merge clears it once the
 * phase leaves PENDING). Through the platform writer, so it moves a
 * recovered run's IN_PROGRESS back to PENDING; a terminal run is latched
 * by the merge.
 */
async function persistWaitingStatus(executionId: string, phaseText: string): Promise<void> {
  await persistFinalStatus(
    executionId,
    create(RunStatusSchema, {
      phase: RunPhase.RUN_PENDING,
      setupProgress: { currentPhase: phaseText },
    }),
    "Failed to persist the waiting-for-a-sandbox status (non-fatal)",
  );
}

/**
 * Re-asserts IN_PROGRESS after a resume, healing the stale-PAUSED write
 * the pause branch's defense persist can land over a fast resume's
 * IN_PROGRESS (oss#869; a correcting write in the safe direction,
 * mirroring persistInterruptedStatus's idiom). Phase-only and idempotent
 * across pause cycles; best-effort like every defense persist.
 */
async function persistResumedStatus(executionId: string): Promise<void> {
  await persistFinalStatus(
    executionId,
    create(RunStatusSchema, {
      phase: RunPhase.RUN_IN_PROGRESS,
    }),
    "Failed to persist resumed status (non-fatal)",
  );
}

/**
 * The turn's open gates (module header, HITL loop), counted from the
 * session's log by CountOpenGates (filereview/gate.ts). A failed count is
 * undefined, which the loop treats as an open gate, so the turn waits for
 * the signal.
 */
async function readGateCount(
  executionId: string,
  sessionId: string,
): Promise<number | undefined> {
  try {
    return await localActivities[COUNT_OPEN_GATES_ACTIVITY_NAME](executionId, sessionId);
  } catch (error) {
    if (isCancellation(error)) {
      throw error;
    }
    log.warn(
      "Failed to count the turn's open gates (non-fatal, will wait for signal)",
      { executionId, error: errorMessage(error) },
    );
    return undefined;
  }
}

// ─── Error classification ───────────────────────────────────────────────

/**
 * Whether an activity error is a transient interruption the execution can
 * resume from (re-invoking resumes the harness's own state, keyed by the
 * thread), as opposed to a genuine failure.
 *
 * Recoverable: a HEARTBEAT timeout (the worker stopped heartbeating
 * because it crashed, slept, or was reaped mid-run), an infrastructure
 * cancellation that is NOT a user pause (the pause branch handles those)
 * and NOT an external workflow cancellation (the caller guards on the
 * workflow-cancelled flag), a worker-shutdown drain (#776), and a turn that
 * stopped itself so the workflow continues it (stigmer#2428). NOT
 * recoverable: SCHEDULE_TO_START / START_TO_CLOSE timeouts
 * and application errors — re-invoking those would not change the
 * outcome.
 */
function isRecoverableActivityError(error: unknown): boolean {
  const timeout = findInCauseChain(error, TimeoutFailure);
  if (timeout !== undefined) {
    return timeout.timeoutType === TimeoutType.HEARTBEAT;
  }
  return isCancellation(error) || isWorkerShutdown(error) || isTurnContinuation(error);
}

/**
 * Wraps activity errors with operator-actionable context. The prefix copy
 * is OURS and wire contract; the "Original error:" tail carries the
 * SDK-authored failure text.
 */
function wrapActivityError(activityName: string, error: unknown): Error {
  const original = errorMessage(error);
  const timeout = findInCauseChain(error, TimeoutFailure);
  if (timeout !== undefined) {
    switch (timeout.timeoutType) {
      case TimeoutType.SCHEDULE_TO_START:
        return new Error(
          `activity '${activityName}' failed: No worker available to execute activity. ` +
            "This usually means:\n" +
            "1. the Stigmer runner is not running\n" +
            "2. the runner failed to start (check runner logs for startup errors)\n" +
            "3. the runner is not connected to Temporal\n" +
            `Original error: ${original}`,
          { cause: error },
        );
      case TimeoutType.HEARTBEAT:
        return new Error(
          `activity '${activityName}' failed: Activity stopped sending heartbeat (worker may have crashed). ` +
            "Check runner logs for errors. " +
            `Original error: ${original}`,
          { cause: error },
        );
      case TimeoutType.START_TO_CLOSE:
        return new Error(
          `activity '${activityName}' failed: Activity execution timed out. ` +
            "The activity started but did not complete within the timeout period. " +
            "Check runner logs for details. " +
            `Original error: ${original}`,
          { cause: error },
        );
      default:
        return new Error(
          `activity '${activityName}' failed with timeout (type: ${goTimeoutTypeName(timeout.timeoutType)}). ` +
            "Check runner logs for details. " +
            `Original error: ${original}`,
          { cause: error },
        );
    }
  }

  if (findInCauseChain(error, ApplicationFailure) !== undefined) {
    return new Error(
      `activity '${activityName}' failed with application error: ${original}. ` +
        "Check runner logs for detailed error information.",
      { cause: error },
    );
  }

  return new Error(
    `activity '${activityName}' failed: ${original}. ` +
      "Check runner logs for details. " +
      `Original error: ${original}`,
    { cause: error },
  );
}

/**
 * Renders a timeout type in the copy's own spelling
 * ("ScheduleToClose", not the TS SDK's "SCHEDULE_TO_CLOSE"), which the
 * wrapped copy pins. Only the default
 * branch of wrapActivityError reaches this (no proxy configures a
 * ScheduleToClose timeout today).
 */
function goTimeoutTypeName(timeoutType: TimeoutType | undefined): string {
  switch (timeoutType) {
    case TimeoutType.START_TO_CLOSE:
      return "StartToClose";
    case TimeoutType.SCHEDULE_TO_START:
      return "ScheduleToStart";
    case TimeoutType.SCHEDULE_TO_CLOSE:
      return "ScheduleToClose";
    case TimeoutType.HEARTBEAT:
      return "Heartbeat";
    default:
      return "Unspecified";
  }
}

function findInCauseChain<T extends Error>(
  error: unknown,
  ctor: new (...args: never[]) => T,
): T | undefined {
  for (
    let e: unknown = error;
    e instanceof Error;
    e = (e as { cause?: unknown }).cause
  ) {
    if (e instanceof ctor) {
      return e;
    }
  }
  return undefined;
}

/**
 * The dispatch-resolved activity queue, pinned in the workflow memo at
 * creation. The fallback should never be reached for a workflow the
 * engine client created.
 */
function getActivityTaskQueue(): string {
  const memoValue = workflowInfo().memo?.[MEMO_ACTIVITY_TASK_QUEUE];
  if (typeof memoValue === "string" && memoValue !== "") {
    return memoValue;
  }
  return DEFAULT_ACTIVITY_TASK_QUEUE;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
