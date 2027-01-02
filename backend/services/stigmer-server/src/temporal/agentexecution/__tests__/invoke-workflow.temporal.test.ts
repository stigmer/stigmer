/**
 * Invoke-workflow orchestration tests — the scenario matrix, on a
 * TestWorkflowEnvironment with mocked activities and a persisted-status
 * recorder.
 *
 * What these pin (all load-bearing orchestration contracts):
 *   - the happy path (EnsureThread → ExecuteDeepAgent), and
 *     the same run from an input carrying keys the input interface does
 *     not name: the keys are ignored and it runs as an ordinary run, its
 *     own history recording no signal or cancel to another workflow and
 *     no activity beyond an ordinary run's;
 *   - the HITL loop (WAITING persist → gate re-read → approvalGateResolved
 *     → re-invoke with TurnSeq = approvalCycle — the deterministic
 *     change-set id input); a new run reads its gate as the count of the
 *     turn's open asks in its session's log (CountOpenGates, with the run
 *     and its session), and a count that cannot be read waits for the
 *     signal;
 *   - the zero-gate fail-fast bound (MAX_ZERO_GATE_CYCLES): file review
 *     never holds a turn, so a gate with no pending approval is empty
 *     whatever its change sets say (stigmer#1471);
 *   - asks answered at once (stigmer#3637): a gate answered before the
 *     workflow reads it is empty because it was answered, so a turn whose
 *     every ask is answered at once runs to the end, whether the answer
 *     lands before the read or during it; the bound counts only empty
 *     reads with no answer since the last cycle, so a turn that stops
 *     being answered still fails on the fourth; a wait takes only an
 *     answer that arrived after its read began, so a slow ask after quick
 *     ones waits for its own answer, while a failed read takes a quick
 *     answer that arrived before it;
 *   - a turn's length (stigmer#3663): no count of rounds ends a turn
 *     whose asks are answered (101 run to the end), and a turn whose
 *     history fills ends as a limit (terminated / budget_reached /
 *     turn_length, the person's sentence), starts the session's queued
 *     turn and completes;
 *   - pauses are bounded the same way (stigmer#3703): no count of pauses
 *     ends a turn (101 run to the end, at most 40 history events each),
 *     and a turn whose history fills across pauses, in the main loop or
 *     while it waits for room, ends at that limit on the resume, before
 *     any working or waiting write, invocation or ask;
 *   - a message turn closes the previous turn's file review first
 *     (CloseFileReview, with the run and its session, before the runner),
 *     and a failing close never fails the turn; a reconcile turn
 *     (`reconcile_file_review`) closes nothing and titles no session;
 *   - pause/resume (activity cancelled, PAUSED persisted, resume
 *     re-invokes) — a CancellationScope per attempt;
 *   - bounded auto-recovery on worker-shutdown shapes (#776: IN_PROGRESS
 *     persisted, honest status copy on exhaustion);
 *   - RUN_FAILED propagation with the fallback persist;
 *   - each stop and failure write says the stop's cause and no transcript
 *     line: the pause persist and the cancellation `user`, a broken flow
 *     `failed` with its wrapped error, a runner-reported failure none of
 *     its own (the runner's write states it);
 *   - external cancellation cleanup (CANCELLED persisted quietly —
 *     stigmer#282);
 *   - the engine switch: Stigmer and Claude share the deterministic-state
 *     flow (EnsureThread's thread on every invocation), each on its own
 *     Execute* activity; a number no harness owns (2 among them) fails
 *     the run naming it and runs nothing, never as
 *     Stigmer;
 *   - every end of the workflow (completed, failed by the runner, broken,
 *     cancelled) calls StartQueuedTurn with the run's session as its last
 *     act; a run in no session calls nothing; a StartQueuedTurn that fails
 *     changes nothing about how the workflow ends;
 *   - the run credential handed on (2026-09-16): the workflow input's
 *     `execution_context_token` reaches EVERY Execute* invocation, first
 *     turn and re-invocation, both harnesses, and the key is absent when
 *     the dispatch carried none;
 *   - the wait for a sandbox with room (../sandbox-wait.ts): on a CLOUD
 *     target whose input carries the caller's class, EnsureSessionSandbox
 *     runs before the runner with the caller's facts; while it answers
 *     no_room the run is written PENDING with the waiting phase text and
 *     asked again, and the turn runs once room comes; a wait past the
 *     input's limit fails the run as infrastructure / no_sandbox_room
 *     with the person's sentence and runs nothing; a cancel while waiting
 *     ends it CANCELLED; a pause while waiting takes no sandbox until
 *     resume, then waits again on a fresh clock; an ensure that answers
 *     `failed`, or fails as an older server's worker would (the activity
 *     not registered), goes on to the runner; a LOCAL target, and an
 *     input without the caller's class, never ask. These waits are short
 *     real seconds (the asks are 5 s apart), on the same local server;
 *   - a sandbox whose files cannot be carried to this server's runner
 *     (the ensure answers `not_carried`, stigmer#1843) ends the turn at
 *     once, before its first runner activity or before a resumed one, as
 *     failed / internal with the person's line, running nothing more;
 *   - a sandbox killed for its memory (the ensure answers `out_of_memory`,
 *     stigmer#3347): at the ask before a recovery attempt or a
 *     re-invocation after an approval, the turn ends as failed /
 *     sandbox_out_of_memory with the person's line, recovering into
 *     nothing; at the turn's first ask, the kill was an earlier turn's, so
 *     it asks once more and runs, and a second such answer there ends it;
 *   - a turn asks for its sandbox again before every runner invocation
 *     after its first, since a parked turn's sandbox may have gone to
 *     sleep (stigmer#3122): after an approval (IN_PROGRESS written
 *     first), after a resume and before a recovery attempt; a full pool
 *     there waits PENDING as a new turn does, writes IN_PROGRESS once room
 *     comes, and ends as no_sandbox_room past the limit; a pause during
 *     that wait is taken once by the attempt's monitor and the turn asks
 *     again on resume; a LOCAL target asks nothing.
 *
 *   - a turn a shared runner serves (`runner: "shared"`) never asks for a
 *     sandbox, even on a CLOUD target: it asks AdmitSharedTurn for a place
 *     before its runner, waits PENDING under its own phase text while there
 *     is no room and runs once there is; a wait past the limit ends as
 *     no_sandbox_room with the shared sentence; it releases its place when
 *     it parks on an approval and when it ends, before the session's queued
 *     turn, and asks again before it carries on; an `unbounded` answer
 *     releases nothing; its sealed credential reaches every runner activity
 *     unopened, and the clear key is absent.
 *
 * Recorder discipline (oss#892): Temporal activities are at-least-once —
 * a workflow task whose completion fails to commit re-executes its local
 * activities (their markers never landed), so count-exact recorder pins
 * flake under CI load. Every test therefore mints a unique execution id, and
 * afterEach settles every started workflow so none outlives its script
 * window.
 *
 * Runs on TestWorkflowEnvironment.createLocal, which downloads and caches
 * its own Temporal CLI dev server; when that server cannot start, every
 * test skips visibly with the reason printed, inside the test gate too
 * (no helper here turns a missing server into a failure).
 */
import { fromJson, toJson, create } from "@bufbuild/protobuf";
import type { JsonValue } from "@bufbuild/protobuf";
import proto from "@temporalio/proto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { RunStatusSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import type { RunStatus } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { ExecutionTarget, Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";

import {
  ENSURE_THREAD_ACTIVITY_NAME,
  EXECUTE_DEEP_AGENT_ACTIVITY_NAME,
  GENERATE_SESSION_SUBJECT_ACTIVITY_NAME,
} from "@stigmer/temporal-codecs/activity-names";
import {
  INVOKE_AGENT_EXECUTION_WORKFLOW_NAME,
  MEMO_ACTIVITY_TASK_QUEUE,
  SIGNAL_APPROVAL_GATE_RESOLVED,
  SIGNAL_PAUSE,
  SIGNAL_RESUME,
  START_QUEUED_TURN_ACTIVITY_NAME,
} from "../names.js";
import { SANDBOX_NOT_CARRIED_COPY, SANDBOX_OUT_OF_MEMORY_COPY } from "../sandbox-wait.js";
import { TURN_TOO_LONG_COPY } from "../turn-length.js";
import type { InvokeAgentExecutionWorkflowInput } from "../workflow-input.js";

const TASK_QUEUE = "invoke-workflow-test";
const WORKFLOWS_PATH = new URL("../workflows/index.ts", import.meta.url)
  .pathname;

type TestWorkflowEnvironment =
  import("@temporalio/testing").TestWorkflowEnvironment;
type Worker = import("@temporalio/worker").Worker;

let env: TestWorkflowEnvironment | null = null;
let worker: Worker | null = null;
let workerRunPromise: Promise<void> | null = null;
// When the local Temporal test server cannot start (no `temporal` CLI),
// every test calls testCtx.skip() — VISIBLY skipped, never a vacuous
// green: a silent pass here would mean the whole orchestration contract
// stopped being tested.
let envReady = false;

// ─── Scriptable activity doubles ────────────────────────────────────────
// Each test scripts behaviors through this mutable harness; afterEach
// resets it so tests stay order-independent.

interface RecordedStatus {
  readonly executionId: string;
  readonly status: RunStatus;
  readonly preserveExistingError: boolean;
}

interface ActivityScript {
  /** Consumed per Execute* invocation (every harness), in order. */
  executeBehaviors: Array<
    (input: {
      execution_id: string;
      thread_id: string;
      turn_seq: number;
    }) => Promise<Record<string, unknown>>
  >;
  executeCalls: Array<{ thread_id: string; turn_seq: number }>;
  /** The Execute* activity each invocation reached, in order. */
  executeActivities: string[];
  /** Each CloseFileReview call's (execution id, session id), in order. */
  closeCalls: Array<[string, string]>;
  /** What ran, in order: "close" per CloseFileReview, "execute" per Execute* invocation. */
  order: string[];
  /** When set, CloseFileReview fails with it (non-retryable). */
  closeFault: string | undefined;
  /** Each StartQueuedTurn call's session id, in order. */
  queuedTurnCalls: string[];
  /** When set, StartQueuedTurn fails with it (non-retryable). */
  queuedTurnFault: string | undefined;
  /**
   * The `execution_context_token` each Execute* invocation carried, in
   * order — `undefined` when the key was absent. Recorded beside
   * executeCalls so the arms that pin thread/turn shape stay exact.
   */
  executeCredentials: Array<string | undefined>;
  /**
   * The argument each GenerateSessionSubject invocation received, verbatim:
   * the typed object, carrying the run credential when the dispatch did.
   */
  subjectArguments: unknown[];
  /** Consumed per EnsureSessionSandbox call, in order; `sandboxDefault` once empty. */
  sandboxAnswers: string[];
  /** EnsureSessionSandbox's answer once `sandboxAnswers` is used up; "throw" fails the call. */
  sandboxDefault: string;
  /** Each EnsureSessionSandbox call's input, in order. */
  sandboxCalls: Array<Record<string, unknown>>;
  /** The phase persisted last before each EnsureSessionSandbox call (undefined for none), in order. */
  sandboxAfterPhases: Array<RunPhase | undefined>;
  /** Consumed per AdmitSharedTurn call, in order; `sharedDefault` once empty. */
  sharedAnswers: string[];
  /** AdmitSharedTurn's answer once `sharedAnswers` is used up. */
  sharedDefault: string;
  /** Each AdmitSharedTurn call's input, in order. */
  sharedCalls: Array<Record<string, unknown>>;
  /** Each ReleaseSharedTurn call's input, in order. */
  releaseCalls: Array<Record<string, unknown>>;
  /** The sealed credential each Execute* invocation carried, in order (undefined when absent). */
  executeSealed: Array<string | undefined>;
  /** Consumed per CountOpenGates call, in order; last one sticks. An Error fails the call. */
  openGateCounts: Array<number | Error>;
  /** Consumed per CountOpenGates call, in order: run inside the read, before it answers. */
  duringGateReads: Array<() => Promise<void>>;
  /** Each CountOpenGates call's (execution id, session id), in order. */
  gateCalls: Array<[string, string]>;
  persistedStatuses: RecordedStatus[];
  ensureThreadResult: string;
  /**
   * Resolvers for deliberately-blocked invocations; afterEach releases
   * them so the worker's activity drain (afterAll shutdown) never hangs
   * on a promise the workflow already abandoned.
   */
  releaseBlocked: Array<() => void>;
}

let script: ActivityScript;

/**
 * Per-test execution identity (oss#892): a workflow that outlives its
 * test window keeps pushing into the CURRENT test's recorders. Unique
 * ids make any such leak attributable to its test — with a shared id, a
 * foreign push is indistinguishable from a legitimate one.
 */
let executionSeq = 0;
let currentExecutionId = "exec-0";

function resetScript(): void {
  for (const release of script?.releaseBlocked ?? []) {
    release();
  }
  currentExecutionId = `exec-${++executionSeq}`;
  script = {
    executeBehaviors: [],
    executeCalls: [],
    executeActivities: [],
    closeCalls: [],
    order: [],
    closeFault: undefined,
    queuedTurnCalls: [],
    queuedTurnFault: undefined,
    executeCredentials: [],
    subjectArguments: [],
    sandboxAnswers: [],
    sandboxDefault: "ready",
    sandboxCalls: [],
    sandboxAfterPhases: [],
    sharedAnswers: [],
    sharedDefault: "ready",
    sharedCalls: [],
    releaseCalls: [],
    executeSealed: [],
    openGateCounts: [],
    duringGateReads: [],
    gateCalls: [],
    persistedStatuses: [],
    ensureThreadResult: "thread-1",
    releaseBlocked: [],
  };
}
resetScript();

/** An invocation that blocks until afterEach releases it. */
function blockedInvocation(): Promise<Record<string, unknown>> {
  return new Promise<Record<string, unknown>>((resolve) => {
    script.releaseBlocked.push(() =>
      resolve(slimResult(RunPhase.RUN_COMPLETED)),
    );
  });
}

function slimResult(
  phase: RunPhase,
  error?: string,
): Record<string, unknown> {
  const status = create(RunStatusSchema, {
    phase,
    ...(error !== undefined ? { error } : {}),
  });
  return toJson(RunStatusSchema, status) as Record<string, unknown>;
}

function scriptedActivities(): Record<string, (...args: never[]) => Promise<unknown>> {
  const takeExecuteBehavior = (input: {
    execution_id: string;
    thread_id: string;
    turn_seq: number;
    execution_context_token?: string;
    sealed_execution_context_token?: string;
  }) => {
    script.executeSealed.push(input.sealed_execution_context_token);
    script.executeCalls.push({
      thread_id: input.thread_id,
      turn_seq: input.turn_seq,
    });
    script.order.push("execute");
    script.executeCredentials.push(
      "execution_context_token" in input
        ? input.execution_context_token
        : undefined,
    );
    const behavior = script.executeBehaviors.shift();
    if (behavior === undefined) {
      throw new Error("test script exhausted: unexpected agent invocation");
    }
    return behavior(input);
  };

  return {
    EnsureThread: async (): Promise<string> => script.ensureThreadResult,
    GenerateSessionSubject: async (argument: unknown): Promise<void> => {
      script.subjectArguments.push(argument);
    },
    ExecuteDeepAgent: ((input: Parameters<typeof takeExecuteBehavior>[0]) => {
      script.executeActivities.push("ExecuteDeepAgent");
      return takeExecuteBehavior(input);
    }) as never,
    ExecuteClaude: ((input: Parameters<typeof takeExecuteBehavior>[0]) => {
      script.executeActivities.push("ExecuteClaude");
      return takeExecuteBehavior(input);
    }) as never,
    UpdateExecutionStatus: async (
      executionId: string,
      statusJson: JsonValue,
      preserveExistingError = false,
    ): Promise<void> => {
      script.persistedStatuses.push({
        executionId,
        status: fromJson(RunStatusSchema, statusJson),
        preserveExistingError,
      });
    },
    CloseFileReview: async (executionId: string, sessionId: string): Promise<void> => {
      script.closeCalls.push([executionId, sessionId]);
      script.order.push("close");
      if (script.closeFault !== undefined) {
        const { ApplicationFailure } = await import("@temporalio/common");
        throw ApplicationFailure.create({ message: script.closeFault, nonRetryable: true });
      }
    },
    StartQueuedTurn: async (sessionId: string): Promise<void> => {
      script.queuedTurnCalls.push(sessionId);
      script.order.push("queued");
      if (script.queuedTurnFault !== undefined) {
        const { ApplicationFailure } = await import("@temporalio/common");
        throw ApplicationFailure.create({ message: script.queuedTurnFault, nonRetryable: true });
      }
    },
    EnsureSessionSandbox: async (input: Record<string, unknown>): Promise<string> => {
      script.sandboxCalls.push(input);
      script.sandboxAfterPhases.push(script.persistedStatuses.at(-1)?.status.phase);
      script.order.push("sandbox");
      const answer = script.sandboxAnswers.shift() ?? script.sandboxDefault;
      if (answer === "throw") {
        // What an older server's worker answers for an activity it never registered, past every retry.
        const { ApplicationFailure } = await import("@temporalio/common");
        throw ApplicationFailure.create({ message: "Activity function EnsureSessionSandbox is not registered on this Worker", nonRetryable: true });
      }
      return answer;
    },
    AdmitSharedTurn: async (input: Record<string, unknown>): Promise<string> => {
      script.sharedCalls.push(input);
      script.order.push("admit");
      return script.sharedAnswers.shift() ?? script.sharedDefault;
    },
    ReleaseSharedTurn: async (input: Record<string, unknown>): Promise<void> => {
      script.releaseCalls.push(input);
      script.order.push("release");
    },
    CountOpenGates: async (executionId: string, sessionId: string): Promise<number> => {
      script.gateCalls.push([executionId, sessionId]);
      await script.duringGateReads.shift()?.();
      const entry =
        script.openGateCounts.length > 1
          ? script.openGateCounts.shift()!
          : script.openGateCounts[0];
      if (entry === undefined) {
        throw new Error("test script exhausted: unexpected CountOpenGates");
      }
      if (entry instanceof Error) {
        const { ApplicationFailure } = await import("@temporalio/common");
        throw ApplicationFailure.create({ message: entry.message, nonRetryable: true });
      }
      return entry;
    },
  };
}

// ─── Workflow start helpers ─────────────────────────────────────────────

function workflowInput(
  overrides: Partial<InvokeAgentExecutionWorkflowInput> = {},
): InvokeAgentExecutionWorkflowInput {
  return {
    execution_id: currentExecutionId,
    session_id: "ses_1",
    agent_id: "agt_1",
    ...overrides,
  };
}

let workflowSeq = 0;

/** Every started workflow, settled by afterEach (oss#892). */
const startedHandles: Array<import("@temporalio/client").WorkflowHandle> = [];

async function startWorkflow(
  input: InvokeAgentExecutionWorkflowInput,
): Promise<import("@temporalio/client").WorkflowHandle> {
  if (!env) throw new Error("TestWorkflowEnvironment not initialized");
  workflowSeq++;
  const handle = await env.client.workflow.start(
    INVOKE_AGENT_EXECUTION_WORKFLOW_NAME,
    {
      taskQueue: TASK_QUEUE,
      workflowId: `invoke-test-${workflowSeq}-${Date.now()}`,
      args: [input],
      memo: { [MEMO_ACTIVITY_TASK_QUEUE]: TASK_QUEUE },
    },
  );
  startedHandles.push(handle);
  return handle;
}

/** Polls the recorder until a status with the given phase lands. */
async function waitForPersistedPhase(
  phase: RunPhase,
  timeoutMs = 15_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (script.persistedStatuses.some((entry) => entry.status.phase === phase)) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(
    `no persisted status reached phase ${RunPhase[phase]} within ${timeoutMs}ms; ` +
      `saw [${script.persistedStatuses.map((entry) => RunPhase[entry.status.phase]).join(", ")}]`,
  );
}

/** Polls until the workflow has counted its open gates `reads` times. */
async function waitForGateReads(reads: number, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (script.gateCalls.length >= reads) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`the gate was read ${script.gateCalls.length} times within ${timeoutMs}ms, not ${reads}`);
}

/**
 * A run whose activity doubles can answer its asks the way a person who
 * clicks at once does: `answer` sends approvalGateResolved to the run and
 * returns once the server has it. A double may run before `start`
 * returns, so `answer` waits for the handle.
 */
function answerableRun(): {
  answer: () => Promise<void>;
  start: (
    input: InvokeAgentExecutionWorkflowInput,
  ) => Promise<import("@temporalio/client").WorkflowHandle>;
} {
  let resolveHandle: (handle: import("@temporalio/client").WorkflowHandle) => void = () => {};
  const handle = new Promise<import("@temporalio/client").WorkflowHandle>((resolve) => {
    resolveHandle = resolve;
  });
  return {
    answer: async () => {
      await (await handle).signal(SIGNAL_APPROVAL_GATE_RESOLVED);
    },
    start: async (input) => {
      const started = await startWorkflow(input);
      resolveHandle(started);
      return started;
    },
  };
}

/** How many statuses with the given phase the run has written. */
function persistedCount(phase: RunPhase): number {
  return script.persistedStatuses.filter((entry) => entry.status.phase === phase).length;
}

/** The phases written after the run's last PAUSED, in order. */
function phasesAfterLastPause(): RunPhase[] {
  const phases = script.persistedStatuses.map((entry) => entry.status.phase);
  return phases.slice(phases.lastIndexOf(RunPhase.RUN_PAUSED) + 1);
}

/** Polls until `ready` holds. */
async function waitUntil(ready: () => boolean, what: string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!ready()) {
    if (Date.now() > deadline) throw new Error(`timed out after ${timeoutMs}ms waiting until ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/**
 * Polls until `ready` holds or the run has been written TERMINATED, and
 * says which: true when the turn ended.
 */
async function turnEnded(ready: () => boolean): Promise<boolean> {
  await waitUntil(
    () => ready() || persistedCount(RunPhase.RUN_TERMINATED) > 0,
    "the turn carried on or ended",
  );
  return persistedCount(RunPhase.RUN_TERMINATED) > 0;
}

/**
 * One person's pause and resume, the run's `cycle`th: the pause, the
 * PAUSED write it leads to, then the resume, carrying `padding` as an
 * argument the workflow never reads when given. The invocations the
 * pause abandoned are released first, so the worker's activity slots
 * never fill over many cycles.
 */
async function pauseAndResume(
  handle: import("@temporalio/client").WorkflowHandle,
  cycle: number,
  padding?: string,
): Promise<void> {
  await handle.signal(SIGNAL_PAUSE, "Paused by user");
  await waitUntil(() => persistedCount(RunPhase.RUN_PAUSED) >= cycle, `pause ${cycle} is written`);
  for (const release of script.releaseBlocked.splice(0)) {
    release();
  }
  await (padding === undefined ? handle.signal(SIGNAL_RESUME) : handle.signal(SIGNAL_RESUME, padding));
}

describe("invoke-agent-execution workflow (TestWorkflowEnvironment)", () => {
  beforeAll(async () => {
    try {
      const { TestWorkflowEnvironment: TWE } = await import(
        "@temporalio/testing"
      );
      const { Worker: W } = await import("@temporalio/worker");
      env = await TWE.createLocal();
      worker = await W.create({
        connection: env.nativeConnection,
        taskQueue: TASK_QUEUE,
        workflowsPath: WORKFLOWS_PATH,
        activities: scriptedActivities(),
      });
      workerRunPromise = worker.run();
      envReady = true;
    } catch (error) {
      console.warn(
        `Temporal test server unavailable (tests will be skipped): ${error instanceof Error ? error.message : String(error)}`,
      );
      envReady = false;
    }
  }, 120_000);

  afterAll(async () => {
    if (worker) {
      worker.shutdown();
      await workerRunPromise?.catch(() => {});
    }
    if (env) await env.teardown();
  }, 30_000);

  afterEach(async () => {
    // Settle every workflow this test started BEFORE the script resets:
    // a workflow that outlives its test re-enters the NEXT test's script
    // (observed on CI as "test script exhausted" activity retries plus a
    // foreign recorder push — oss#892). Terminating an already-terminal
    // workflow throws; that is the common case and is ignored.
    for (const handle of startedHandles.splice(0)) {
      try {
        await handle.terminate("test window closed (oss#892 settle fence)");
      } catch {
        // Already terminal.
      }
      await handle.result().catch(() => {});
    }
    resetScript();
  }, 15_000);

  it("completes the deep-agent happy path", async (testCtx) => {    if (!envReady) return testCtx.skip();
    script.executeBehaviors = [
      async () => slimResult(RunPhase.RUN_COMPLETED),
    ];

    const handle = await startWorkflow(workflowInput());
    await handle.result();

    expect(script.executeCalls).toEqual([{ thread_id: "thread-1", turn_seq: 0 }]);
  }, 30_000);

  it("runs an input carrying keys the input interface does not name as an ordinary run", async (testCtx) => {    if (!envReady) return testCtx.skip();
    script.executeBehaviors = [
      async () => slimResult(RunPhase.RUN_COMPLETED),
    ];

    // Keys the input interface does not name: the plain-JSON input
    // decodes them and the workflow acts on none.
    const inputWithUnknownKeys = {
      ...workflowInput(),
      callback_token: "Y2FsbGJhY2stdG9rZW4=",
      parent_workflow_id: "parent-1",
    };
    const handle = await startWorkflow(inputWithUnknownKeys);
    await handle.result();

    expect(script.executeCalls).toEqual([{ thread_id: "thread-1", turn_seq: 0 }]);

    // The run's own history: a signal or cancel to the parent those keys
    // name, or an activity that completes a step by the callback token,
    // would be recorded here.
    const history = await handle.fetchHistory();
    const events = history.events ?? [];
    const { EventType } = proto.temporal.api.enums.v1;
    expect(
      events
        .filter(
          (event) =>
            event.eventType ===
              EventType.EVENT_TYPE_SIGNAL_EXTERNAL_WORKFLOW_EXECUTION_INITIATED ||
            event.eventType ===
              EventType.EVENT_TYPE_REQUEST_CANCEL_EXTERNAL_WORKFLOW_EXECUTION_INITIATED,
        )
        .map((event) => EventType[event.eventType ?? 0]),
      "no event may reach another workflow",
    ).toEqual([]);
    expect(
      [
        ...new Set(
          events
            .filter(
              (event) =>
                event.eventType === EventType.EVENT_TYPE_ACTIVITY_TASK_SCHEDULED,
            )
            .map(
              (event) =>
                event.activityTaskScheduledEventAttributes?.activityType?.name,
            ),
        ),
      ].sort(),
      "the run schedules only an ordinary run's activities",
    ).toEqual(
      [
        ENSURE_THREAD_ACTIVITY_NAME,
        EXECUTE_DEEP_AGENT_ACTIVITY_NAME,
        GENERATE_SESSION_SUBJECT_ACTIVITY_NAME,
        START_QUEUED_TURN_ACTIVITY_NAME,
      ].sort(),
    );
  }, 30_000);

  it("re-invokes after approvalGateResolved with TurnSeq = approvalCycle", async (testCtx) => {    if (!envReady) return testCtx.skip();
    script.executeBehaviors = [
      async () => slimResult(RunPhase.RUN_WAITING_FOR_APPROVAL),
      async () => slimResult(RunPhase.RUN_COMPLETED),
    ];
    script.openGateCounts = [1];

    const handle = await startWorkflow(workflowInput());
    await waitForPersistedPhase(RunPhase.RUN_WAITING_FOR_APPROVAL);
    await handle.signal(SIGNAL_APPROVAL_GATE_RESOLVED);
    await handle.result();

    expect(script.executeCalls).toEqual([
      { thread_id: "thread-1", turn_seq: 0 },
      // The LangGraph thread is stable; TurnSeq mints the deterministic
      // change-set id for the re-invoked turn.
      { thread_id: "thread-1", turn_seq: 1 },
    ]);
    expect(
      script.persistedStatuses.some(
        (entry) =>
          entry.status.phase === RunPhase.RUN_WAITING_FOR_APPROVAL,
      ),
    ).toBe(true);
    // The gate is the turn's open asks in its session's log.
    expect(script.gateCalls).toEqual([[currentExecutionId, "ses_1"]]);
  }, 30_000);

  it("waits for the signal when the turn's open gates cannot be counted", async (testCtx) => {    if (!envReady) return testCtx.skip();
    script.executeBehaviors = [
      async () => slimResult(RunPhase.RUN_WAITING_FOR_APPROVAL),
      async () => slimResult(RunPhase.RUN_COMPLETED),
    ];
    script.openGateCounts = [new Error("store unavailable")];

    const handle = await startWorkflow(workflowInput());
    await waitForPersistedPhase(RunPhase.RUN_WAITING_FOR_APPROVAL);
    // Counted as one open gate: no re-invocation until the signal.
    expect(script.executeCalls).toHaveLength(1);
    await handle.signal(SIGNAL_APPROVAL_GATE_RESOLVED);
    await handle.result();

    expect(script.executeCalls).toHaveLength(2);
  }, 30_000);

  it("fails fast after MAX_ZERO_GATE_CYCLES consecutive empty-gate WAITING cycles", async (testCtx) => {    if (!envReady) return testCtx.skip();
    // Every invocation reports WAITING; every load shows an empty gate
    // → 3 tolerated cycles, then fail.
    script.executeBehaviors = Array.from({ length: 8 }, () => async () =>
      slimResult(RunPhase.RUN_WAITING_FOR_APPROVAL),
    );
    script.openGateCounts = [0];

    const handle = await startWorkflow(workflowInput());
    await expect(handle.result()).rejects.toThrow(/Workflow execution failed/);

    // 1 first invoke + 3 tolerated zero-gate re-invokes, then fail-fast.
    expect(script.executeCalls).toHaveLength(4);
    const failed = script.persistedStatuses.filter(
      (entry) => entry.status.phase === RunPhase.RUN_FAILED,
    );
    expect(failed.length).toBeGreaterThan(0);
    expect(failed.at(-1)!.status.error).toContain(
      "gate propagation is broken",
    );
  }, 60_000);

  it("runs to the end when every ask is answered before the turn reads its gate (stigmer#3637)", async (testCtx) => {    if (!envReady) return testCtx.skip();
    // `--approve-default allow`: each ask is answered while the runner
    // is still returning, so its signal is in the history before the
    // read, and every read finds the gate empty because it was answered.
    const run = answerableRun();
    const askAnsweredAtOnce = async (): Promise<Record<string, unknown>> => {
      await run.answer();
      return slimResult(RunPhase.RUN_WAITING_FOR_APPROVAL);
    };
    script.executeBehaviors = [
      ...Array.from({ length: 5 }, () => askAnsweredAtOnce),
      async () => slimResult(RunPhase.RUN_COMPLETED),
    ];
    script.openGateCounts = [0];

    const handle = await run.start(workflowInput());
    await handle.result();

    expect(script.executeCalls.map((call) => call.turn_seq)).toEqual([0, 1, 2, 3, 4, 5]);
  }, 60_000);

  it("a turn whose 101 asks are all answered runs to its end (stigmer#3663)", async (testCtx) => {    if (!envReady) return testCtx.skip();
    // A long job under `--approve-default allow`: every ask is answered,
    // so no count of rounds may end it; only the turn's history bounds it.
    const run = answerableRun();
    const askAnsweredAtOnce = async (): Promise<Record<string, unknown>> => {
      await run.answer();
      return slimResult(RunPhase.RUN_WAITING_FOR_APPROVAL);
    };
    script.executeBehaviors = [
      ...Array.from({ length: 101 }, () => askAnsweredAtOnce),
      async () => slimResult(RunPhase.RUN_COMPLETED),
    ];
    script.openGateCounts = [0];

    const handle = await run.start(workflowInput());
    await handle.result();

    expect(script.executeCalls.map((call) => call.turn_seq)).toEqual(
      Array.from({ length: 102 }, (_, turnSeq) => turnSeq),
    );
    expect(script.persistedStatuses.some((entry) => entry.status.phase === RunPhase.RUN_FAILED)).toBe(false);
  }, 120_000);

  it("a turn whose history fills ends at its length limit and completes: terminated / budget_reached / turn_length (stigmer#3663)", async (testCtx) => {    if (!envReady) return testCtx.skip();
    // Each answered round records a result of about 1.5 MiB (under the
    // server's 2 MB payload limit), so the turn's real history reaches the
    // 40 MiB bound in about 27 rounds, with no seam in the workflow.
    const run = answerableRun();
    const padding = "x".repeat(1536 * 1024);
    const heavyAskAnsweredAtOnce = async (): Promise<Record<string, unknown>> => {
      await run.answer();
      return slimResult(RunPhase.RUN_WAITING_FOR_APPROVAL, padding);
    };
    script.executeBehaviors = Array.from({ length: 40 }, () => heavyAskAnsweredAtOnce);
    script.openGateCounts = [0];

    const handle = await run.start(workflowInput());
    await handle.result();

    const rounds = script.executeCalls.length;
    expect(rounds, "it stops at the bound, before the script runs out").toBeLessThan(40);
    expect(rounds, "and not before the history is near it").toBeGreaterThan(20);
    const ending = script.persistedStatuses.at(-1)!.status;
    expect(ending.phase).toBe(RunPhase.RUN_TERMINATED);
    expect(ending.stopCause).toBe("budget_reached");
    expect(ending.stopDetail?.kind).toBe("turn_length");
    expect(ending.error).toBe(TURN_TOO_LONG_COPY);
    expect(script.persistedStatuses.some((entry) => entry.status.phase === RunPhase.RUN_FAILED)).toBe(false);
    expect(script.queuedTurnCalls, "the session's queued turn starts").toEqual(["ses_1"]);
    // The history itself is past the client's 4 MB message limit, so the
    // workflow's own status says how it ended.
    expect((await handle.describe()).status.name, "the workflow completes, as a runner-ended limit does").toBe(
      "COMPLETED",
    );
  }, 180_000);

  it("a turn paused and resumed 101 times runs to its end (stigmer#3703)", async (testCtx) => {    if (!envReady) return testCtx.skip();
    // Someone pauses a week-long job each evening and resumes it each
    // morning: every pause is a person's act, so no count of them may end
    // the turn; only the turn's history bounds it.
    const cycles = 101;
    script.executeBehaviors = [
      ...Array.from({ length: cycles }, () => blockedInvocation),
      async () => slimResult(RunPhase.RUN_COMPLETED),
    ];

    const handle = await startWorkflow(workflowInput());
    for (let cycle = 1; cycle <= cycles; cycle++) {
      await waitUntil(() => script.executeCalls.length >= cycle, `invocation ${cycle} starts`);
      await pauseAndResume(handle, cycle);
    }
    await handle.result();

    expect(script.executeCalls).toHaveLength(cycles + 1);
    expect(script.persistedStatuses.some((entry) => entry.status.phase === RunPhase.RUN_FAILED)).toBe(false);
    // What one pause costs the turn's history, so the bound's reach is a
    // measured number: at most 40 events a cycle keeps it past 1,000 pauses.
    const events = (await handle.fetchHistory()).events?.length ?? 0;
    expect(events / cycles, `${events} events over ${cycles} pauses`).toBeLessThanOrEqual(40);
  }, 180_000);

  it("a turn whose history fills across pauses ends at its length limit on resume (stigmer#3703)", async (testCtx) => {    if (!envReady) return testCtx.skip();
    // Each resume carries an argument of about 1.5 MiB that the workflow
    // never reads (the signal takes none), so the turn's real history
    // reaches the 40 MiB bound in about 27 pauses, with no seam in the
    // workflow and nothing large in its logs.
    const padding = "x".repeat(1536 * 1024);
    script.executeBehaviors = Array.from({ length: 40 }, () => blockedInvocation);

    const handle = await startWorkflow(workflowInput());
    for (let cycle = 1; cycle <= 40; cycle++) {
      if (await turnEnded(() => script.executeCalls.length >= cycle)) {
        break;
      }
      await pauseAndResume(handle, cycle, padding);
    }
    await handle.result();

    const pauses = persistedCount(RunPhase.RUN_PAUSED);
    expect(pauses, "it stops at the bound, before the script runs out").toBeLessThan(40);
    expect(pauses, "and not before the history is near it").toBeGreaterThan(20);
    expect(script.executeCalls, "nothing runs after the last pause").toHaveLength(pauses);
    const ending = script.persistedStatuses.at(-1)!.status;
    expect(ending.phase).toBe(RunPhase.RUN_TERMINATED);
    expect(ending.stopCause).toBe("budget_reached");
    expect(ending.stopDetail?.kind).toBe("turn_length");
    expect(ending.error).toBe(TURN_TOO_LONG_COPY);
    expect(phasesAfterLastPause(), "no working write before the ending").toEqual([RunPhase.RUN_TERMINATED]);
    expect(script.persistedStatuses.some((entry) => entry.status.phase === RunPhase.RUN_FAILED)).toBe(false);
    expect(script.queuedTurnCalls, "the session's queued turn starts").toEqual(["ses_1"]);
    expect((await handle.describe()).status.name, "the workflow completes, as a runner-ended limit does").toBe(
      "COMPLETED",
    );
  }, 240_000);

  it("runs to the end when every answer lands while the turn reads its gate (stigmer#3637)", async (testCtx) => {    if (!envReady) return testCtx.skip();
    // The read is a local activity: an answer that reaches the server
    // during it is delivered after the read's branch has run, and counts
    // on the next cycle.
    const run = answerableRun();
    script.executeBehaviors = [
      ...Array.from({ length: 5 }, () => async () => slimResult(RunPhase.RUN_WAITING_FOR_APPROVAL)),
      async () => slimResult(RunPhase.RUN_COMPLETED),
    ];
    script.openGateCounts = [0];
    script.duringGateReads = Array.from({ length: 5 }, () => run.answer);

    const handle = await run.start(workflowInput());
    await handle.result();

    expect(script.executeCalls.map((call) => call.turn_seq)).toEqual([0, 1, 2, 3, 4, 5]);
  }, 60_000);

  it("waits for its own answer on a slow ask after a quick one (stigmer#3637)", async (testCtx) => {    if (!envReady) return testCtx.skip();
    const run = answerableRun();
    script.executeBehaviors = [
      async () => {
        await run.answer();
        return slimResult(RunPhase.RUN_WAITING_FOR_APPROVAL);
      },
      async () => slimResult(RunPhase.RUN_WAITING_FOR_APPROVAL),
      async () => slimResult(RunPhase.RUN_COMPLETED),
    ];
    // The quick ask's read finds it answered; the slow one's finds it open.
    script.openGateCounts = [0, 1];

    const handle = await run.start(workflowInput());
    await waitForGateReads(2);
    // A turn that skipped its wait has run on, and may have ended: the
    // history below says which.
    await run.answer().catch(() => undefined);
    await handle.result();

    expect(script.executeCalls.map((call) => call.turn_seq)).toEqual([0, 1, 2]);
    const { EventType } = proto.temporal.api.enums.v1;
    const events = (await handle.fetchHistory()).events ?? [];
    const answers = events.flatMap((event, at) =>
      event.eventType === EventType.EVENT_TYPE_WORKFLOW_EXECUTION_SIGNALED ? [at] : [],
    );
    const invocations = events.flatMap((event, at) =>
      event.activityTaskScheduledEventAttributes?.activityType?.name ===
      EXECUTE_DEEP_AGENT_ACTIVITY_NAME
        ? [at]
        : [],
    );
    expect(answers, "the quick answer and the slow one").toHaveLength(2);
    expect(
      invocations[2]! > answers[1]!,
      "the run is not invoked again until the slow ask is answered",
    ).toBe(true);
  }, 60_000);

  it("still fails on the fourth empty read after the last answer (stigmer#3637)", async (testCtx) => {    if (!envReady) return testCtx.skip();
    // One quick answer, then a runner that keeps saying it waits with
    // nothing open and nobody answering: truly stuck.
    const run = answerableRun();
    script.executeBehaviors = [
      async () => {
        await run.answer();
        return slimResult(RunPhase.RUN_WAITING_FOR_APPROVAL);
      },
      ...Array.from({ length: 8 }, () => async () => slimResult(RunPhase.RUN_WAITING_FOR_APPROVAL)),
    ];
    script.openGateCounts = [0];

    const handle = await run.start(workflowInput());
    await expect(handle.result()).rejects.toThrow(/Workflow execution failed/);

    // The answered read, then 3 tolerated empty ones, then fail-fast.
    expect(script.executeCalls).toHaveLength(5);
    expect(
      script.persistedStatuses.filter((entry) => entry.status.phase === RunPhase.RUN_FAILED).at(-1)!
        .status.error,
    ).toContain("gate propagation is broken");
  }, 60_000);

  it("goes on at once when the gate cannot be counted after a quick answer (stigmer#3637)", async (testCtx) => {    if (!envReady) return testCtx.skip();
    // A failed read is counted as one open gate, and the answer that
    // closed it arrived before the read: the turn does not wait for it
    // again.
    const run = answerableRun();
    script.executeBehaviors = [
      async () => {
        await run.answer();
        return slimResult(RunPhase.RUN_WAITING_FOR_APPROVAL);
      },
      async () => slimResult(RunPhase.RUN_COMPLETED),
    ];
    script.openGateCounts = [new Error("store unavailable")];

    const handle = await run.start(workflowInput());
    await handle.result();

    expect(script.executeCalls.map((call) => call.turn_seq)).toEqual([0, 1]);
  }, 30_000);

  it("closes the previous turn's file review first, with the run and its session, before the runner", async (testCtx) => {    if (!envReady) return testCtx.skip();
    script.executeBehaviors = [
      async () => slimResult(RunPhase.RUN_COMPLETED),
    ];

    const handle = await startWorkflow(workflowInput());
    await handle.result();

    expect(script.closeCalls).toEqual([[currentExecutionId, "ses_1"]]);
    expect(script.order).toEqual(["close", "execute", "queued"]);
    expect(script.subjectArguments).toEqual([{ execution_id: currentExecutionId }]);
  }, 30_000);

  it("runs the turn when the close fails: the close only records what the window already says", async (testCtx) => {    if (!envReady) return testCtx.skip();
    script.closeFault = "store unavailable";
    script.executeBehaviors = [
      async () => slimResult(RunPhase.RUN_COMPLETED),
    ];

    const handle = await startWorkflow(workflowInput());
    await handle.result();

    expect(script.order).toEqual(["close", "execute", "queued"]);
  }, 30_000);

  it("a reconcile turn closes no file review and titles no session, on either harness", async (testCtx) => {    if (!envReady) return testCtx.skip();
    script.executeBehaviors = [
      async () => slimResult(RunPhase.RUN_COMPLETED),
      async () => slimResult(RunPhase.RUN_COMPLETED),
    ];

    await (await startWorkflow(workflowInput({ reconcile_file_review: true }))).result();
    await (
      await startWorkflow(workflowInput({ reconcile_file_review: true, harness: Harness.CLAUDE }))
    ).result();

    expect(script.executeCalls).toHaveLength(2);
    expect(script.closeCalls).toEqual([]);
    expect(script.subjectArguments).toEqual([]);
  }, 30_000);

  it("pauses on the pause signal, persists PAUSED, and re-invokes on resume", async (testCtx) => {    if (!envReady) return testCtx.skip();
    const firstStarted = new Promise<void>((resolve) => {
      script.executeBehaviors = [
        (): Promise<Record<string, unknown>> => {
          resolve();
          // Blocks until the pause cancels it (released in afterEach).
          return blockedInvocation();
        },
        async () => slimResult(RunPhase.RUN_COMPLETED),
      ];
    });

    const handle = await startWorkflow(workflowInput());
    await firstStarted;
    await handle.signal(SIGNAL_PAUSE, "Paused by user");
    await waitForPersistedPhase(RunPhase.RUN_PAUSED);
    await handle.signal(SIGNAL_RESUME);
    await handle.result();

    expect(script.executeCalls.map((call) => call.turn_seq)).toEqual([0, 0]);
    const phases = script.persistedStatuses.map((entry) => entry.status.phase);
    const pausedAt = phases.indexOf(RunPhase.RUN_PAUSED);
    expect(pausedAt, "the pause branch persists PAUSED").toBeGreaterThanOrEqual(0);
    // The resume path re-asserts IN_PROGRESS AFTER the PAUSED persist —
    // the oss#869 healing write (a deliberate TS addition): the PAUSED
    // defense persist can land over a fast resume's IN_PROGRESS, and this
    // sequenced write is what guarantees the phase never sticks PAUSED
    // while the resumed turn runs.
    expect(
      phases
        .slice(pausedAt + 1)
        .includes(RunPhase.RUN_IN_PROGRESS),
      "resume re-asserts IN_PROGRESS after the PAUSED persist",
    ).toBe(true);
    // The runner cannot tell this stop from a cancel; the workflow says
    // whose stop it was.
    expect(
      script.persistedStatuses[pausedAt]!.status.stopCause,
      "the PAUSED persist says the person stopped it",
    ).toBe("user");
  }, 60_000);

  it("auto-recovers a worker-shutdown interruption and persists IN_PROGRESS (#776)", async (testCtx) => {    if (!envReady) return testCtx.skip();
    const { ApplicationFailure } = await import("@temporalio/common");
    script.executeBehaviors = [
      async () => {
        // The Temporal TS worker's drain shape (runnerfailure drainMarker).
        throw ApplicationFailure.create({
          message:
            "Worker is shutting down and this activity did not complete in time",
          nonRetryable: true,
        });
      },
      async () => slimResult(RunPhase.RUN_COMPLETED),
    ];

    const handle = await startWorkflow(workflowInput());
    await handle.result();

    expect(script.executeCalls).toHaveLength(2);
    expect(
      script.persistedStatuses.some(
        (entry) => entry.status.phase === RunPhase.RUN_IN_PROGRESS,
      ),
    ).toBe(true);
  }, 60_000);

  it("auto-recovers a turn that yielded to continue (the typed StigmerTurnContinues failure, stigmer#2428)", async (testCtx) => {    if (!envReady) return testCtx.skip();
    const { ApplicationFailure, ApplicationFailureCategory } = await import("@temporalio/common");
    script.executeBehaviors = [
      async () => {
        // The runner's drained turn: no cancellation was delivered, so it
        // reaches the workflow as an application failure of its own type.
        throw ApplicationFailure.create({
          type: "StigmerTurnContinues",
          message: "The turn continues on the next invocation",
          details: ["drain"],
          category: ApplicationFailureCategory.BENIGN,
        });
      },
      async () => slimResult(RunPhase.RUN_COMPLETED),
    ];

    const handle = await startWorkflow(workflowInput());
    await handle.result();

    expect(script.executeCalls, "the turn is invoked again and completes").toHaveLength(2);
    expect(
      script.persistedStatuses.some((entry) => entry.status.phase === RunPhase.RUN_FAILED),
      "a continued turn never shows FAILED",
    ).toBe(false);
  }, 60_000);

  it("auto-recovers a turn whose model stopped answering (a StigmerTurnContinues model stall)", async (testCtx) => {    if (!envReady) return testCtx.skip();
    const { ApplicationFailure, ApplicationFailureCategory } = await import("@temporalio/common");
    script.executeBehaviors = [
      async () => {
        // The runner's stall while its turn waited on the model: continued,
        // carrying the stall's own copy for a give-up.
        throw ApplicationFailure.create({
          type: "StigmerTurnContinues",
          message: "[StallTimeoutError] Agent stream stalled: no activity for 180s. Retry or resume.",
          details: ["model-stall"],
          category: ApplicationFailureCategory.BENIGN,
        });
      },
      async () => slimResult(RunPhase.RUN_COMPLETED),
    ];

    const handle = await startWorkflow(workflowInput());
    await handle.result();

    expect(script.executeCalls, "the turn is invoked again and completes").toHaveLength(2);
    expect(
      script.persistedStatuses.some((entry) => entry.status.phase === RunPhase.RUN_FAILED),
      "a continued turn never shows FAILED",
    ).toBe(false);
  }, 60_000);

  // NOTE: full recovery EXHAUSTION (11 interrupted invocations, ~275s of
  // real linear backoff) is not exercised here — createLocal does not
  // auto-skip timers. The classifier and the
  // honest-copy mapping it feeds are pinned by runner-failure.test.ts, the
  // per-hour count by recovery-window.test.ts; the recovery loop mechanics
  // are pinned by the single-cycle tests above.

  it("propagates RUN_FAILED results with the fallback persist", async (testCtx) => {    if (!envReady) return testCtx.skip();
    script.executeBehaviors = [
      async () => slimResult(RunPhase.RUN_FAILED, "agent blew up"),
    ];

    const handle = await startWorkflow(workflowInput());
    await expect(handle.result()).rejects.toThrow(/Workflow execution failed/);

    const failed = script.persistedStatuses.filter(
      (entry) => entry.status.phase === RunPhase.RUN_FAILED,
    );
    expect(failed.length).toBeGreaterThan(0);
    expect(failed[0]!.status.error).toBe("agent blew up");
    // The runner's own failure carries its cause; no FAILED write of the
    // workflow names another.
    expect(
      failed.map((entry) => entry.status.stopCause),
      "a runner-reported failure adds no cause of the workflow's",
    ).toEqual(failed.map(() => ""));
  }, 30_000);

  it("names a flow that broke without a runner verdict failed, with its wrapped error", async (testCtx) => {    if (!envReady) return testCtx.skip();
    const { ApplicationFailure } = await import("@temporalio/common");
    script.executeBehaviors = [
      async () => {
        // Not recoverable (not a cancellation, heartbeat timeout or worker
        // shutdown), so the flow breaks with no FAILED result to read.
        throw ApplicationFailure.create({ message: "runner crashed", nonRetryable: true });
      },
    ];

    const handle = await startWorkflow(workflowInput());
    await expect(handle.result()).rejects.toThrow(/Workflow execution failed/);

    const failed = script.persistedStatuses.filter(
      (entry) => entry.status.phase === RunPhase.RUN_FAILED,
    );
    expect(failed.length).toBeGreaterThan(0);
    const last = failed.at(-1)!;
    expect(last.status.stopCause).toBe("failed");
    // The error carries the wrapped activity error (wrapActivityError's
    // operator-actionable prefix), not a runner-authored sentence.
    expect(last.status.error).toMatch(/^activity 'ExecuteDeepAgent'/);
    expect(last.preserveExistingError, "a non-timeout failure overwrites status.error as before").toBe(false);
  }, 30_000);

  it("asks the failure write to preserve a pre-stamped provisioning error when a runner activity times out at schedule-to-start", async (testCtx) => {    if (!envReady) return testCtx.skip();
    const { ApplicationFailure, TimeoutFailure, TimeoutType } = await import("@temporalio/common");
    script.executeBehaviors = [
      async () => {
        throw ApplicationFailure.create({
          message: "schedule-to-start timeout",
          nonRetryable: true,
          cause: new TimeoutFailure(
            "schedule-to-start timeout",
            undefined,
            TimeoutType.SCHEDULE_TO_START,
          ),
        });
      },
    ];

    const handle = await startWorkflow(workflowInput());
    await expect(handle.result()).rejects.toThrow(/Workflow execution failed/);

    const failed = script.persistedStatuses.filter(
      (entry) => entry.status.phase === RunPhase.RUN_FAILED,
    );
    expect(failed.length).toBeGreaterThan(0);
    const last = failed.at(-1)!;
    expect(last.status.error).toMatch(/^activity 'ExecuteDeepAgent' failed: No worker available/);
    expect(last.preserveExistingError, "the FAILED write asks to keep a pre-stamped provisioning cause").toBe(true);
  }, 30_000);

  it("cancellation persists CANCELLED quietly (stigmer#282)", async (testCtx) => {    if (!envReady) return testCtx.skip();
    const started = new Promise<void>((resolve) => {
      script.executeBehaviors = [
        (): Promise<Record<string, unknown>> => {
          resolve();
          // Blocks until the cancellation abandons it (released in afterEach).
          return blockedInvocation();
        },
      ];
    });

    const handle = await startWorkflow(workflowInput());
    await started;
    await handle.cancel();
    await expect(handle.result()).rejects.toThrow();

    await waitForPersistedPhase(RunPhase.RUN_CANCELLED);
    const cancelled = script.persistedStatuses.find(
      (entry) => entry.status.phase === RunPhase.RUN_CANCELLED,
    )!;
    // Cancel is a QUIET terminal state: no status.error; its cause is the
    // person's.
    expect(cancelled.status.error).toBe("");
    expect(cancelled.status.stopCause).toBe("user");
  }, 60_000);

  it("starts the session's queued turn as the workflow's last act, on every end", async (testCtx) => {    if (!envReady) return testCtx.skip();
    script.executeBehaviors = [async () => slimResult(RunPhase.RUN_COMPLETED)];
    await (await startWorkflow(workflowInput())).result();
    expect(script.queuedTurnCalls, "completed").toEqual(["ses_1"]);
    expect(script.order.at(-1)).toBe("queued");

    resetScript();
    script.executeBehaviors = [async () => slimResult(RunPhase.RUN_FAILED, "agent blew up")];
    await expect((await startWorkflow(workflowInput())).result()).rejects.toThrow(/Workflow execution failed/);
    expect(script.queuedTurnCalls, "failed by the runner").toEqual(["ses_1"]);

    resetScript();
    const started = new Promise<void>((resolve) => {
      script.executeBehaviors = [
        (): Promise<Record<string, unknown>> => {
          resolve();
          return blockedInvocation();
        },
      ];
    });
    const cancelled = await startWorkflow(workflowInput());
    await started;
    await cancelled.cancel();
    await expect(cancelled.result()).rejects.toThrow();
    expect(script.queuedTurnCalls, "cancelled").toEqual(["ses_1"]);
  }, 60_000);

  it("starts no queued turn for a run in no session, and a failing start changes nothing about the end", async (testCtx) => {    if (!envReady) return testCtx.skip();
    script.executeBehaviors = [async () => slimResult(RunPhase.RUN_COMPLETED)];
    await (await startWorkflow(workflowInput({ session_id: "" }))).result();
    expect(script.queuedTurnCalls).toEqual([]);

    resetScript();
    script.queuedTurnFault = "the server is restarting";
    script.executeBehaviors = [async () => slimResult(RunPhase.RUN_COMPLETED)];
    await expect((await startWorkflow(workflowInput())).result()).resolves.toBeUndefined();
    expect(script.queuedTurnCalls).toEqual(["ses_1"]);
  }, 60_000);

  for (const [engine, activity] of [
    [Harness.STIGMER, "ExecuteDeepAgent"],
    [Harness.UNSPECIFIED, "ExecuteDeepAgent"],
    [Harness.CLAUDE, "ExecuteClaude"],
  ] as const) {
    it(`harness ${Harness[engine]} runs the deterministic-state flow on ${activity}, its thread stable across an approval`, async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.executeBehaviors = [
        async () => slimResult(RunPhase.RUN_WAITING_FOR_APPROVAL),
        async () => slimResult(RunPhase.RUN_COMPLETED),
      ];
      script.openGateCounts = [1];
      script.ensureThreadResult = "thread-ses-1";

      const handle = await startWorkflow(workflowInput({ harness: engine }));
      await waitForPersistedPhase(RunPhase.RUN_WAITING_FOR_APPROVAL);
      await handle.signal(SIGNAL_APPROVAL_GATE_RESOLVED);
      await handle.result();

      expect(script.executeActivities).toEqual([activity, activity]);
      expect(script.executeCalls).toEqual([
        { thread_id: "thread-ses-1", turn_seq: 0 },
        { thread_id: "thread-ses-1", turn_seq: 1 },
      ]);
    }, 30_000);
  }

  // Neither 2 nor 7 names a harness.
  for (const unowned of [2, 7]) {
    it(`harness number ${unowned}, which no harness owns, fails the run naming it and never runs as Stigmer`, async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.executeBehaviors = [async () => slimResult(RunPhase.RUN_COMPLETED)];

      const handle = await startWorkflow(workflowInput({ harness: unowned }));
      await expect(handle.result()).rejects.toThrow(/Workflow execution failed/);

      expect(script.executeActivities).toEqual([]);
      const failed = script.persistedStatuses.filter(
        (entry) => entry.status.phase === RunPhase.RUN_FAILED,
      );
      expect(failed.at(-1)?.status.error).toBe(
        `harness ${unowned} names no harness this workflow runs`,
      );
    }, 30_000);
  }

  it("hands the run credential to every deep-agent invocation — the first turn and the re-invocation alike", async (testCtx) => {    if (!envReady) return testCtx.skip();
    script.executeBehaviors = [
      async () => slimResult(RunPhase.RUN_WAITING_FOR_APPROVAL),
      async () => slimResult(RunPhase.RUN_COMPLETED),
    ];
    script.openGateCounts = [1];

    const handle = await startWorkflow(
      workflowInput({ execution_context_token: "run-credential-1" }),
    );
    await waitForPersistedPhase(RunPhase.RUN_WAITING_FOR_APPROVAL);
    await handle.signal(SIGNAL_APPROVAL_GATE_RESOLVED);
    await handle.result();

    expect(script.executeCredentials).toEqual([
      "run-credential-1",
      "run-credential-1",
    ]);
  }, 30_000);

  it("hands the run credential to the Claude invocation too", async (testCtx) => {    if (!envReady) return testCtx.skip();
    script.executeBehaviors = [
      async () => slimResult(RunPhase.RUN_COMPLETED),
    ];

    const handle = await startWorkflow(
      workflowInput({
        harness: Harness.CLAUDE,
        execution_context_token: "run-credential-2",
      }),
    );
    await handle.result();

    expect(script.executeCredentials).toEqual(["run-credential-2"]);
  }, 30_000);

  it("omits the credential key when the dispatch carried none — the omitempty shape an in-flight history has", async (testCtx) => {    if (!envReady) return testCtx.skip();
    script.executeBehaviors = [
      async () => slimResult(RunPhase.RUN_COMPLETED),
    ];

    const handle = await startWorkflow(workflowInput());
    await handle.result();

    expect(script.executeCredentials).toEqual([undefined]);
  }, 30_000);

  it("calls GenerateSessionSubject with the typed object carrying the run credential when the dispatch has one", async (testCtx) => {    if (!envReady) return testCtx.skip();
    script.executeBehaviors = [
      async () => slimResult(RunPhase.RUN_COMPLETED),
    ];

    const handle = await startWorkflow(
      workflowInput({ execution_context_token: "run-credential-3" }),
    );
    await handle.result();

    expect(script.subjectArguments).toEqual([
      {
        execution_id: currentExecutionId,
        execution_context_token: "run-credential-3",
      },
    ]);
  }, 30_000);

  it("calls GenerateSessionSubject with the typed object and no credential when the dispatch carried none", async (testCtx) => {    if (!envReady) return testCtx.skip();
    script.executeBehaviors = [
      async () => slimResult(RunPhase.RUN_COMPLETED),
    ];

    const handle = await startWorkflow(workflowInput());
    await handle.result();

    expect(script.subjectArguments).toEqual([{ execution_id: currentExecutionId }]);
  }, 30_000);

  describe("the wait for a sandbox with room", () => {
    const cloud = (overrides: Partial<InvokeAgentExecutionWorkflowInput> = {}) =>
      workflowInput({ execution_target: ExecutionTarget.CLOUD, caller_class: "user", ...overrides });

    const persisted = (phase: RunPhase) => script.persistedStatuses.filter((entry) => entry.status.phase === phase);

    /** Polls until EnsureSessionSandbox has been asked `count` times. */
    async function waitForSandboxCalls(count: number, timeoutMs = 20_000): Promise<void> {
      const deadline = Date.now() + timeoutMs;
      while (script.sandboxCalls.length < count) {
        if (Date.now() > deadline) throw new Error(`EnsureSessionSandbox was asked ${script.sandboxCalls.length} times, not ${count}`);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }

    it("asks for the sandbox first with the caller's facts, waits PENDING while there is no room, then runs", async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.sandboxAnswers = ["no_room"];
      script.executeBehaviors = [async () => slimResult(RunPhase.RUN_COMPLETED)];

      await (await startWorkflow(cloud({ routine_id: "rtn_1", caller_identity_id: "ida_1" }))).result();

      expect(script.order.slice(0, 4)).toEqual(["close", "sandbox", "sandbox", "execute"]);
      expect(script.sandboxCalls[0]).toEqual({ execution_id: currentExecutionId, caller_class: "user", routine_id: "rtn_1", caller_identity_id: "ida_1" });
      expect(typeof script.sandboxCalls[1]!["waiting_since_ms"], "the second ask says when the wait began").toBe("number");
      const waiting = persisted(RunPhase.RUN_PENDING);
      expect(waiting).toHaveLength(1);
      expect(waiting[0]!.status.setupProgress?.currentPhase).toBe("Waiting for a sandbox");
    }, 60_000);

    it("ends a wait past its limit as no_sandbox_room with the person's sentence, running nothing", async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.sandboxDefault = "no_room";

      await expect((await startWorkflow(cloud({ sandbox_wait_seconds: 1 }))).result()).rejects.toThrow(/Workflow execution failed/);

      expect(script.executeCalls).toEqual([]);
      const failed = persisted(RunPhase.RUN_FAILED);
      expect(failed).toHaveLength(1);
      expect(failed[0]!.status.stopCause).toBe("infrastructure");
      expect(failed[0]!.status.stopDetail?.kind).toBe("no_sandbox_room");
      expect(failed[0]!.status.error).toBe(
        "Every sandbox was busy for 1 second, so this turn didn't start. Nothing was lost: run it again to wait for room.",
      );
      expect(script.queuedTurnCalls, "the session's queue still moves").toEqual(["ses_1"]);
    }, 60_000);

    it("ends at once on a zero limit", async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.sandboxDefault = "no_room";
      await expect((await startWorkflow(cloud({ sandbox_wait_seconds: 0 }))).result()).rejects.toThrow(/Workflow execution failed/);
      expect(script.sandboxCalls).toHaveLength(1);
      expect(persisted(RunPhase.RUN_PENDING), "no waiting write for a wait that never began").toEqual([]);
      expect(persisted(RunPhase.RUN_FAILED)[0]!.status.stopDetail?.kind).toBe("no_sandbox_room");
    }, 60_000);

    it("a cancel while waiting ends the run CANCELLED, quietly", async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.sandboxDefault = "no_room";
      const handle = await startWorkflow(cloud());
      await waitForPersistedPhase(RunPhase.RUN_PENDING);
      await handle.cancel();
      await expect(handle.result()).rejects.toThrow();

      await waitForPersistedPhase(RunPhase.RUN_CANCELLED);
      expect(persisted(RunPhase.RUN_CANCELLED)[0]!.status.stopCause).toBe("user");
      expect(script.executeCalls).toEqual([]);
    }, 60_000);

    it("a pause while waiting takes no sandbox until resume, then waits again on a fresh clock", async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.sandboxAnswers = ["no_room", "no_room"];
      script.executeBehaviors = [async () => slimResult(RunPhase.RUN_COMPLETED)];
      const handle = await startWorkflow(cloud());
      await waitForPersistedPhase(RunPhase.RUN_PENDING);
      await handle.signal(SIGNAL_PAUSE, "Paused by user");
      await waitForPersistedPhase(RunPhase.RUN_PAUSED);
      const asked = script.sandboxCalls.length;
      // Longer than the next ask would have been: a paused run asks nothing.
      await new Promise((resolve) => setTimeout(resolve, 6_000));
      expect(script.sandboxCalls.length, "no ask while paused").toBe(asked);
      expect(persisted(RunPhase.RUN_PAUSED)[0]!.status.stopCause).toBe("user");

      await handle.signal(SIGNAL_RESUME);
      await handle.result();

      const phases = script.persistedStatuses.map((entry) => entry.status.phase);
      expect(phases.slice(phases.indexOf(RunPhase.RUN_PAUSED) + 1)[0], "waiting again right after resume").toBe(RunPhase.RUN_PENDING);
      expect(script.sandboxCalls[asked], "the wait starts over").not.toHaveProperty("waiting_since_ms");
      expect(script.executeCalls).toHaveLength(1);
    }, 60_000);

    it("a turn whose history fills across pauses while it waits for room ends at its length limit on resume, asking no more (stigmer#3703)", async (testCtx) => {    if (!envReady) return testCtx.skip();
      // As the main loop's case: each resume carries about 1.5 MiB the
      // workflow never reads, so the history reaches its bound in about
      // 27 pauses, all taken while the pool has no room.
      const padding = "x".repeat(1536 * 1024);
      script.sandboxDefault = "no_room";

      const handle = await startWorkflow(cloud({ sandbox_wait_seconds: 3600 }));
      for (let cycle = 1; cycle <= 40; cycle++) {
        if (await turnEnded(() => script.sandboxCalls.length >= cycle)) {
          break;
        }
        await pauseAndResume(handle, cycle, padding);
      }
      await handle.result();

      const pauses = persistedCount(RunPhase.RUN_PAUSED);
      expect(pauses, "it stops at the bound, before the script runs out").toBeLessThan(40);
      expect(pauses, "and not before the history is near it").toBeGreaterThan(20);
      expect(script.sandboxCalls, "one ask before each pause, none after the last").toHaveLength(pauses);
      expect(script.executeCalls).toEqual([]);
      const ending = script.persistedStatuses.at(-1)!.status;
      expect(ending.phase).toBe(RunPhase.RUN_TERMINATED);
      expect(ending.stopCause).toBe("budget_reached");
      expect(ending.stopDetail?.kind).toBe("turn_length");
      expect(ending.error).toBe(TURN_TOO_LONG_COPY);
      expect(phasesAfterLastPause(), "no waiting write before the ending").toEqual([RunPhase.RUN_TERMINATED]);
      expect(script.queuedTurnCalls, "the session's queued turn starts").toEqual(["ses_1"]);
      expect((await handle.describe()).status.name).toBe("COMPLETED");
    }, 240_000);

    it("ends at once, running nothing, when the sandbox's files cannot be carried: failed / internal with the person's line", async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.sandboxAnswers = ["not_carried"];

      await expect((await startWorkflow(cloud())).result()).rejects.toThrow(/Workflow execution failed/);

      expect(script.sandboxCalls, "one ask: a refused move is no wait").toHaveLength(1);
      expect(script.executeCalls).toEqual([]);
      const failed = persisted(RunPhase.RUN_FAILED);
      expect(failed).toHaveLength(1);
      expect(failed[0]!.status.stopCause).toBe("failed");
      expect(failed[0]!.status.stopDetail?.kind).toBe("internal");
      expect(failed[0]!.status.error).toBe(SANDBOX_NOT_CARRIED_COPY);
      expect(script.queuedTurnCalls, "the session's queue still moves").toEqual(["ses_1"]);
    }, 60_000);

    it("asks once more when the turn's first ask meets an earlier memory kill, then runs (stigmer#3347)", async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.sandboxAnswers = ["out_of_memory"];
      script.executeBehaviors = [async () => slimResult(RunPhase.RUN_COMPLETED)];

      await (await startWorkflow(cloud())).result();

      expect(script.order, "asked again at once, then ran").toEqual(["close", "sandbox", "sandbox", "execute", "queued"]);
      expect(persisted(RunPhase.RUN_FAILED), "a new turn is never blamed for an old kill").toEqual([]);
    }, 60_000);

    it("ends a turn whose first ask meets a memory kill twice, running nothing: failed / sandbox_out_of_memory", async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.sandboxAnswers = ["out_of_memory", "out_of_memory"];

      await expect((await startWorkflow(cloud())).result()).rejects.toThrow(/Workflow execution failed/);

      expect(script.sandboxCalls, "one ask again, never more").toHaveLength(2);
      expect(script.executeCalls).toEqual([]);
      const failed = persisted(RunPhase.RUN_FAILED);
      expect(failed).toHaveLength(1);
      expect(failed[0]!.status.stopCause).toBe("failed");
      expect(failed[0]!.status.stopDetail?.kind).toBe("sandbox_out_of_memory");
      expect(failed[0]!.status.error).toBe(SANDBOX_OUT_OF_MEMORY_COPY);
    }, 60_000);

    it("goes on to the runner when the ensure fails or cannot run at all", async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.executeBehaviors = [async () => slimResult(RunPhase.RUN_COMPLETED), async () => slimResult(RunPhase.RUN_COMPLETED)];

      script.sandboxAnswers = ["failed"];
      await (await startWorkflow(cloud())).result();
      script.sandboxAnswers = ["throw"];
      await (await startWorkflow(cloud())).result();

      expect(script.sandboxCalls, "one ask each: neither is a wait").toHaveLength(2);
      expect(script.executeCalls, "both turns ran on the runner's own window").toHaveLength(2);
      expect(persisted(RunPhase.RUN_PENDING), "no waiting write").toEqual([]);
    }, 60_000);

    it("never asks on a LOCAL target, nor for an input without the caller's class", async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.executeBehaviors = [async () => slimResult(RunPhase.RUN_COMPLETED), async () => slimResult(RunPhase.RUN_COMPLETED)];
      await (await startWorkflow(workflowInput({ execution_target: ExecutionTarget.LOCAL, caller_class: "user" }))).result();
      await (await startWorkflow(workflowInput({ execution_target: ExecutionTarget.CLOUD }))).result();
      expect(script.sandboxCalls).toEqual([]);
      expect(script.executeCalls).toHaveLength(2);
    }, 60_000);
  });

  describe("a turn a shared runner serves", () => {
    const shared = (overrides: Partial<InvokeAgentExecutionWorkflowInput> = {}) =>
      workflowInput({
        execution_target: ExecutionTarget.CLOUD,
        caller_class: "user",
        runner: "shared",
        sealed_execution_context_token: "c2VhbGVk",
        ...overrides,
      });
    const persisted = (phase: RunPhase) => script.persistedStatuses.filter((entry) => entry.status.phase === phase);

    it("asks for a place, never a sandbox, carries the sealed credential unopened, and gives the place back before the queued turn", async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.executeBehaviors = [async () => slimResult(RunPhase.RUN_COMPLETED)];

      await (await startWorkflow(shared())).result();

      expect(script.sandboxCalls).toEqual([]);
      expect(script.order).toEqual(["close", "admit", "execute", "release", "queued"]);
      expect(script.sharedCalls[0]).toEqual({ execution_id: currentExecutionId, caller_class: "user" });
      expect(script.executeSealed).toEqual(["c2VhbGVk"]);
      expect(script.executeCredentials, "the clear key is absent").toEqual([undefined]);
      expect(script.subjectArguments).toEqual([{ execution_id: currentExecutionId, sealed_execution_context_token: "c2VhbGVk" }]);
    }, 60_000);

    it("waits PENDING under its own words while there is no room, then runs", async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.sharedAnswers = ["no_room"];
      script.executeBehaviors = [async () => slimResult(RunPhase.RUN_COMPLETED)];

      await (await startWorkflow(shared())).result();

      expect(script.order.slice(0, 4)).toEqual(["close", "admit", "admit", "execute"]);
      expect(typeof script.sharedCalls[1]!["waiting_since_ms"]).toBe("number");
      expect(persisted(RunPhase.RUN_PENDING)[0]!.status.setupProgress?.currentPhase).toBe("Waiting for room to run");
      expect(script.releaseCalls).toHaveLength(1);
    }, 60_000);

    it("ends a wait past its limit with the shared sentence, holding nothing to release", async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.sharedDefault = "no_room";

      await expect((await startWorkflow(shared({ sandbox_wait_seconds: 1 }))).result()).rejects.toThrow(/Workflow execution failed/);

      expect(script.executeCalls).toEqual([]);
      const failed = persisted(RunPhase.RUN_FAILED)[0]!.status;
      expect(failed.stopDetail?.kind).toBe("no_sandbox_room");
      expect(failed.error).toBe(
        "Your organization was running as many agents as it may at once for 1 second, so this turn didn't start. Nothing was lost: run it again to wait for room.",
      );
      expect(script.releaseCalls, "a turn never admitted gives nothing back").toEqual([]);
      expect(script.queuedTurnCalls).toEqual(["ses_1"]);
    }, 60_000);

    it("gives its place back while it waits for an approval, and asks again before it carries on", async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.executeBehaviors = [
        async () => slimResult(RunPhase.RUN_WAITING_FOR_APPROVAL),
        async () => slimResult(RunPhase.RUN_COMPLETED),
      ];
      script.openGateCounts = [1];

      const handle = await startWorkflow(shared());
      await waitForPersistedPhase(RunPhase.RUN_WAITING_FOR_APPROVAL);
      const deadline = Date.now() + 15_000;
      while (script.releaseCalls.length === 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(script.releaseCalls, "a parked turn holds no place").toHaveLength(1);
      await handle.signal(SIGNAL_APPROVAL_GATE_RESOLVED);
      await handle.result();

      expect(script.order).toEqual(["close", "admit", "execute", "release", "admit", "execute", "release", "queued"]);
      expect(script.executeSealed).toEqual(["c2VhbGVk", "c2VhbGVk"]);
    }, 60_000);

    it("releases nothing when nothing bounds shared turns", async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.sharedDefault = "unbounded";
      script.executeBehaviors = [async () => slimResult(RunPhase.RUN_COMPLETED)];

      await (await startWorkflow(shared())).result();

      expect(script.order).toEqual(["close", "admit", "execute", "queued"]);
    }, 60_000);
  });

  describe("a turn asks for its sandbox again before it carries on (stigmer#3122)", () => {
    const cloud = (overrides: Partial<InvokeAgentExecutionWorkflowInput> = {}) =>
      workflowInput({ execution_target: ExecutionTarget.CLOUD, caller_class: "user", ...overrides });

    const phases = () => script.persistedStatuses.map((entry) => entry.status.phase);

    it("after an approval: IN_PROGRESS is written, then the sandbox asked for, then the turn re-invoked", async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.executeBehaviors = [
        async () => slimResult(RunPhase.RUN_WAITING_FOR_APPROVAL),
        async () => slimResult(RunPhase.RUN_COMPLETED),
      ];
      script.openGateCounts = [1];

      const handle = await startWorkflow(cloud());
      await waitForPersistedPhase(RunPhase.RUN_WAITING_FOR_APPROVAL);
      expect(script.sandboxCalls, "one ask while the turn waits for its answer").toHaveLength(1);
      await handle.signal(SIGNAL_APPROVAL_GATE_RESOLVED);
      await handle.result();

      expect(script.order).toEqual(["close", "sandbox", "execute", "sandbox", "execute", "queued"]);
      expect(script.sandboxAfterPhases[1], "the run reads working before its sandbox is asked for").toBe(RunPhase.RUN_IN_PROGRESS);
      expect(script.sandboxCalls[1]).toEqual({ execution_id: currentExecutionId, caller_class: "user" });
      expect(script.executeCalls.map((call) => call.turn_seq)).toEqual([0, 1]);
    }, 60_000);

    it("after a resume: the sandbox is asked for before the next attempt", async (testCtx) => {    if (!envReady) return testCtx.skip();
      const firstStarted = new Promise<void>((resolve) => {
        script.executeBehaviors = [
          (): Promise<Record<string, unknown>> => {
            resolve();
            return blockedInvocation();
          },
          async () => slimResult(RunPhase.RUN_COMPLETED),
        ];
      });

      const handle = await startWorkflow(cloud());
      await firstStarted;
      await handle.signal(SIGNAL_PAUSE, "Paused by user");
      await waitForPersistedPhase(RunPhase.RUN_PAUSED);
      expect(script.sandboxCalls, "a paused turn asks nothing").toHaveLength(1);
      await handle.signal(SIGNAL_RESUME);
      await handle.result();

      expect(script.order).toEqual(["close", "sandbox", "execute", "sandbox", "execute", "queued"]);
      expect(script.sandboxAfterPhases[1], "the resume's IN_PROGRESS lands before the ask").toBe(RunPhase.RUN_IN_PROGRESS);
    }, 60_000);

    it("before a recovery attempt: a drained turn asks for its sandbox before it continues", async (testCtx) => {    if (!envReady) return testCtx.skip();
      const { ApplicationFailure } = await import("@temporalio/common");
      script.executeBehaviors = [
        async () => {
          throw ApplicationFailure.create({
            message: "Worker is shutting down and this activity did not complete in time",
            nonRetryable: true,
          });
        },
        async () => slimResult(RunPhase.RUN_COMPLETED),
      ];

      await (await startWorkflow(cloud())).result();

      expect(script.order).toEqual(["close", "sandbox", "execute", "sandbox", "execute", "queued"]);
      expect(script.sandboxAfterPhases[1], "the recovery's IN_PROGRESS lands before the ask").toBe(RunPhase.RUN_IN_PROGRESS);
    }, 60_000);

    it("a full pool after an approval: the run waits PENDING as a new turn does, then reads IN_PROGRESS and runs", async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.sandboxAnswers = ["ready", "no_room"];
      script.executeBehaviors = [
        async () => slimResult(RunPhase.RUN_WAITING_FOR_APPROVAL),
        async () => slimResult(RunPhase.RUN_COMPLETED),
      ];
      script.openGateCounts = [1];

      const handle = await startWorkflow(cloud());
      await waitForPersistedPhase(RunPhase.RUN_WAITING_FOR_APPROVAL);
      await handle.signal(SIGNAL_APPROVAL_GATE_RESOLVED);
      await handle.result();

      expect(script.order).toEqual(["close", "sandbox", "execute", "sandbox", "sandbox", "execute", "queued"]);
      expect(typeof script.sandboxCalls[2]!["waiting_since_ms"], "the third ask is a wait's").toBe("number");
      const seen = phases();
      const waitingAt = seen.indexOf(RunPhase.RUN_PENDING);
      expect(waitingAt, "the run waits PENDING after its answer").toBeGreaterThan(seen.indexOf(RunPhase.RUN_WAITING_FOR_APPROVAL));
      expect(script.persistedStatuses[waitingAt]!.status.setupProgress?.currentPhase).toBe("Waiting for a sandbox");
      expect(seen.slice(waitingAt + 1), "working again once room comes").toContain(RunPhase.RUN_IN_PROGRESS);
      expect(script.executeCalls).toHaveLength(2);
    }, 60_000);

    it("a resumed turn whose sandbox cannot be carried ends as failed / internal with the person's line, re-invoking nothing", async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.sandboxAnswers = ["ready", "not_carried"];
      script.executeBehaviors = [async () => slimResult(RunPhase.RUN_WAITING_FOR_APPROVAL)];
      script.openGateCounts = [1];

      const handle = await startWorkflow(cloud());
      await waitForPersistedPhase(RunPhase.RUN_WAITING_FOR_APPROVAL);
      await handle.signal(SIGNAL_APPROVAL_GATE_RESOLVED);
      await expect(handle.result()).rejects.toThrow(/Workflow execution failed/);

      expect(script.executeCalls, "nothing re-invoked").toHaveLength(1);
      const failed = script.persistedStatuses.filter((entry) => entry.status.phase === RunPhase.RUN_FAILED);
      expect(failed.at(-1)!.status.stopCause).toBe("failed");
      expect(failed.at(-1)!.status.stopDetail?.kind).toBe("internal");
      expect(failed.at(-1)!.status.error).toBe(SANDBOX_NOT_CARRIED_COPY);
    }, 60_000);

    it("a recovery whose ask meets a memory kill ends the turn as failed / sandbox_out_of_memory, recovering into nothing (stigmer#3347)", async (testCtx) => {    if (!envReady) return testCtx.skip();
      const { ApplicationFailure } = await import("@temporalio/common");
      // The runner the kill took stops heartbeating; any recoverable
      // interruption reaches the same recovery ask.
      script.executeBehaviors = [
        async () => {
          throw ApplicationFailure.create({
            message: "Worker is shutting down and this activity did not complete in time",
            nonRetryable: true,
          });
        },
      ];
      script.sandboxAnswers = ["ready", "out_of_memory"];

      await expect((await startWorkflow(cloud())).result()).rejects.toThrow(/Workflow execution failed/);

      expect(script.order, "one recovery ask, then the end").toEqual(["close", "sandbox", "execute", "sandbox", "queued"]);
      const failed = script.persistedStatuses.filter((entry) => entry.status.phase === RunPhase.RUN_FAILED);
      expect(failed).toHaveLength(1);
      expect(failed[0]!.status.stopCause).toBe("failed");
      expect(failed[0]!.status.stopDetail?.kind).toBe("sandbox_out_of_memory");
      expect(failed[0]!.status.error).toBe(SANDBOX_OUT_OF_MEMORY_COPY);
    }, 60_000);

    it("a turn whose sandbox was killed for its memory while it waited on an approval ends, re-invoking nothing", async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.sandboxAnswers = ["ready", "out_of_memory"];
      script.executeBehaviors = [async () => slimResult(RunPhase.RUN_WAITING_FOR_APPROVAL)];
      script.openGateCounts = [1];

      const handle = await startWorkflow(cloud());
      await waitForPersistedPhase(RunPhase.RUN_WAITING_FOR_APPROVAL);
      await handle.signal(SIGNAL_APPROVAL_GATE_RESOLVED);
      await expect(handle.result()).rejects.toThrow(/Workflow execution failed/);

      expect(script.executeCalls, "nothing re-invoked").toHaveLength(1);
      expect(script.sandboxCalls, "no ask again in an attempt").toHaveLength(2);
      const failed = script.persistedStatuses.filter((entry) => entry.status.phase === RunPhase.RUN_FAILED);
      expect(failed.at(-1)!.status.stopDetail?.kind).toBe("sandbox_out_of_memory");
      expect(failed.at(-1)!.status.error).toBe(SANDBOX_OUT_OF_MEMORY_COPY);
    }, 60_000);

    it("a full pool that never frees ends the resumed turn as no_sandbox_room", async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.sandboxAnswers = ["ready"];
      script.sandboxDefault = "no_room";
      script.executeBehaviors = [async () => slimResult(RunPhase.RUN_WAITING_FOR_APPROVAL)];
      script.openGateCounts = [1];

      const handle = await startWorkflow(cloud({ sandbox_wait_seconds: 1 }));
      await waitForPersistedPhase(RunPhase.RUN_WAITING_FOR_APPROVAL);
      await handle.signal(SIGNAL_APPROVAL_GATE_RESOLVED);
      await expect(handle.result()).rejects.toThrow(/Workflow execution failed/);

      expect(script.executeCalls, "nothing re-invoked").toHaveLength(1);
      const failed = script.persistedStatuses.filter((entry) => entry.status.phase === RunPhase.RUN_FAILED);
      expect(failed.at(-1)!.status.stopDetail?.kind).toBe("no_sandbox_room");
    }, 60_000);

    it("a pause while a resumed turn waits for room is taken once, and the turn asks again on resume", async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.sandboxAnswers = ["ready", "no_room", "no_room"];
      script.executeBehaviors = [
        async () => slimResult(RunPhase.RUN_WAITING_FOR_APPROVAL),
        async () => slimResult(RunPhase.RUN_COMPLETED),
      ];
      script.openGateCounts = [1];

      const handle = await startWorkflow(cloud());
      await waitForPersistedPhase(RunPhase.RUN_WAITING_FOR_APPROVAL);
      await handle.signal(SIGNAL_APPROVAL_GATE_RESOLVED);
      await waitForPersistedPhase(RunPhase.RUN_PENDING);
      await handle.signal(SIGNAL_PAUSE, "Paused by user");
      await waitForPersistedPhase(RunPhase.RUN_PAUSED);
      const asked = script.sandboxCalls.length;
      await handle.signal(SIGNAL_RESUME);
      await handle.result();

      expect(phases().filter((phase) => phase === RunPhase.RUN_PAUSED), "one pause, written once").toHaveLength(1);
      expect(script.sandboxCalls.length, "asked again after the resume").toBeGreaterThan(asked);
      expect(script.sandboxCalls[asked], "a fresh wait").not.toHaveProperty("waiting_since_ms");
      // The pause ended the attempt, so the next one starts at the turn's
      // first invocation, from its checkpoint, as any pause does.
      expect(script.executeCalls.map((call) => call.turn_seq)).toEqual([0, 0]);
    }, 60_000);

    it("a LOCAL target asks nothing after an approval and writes no working phase of its own", async (testCtx) => {    if (!envReady) return testCtx.skip();
      script.executeBehaviors = [
        async () => slimResult(RunPhase.RUN_WAITING_FOR_APPROVAL),
        async () => slimResult(RunPhase.RUN_COMPLETED),
      ];
      script.openGateCounts = [1];

      const handle = await startWorkflow(workflowInput({ execution_target: ExecutionTarget.LOCAL, caller_class: "user" }));
      await waitForPersistedPhase(RunPhase.RUN_WAITING_FOR_APPROVAL);
      await handle.signal(SIGNAL_APPROVAL_GATE_RESOLVED);
      await handle.result();

      expect(script.sandboxCalls).toEqual([]);
      expect(phases()).not.toContain(RunPhase.RUN_IN_PROGRESS);
    }, 60_000);
  });
});
