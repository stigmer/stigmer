/**
 * the Stigmer harness's stream phase — the single per-event
 * consumption loop that turns a live LangGraph v3 event stream into the
 * streamed transcript and the one fact that decides how
 * the turn goes on (the graph paused at a gate).
 *
 * What the loop asks of the runtime, through the sink (`harness/types.ts`):
 * `recordActivity()` per event (with the tool name on a tool start), so the
 * runtime's stall watchdog measures the engine; `reportUsage()` per
 * `message_finish`, a sub-agent's included (`usageOf`, translator.ts), priced
 * here at the registry's rates for the model that made the call
 * (`shared/model-pricing.ts`), and per call the provider cut off, which has
 * usage and no finish (`model-calls.ts`) and is reported as `cutOff`, so the runtime accounts and
 * enforces the cost cap and writes `streamingUsage`; `requestPersist()`
 * where a discrete change or the streaming cadence says so
 * (`shared/persist-decision.ts` over the builder's one dirty flag), AWAITED,
 * so a platform STOP the runtime reads from that write aborts the signal
 * before the next event is pulled; and `stopSignal`, checked at every event
 * boundary and listened to inside the pull, where a stop cancels the graph
 * run — the same act for every cause of stopping (the runtime knows why;
 * this loop never does). An error the aborted run throws is the abort itself
 * and settles `interrupted`, never `failed`.
 *
 * The graph, not this loop, is where a stop or a yield is taken: the turn
 * boundary refuses the graph's next model call (`middleware/turn-boundary.ts`),
 * because LangGraph buffers this stream and the graph runs on while the
 * loop is busy, so a stop taken here alone could land after steps the log
 * never received (stigmer#2469). The loop reads to the stream's end, folding
 * every event the graph produced before the boundary, and the halt
 * (`isTurnBoundaryHalt`) settles `interrupted`.
 *
 * A yield (`sink.yieldSignal`, a draining runner) is taken there only: at
 * the root's next model call. The graph saves each step before the next one
 * runs (`durability: "sync"`, `turn-setup.ts`), so the tools step before it
 * is saved and the next runner resumes from the refused call, running
 * nothing again. A graph that finishes before it reaches one completes.
 *
 * A stop (`sink.stopSignal`) also aborts the run, so a running tool or model
 * call is cut, and the loop goes on reading after the abort: what the graph
 * did before the abort is still in the stream, and the log must hold it.
 * WHEN the run is aborted: on the arrival of the next
 * event — the graph's own step boundary — or after {@link STOP_GRACE_MS} if
 * no event arrives. A LangGraph run aborted while a step is in flight leaves
 * `@langchain/core` with an orphaned rejection (`AsyncGeneratorWithSetup`
 * races its first pull against the signal eagerly, and an abort mid-step
 * rejects a promise nothing awaits), which surfaces as a process-level
 * `unhandledRejection` — logged by `main.ts`, but noise the runner must not
 * produce on every pause. Aborting as an event arrives is clean, and it is
 * exactly when the orchestrator's loop aborted; so the loop never aborts
 * right after a persist, even one that answered STOP — it lets the next
 * event arrive and stops there. A live engine yields an event well inside
 * the grace; a wedged engine (the runtime's stall watchdog is the caller
 * here) is forced, and that one orphan is the price of unblocking it — the
 * contract's bound on settling `interrupted` is what wins.
 *
 * Until #1096 this loop (`streaming-v3.ts`) armed its own 120 s stall
 * check, pulsed the Temporal heartbeat every 2 s, read STOP from its own
 * persist and activated a graceful-stop middleware on it, told a pause from
 * the activity's cancellation signal, and wrote PAUSED, COMPLETED and
 * TERMINATED itself; every one of those is the runtime's now, and the loop
 * reports only `completed`, `awaiting_approval` or `interrupted`. The
 * graph's recursion limit propagates as its own error for `turn.ts` to
 * classify (`tool_call_limit`), and an empty stream is an error the same
 * way (`failed` on the `internal` surface).
 */

import type { TurnInput, TurnSink } from "../../harness/types.js";
import { isTurnBoundaryHalt } from "../../middleware/turn-boundary.js";
import { shouldPersistStreamingStatus } from "../../shared/persist-decision.js";
import { StreamingUpdateScheduler, loadStreamingConfig } from "../../shared/streaming-scheduler.js";
import { computeTurnCost } from "../../shared/model-pricing.js";
import { TimeoutError, withTimeout } from "../../shared/with-timeout.js";
import { createV3EventRecorder, type V3ProtocolEvent } from "./v3-event-recorder.js";
import { barrierIdOf } from "./input-barrier.js";
import { DeepAgentTranslator, usageOf, type V3UsagePayload } from "./translator.js";
import type { DeepAgentEngine, DeepAgentGraphInput } from "./turn-setup.js";

/**
 * The subset of the v3 `GraphRunStream` this loop consumes. Kept structural
 * so the loop is unit-testable with a scripted stream — no live graph.
 */
export interface StreamableRun extends AsyncIterable<V3ProtocolEvent> {
  readonly output: Promise<unknown>;
}

/**
 * How long the loop waits for `run.output` after the stream ended before
 * proceeding without the final state (the structured response rides it).
 */
const RUN_OUTPUT_TIMEOUT_MS = 30_000;

/**
 * How long a stop waits for the next event before the run is aborted
 * mid-step (see the header). Well inside the contract kit's settle bound and
 * far above any token cadence a live model has.
 */
const STOP_GRACE_MS = 1_000;

/**
 * Why the turn's stream ended. `completed` and `awaiting_approval` proceed to
 * the settle; `interrupted` is the runtime's stop, and the adapter settles
 * `interrupted` (the runtime classifies the cause from its own evidence).
 */
export type DeepAgentStreamReason = "completed" | "awaiting_approval" | "interrupted";

export interface DeepAgentStreamResult {
  readonly reason: DeepAgentStreamReason;
  readonly eventsProcessed: number;
  /** The graph's final state (`structuredResponse` rides it); absent unless the stream completed and the output resolved in time. */
  readonly runOutput: Record<string, unknown> | undefined;
}

/**
 * This harness's transcript writer for one turn: the translator that turns
 * the engine's events into canonical ones (over the gate's posture, so every
 * tool start carries its attribution and gate answer). The builder itself
 * is the runtime's, one per turn, and is read from the sink where it is
 * needed. What the agent saves for the person comes back through the
 * runtime's outputs collector, never from this stream.
 */
export interface DeepAgentTranscript {
  readonly translator: DeepAgentTranslator;
}

export function createDeepAgentTranscript(engine: DeepAgentEngine): DeepAgentTranscript {
  return { translator: new DeepAgentTranslator(engine.gate) };
}

/**
 * Price one model call's usage, a finished one's or a cut-off one's, and report it to
 * the sink, which accounts, enforces the cost cap and writes `streamingUsage`
 * (one writer of the summary). LangChain's `input_tokens` already INCLUDES the cache buckets
 * (the Anthropic adapter folds them in; the cost advisory reads them the same
 * way), so the counts are reported as delivered and the price is computed
 * over the disjoint buckets. The rates are those of the model that made the
 * call, so a sub-agent on its own model is priced at that model's
 * (stigmer#1121); the summary's `model` stays the one the turn runs on.
 */
function reportUsage(sink: TurnSink, engine: DeepAgentEngine, usage: V3UsagePayload, cutOff = false): void {
  const inputTokens = usage.input_tokens ?? 0;
  const outputTokens = usage.output_tokens ?? 0;
  const cacheReadTokens = usage.input_token_details?.cache_read ?? 0;
  const cacheWriteTokens = usage.input_token_details?.cache_creation ?? 0;
  const uncachedInput = Math.max(inputTokens - cacheReadTokens - cacheWriteTokens, 0);
  sink.reportUsage({
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    estimatedCostUsd: computeTurnCost(engine.pricingOf(usage.model), uncachedInput, outputTokens, cacheWriteTokens, cacheReadTokens),
    model: engine.modelName,
    ...(cutOff && { cutOff }),
  });
}

export interface DeepAgentStreamDeps {
  readonly input: TurnInput;
  readonly sink: TurnSink;
  readonly engine: DeepAgentEngine;
  /** A finished turn never streams (`turn.ts` settles it from its saved state). */
  readonly graphInput: Exclude<DeepAgentGraphInput, { readonly kind: "finished" }>;
  readonly transcript: DeepAgentTranscript;
}

/**
 * What `streamEvents` is called with: the gate's resume, `null` for a
 * continued turn (LangGraph's resume from the last saved step), or the
 * message.
 */
function graphInputValue(graphInput: DeepAgentStreamDeps["graphInput"]): unknown {
  switch (graphInput.kind) {
    case "resume":
      return graphInput.command;
    case "continue":
      return null;
    case "message":
      return graphInput.input;
    /* v8 ignore start -- @preserve: the never arm; the compiler proves no graph input reaches it */
    default: {
      const exhaustive: never = graphInput;
      throw new Error(`consumeDeepAgentStream: unknown graph input ${JSON.stringify(exhaustive)}`);
    }
    /* v8 ignore stop */
  }
}

/**
 * Start the graph run and consume it to the end, folding every event into
 * the transcript. Returns why it ended; throws only what `turn.ts`
 * classifies (the recursion limit, an empty stream, an engine error).
 */
export async function consumeDeepAgentStream(deps: DeepAgentStreamDeps): Promise<DeepAgentStreamResult> {
  const { input, sink, engine, graphInput, transcript } = deps;
  const { executionId } = input;
  const { translator } = transcript;
  const builder = sink.transcript;

  const scheduler = new StreamingUpdateScheduler(loadStreamingConfig());
  const recorder = createV3EventRecorder(executionId, process.env.V3_EVENT_RECORD_DIR);
  const abortController = new AbortController();
  let forceAbort: ReturnType<typeof setTimeout> | undefined;
  const abortRun = (): void => {
    if (forceAbort !== undefined) clearTimeout(forceAbort);
    forceAbort = undefined;
    abortController.abort("stopped by the runtime");
  };
  const onStop = (): void => {
    forceAbort = setTimeout(abortRun, STOP_GRACE_MS);
  };
  sink.stopSignal.addEventListener("abort", onStop, { once: true });
  const stopListening = engine.modelCalls.onCutOff(({ model, usage }) => reportUsage(sink, engine, { ...usage, model }, true));

  let eventsProcessed = 0;
  /** The stop, taken at a boundary: abort the run now and settle. */
  const interrupted = (): DeepAgentStreamResult => {
    abortRun();
    return { reason: "interrupted", eventsProcessed, runOutput: undefined };
  };

  try {
    if (sink.stopSignal.aborted || sink.yieldSignal.aborted) return interrupted();

    const run = (await engine.graph.streamEvents(
      graphInputValue(graphInput),
      { ...engine.langgraphConfig, version: "v3", signal: abortController.signal },
    )) as StreamableRun;
    sink.recordActivity();
    // An aborted run rejects `run.output` with the abort error; an
    // interrupted turn never awaits it (there is no final state to read), so
    // the rejection is claimed here or it surfaces as unhandled. A completed
    // turn still awaits the same promise below and reads its value.
    run.output.catch(() => undefined);

    let stopping = false;
    try {
      for await (const event of run) {
        if (sink.stopSignal.aborted && !stopping) {
          stopping = true;
          abortRun();
        }

        recorder?.record(event, eventsProcessed);
        // The input middleware waits here (input-barrier.ts): every event
        // before this one is folded, and written before it takes a message.
        const barrier = barrierIdOf(event);
        if (barrier !== undefined) {
          if (!stopping) {
            builder.markPersisted();
            await sink.requestPersist();
            scheduler.markUpdateSent(eventsProcessed);
          }
          engine.inputBarriers?.reach(barrier);
        }
        let detail: string | undefined;
        for (const normalized of translator.translate(event)) {
          builder.apply(normalized);
          if (normalized.kind === "tool_started") detail = normalized.name;
        }
        const usage = usageOf(event, engine.modelCalls);
        if (usage) reportUsage(sink, engine, usage);
        eventsProcessed++;
        sink.recordActivity(detail);

        // A stopped turn's last write is its settle's.
        if (stopping) continue;
        const persist = shouldPersistStreamingStatus(builder.dirty, scheduler, eventsProcessed);
        if (!persist) continue;
        // Cleared as the write is requested, not after it lands: a change
        // that folds while the write is in flight must dirty the next one.
        builder.markPersisted();
        // The runtime attaches the mid-run file-change progress on this write
        // (the chokepoint's step 2), as it does on every write. Awaited so a platform STOP the runtime reads from this write has
        // aborted the signal by the time the next event arrives — where the
        // stop is taken (see the header on why not here).
        await sink.requestPersist();
        scheduler.markUpdateSent(eventsProcessed);
      }
    } catch (err) {
      // The graph halted at its boundary, or the aborted run threw its own
      // abort out of the pull: the stop or yield the runtime asked for, not
      // a failure.
      if (isTurnBoundaryHalt(err) || sink.stopSignal.aborted) return interrupted();
      throw err;
    }
    if (stopping) return interrupted();

    if (eventsProcessed === 0) {
      throw new Error(
        "Stream completed without processing any events. " +
        "This may indicate a configuration error or v3 API incompatibility.",
      );
    }

    if (builder.awaitingApproval) {
      console.log(`[turn-stream] execution=${executionId} stream ended at a gate; awaiting approval`);
      return { reason: "awaiting_approval", eventsProcessed, runOutput: undefined };
    }

    console.log(`[turn-stream] execution=${executionId} stream finished — processed ${eventsProcessed} events`);
    const runOutput = await extractRunOutput(run, executionId);
    sink.recordActivity();
    return { reason: "completed", eventsProcessed, runOutput };
  } finally {
    sink.stopSignal.removeEventListener("abort", onStop);
    stopListening();
    if (forceAbort !== undefined) clearTimeout(forceAbort);
    await recorder?.flush();
  }
}

/**
 * The graph's final state, bounded: `run.output` normally resolves the
 * moment the stream ends, but a state that never settles must not hold the
 * turn (the structured response is recoverable from the final text; the
 * runtime's epilogue does that).
 *
 * Bounded through the shared `withTimeout`, never a hand-rolled
 * `Promise.race` against a bare `setTimeout`: a race leaves its losing timer
 * armed, and a referenced timer holds the Node event loop open. The
 * orchestrator's copy of this wait left a 30 s timer behind every completed
 * execution, so a runner asked to exit right after one idled for the full
 * Kubernetes termination grace (stigmer#1008, fixed on the orchestrator in
 * stigmer#1092 while this adapter was on its branch; this copy had cleared
 * its timer in a `finally` from the start, and took the shared shape at the
 * merge so there is one way to bound a wait). `withTimeout` clears the timer
 * on whichever side settles first; `turn-stream.test.ts` pins that nothing
 * stays armed on either side.
 */
async function extractRunOutput(run: StreamableRun, executionId: string): Promise<Record<string, unknown> | undefined> {
  try {
    const finalState = await withTimeout(
      RUN_OUTPUT_TIMEOUT_MS,
      `run.output did not resolve within ${RUN_OUTPUT_TIMEOUT_MS}ms`,
      () => run.output,
    );
    const output = finalState as Record<string, unknown>;
    console.log(
      `[turn-stream] execution=${executionId} — run.output resolved. ` +
      `Keys: [${Object.keys(output ?? {}).join(", ")}]. hasStructuredResponse=${output?.structuredResponse !== undefined}`,
    );
    return output;
  } catch (err) {
    if (err instanceof TimeoutError) {
      console.warn(`[turn-stream] execution=${executionId} — ${err.message}. Proceeding without final state.`);
      return undefined;
    }
    console.warn(`[turn-stream] execution=${executionId} — run.output rejected: ${err}`);
    return undefined;
  }
}
