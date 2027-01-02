/**
 * Server-side activity implementations for the agent-execution worker: the
 * status merge (UpdateExecutionStatus), the count of a waiting turn's open
 * gates (CountOpenGates), the close of the previous turn's file review
 * (CloseFileReview), the ensure of the turn's sandbox
 * (EnsureSessionSandbox) and the start of a session's queued turn
 * (StartQueuedTurn).
 *
 * Payload boundary: statuses and
 * executions cross as proto-JSON — the TS default payload converter
 * cannot serialize the bigint int64 fields of typed messages. These
 * payloads are SERVER-INTERNAL (this worker's workflow is the only
 * caller; histories never cross editions), so only the activity
 * NAMES are byte-pinned.
 *
 * UpdateExecutionStatus is the worker acting on the server's own behalf:
 * the invoke workflow's fallback writes (FAILED when a runner fails
 * without persisting, the IN_PROGRESS re-assertions on recovery and
 * resume, the CANCELLED fallback, the defense-in-depth PAUSED and
 * WAITING_FOR_APPROVAL persists). When a failure write asks to preserve a
 * pre-stamped error (a schedule-to-start timeout after sandbox
 * provisioning failed), the activity keeps the run's existing non-empty
 * `status.error` instead of overwriting it with the timeout text. Like
 * every other server-internal call
 * — the schedule clock's fires, the reconciler's deletes, the HITL
 * forwarders — it rides the in-process transport (boot/inprocess.ts),
 * whose position-1 interceptor mints the `internal` caller class the
 * Authorize step honors and whose chain runs the runner's
 * exact updateStatus handler: the domain's single atomic merge
 * chokepoint plus the composed status hooks, so the activity and the
 * runner's gRPC path can never
 * diverge on merge semantics. The activity therefore builds NO identity of
 * its own: a direct domain call with the chassis's trusted-local WIRE
 * identity (`user`-class) has no grant under an enforcing Authorizer, and
 * would leave every runner failure a hung, never-FAILED execution
 * (stigmer#979).
 *
 * CountOpenGates is the workflow's HITL wait condition: the number of the
 * turn's tool uses that wait in its session's log (an ask no answer and
 * no result closed, store/session-events.ts `openGates`), the same fact
 * an answer reads before it signals the turn (domain/session/hitl/
 * answer.ts), so the two never disagree about whether the turn may
 * resume. The session is the workflow input's, or the run's own when an
 * input carried none; a run in no session has no log and no open gate. A
 * store fault fails the activity, and the workflow then waits for the
 * signal.
 *
 * CloseFileReview is the server's own policy write, as the auto-keeps
 * inside the status merge are: once this turn's message is in the log,
 * the previous turn's still-undecided edits are kept
 * (domain/run/filereview/autokeep.ts keepOutdatedSets), in one run write
 * that appends their `decided` events (domain/session/events/
 * run-writes.ts). The previous turn is the run of
 * the `user.message` before this run's own: one read for this run's
 * message, one for the message before it. A run whose message is not in
 * the log (no session, or a reconcile turn, whose workflow never calls
 * it), a first turn and a previous turn since deleted close nothing, and
 * a previous turn the session's log shows with nothing undecided is not
 * written (its decided events against the files its record captured,
 * domain/run/filereview/logged.ts), and the write decides again from the
 * log read under its lock. Idempotent, so a retry or a replay that runs
 * it again records nothing new.
 *
 * EnsureSessionSandbox is the turn's sandbox ensure
 * (sandbox/session-sandbox.ts `ensureSessionSandboxForExecution`), the
 * only one the server makes, run by the workflow before the turn's runner
 * activities on a CLOUD target, with the caller's facts from the workflow
 * input. It answers in one word (sandbox-wait.ts SandboxEnsureOutcome),
 * and the workflow asks again while the answer is `no_room`. The ensure
 * asks the driver to make room on "no room" (sandbox/make-room.ts), putting one idle sandbox to sleep
 * per ask, so a waiting run takes an idle sandbox's seat rather than
 * waiting out its idle window. Ensuring the sandbox can rightly take minutes (a
 * template being built, an actor settling), so the activity heartbeats
 * while it runs: a server that dies mid-ensure is retried in seconds. On
 * `no_room` it tells the session's live streams how long the turn has
 * waited (RunLiveness.awaiting_sandbox_for, the broker's kept liveness),
 * and on any other answer after a wait it sends a liveness without the
 * wait, so a stream stops counting while the runner starts. A run since
 * deleted has nothing to ensure.
 *
 * AdmitSharedTurn and ReleaseSharedTurn are a shared turn's place
 * (shared-turn.ts): the composed admission's answer
 * (extensions/shared-turn-admission.ts), `unbounded` with none composed,
 * and its release. The facts come from the run's row, never the input: the
 * run's organization and session are what the admission counts by. A run
 * since deleted is `unbounded` (nothing to count) and releases as a no-op.
 *
 * StartQueuedTurn is the workflow's last act: the start of the turn its
 * session's queued messages wait for (domain/run/queued-turn.ts), which
 * runs a whole run create in-process as the newest sender. Idempotent,
 * so a retry, a replay and the queue's own status observer start one turn
 * between them; a failure it cannot settle is thrown, for Temporal to
 * retry.
 *
 * The previous turn CloseFileReview closes is the run of the newest
 * `user.message` before this run's first that belongs to another run: a
 * message still queued (no run) or dropped is no turn, and a message this
 * run read while it worked is its own.
 */
import { create } from "@bufbuild/protobuf";
import type { JsonValue } from "@bufbuild/protobuf";
import { durationFromMs } from "@bufbuild/protobuf/wkt";
import { Context } from "@temporalio/activity";

import {
  RunSchema,
  RunStatusSchema,
} from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import type {
  RunUpdateStatusInput,
  UpdateStatusResponse,
} from "@stigmer/apis/ai/stigmer/agentic/run/v1/io_pb";
import { RunUpdateStatusInputSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/io_pb";
import type { Run } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunLivenessSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/event_pb";
import { SessionEventPreviewSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import type { Logger } from "../../boot/logger.js";
import { keepOutdatedSets } from "../../domain/run/filereview/autokeep.js";
import {
  FILE_REVIEW_DECIDED_TYPE,
  awaitsReview,
  decisionsOn,
  runReviewLogOf,
} from "../../domain/run/filereview/logged.js";
import type { RunReviewLog } from "../../domain/run/filereview/logged.js";
import { eventOf } from "../../domain/session/events/codec.js";
import type { SessionEventBroker } from "../../domain/session/events/broker.js";
import { updateRunAppendingEvents } from "../../domain/session/events/run-writes.js";
import { sessionIdOfRun } from "../../domain/session/events/transitions.js";
import type { AccountsByCaller } from "../../domain/identityaccount/resolve.js";
import type { AgentExecutionTemporalConfig } from "../../domain/run/temporal/config.js";
import { sessionIdOf } from "../../domain/run/target.js";
import type { SandboxLane } from "../../sandbox/lane.js";
import { ensureSessionSandboxForExecution } from "../../sandbox/session-sandbox.js";
import { ResourceNotFoundError } from "../../store/interface.js";
import type { Store } from "../../store/interface.js";
import {
  CLOSE_FILE_REVIEW_ACTIVITY_NAME,
  COUNT_OPEN_GATES_ACTIVITY_NAME,
  ENSURE_SESSION_SANDBOX_ACTIVITY_NAME,
  ADMIT_SHARED_TURN_ACTIVITY_NAME,
  RELEASE_SHARED_TURN_ACTIVITY_NAME,
  START_QUEUED_TURN_ACTIVITY_NAME,
  UPDATE_EXECUTION_STATUS_ACTIVITY_NAME,
} from "./names.js";
import type { SharedTurnAdmissionOutcome, SharedTurnInput } from "./shared-turn.js";
import type { SharedTurnAdmission } from "../../extensions/shared-turn-admission.js";
import type { EnsureSessionSandboxInput, SandboxEnsureOutcome } from "./sandbox-wait.js";
import type { QueuedTurnStarter } from "../../domain/run/queued-turn.js";
import { decodeRunStatusJson } from "./execution-json.js";

/**
 * The worker's own-behalf status edge — the agentexecution UpdateStatus
 * RPC reached over the in-process transport (the `InProcessClients`
 * surface in boot/inprocess.ts satisfies it). Method-segregated like the
 * other in-process edges (narrow client interfaces): the worker
 * needs exactly this one RPC.
 */
export interface ExecutionStatusWriter {
  updateStatus(
    input: RunUpdateStatusInput,
  ): Promise<UpdateStatusResponse>;
}

export interface AgentExecutionActivityDeps {
  readonly store: Store;
  readonly logger: Logger;
  /**
   * The in-process status edge, read per call: the worker factories are
   * built before the in-process wiring exists and run after it (the
   * composition root's requireInProcess idiom — a true cycle, resolved
   * lazily like the RunStarter's create edge).
   */
  readonly statusWriter: () => ExecutionStatusWriter;
  /** The fan-out of each session's event log: CloseFileReview's write appends `decided` events. */
  readonly sessionEventBroker: SessionEventBroker;
  /** Starts the turn a session's queued messages wait for (StartQueuedTurn). */
  readonly queuedTurns: QueuedTurnStarter;
  /** The sandbox lane EnsureSessionSandbox provisions through. */
  readonly sandboxLane: SandboxLane;
  /** Resolves a session's creator for its sandbox's credential; undefined under the trusted-local posture. */
  readonly personAccounts: AccountsByCaller | undefined;
  readonly temporalConfig: AgentExecutionTemporalConfig;
  /** The composed shared-turn admission (ExtensionDrivers.sharedTurnAdmission); undefined bounds nothing. */
  readonly sharedTurnAdmission?: SharedTurnAdmission;
  /** Records the activity's heartbeat; the running activity's own by default (a test passes its own). */
  readonly heartbeat?: () => void;
  /** The wall clock the wait's age is read on, epoch ms; Date.now by default. */
  readonly now?: () => number;
}

/** How often EnsureSessionSandbox heartbeats while the ensure runs (the workflow's proxy allows 30 s between two). */
export const ENSURE_SESSION_SANDBOX_HEARTBEAT_MS = 10_000;

/** The event that opens a message turn: the user message its run was created with. */
const TURN_MESSAGE_TYPE = "user.message";

/**
 * Builds the activity record the worker registers. Keys are the
 * byte-pinned activity names; runner-owned activities (declared in
 * `@stigmer/temporal-codecs/activity-names`) are deliberately NOT here — registering them would break queue-based
 * routing (worker.ts's queue architecture).
 */
export function createAgentExecutionActivities(
  deps: AgentExecutionActivityDeps,
): Record<string, (...args: never[]) => Promise<unknown>> {
  const { store, logger } = deps;

  return {
    /**
     * The atomic status merge, invoked as a regular activity (failure/
     * cancellation paths) AND a local activity (persistFinalStatus) —
     * one implementation serves both modes under one registered name.
     * The activity owns only the payload boundary (proto-JSON in, a typed
     * UpdateStatus input out); identity, authorization,
     * merge and hooks are the in-process lane's (module
     * header). A ConnectError from the lane — NotFound for a deleted
     * execution — IS the activity's failure.
     */
    [UPDATE_EXECUTION_STATUS_ACTIVITY_NAME]: async (
      executionId: string,
      statusJson: JsonValue,
      preserveExistingError = false,
    ): Promise<void> => {
      const status = decodeRunStatusJson(RunStatusSchema, statusJson);
      if (preserveExistingError) {
        const existingError = await existingRunError(store, executionId);
        if (existingError !== "") {
          status.error = existingError;
        }
      }
      await deps.statusWriter().updateStatus(
        create(RunUpdateStatusInputSchema, {
          runId: executionId,
          status,
        }),
      );
    },

    /** The turn's open gates in its session's log (module header). */
    [COUNT_OPEN_GATES_ACTIVITY_NAME]: async (
      executionId: string,
      sessionId: string,
    ): Promise<number> => {
      const session =
        sessionId !== ""
          ? sessionId
          : sessionIdOfRun(await store.getResource(ApiResourceKind.run, executionId, RunSchema));
      if (session === "") {
        return 0;
      }
      return (await store.sessionEvents.openGates(session, executionId)).length;
    },

    /**
     * Keeps the previous turn's still-undecided edits (module header).
     * The session is the run's own, from the workflow input.
     */
    [CLOSE_FILE_REVIEW_ACTIVITY_NAME]: async (
      executionId: string,
      sessionId: string,
    ): Promise<void> => {
      const previousRunId = await previousTurnRunId(store, sessionId, executionId);
      if (previousRunId === undefined) {
        return;
      }
      let kept = 0;
      try {
        const previous = await store.getResource(ApiResourceKind.run, previousRunId, RunSchema);
        const decided = await store.sessionEvents.list(sessionId, {
          order: "asc",
          runId: previousRunId,
          types: [FILE_REVIEW_DECIDED_TYPE],
          limit: DECIDED_READ_LIMIT,
        });
        if (decided.length < DECIDED_READ_LIMIT && !hasUndecidedSet(previous, runReviewLogOf(decided.map(eventOf)))) {
          return;
        }
        await updateRunAppendingEvents(
          deps,
          previousRunId,
          (run, session) => {
            const keeps = keepOutdatedSets(
              run.status?.fileChanges ?? [],
              previousRunId,
              runReviewLogOf(session.runEvents.map(eventOf)),
            );
            kept = keeps.length;
            return { last: keeps };
          },
          { runEventTypes: [FILE_REVIEW_DECIDED_TYPE] },
        );
      } catch (error) {
        // A previous turn deleted since its message was read has nothing
        // left to close.
        if (error instanceof ResourceNotFoundError) {
          return;
        }
        throw error;
      }
      logger.info("Closed the previous turn's file review: its undecided edits are kept", {
        executionId,
        previousExecutionId: previousRunId,
        decisions: kept,
      });
    },

    /** The turn's sandbox, ensured for the workflow (module header). */
    [ENSURE_SESSION_SANDBOX_ACTIVITY_NAME]: async (
      input: EnsureSessionSandboxInput,
    ): Promise<SandboxEnsureOutcome> => {
      let run: Run;
      try {
        run = await store.getResource(ApiResourceKind.run, input.execution_id, RunSchema);
      } catch (error) {
        if (error instanceof ResourceNotFoundError) {
          return "skipped";
        }
        throw error;
      }
      const heartbeat = deps.heartbeat ?? activityHeartbeat();
      const beat = setInterval(heartbeat, ENSURE_SESSION_SANDBOX_HEARTBEAT_MS);
      let outcome: SandboxEnsureOutcome;
      try {
        outcome = await ensureSessionSandboxForExecution(
          {
            store,
            logger,
            lane: deps.sandboxLane,
            temporalConfig: deps.temporalConfig,
            accounts: deps.personAccounts,
          },
          run,
          {
            identityId: input.caller_identity_id ?? "",
            callerClass: input.caller_class,
            ...(input.routine_id !== undefined ? { routineId: input.routine_id } : {}),
          },
        );
      } finally {
        clearInterval(beat);
      }
      publishSandboxWait(deps, run, input, outcome);
      return outcome;
    },

    /** A shared turn's place, asked for by the workflow (module header). */
    [ADMIT_SHARED_TURN_ACTIVITY_NAME]: async (
      input: SharedTurnInput,
    ): Promise<SharedTurnAdmissionOutcome> => {
      const admission = deps.sharedTurnAdmission;
      if (admission === undefined) {
        return "unbounded";
      }
      let run: Run;
      try {
        run = await store.getResource(ApiResourceKind.run, input.execution_id, RunSchema);
      } catch (error) {
        if (error instanceof ResourceNotFoundError) {
          return "unbounded";
        }
        throw error;
      }
      return admission.admit({
        executionId: input.execution_id,
        sessionId: sessionIdOf(run.spec),
        org: run.metadata?.org ?? "",
        callerClass: input.caller_class,
      });
    },

    /** A shared turn's place, given back as it parks or ends (module header). */
    [RELEASE_SHARED_TURN_ACTIVITY_NAME]: async (input: SharedTurnInput): Promise<void> => {
      await deps.sharedTurnAdmission?.release(input.execution_id);
    },

    /** The session's queued turn, started as the run's workflow ends (module header). */
    [START_QUEUED_TURN_ACTIVITY_NAME]: async (sessionId: string): Promise<void> => {
      await deps.queuedTurns(sessionId);
    },
  };
}

/** The running activity's heartbeat, its context read once, where the activity starts. */
function activityHeartbeat(): () => void {
  const context = Context.current();
  return () => context.heartbeat();
}

/**
 * Tells the run's session's live streams about the turn's wait for room
 * (module header): its age on `no_room`, and a liveness without it on any
 * other answer that follows a wait. Nothing for a turn that never waited.
 */
function publishSandboxWait(
  deps: AgentExecutionActivityDeps,
  run: Run,
  input: EnsureSessionSandboxInput,
  outcome: SandboxEnsureOutcome,
): void {
  const sessionId = sessionIdOf(run.spec);
  if (sessionId === "" || (outcome !== "no_room" && input.waiting_since_ms === undefined)) {
    return;
  }
  const now = (deps.now ?? Date.now)();
  const waitedMs = Math.max(0, now - (input.waiting_since_ms ?? now));
  const liveness = create(RunLivenessSchema, {
    runId: input.execution_id,
    ...(outcome === "no_room" ? { awaitingSandboxFor: durationFromMs(waitedMs) } : {}),
  });
  deps.sessionEventBroker.publishPreviews(sessionId, [
    create(SessionEventPreviewSchema, {
      preview: { case: "stigmerRunLiveness", value: liveness },
    }),
  ]);
}

/** One page of the messages read back from the run's first; a session rarely holds many unread. */
const PREVIOUS_TURN_PAGE_SIZE = 100;

/**
 * The execution's stored non-empty status.error, or "" when none is saved
 * or the run no longer exists. Used by failure writes that preserve a
 * pre-stamped root cause (such as a sandbox provisioning failure) instead
 * of overwriting it with a generic timeout message.
 */
async function existingRunError(
  store: Store,
  executionId: string,
): Promise<string> {
  try {
    const run = await store.getResource(
      ApiResourceKind.run,
      executionId,
      RunSchema,
    );
    return run.status?.error ?? "";
  } catch (error) {
    if (error instanceof ResourceNotFoundError) {
      return "";
    }
    throw error;
  }
}

/**
 * The run of the session's newest `user.message` before `executionId`'s
 * first that belongs to another run (module header); undefined when the
 * run's message is not in the log or no turn came before it.
 */
async function previousTurnRunId(
  store: Store,
  sessionId: string,
  executionId: string,
): Promise<string | undefined> {
  if (sessionId === "") {
    return undefined;
  }
  const [own] = await store.sessionEvents.list(sessionId, {
    order: "asc",
    types: [TURN_MESSAGE_TYPE],
    runId: executionId,
    limit: 1,
  });
  if (own === undefined) {
    return undefined;
  }
  let afterSeq = own.seq;
  for (;;) {
    const page = await store.sessionEvents.list(sessionId, {
      order: "desc",
      types: [TURN_MESSAGE_TYPE],
      afterSeq,
      limit: PREVIOUS_TURN_PAGE_SIZE,
    });
    const before = page.find((record) => record.runId !== "" && record.runId !== executionId);
    if (before !== undefined) {
      return before.runId;
    }
    if (page.length < PREVIOUS_TURN_PAGE_SIZE) {
      return undefined;
    }
    afterSeq = page[page.length - 1]!.seq;
  }
}

/**
 * The most decided events the close reads before its write; a turn with
 * more is closed by the write, which reads them all under its lock.
 */
const DECIDED_READ_LIMIT = 1000;

/** Whether a run holds a captured change set its log shows still awaiting a decision. */
function hasUndecidedSet(run: Run, log: RunReviewLog): boolean {
  return (run.status?.fileChanges ?? []).some((cs) => awaitsReview(cs, decisionsOn(log, cs.id)));
}
