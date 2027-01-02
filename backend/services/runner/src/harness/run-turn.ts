/**
 * The turn runtime — one agent turn as a Temporal activity, written once for
 * every harness, with the engine behind the adapter contract (`types.ts`).
 *
 * What runs here and nowhere else: the activity's identity and its
 * execution-scoped context; the turn's `invoke_agent` span, around the
 * whole activity (`run-span.ts`); the status, the one transcript builder over it
 * (born with the status, seeded by the reinvocation phase, handed to the
 * adapter as `sink.transcript`, finalized once the adapter returns), the turn
 * timeline folded from that builder's events and written once at settle
 * (`turn-timeline.ts`), the session event emitter that writes what the
 * agent did into the session's log from the rows every persist carries
 * (`events/emitter.ts`), and the single persist chokepoint;
 * the operations the turn has open, folded from the same events
 * (`open-operations.ts`), which hold the stall watchdog while something
 * runs and feed the backstop; the pump that sends a running tool's output
 * between writes (`preview-pump.ts`); the pump that reads a person's stop
 * of a background command while one runs (`background-stops.ts`);
 * the periodic heartbeat; the stop controller and its producers (the
 * stall watchdog and the open-operation backstop on its timer, the cost
 * cap, the platform STOP, Temporal's cancellation), and the yield a
 * draining runner asks of the engine (the queue's drain signal, and its
 * "stop now" when the runner is signalled again);
 * the resolution phases (`turn-context.ts`) composed into the `TurnInput`;
 * the sink the adapter is handed; the terminal table (`terminal-table.ts`)
 * with its throw-vs-return rule, applied by `settleWith`, the one writer of
 * a terminal; the outputs collection, on every outcome once the engine ran
 * (`shared/outputs.ts`); the completion epilogue (final text,
 * structured output, the plan saved as an output, write-back); the finally that releases
 * the workspace lock last. The adapter owns its SDK slice inside `runTurn`
 * and its own teardown inside its own `finally`, which runs BEFORE this
 * module's (the gate is torn down before the lock is released, as it always
 * was).
 *
 * Shape: one activity per registry row (`createHarnessActivities`), each a
 * closure over the adapter, the activity's byte-pinned name and one shared
 * `StigmerClient`; `runTurnActivity` is the body. Every `console` line here
 * names the activity (`ExecuteDeepAgent started: …`), and never a harness
 * literal — the harness is a registry row, not a branch.
 *
 * Extracted from the harnesses' orchestrators in #1070: the resolution
 * phases went to `turn-context.ts`, and what came out here is everything
 * between them and after the engine. `__tests__/run-turn.test.ts` proves
 * the table against the scripted fake without any engine at all.
 */

import { archiveReadLine } from "../shared/archive-reader.js";
import { setMaxListeners } from "node:events";
import { CancelledFailure, Context } from "@temporalio/activity";
import { ApplicationFailure, ApplicationFailureCategory } from "@temporalio/common";
import { create, type JsonObject } from "@bufbuild/protobuf";
import { RunStatusSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { TurnRowsSchema } from "../gen/turn/ai/stigmer/runner/turn/v1/rows_pb.js";
import { RunPhase, InteractionMode } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";

import type { Config } from "../config.js";
import type { StigmerClient } from "../client/stigmer-client.js";
import type { NormalizedActivityInput } from "../shared/activity-input.js";
import { loadArtifactStorageConfig, resolveUsableArtifactStorage } from "../shared/artifact-storage.js";
import { TimingRecorder } from "../shared/cold-start-timing.js";
import { runWithExecutionContext } from "../shared/execution-context.js";
import { CANCELLATION_PULSE_MS, startHeartbeat } from "../shared/heartbeat.js";
import { describeCauseChain } from "../shared/error-chain.js";
import { describeExecutionError } from "../shared/model-error.js";
import { collectOutputs, returnOutputFiles } from "../shared/outputs.js";
import { savePlanOutput } from "../shared/plan-file.js";
import { readEvalFiles } from "../shared/eval-case/read-files.js";
import { StallTimeoutError, startStallWatchdog, type StallWatchdog } from "../shared/stall-watchdog.js";
import { loadStreamingConfig } from "../shared/streaming-scheduler.js";
import { reportSetupProgress, slimStatus, utcTimestamp } from "../shared/status.js";
import { cancelInProgressSubAgentProtos } from "../shared/subagent-rows.js";
import { removeStigmerSymlink } from "../shared/workspace/stigmer-link.js";
import {
  cancellationReasonOf,
  classifyTurnInterruption,
  getShutdownSignalForQueue,
  getStopNowSignalForQueue,
  type TurnInterruption,
} from "../shared/worker-shutdown.js";
import { settleApprovedNotRun, terminalizeNonExecutingDecisions } from "./approval-decisions.js";
import { captureCandidate, pinCaptureBaseline, type TurnCapture } from "./capture.js";
import { SessionEventEmitter } from "./events/emitter.js";
import { OpenOperations, OperationLimitError } from "./open-operations.js";
import { newTurnInput, USER_MESSAGE_EVENT_TYPE } from "./turn-input.js";
import { PersistChokepoint } from "./persist-chokepoint.js";
import { BACKGROUND_STOP_REQUESTED_TYPE, BackgroundStopPump } from "./background-stops.js";
import { LivenessPump } from "./liveness-pump.js";
import { PreviewPump } from "./preview-pump.js";
import { StopController } from "./stop-controller.js";
import {
  applyTerminalArm,
  awaitingApprovalArm,
  continueArm,
  costCapArm,
  evalScaffoldFailedArm,
  mockAbortArm,
  failedArm,
  fileReviewResolvedArm,
  infrastructureCancelArm,
  operationLimitArm,
  orchestratorStopArm,
  platformStopArm,
  stallArm,
  modelStallArm,
  TERMINAL_COPY,
  TURN_CONTINUES_FAILURE_TYPE,
  toolCallLimitArm,
  unexpectedErrorArm,
  workerShutdownArm,
  workspaceLockTimeoutArm,
  type ContinuationCause,
  type StopCause,
  type TerminalArm,
} from "./terminal-table.js";
import { TranscriptBuilder } from "./transcript/builder.js";
import type { TranscriptEvent } from "./transcript/events.js";
import { mountMessageFiles, resolveTurnContext, type ResolutionDeps, type TurnFrame, type TurnSettlement } from "./turn-context.js";
import { TurnTimeline } from "./turn-timeline.js";
import { environmentInstalled } from "../environment/install.js";
import { withRunSpan, type RunSpan } from "./run-span.js";
import type { HarnessAdapter, TurnInput, TurnSink } from "./types.js";
import { costCapWatchFor } from "./cost-cap-watch.js";
import type { UsageAccumulator } from "./usage-accumulator.js";
import { MessageType } from "../gen/turn/ai/stigmer/runner/turn/v1/enum_pb.js";

/**
 * Vendor SDKs register abort listeners on the cancellation signal for each
 * concurrent tool call (fetch, MCP, shell). With 10+ parallel tools, Node's
 * default limit of 10 triggers `MaxListenersExceededWarning` — a diagnostic
 * warning, not a functional error, but it pollutes logs and creates false
 * alarm fatigue. 25 covers observed peaks (~12 concurrent tools + the
 * heartbeat + the shutdown signal + SDK internals) with headroom.
 */
const CANCELLATION_SIGNAL_MAX_LISTENERS = 25;

/** The folded events that can change what the turn has open, or whether it waits on its model: the liveness pump checks after each. */
const LIVENESS_EVENTS: ReadonlySet<TranscriptEvent["kind"]> = new Set([
  "message_start",
  "message_finish",
  "tool_started",
  "tool_finished",
  "tool_error",
  "approval_proposed",
  "sub_agent_started",
]);

/** What every activity of the registry shares: the adapter it drives, its wire name, and the one client. */
export interface TurnRuntimeDeps {
  readonly adapter: HarnessAdapter;
  readonly activityName: string;
  readonly client: StigmerClient;
  readonly config: Config;
}

/**
 * Run one turn: the activity body behind every harness's registry row. Sets
 * the execution-scoped context for the WHOLE activity (the interceptors stamp
 * every proxy-bound request from it, and much of that traffic is the
 * runtime's own: offload, the File mount, the epilogue's extraction) and runs
 * the turn inside it.
 */
export async function runTurnActivity(deps: TurnRuntimeDeps, input: NormalizedActivityInput): Promise<unknown> {
  const { executionId, threadId, turnSeq } = input;
  console.log(
    `${deps.activityName} started: execution=${executionId}, threadId=${threadId || "(new)"}, turnSeq=${turnSeq}`,
  );
  // The span inside the context: its trace id is the run's (`run-trace-id.ts`).
  return runWithExecutionContext(executionId, () =>
    withRunSpan({ executionId, turnSeq, harness: deps.adapter.name }, (runSpan) => runTurn(deps, input, runSpan)),
  );
}

/**
 * Where the activity ends up once the table has been applied: return the
 * slim status, or throw after the finally. The thrown value is a
 * `CancelledFailure` (the table's rule, "THROW when the workflow must see
 * the activity as cancelled") or the typed failure of a turn the workflow
 * continues (`terminal-table.ts`), as a type.
 */
type Settled =
  | { readonly kind: "return"; readonly value: unknown }
  | { readonly kind: "throw"; readonly error: CancelledFailure | ApplicationFailure };

/**
 * The failure a continuing turn throws: typed, so the workflow matches it by
 * name and never by wording, with the cause as its one detail; its message
 * is the arm's, or the shared copy. BENIGN: the turn did what it was asked,
 * and the worker logs it at debug, not as a failed activity.
 */
function turnContinuesFailure(cause: ContinuationCause, message: string | undefined): ApplicationFailure {
  return ApplicationFailure.create({
    type: TURN_CONTINUES_FAILURE_TYPE,
    message: message ?? TERMINAL_COPY.continuation.failureMessage,
    details: [cause],
    category: ApplicationFailureCategory.BENIGN,
  });
}

async function runTurn(deps: TurnRuntimeDeps, input: NormalizedActivityInput, runSpan: RunSpan): Promise<unknown> {
  const { adapter, activityName, client, config } = deps;
  const { executionId } = input;

  const status = create(RunStatusSchema, {
    phase: RunPhase.RUN_IN_PROGRESS,
    startedAt: utcTimestamp(),
  });
  // The turn's rows: what the builder folds the engine's events into and the
  // session event emitter writes the log from. Never sent with the status.
  const rows = create(TurnRowsSchema);

  // The turn's origin, read once so the two timelines below subtract against
  // the same moment.
  const originMs = performance.now();

  // The turn timeline (`turn-timeline.ts`): the runtime's fold over every
  // event the adapter folds through the builder, emitted once at settle as
  // the `turn_phases` line — first visible token, model rounds, tool and
  // sub-agent spans, the longest silence — for every harness alike.
  const timeline = new TurnTimeline({ originMs, now: () => performance.now() });

  // The session event emitter (`events/emitter.ts`): reads the rows each
  // persist carries and appends what sealed to the session's log, and
  // previews what still streams from the builder's token deltas. Inert
  // until the engine's turn begins (`begin`), so a turn settled during
  // resolution writes no event of the agent's; the one exception is what
  // the turn's start put back for earlier turns (`writeReconciled`), written
  // at once under the workspace lock. The append presents the credential the
  // values fetch presents, renewed before a clocked one lapses (#2455).
  const events = new SessionEventEmitter({
    client,
    runId: executionId,
    credential: () => client.acquireScopedRunnerCredential({ agentExecutionId: executionId }),
    boundaryRewritesRow: adapter.capabilities.boundaryRewritesRow,
  });

  // What the turn has open right now (`open-operations.ts`): the stall
  // watchdog's `held()` and the backstop's oldest call. The close of the
  // last open operation is activity: the window counts from there.
  let watchdog: StallWatchdog | undefined;
  const operations = new OpenOperations({
    onIdle: () => watchdog?.recordActivity(),
  });

  // A running tool's output, sent between writes on the streaming floor
  // (`preview-pump.ts`), through the chokepoint's single flight.
  const previews = new PreviewPump({
    pending: () => events.toolOutputPending,
    flush: () => chokepoint.flushPreviews(),
    intervalMs: loadStreamingConfig().minIntervalMs,
  });

  // What the turn has open, said to the session while the engine runs
  // (`liveness-pump.ts`): at once on a change, and at the liveness interval.
  const liveness = new LivenessPump({
    snapshot: () => operations.snapshot(),
    send: (snapshot) => chokepoint.flushLiveness(snapshot),
    intervalMs: config.livenessIntervalMs,
    minGapMs: loadStreamingConfig().minIntervalMs,
    runId: executionId,
  });

  // A person's stop of a background command, read while one runs
  // (`background-stops.ts`). Commands start only once the engine runs,
  // after the turn's session is known.
  const backgroundStops = new BackgroundStopPump({
    runId: executionId,
    read: () =>
      engineTurn === undefined
        ? Promise.resolve([])
        : client.listRunSessionEvents(engineTurn.sessionId, executionId, [BACKGROUND_STOP_REQUESTED_TYPE]),
  });

  // The one transcript builder of this turn, born with the rows and before
  // any phase, so it exists for everything that writes a row or an output:
  // the write-back coordinator (phase 2c), the seed of a reinvocation's asks
  // (phase 3, through `seed()`, which indexes them as it appends), the
  // adapter (`sink.transcript`), and the epilogue. One constructor call per
  // turn; a second builder over the same rows would index them twice. The
  // timeline, the emitter's previews, the open operations and the three
  // pumps are its observer, told every event in both process modes.
  const transcript = new TranscriptBuilder(executionId, rows, status, (event, at, place) => {
    timeline.observe(event, at);
    events.observe(event, place);
    operations.observe(event);
    backgroundStops.observe(event);
    if (event.kind === "tool_output_delta" || event.kind === "background_output_delta") previews.note();
    else if (LIVENESS_EVENTS.has(event.kind)) liveness.note();
  });

  // Cold-start timeline of this turn's setup: one mark after each phase, the
  // adapter's own segments marked through the sink, emitted by the adapter
  // once its engine is resolved (an early return skips it — partial setups
  // are not comparable cold-start samples). On the turn's origin, so
  // `turn_phases.first_visible_token_ms - execution_setup.total_ms` is the
  // wait after the engine was ready, with no join.
  const setupTiming = new TimingRecorder(originMs);

  // Artifact storage for offloading oversized tool outputs out of the
  // persisted status and for the file record's blobs. Resolved once so
  // every persist sees it. Best-effort: `undefined`, never a throw, when no
  // substrate works; an absent store disables offload (the aggregate size cap
  // still applies) and flips capture mode off (deny-gate fallback).
  const artifactStorage = await resolveUsableArtifactStorage(loadArtifactStorageConfig(config), { executionId });
  setupTiming.mark("resolve_artifact_storage");

  const frame: TurnFrame = {
    primaryDir: undefined,
    releaseWorkspaceLock: undefined,
    writeback: null,
    evalMocks: undefined,
    evalReadFiles: undefined,
    runWroteEvents: false,
    answeredSessionId: undefined,
    priorAnswer: undefined,
    lostRunner: false,
  };
  const stop = new StopController();
  let usage: UsageAccumulator | undefined;
  /** The turn's capture once the baseline is pinned (capture mode only); the chokepoint reads its progress at every write. */
  let capture: TurnCapture | undefined;
  /** The conversation whose outputs folder this turn returns, set once the engine starts; collected once, at settle. */
  let outputsSessionId: string | undefined;
  let heartbeatPhase = "setup";
  let lastActivityDetail: string | undefined;

  const activity = Context.current();
  const cancellationSignal = activity.cancellationSignal;
  const shutdownSignal = getShutdownSignalForQueue(activity.info.taskQueue);
  // Bound to this activity, not read from the async context per call: a
  // hosted turn's persist requests reach the runtime on the
  // agent host's pipe, whose I/O events carry no activity context (#2090).
  const heartbeat = (details?: unknown): void => activity.heartbeat(details);
  // The activity-wide periodic heartbeat, started before any phase runs, for
  // two reasons. Setup phases make network calls (blueprint resolution,
  // workspace clone, MCP tools listing, engine create) that can stall, and a
  // pulse only between them leaves every individual call uncovered — the
  // production stale-proxy incident hung inside `Agent.create` with zero
  // heartbeats and surfaced as an opaque five-minute Temporal timeout; the
  // details name the current step so a stall is attributed. And a pause
  // reaches the turn only on a heartbeat, so a turn waiting on a silent model
  // call or a long tool, which persists nothing, hears it within one pulse
  // (`shared/heartbeat.ts`). Safe ONLY because every call below is itself
  // bounded (the resolve timeout, the stall watchdog): an unbounded hang under
  // a live heartbeat would keep a dead activity alive forever.
  const periodicHeartbeat = startHeartbeat(CANCELLATION_PULSE_MS, () => ({ phase: heartbeatPhase, execution: executionId }));

  // The session's queued messages for this turn (turn-input.ts): the
  // chokepoint records each write's pending hint, the adapter claims them
  // through the run's own door, as the event append is admitted, and a
  // message's files are mounted as the turn's own are. Only the engine
  // claims, so the turn it runs is resolved by then.
  let engineTurn: TurnInput | undefined;
  const queuedInput = newTurnInput(
    {
      claim: async () => {
        const token = await client.acquireScopedRunnerToken({ agentExecutionId: executionId });
        return client.claimSessionInput(executionId, token);
      },
      runMessages: () => client.listRunSessionEvents(engineTurn!.sessionId, executionId, [USER_MESSAGE_EVENT_TYPE]),
      queuedMessageIds: () => engineTurn!.execution.spec?.queuedMessageIds ?? [],
    },
    (blocks) => mountMessageFiles(client, engineTurn!, adapter.capabilities, blocks, frame.inputs),
  );
  const chokepoint = new PersistChokepoint({
    client,
    executionId,
    status,
    rows,
    offload: artifactStorage ? { artifactStorage, executionId } : undefined,
    usage: () => usage,
    progress: () => capture?.progress,
    heartbeat,
    onPlatformStop: () => stop.stop({ kind: "platform-stop" }),
    onInputPending: (pending) => queuedInput.setPending(pending),
    events,
  });

  try {
    setMaxListeners(CANCELLATION_SIGNAL_MAX_LISTENERS, cancellationSignal);
  } catch {
    // An AbortSignal that does not support setMaxListeners (an older SDK):
    // the warning is harmless, so this is not.
  }
  const onCancellation = (): void => stop.stop({ kind: "cancellation" });
  if (cancellationSignal.aborted) onCancellation();
  else cancellationSignal.addEventListener("abort", onCancellation, { once: true });

  // The runner is draining: ask the engine to yield at its next durable step
  // boundary, so the running step finishes inside the worker's grace and the
  // next runner continues the turn (stigmer#2428). Signalled again, the
  // runner stops the turn now; it still continues.
  const onDrain = (): void => stop.requestYield("drain");
  const onStopNow = (): void => {
    stop.requestYield("drain");
    stop.stop({ kind: "yield-now" });
  };
  const stopNowSignal = getStopNowSignalForQueue(activity.info.taskQueue);
  if (shutdownSignal?.aborted) onDrain();
  else shutdownSignal?.addEventListener("abort", onDrain, { once: true });
  if (stopNowSignal?.aborted) onStopNow();
  else stopNowSignal?.addEventListener("abort", onStopNow, { once: true });

  /** The interruption Temporal delivered, read when the table needs it. */
  const interruption = (): TurnInterruption =>
    classifyTurnInterruption({
      cancellationReason: cancellationReasonOf(cancellationSignal),
      shutdownSignalAborted: shutdownSignal?.aborted ?? false,
    });

  /**
   * The invariant of a run that is complete: no decided call still waits
   * (`approval-decisions.ts`). A SKIP or REJECT settles SKIPPED; an
   * approved call settles FAILED. Called by the two completion writers,
   * right before their final persist, so each settled row and its result
   * reach the person's card in that same write. Logs the approved calls it
   * settled, naming why the run ended: the arm's stop cause, or `completed`
   * for a run the engine finished. (Every arm that completes has a stop
   * cause; only the arms that wait or hand the run on have none.) A rejected
   * or skipped call that did not run is the person's decision, not an
   * anomaly, so it is not logged.
   *
   * On a run the engine reached, its turn has already settled SKIP and
   * REJECT on every outcome, so that settle finds nothing here: the call is
   * idempotent, and it states the invariant rather than the path that
   * reached it. A run can end during resolution, after the person's answers
   * were copied onto the rows and before the engine's turn started the
   * session's log (a plugin's hooks that cannot be prepared, a fault;
   * stigmer#3277, stigmer#3289): the log is then started here, reading back
   * what the run already wrote, so each settled result reaches the card all
   * the same.
   */
  const settleDecisionsOfAnEndedRun = async (cause: StopCause | "completed" | null): Promise<void> => {
    const notExecuted = terminalizeNonExecutingDecisions(rows);
    const approvedNotRun = settleApprovedNotRun(rows);
    if (approvedNotRun.length > 0) {
      console.error(`${activityName}: approved calls did not run (${cause}): execution=${executionId}, calls=${approvedNotRun.join(",")}`);
    }
    if (notExecuted.length + approvedNotRun.length === 0) return;
    if (engineTurn === undefined && frame.answeredSessionId !== undefined) {
      await events.begin({ sessionId: frame.answeredSessionId, resumed: true, rows });
    }
  };

  /**
   * The one writer of a terminal: apply the arm, persist it ONCE, and end
   * the activity the way the arm's disposition says. A thrown arm also marks
   * the in-progress sub-agent rows cancelled before that persist, so the
   * status the workflow reads back is the whole terminal state in one write.
   * (The reconcile turn in `settleResolution` is the one place that
   * applies an arm itself: its write-back must land between the arm and the
   * persist.)
   *
   * The table decides what is written and whether the activity throws; the
   * caller may supply the `CancelledFailure` a thrown arm throws. The catch
   * does, to rethrow the failure it caught (the caught failure IS the
   * evidence, #776) or to throw the after-error variant of the copy; every
   * other caller lets the arm's own message stand. A continuing arm always
   * throws its typed failure.
   *
   * An arm that `completes` ends the run, so a decided call still waiting
   * never runs: an approved one settles FAILED and a rejected or skipped one
   * SKIPPED here, before the arm's persist, on every such arm (a stall, the
   * operation limit, a cost cap, a platform stop, a refusal or a fault after
   * the answers were copied, a failure, the tool-call limit). An arm that
   * does not complete (a wait for approval, a pause, a drain, a restart, a
   * continue) leaves it waiting for the invocation that resumes that very
   * call.
   */
  const settleWith = async (arm: TerminalArm, failure?: CancelledFailure): Promise<Settled> => {
    if (arm.completes) await settleDecisionsOfAnEndedRun(arm.stopCause);
    events.skipRootRows(applyTerminalArm(status, rows, arm));
    await returnOutputs();
    await recordEvalFiles();
    const { disposition } = arm;
    if (disposition.kind === "return") {
      await chokepoint.write({ final: true });
      return { kind: "return", value: slimStatus(status) };
    }
    cancelInProgressSubAgentProtos(rows.subAgentRuns);
    await chokepoint.write({ final: true });
    if (disposition.kind === "continue") return { kind: "throw", error: turnContinuesFailure(disposition.cause, disposition.message) };
    return { kind: "throw", error: failure ?? new CancelledFailure(disposition.message) };
  };

  /**
   * What the agent saved in its outputs folder comes back as Files of the
   * conversation (`shared/outputs.ts`), on every outcome of a turn whose
   * engine ran, before the final write: so the conversation lists them
   * before the turn reads as idle. Once per turn; never throws.
   */
  async function returnOutputs(): Promise<void> {
    const sessionId = outputsSessionId;
    if (sessionId === undefined) return;
    outputsSessionId = undefined;
    heartbeatPhase = "outputs";
    // A turn without a computer saved its outputs in memory, not a folder.
    if (frame.outputs !== undefined) await returnOutputFiles({ client, executionId }, frame.outputs.snapshot());
    else await collectOutputs({ client, executionId, sessionId });
  }

  /**
   * A eval-run try's graders read the files they name as the turn left
   * them, the ones it did not change included: read now, with every terminal
   * write, so the status the case workflow reads back carries them.
   */
  async function recordEvalFiles(): Promise<void> {
    if (frame.evalReadFiles === undefined || frame.evalReadFiles.length === 0 || frame.primaryDir === undefined) return;
    status.evalFiles = await readEvalFiles(frame.primaryDir, frame.evalReadFiles);
  }

  // ── The turn ended during resolution ──────────────────────────────────────

  async function settleResolution(settlement: TurnSettlement): Promise<Settled> {
    switch (settlement.kind) {
      case "workspace-lock-timeout": {
        const outcome = await settleWith(workspaceLockTimeoutArm(settlement.error));
        console.warn(`${activityName} workspace lock timeout: execution=${executionId}`);
        return outcome;
      }
      case "file-review-resolved": {
        // A reconcile turn: the undone files are back at their pre-turn
        // bytes, so push the tree as the person left it. After the undo,
        // before persist, never on a failed one (diverged bytes must not
        // reach the remote). No engine ran and none will.
        events.skipRootRows(applyTerminalArm(status, rows, fileReviewResolvedArm(settlement)));
        if (!settlement.failed && frame.writeback) {
          await frame.writeback.finalize();
        }
        await recordEvalFiles();
        await chokepoint.write({ final: true });
        console.log(
          `${activityName} reconcile turn: execution=${executionId}, ` +
            `failed=${settlement.failed}, undone=${settlement.discardedPaths.length}`,
        );
        return { kind: "return", value: slimStatus(status) };
      }
      case "turn-refused": {
        // The agent's hooks cannot run as written: refused with a sentence
        // its owner can act on, never run without them.
        console.warn(`${activityName} refused the turn: execution=${executionId}, ${settlement.message}`);
        return settleWith(failedArm(settlement.message, "actionable"));
      }
      case "values-refused": {
        // The run's values could not be fetched for a reason its person
        // fixes in a vault; the server's sentence names the key, its
        // declarer and the vault. A retry would read the same vaults.
        console.warn(`${activityName} could not fetch the run's values: execution=${executionId}, ${settlement.message}`);
        return settleWith(failedArm(settlement.message, "actionable"));
      }
      case "run-finished": {
        // The run ended while this invocation waited for its workspace: its
        // stored phase is the turn's outcome, and nothing is written, as
        // the server takes no more of a finished run. No engine ran.
        console.warn(
          `${activityName} run already finished while the turn waited for its workspace; running nothing: ` +
            `execution=${executionId}, phase=${RunPhase[settlement.status.phase]}`,
        );
        status.phase = settlement.status.phase;
        status.error = settlement.status.error;
        return { kind: "return", value: slimStatus(settlement.status) };
      }
      case "eval-scaffold-failed": {
        // A eval-run try's scaffold failed before the engine started:
        // the eval reads the sentence back (`parseTryStop`) and scores the
        // try 0. A retry would run the same script.
        console.warn(`${activityName} eval scaffold failed: execution=${executionId}, ${settlement.message}`);
        return settleWith(evalScaffoldFailedArm(settlement.message));
      }
      default: {
        const exhaustive: never = settlement;
        throw new Error(`${activityName}: unknown resolution settlement ${String(exhaustive)}`);
      }
    }
  }

  // ── The engine's turn and its outcome ─────────────────────────────────────

  async function runEngineTurn(turn: TurnInput): Promise<Settled> {
    engineTurn = turn;
    // The emitter starts with the engine's turn, after the reinvocation's
    // seed: a run whose engine already wrote to the log (the reinvocation
    // phase's read), or an attempt Temporal retried, reads back what it
    // already wrote first.
    await events.begin({
      sessionId: turn.sessionId,
      resumed: frame.runWroteEvents || activity.info.attempt > 1,
      rows,
    });
    runSpan.model(turn.model.requested);
    const maxCostUsd = turn.execution.status?.runConfig?.maxCostUsd ?? 0;
    const costCap = costCapWatchFor(turn);
    const accumulator = costCap.accumulator;
    usage = accumulator;

    // A eval-run try's mocks report through the turn's own stop and cap:
    // a mock that stops the try, and an agent mock's cost, which joins the
    // estimate the cap is enforced against.
    frame.evalMocks?.bind({
      onAbort: (abort) => stop.stop({ kind: "mock-abort", abort }),
      onCost: (costUsd) => {
        if (costCap.addAuxiliary(costUsd)) stop.stop({ kind: "cost-cap" });
      },
    });

    // The stall watchdog: the periodic heartbeat proves the process is alive,
    // not that the engine is progressing; if the engine wedges, nothing
    // arrives and the turn would hang forever. Armed for the adapter's whole
    // stretch and reset by every `recordActivity`; held while an operation
    // is open, so a silent build is not a stall; on stall the signal
    // aborts, the adapter cancels its run, and the table reports the stall
    // with the last detail the adapter named. On every poll it also runs
    // the backstop: an operation open past `openOperationMaxMs` stops the
    // turn with its own cause, because a live heartbeat over an operation
    // with no bound of our own would keep a dead turn alive forever.
    const armedWatchdog = startStallWatchdog(
      config.cursorStreamStallTimeoutMs,
      (idleMs) => {
        const error = new StallTimeoutError(idleMs, lastActivityDetail ? `last tool: ${lastActivityDetail}` : undefined);
        console.warn(
          `${activityName} stall detected: execution=${executionId}, idleMs=${idleMs}, lastTool=${lastActivityDetail ?? "none"}`,
        );
        stop.stop({ kind: "stall", error, owedByModel: operations.awaitingModel() });
      },
      {
        held: () => operations.held(),
        onTick: () => {
          const oldest = operations.oldest();
          if (oldest === undefined || oldest.ageMs < config.openOperationMaxMs) return;
          console.warn(
            `${activityName} operation limit: execution=${executionId}, tool=${oldest.name}, callId=${oldest.callId}, ` +
              `ageMs=${oldest.ageMs}, limitMs=${config.openOperationMaxMs}`,
          );
          armedWatchdog.stop();
          stop.stop({ kind: "operation-limit", error: new OperationLimitError(oldest.name, config.openOperationMaxMs) });
        },
      },
    );
    watchdog = armedWatchdog;
    liveness.start();

    const sink: TurnSink = {
      status,
      rows,
      transcript,
      stopSignal: stop.signal,
      yieldSignal: stop.yieldSignal,
      setupTiming,
      input: queuedInput,
      backgroundStops,
      requestPersist: () => chokepoint.request(),
      recordActivity: (detail) => {
        if (detail !== undefined) lastActivityDetail = detail;
        armedWatchdog.recordActivity();
      },
      reportUsage: (delta) => {
        // max_cost_usd enforcement (cost-guard.ts): the running estimate only
        // advances here, so this is the single check point; the abort is how
        // the adapter learns to end its run.
        if (costCap.add(delta)) {
          console.warn(
            `${activityName} cost cap exceeded: execution=${executionId}, ` +
              `estimatedCostUsd=${accumulator.snapshot().estimatedCostUsd.toFixed(4)}, maxCostUsd=${maxCostUsd.toFixed(2)}`,
          );
          stop.stop({ kind: "cost-cap" });
        }
      },
      reportProgress: (label) => reportSetupProgress(client, executionId, label),
      bindCasObservations: (read) => {
        // Outside capture mode there is no capture to feed; the bind is a
        // no-op, as the contract promises a harness that always binds.
        if (capture) capture.casObservations = read;
      },
    };

    // The capture baseline: the runtime's LAST act before the engine, after
    // every write of its own into the tree (the owed undos, the mounts), so
    // anything on the tree after this point is the turn's change, whoever
    // wrote it (`capture.ts`). Absent outside capture mode.
    capture = await pinCaptureBaseline({
      rows,
      executionId,
      workspace: turn.workspace,
      fileReview: adapter.capabilities.fileReview,
      artifactStorage: turn.artifactStorage,
      fileRecord: turn.execution.status?.fileChanges ?? [],
    });

    // A continued turn whose log does not say why it stopped (its runner was
    // killed, or stopped answering) says so itself, once, before its engine
    // runs on (`turn-context.ts` `stopIsExplained`): a person who comes back
    // to a long turn sees why it paused.
    if (frame.lostRunner) transcript.apply({ kind: "system_note", text: TERMINAL_COPY.continuation.lostRunnerNote });

    heartbeatPhase = "harness";
    outputsSessionId = turn.sessionId;
    const outcome = await adapter.runTurn(turn, sink);
    armedWatchdog.stop();
    // Nothing streams now; a flush still sending lands before the turn's own writes.
    await previews.stop();
    await liveness.stop();
    backgroundStops.stop();
    heartbeatPhase = "epilogue";

    // The stream is over, however it ended: nothing on the transcript is
    // still streaming. Here and not only in the adapters' settles, because
    // this is the one place that sees every path — a turn that failed before
    // its settle, or ended on a thrown budget, would otherwise persist its
    // last message with the flag on, a spinner the console never stops (the
    // kit's settled-transcript fact pins it on both real adapters).
    // Idempotent: an adapter that persists on the settled rows mid-settle
    // finalizes first.
    transcript.finalize();

    // The engine's turn is over: write its timeline, once, on every outcome.
    // Here and not in the settles, because this is the one place that sees
    // every path, and before the epilogue, because the epilogue is the
    // runtime's, not the turn the user watched. A turn that settled during
    // resolution never reaches here and gets no line: no engine, no phases.
    // `harness` is the adapter's diagnostic name, the runtime's vocabulary.
    timeline.emit({
      execution_id: executionId,
      session_id: turn.sessionId,
      turn_seq: input.turnSeq,
      harness: adapter.name,
      outcome: outcome.kind,
    });

    // The capture boundary, ONCE, over whatever the whole turn left on the
    // tree. An interrupted turn captures only once its arm is known
    // (`settleInterrupted`): one that continues or is stopped by the
    // workflow leaves its edits to the invocation that runs it on, which
    // adopts the same change set, as a turn whose vendor cut it off does. Before the decisions settle below, so the
    // stamp reads the rows as the engine left them. A captured change set
    // never holds the turn: the turn takes its own arm below with the edits
    // applied, and the change set waits on the run's ledger and in the log
    // for a Keep or an Undo (stigmer#1471).
    const captureBoundary = async (): Promise<void> => {
      if (capture === undefined) return;
      await captureCandidate({
        rows,
        executionId,
        workspace: turn.workspace,
        fileReview: adapter.capabilities.fileReview,
        artifactStorage: turn.artifactStorage,
        capture,
        globalBypass: turn.mcp.leases.global,
      });
    };
    if (outcome.kind !== "interrupted") await captureBoundary();

    // The rows whose decision never ran the tool (SKIP and REJECT) are
    // settled by the runtime now that the adapter has had its look at them
    // and before any persist of the outcome. No engine event flips such a
    // row, so without this it would persist WAITING on a finished execution.
    // Every outcome passes through here, a pause included: the engine has
    // seen the decision. A run that ends before any engine saw it is settled
    // by the completion writers instead (`settleWith`, `completeTurn`), as
    // is an approved call still waiting, whose run being over is the arm's
    // to say (`approval-decisions.ts`).
    terminalizeNonExecutingDecisions(rows);

    switch (outcome.kind) {
      case "completed":
        return completeTurn(turn, RunPhase.RUN_COMPLETED);
      case "awaiting_approval":
        // The adapter put the WAITING rows on the transcript (and a captured
        // candidate, if any, rides the same write); the arm flips the phase,
        // persists once, and RETURNS to the workflow, which waits for the
        // approval signal and reinvokes.
        return settleWith(awaitingApprovalArm());
      case "tool_call_limit": {
        const settledLimit = await settleWith(toolCallLimitArm());
        console.log(`${activityName} terminated (tool-call limit): execution=${executionId}`);
        return settledLimit;
      }
      case "failed": {
        const settledFailure = await settleWith(failedArm(outcome.message, outcome.surface, outcome.stopDetail));
        console.error(
          `${activityName} failed (${outcome.surface}): execution=${executionId}, error=${outcome.message}` +
            (outcome.cause instanceof Error ? `, cause=${describeCauseChain(outcome.cause)}` : ""),
        );
        return settledFailure;
      }
      case "interrupted":
        return settleInterrupted(maxCostUsd, accumulator, captureBoundary);
      default: {
        const exhaustive: never = outcome;
        throw new Error(`${activityName}: unknown turn outcome ${JSON.stringify(exhaustive)}`);
      }
    }
  }

  /**
   * The table for an `interrupted` outcome, in the orchestrator's precedence:
   * a stall outranks everything: one that came while the turn waited on its
   * model continues (the provider's), any other is FAILED (return), and the backstop's
   * operation limit (FAILED, return) stands beside it; a eval-case mock's abort
   * (TERMINATED, return); a cost cap (TERMINATED, return); then Temporal's cancellation as the signal's reason reads it —
   * the runner's drain past its grace, the orchestrator's stop, an
   * infrastructure cancel (all thrown); then a platform stop (COMPLETED,
   * return); last the engine's yield to a drain (continued). A delivered
   * cancellation outranks the yield because it is what stopped the turn
   * (a user's pause during a drain is the user's), and a platform stop
   * outranks it because a run the platform ended must not run on.
   *
   * An `interrupted` outcome does not say whether the run is over; the arm
   * does. The returning arms here (the stall, the operation limit, a mock's
   * abort, the cost cap, a platform stop) complete the run, so `settleWith`
   * settles an approved call still waiting FAILED. The model's stall, the
   * yield, a worker shutdown, an infrastructure cancel and an orchestrator
   * stop do not: the run goes on, or is the workflow's to end, and the
   * invocation that resumes it resumes that very call by its WAITING row.
   * (An orchestrator stop is a Pause or a Cancel, indistinguishable here;
   * the workflow writes both.)
   */
  async function settleInterrupted(maxCostUsd: number, accumulator: UsageAccumulator, captureBoundary: () => Promise<void>): Promise<Settled> {
    const evidence = stop.evidence;
    // An arm that RETURNS ends the turn here: nothing runs it on, so what it
    // left on the tree is captured now, as a completed turn's is (#1115).
    // An arm that throws or continues leaves the tree to the invocation that
    // runs the turn on.
    const settleReturning = async (arm: TerminalArm): Promise<Settled> => {
      if (arm.disposition.kind === "return") await captureBoundary();
      return settleWith(arm);
    };
    if (evidence.stall && evidence.stallOwedByModel) {
      console.warn(`${activityName} stalled waiting on its model; continuing: execution=${executionId}, ${evidence.stall.message}`);
      return settleWith(modelStallArm(evidence.stall));
    }
    if (evidence.stall) {
      const outcome = await settleReturning(stallArm(evidence.stall));
      console.warn(`${activityName} stalled: execution=${executionId}, error=${status.error}`);
      return outcome;
    }
    if (evidence.operationLimit) {
      const outcome = await settleReturning(operationLimitArm(evidence.operationLimit));
      console.warn(`${activityName} stopped at the operation limit: execution=${executionId}, error=${status.error}`);
      return outcome;
    }
    if (evidence.mockAbort) {
      const outcome = await settleReturning(mockAbortArm(evidence.mockAbort));
      console.warn(`${activityName} stopped by an eval mock: execution=${executionId}, error=${status.error}`);
      return outcome;
    }
    if (evidence.costCapExceeded) {
      const estimated = accumulator.snapshot().estimatedCostUsd;
      const outcome = await settleReturning(costCapArm(maxCostUsd, estimated));
      console.warn(
        `${activityName} terminated (cost cap): execution=${executionId}, ` +
          `estimatedCostUsd=${estimated.toFixed(4)}, maxCostUsd=${maxCostUsd.toFixed(2)}`,
      );
      return outcome;
    }
    const delivered = interruption();
    switch (delivered) {
      case "worker-shutdown":
        console.log(`${activityName} interrupted (worker shutdown): execution=${executionId}`);
        return settleWith(workerShutdownArm());
      case "orchestrator-stop":
        console.log(`${activityName} stopped by the orchestrator (pause or cancel): execution=${executionId}`);
        return settleWith(orchestratorStopArm());
      case "infrastructure":
        console.log(`${activityName} interrupted (infrastructure cancel): execution=${executionId}`);
        return settleWith(infrastructureCancelArm());
      case "none":
        break;
      default: {
        const exhaustive: never = delivered;
        throw new Error(`${activityName}: unknown interruption ${String(exhaustive)}`);
      }
    }
    if (evidence.platformStop) {
      console.log(`${activityName} completed (platform stop): execution=${executionId}`);
      return settleReturning(platformStopArm());
    }
    if (evidence.yieldCause !== undefined) {
      console.log(`${activityName} yielded to continue (${evidence.yieldCause}): execution=${executionId}`);
      return settleWith(continueArm(evidence.yieldCause));
    }
    // The adapter settled `interrupted` with the signal live: a contract
    // violation, reported as the runner's own failure rather than guessed at.
    return settleWith(unexpectedErrorArm("HarnessContractError", `${adapter.name} settled interrupted with no stop`));
  }

  /**
   * A turn the engine finished (COMPLETED) or ended cancelled on its own
   * (CANCELLED): the final text from the last AI row (or the run's newest
   * logged answer, `lastAssistantText`); the structured output the
   * execution asked for, extracted from that text unless the adapter
   * already folded it onto the rows; the plan saved as an output in plan mode; the
   * write-back safety net; the one persist that writes the structured
   * output to the log and then COMPLETED; the slim return.
   */
  async function completeTurn(turn: TurnInput, phase: RunPhase): Promise<Settled> {
    status.completedAt = utcTimestamp();
    status.phase = phase;
    await settleDecisionsOfAnEndedRun("completed");

    let finalText: string | undefined;

    if (phase === RunPhase.RUN_COMPLETED) {
      finalText = lastAssistantText();
      runSpan.answer(finalText);
      await resolveStructuredOutput(turn, finalText);

      // Plan mode: the final message is the plan. Written into the outputs
      // folder (named from the plan's title), so the collector below returns
      // it as a File of the turn, as it returns anything the agent saved.
      // A plan that cannot be written never fails the turn.
      const interactionMode = turn.execution.spec?.interactionMode ?? InteractionMode.UNSPECIFIED;
      if (interactionMode === InteractionMode.PLAN && finalText && outputsSessionId !== undefined) {
        try {
          await savePlanOutput({ sessionId: outputsSessionId, planText: finalText, ...(frame.outputs !== undefined && { outputs: frame.outputs }) });
        } catch (err) {
          console.warn(`${activityName} plan not saved (non-fatal): execution=${executionId}, error=${err}`);
        }
      }

      // Write-back on terminal completion: the session branch gets the tree
      // the turn left, captured edits included (review never holds a turn;
      // a later Undo is pushed by the reconcile turn that puts the files
      // back). Never mid-turn.
      if (frame.writeback) {
        await frame.writeback.finalize();
      }
    }

    // NOW persist: the structured output reaches the log before the status that completes the turn.
    await returnOutputs();
    await recordEvalFiles();
    await chokepoint.write({ final: true });
    console.log(
      `${activityName} completed: execution=${executionId}, phase=${RunPhase[status.phase]}, ` +
        `hasStructuredOutput=${rows.structuredOutput !== undefined}` +
        (status.error ? `, error=${status.error}` : ""),
    );
    return { kind: "return", value: slimStatus(status) };
  }

  /**
   * The turn's answer: the last assistant text this invocation wrote, or,
   * when it wrote none (a resumed invocation whose engine only ran the
   * approved call), the run's newest `agent.message` an earlier invocation
   * wrote to the log.
   */
  function lastAssistantText(): string | undefined {
    const own = [...rows.messages].reverse().find((m) => m.type === MessageType.MESSAGE_AI && m.content !== "")?.content;
    return own ?? frame.priorAnswer;
  }

  /**
   * The structured output the execution asked for, folded onto the rows
   * unless the adapter already did (the deep-agent's `structuredResponse`):
   * extracted from the final text through the tiers below. Runs where the
   * engine has FINISHED speaking: a completed turn.
   */
  async function resolveStructuredOutput(turn: TurnInput, finalText: string | undefined): Promise<void> {
    if (rows.structuredOutput !== undefined || !turn.structuredOutputSchema || !finalText) return;
    const extracted = await extractStructuredOutputFromText(turn, finalText);
    if (extracted !== undefined) rows.structuredOutput = extracted as JsonObject;
  }

  /**
   * Tier 1 + 1.5: JSON.parse, code-fence extraction, heuristic brace match,
   * what they find checked against that schema too: a value that breaks it
   * is refused and counts as no JSON found.
   * Tier 2: LLM extraction through one tool whose input is the person's
   * schema, its answer checked against that schema
   * (`shared/extract-structured-output.ts`). Each tier logs its verdict; a
   * failed LLM extraction is logged and yields nothing.
   */
  async function extractStructuredOutputFromText(turn: TurnInput, finalText: string): Promise<unknown> {
    const { extractJsonFromText } = await import("../shared/extract-json.js");
    const fromText = extractJsonFromText(finalText);
    try {
      if (fromText !== undefined) {
        const errors = await schemaErrorsOf(turn.structuredOutputSchema!, fromText);
        if (errors.length === 0) {
          console.log(
            `${activityName} structured output extracted (text): execution=${executionId}, finalTextLength=${finalText.length}`,
          );
          const { answerObjectOf } = await import("../shared/answer-form.js");
          return answerObjectOf(fromText);
        }
        console.log(
          `${activityName} structured output refused (text): execution=${executionId}, ` +
            `errors=${errors.slice(0, 5).join("; ")}`,
        );
      }
      console.log(
        `${activityName} text extraction failed, trying LLM extraction: execution=${executionId}, ` +
          `finalTextLength=${finalText.length}`,
      );
      const { extractStructuredOutput } = await import("../shared/extract-structured-output.js");
      const extracted = await extractStructuredOutput(
        finalText,
        turn.structuredOutputSchema!,
        config,
        turn.model.requested,
        executionId,
      );
      if (extracted == null) return undefined;
      console.log(`${activityName} structured output extracted (LLM): execution=${executionId}`);
      return extracted;
    } catch (extractErr) {
      const errMsg = extractErr instanceof Error ? extractErr.message : String(extractErr);
      console.error(
        `${activityName} structured output extraction FAILED: execution=${executionId}, ` +
          `requestedModel=${turn.model.requested}, finalTextLength=${finalText.length}, error=${errMsg}`,
      );
      return undefined;
    }
  }

  /**
   * Where a value found in the text breaks the person's schema, by the check
   * the LLM tier's answer gets. The value is checked as found, before one that
   * is not an object is put under the form's key, against the schema itself:
   * the form's wrapper would move the `$defs` a root `$ref` points into.
   */
  async function schemaErrorsOf(schema: Readonly<Record<string, unknown>>, found: unknown): Promise<string[]> {
    const { answerFormErrors } = await import("../shared/answer-form.js");
    return answerFormErrors(schema, found);
  }

  // ── Something threw ───────────────────────────────────────────────────────

  /**
   * The catch. An adapter never throws (its contract), so what lands here is
   * the runtime's own: a `CancelledFailure` from a resolution phase (the
   * lock wait), an unexpected error during resolution or the epilogue, or a
   * contract violation. The cancellation arms are the table's throw arms
   * through `settleWith`, with the failure this catch chooses to throw; the
   * generic arm is the `internal` failure surface, returned.
   */
  async function settleThrown(err: unknown): Promise<Settled> {
    const cancelledArm = (): TerminalArm | undefined => {
      const delivered = interruption();
      switch (delivered) {
        case "worker-shutdown":
          console.log(`${activityName} cancelled (worker shutdown) for execution ${executionId}`);
          return workerShutdownArm();
        case "orchestrator-stop":
          console.log(`${activityName} cancelled (orchestrator stop) for execution ${executionId}`);
          return orchestratorStopArm();
        case "infrastructure":
          console.log(`${activityName} cancelled (infrastructure) for execution ${executionId}`);
          return infrastructureCancelArm();
        case "none":
          return undefined;
        default: {
          const exhaustive: never = delivered;
          throw new Error(`${activityName}: unknown interruption ${String(exhaustive)}`);
        }
      }
    };

    if (err instanceof CancelledFailure) {
      // The cancellation arrived as a throw (the lock wait observes the
      // signal); the caught failure IS the evidence (#776). A thrown
      // cancellation with no delivered cancellation on the signal can only be
      // the runtime's own `checkCancellation`-style throw: infrastructure.
      return settleWith(cancelledArm() ?? infrastructureCancelArm(), err);
    }

    const errDetail = err instanceof Error ? err.message : String(err);
    const arm = cancelledArm();
    if (arm !== undefined) {
      // A non-cancellation error while cancelled was most likely caused by the
      // cancellation itself (a teardown mid-flight) and must not overwrite the
      // state the workflow already expects: an orchestrator stop stays the
      // workflow's to write; anything else reads as the interruption it was.
      if (interruption() === "orchestrator-stop") {
        console.log(`${activityName} error during an orchestrator stop (treating as the stop): execution=${executionId}, error=${errDetail}`);
        return settleWith(arm, new CancelledFailure(TERMINAL_COPY.orchestratorStop.throwMessageAfterError));
      }
      // The arm writes no ending (the turn continues), so the error is the
      // log's alone.
      console.log(`${activityName} error during infrastructure cancel: execution=${executionId}, error=${errDetail}`);
      return settleWith(arm, new CancelledFailure(TERMINAL_COPY.infrastructureCancel.throwMessageAfterError));
    }

    // Unwrap + classify before formatting: a model error arrives
    // MiddlewareError-wrapped with raw provider prose; a non-model error is
    // named by its first layer under those wrappers, the same whether the
    // engine threw it here or in the agent host.
    const { errorType, errorMessage } = describeExecutionError(err, { proxyMode: !!config.proxyEndpoint });
    console.error(`${activityName} failed: execution=${executionId}, [${errorType}] ${errorMessage}`);
    return settleWith(unexpectedErrorArm(errorType, errorMessage));
  }
  // ── Drive ─────────────────────────────────────────────────────────────────

  let settled: Settled;
  try {
    const resolutionDeps: ResolutionDeps = {
      input,
      client,
      config,
      status,
      rows,
      transcript,
      artifactStorage,
      timing: setupTiming,
      signal: cancellationSignal,
      heartbeat,
      enterPhase: (step) => {
        heartbeatPhase = step;
        heartbeat();
      },
      reportProgress: (label) => reportSetupProgress(client, executionId, label),
      identifyRun: (facts) => runSpan.identify(facts),
      recordReconciled: (outcomes) => events.writeReconciled(outcomes),
    };
    // The sandbox's Environment packages, installing since the runner
    // booted (environment/install.ts): bounded by the install's own
    // deadline, so the wait is safe under the periodic heartbeat. A failed
    // install fails the turn through the catch below, naming the manager.
    heartbeatPhase = "environment";
    await environmentInstalled();
    heartbeatPhase = "setup";
    const resolution = await resolveTurnContext(resolutionDeps, adapter.capabilities, frame);
    if (resolution.kind === "settled") {
      settled = await settleResolution(resolution.settlement);
    } else {
      settled = await runEngineTurn(resolution.input);
    }
  } catch (err) {
    settled = await settleThrown(err);
  } finally {
    periodicHeartbeat.stop();
    watchdog?.stop();
    await previews.stop();
    await liveness.stop();
    backgroundStops.stop();
    cancellationSignal.removeEventListener("abort", onCancellation);
    shutdownSignal?.removeEventListener("abort", onDrain);
    stopNowSignal?.removeEventListener("abort", onStopNow);
    // A eval-run try's mock endpoint serves this turn only.
    await frame.evalMocks?.close();
    // What the turn read of its skills and plugins from the store: one line.
    if (frame.archives !== undefined) console.log(archiveReadLine(executionId, frame.archives.report()));
    // Remove the workspace's `.stigmer` link the skill and File phases
    // created, so attaching a real repo leaves it untouched between turns
    // (issue #173). After the adapter's own teardown (its gate), before the
    // lock. Only under the lock: a turn stopped or timed out while it waited
    // made no link, and the one there is the working turn's. Idempotent and
    // non-throwing.
    if (frame.primaryDir && frame.releaseWorkspaceLock !== undefined) await removeStigmerSymlink(frame.primaryDir);
    // Release the workspace turn lock LAST — every mutation of this turn has
    // landed, and the next queued turn must not baseline before that.
    // Idempotent and non-throwing, so it can never mask the turn's outcome.
    await frame.releaseWorkspaceLock?.();
  }
  runSpan.settle(status);

  switch (settled.kind) {
    case "return":
      return settled.value;
    case "throw":
      throw settled.error;
    default: {
      const exhaustive: never = settled;
      throw new Error(`${activityName}: unknown settlement ${JSON.stringify(exhaustive)}`);
    }
  }
}
