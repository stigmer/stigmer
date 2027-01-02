/**
 * The Claude engine's usage, reported as its model calls happen, priced the
 * way the Stigmer harness prices its own.
 *
 * Measured on the engine (SDK 0.3.310):
 *
 *  - Each model call of the main loop is counted exactly by its streamed
 *    `message_start` (the input, written and read cache buckets) and
 *    `message_delta` (the output so far, the last one the call's total);
 *    the whole assistant messages carry an output of zero. So a main-loop
 *    call is reported once, when its `message_stop` arrives, and the cost
 *    cap holds from the first call. A call cut off mid-reply has no
 *    `message_stop`: it is reported with the counts it had streamed when the
 *    next call starts, or at the result when none does (stigmer#3524),
 *    marked `cutOff`, since it completed no turn (stigmer#4495). Its
 *    output is not held against the result's figure, which nothing says
 *    covers it: if it does, that output is counted twice, the right error
 *    for a cap.
 *  - A sub-agent's calls are not streamed to the turn. Each arrives as a
 *    whole assistant message carrying the call's input and cache buckets
 *    exactly and an output of zero, and the engine's per-agent figure (the
 *    `Agent` call's result) covers the sub-agent's last call alone. So a
 *    sub-agent's call is reported once, by its message id, with its input,
 *    as it arrives.
 *  - Every result carries `modelUsage`, exact and cumulative over the whole
 *    engine run, main loop and sub-agents alike, by the model each call
 *    asked for. So at each result the output still unreported (the
 *    sub-agents' calls') is reported, each model's cumulative total less
 *    what was reported of it: the turn's totals are exact, and the cap hears
 *    a sub-agent's output when the round ends. The figure starts at zero
 *    with each invocation, which is one engine process, and so does this
 *    count.
 *
 * Counts are reported as the Stigmer harness reports them (`input` including
 * the cache buckets, `execute-deep-agent/turn-stream.ts`) and priced over the
 * disjoint buckets by the shared table (`shared/model-pricing.ts`), at the
 * rates of the model that did the work (stigmer#1121): a sub-agent's message
 * names the type it was defined as, and the turn knows which model it gave
 * that type. The model id on the message is not read: it is the provider's
 * answer, which can be a dated form of the id asked for. Every report names
 * the model the turn runs on, as the turn's summary does. The runtime
 * accounts and enforces; this only reports (`harness/usage-accumulator.ts`).
 * The bill is the proxy's, from the wire.
 *
 * A model priced by prompt length (stigmer#3131) prices each call at its own
 * prompt. The output reported at a result belongs to no call this count saw
 * whole, so it is priced as if at the longest prompt among its model's calls
 * since the last result: it leans high when those calls differ in length, the
 * right error for a cap, and is exact when they don't.
 */

import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";

import type { UsageDelta } from "../../harness/types.js";
import { computeTurnCost, type ModelPricing } from "../../shared/model-pricing.js";

/** One call's counts as the stream reports them. */
interface CallCounts {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

/** A model a sub-agent runs on in place of the turn's: the provider's id the engine is asked for it by, and its rates. */
export interface SubagentModel {
  readonly apiId: string;
  readonly pricing: ModelPricing;
}

/** What the calls of one model have reported so far. */
interface Tally {
  readonly pricing: ModelPricing;
  /** The output reported so far this run, against the results' cumulative figure for the model. */
  outputReported: number;
  /** The longest prompt among the calls since the last result, which prices the result's remainder (the header). */
  longestPrompt: number;
}

/**
 * What the engine's figures put after the id of a model it runs with the
 * million-token window: `claude-opus-4-6` is asked for by that id and
 * reported as `claude-opus-4-6[1m]` (measured on SDK 0.3.311).
 */
const LONG_WINDOW_MARK = /\[1m\]$/;

/** The usage of one invocation's engine run (the header). */
export class ClaudeUsage {
  private current: CallCounts | undefined;
  /** Sub-agent messages already counted, by the API message id (one call's content may arrive as several messages). */
  private readonly counted = new Set<string>();
  /** The turn's own model: the main loop's calls, and those of every sub-agent that names no other. */
  private readonly turn: Tally;
  /** The other models' tallies, by the provider's id: one for each, however many sub-agents run on it. */
  private readonly others = new Map<string, Tally>();

  constructor(
    pricing: ModelPricing,
    private readonly model: string,
    /** Each sub-agent on a model other than the turn's, by its type. */
    private readonly subagents: ReadonlyMap<string, SubagentModel> = new Map(),
  ) {
    this.turn = { pricing, outputReported: 0, longestPrompt: 0 };
    for (const own of subagents.values()) this.others.set(own.apiId, { pricing: own.pricing, outputReported: 0, longestPrompt: 0 });
  }

  /** The priced usage a message completes, or undefined when it completes none. */
  observe(message: SDKMessage): UsageDelta | undefined {
    if (message.type === "assistant" && message.parent_tool_use_id !== null) return this.subagentCall(message.subagent_type, message.message.id, message.message.usage);
    if (message.type === "result") return this.atResult(message.modelUsage);
    if (message.type !== "stream_event" || message.parent_tool_use_id !== null) return undefined;
    const event = message.event;
    switch (event.type) {
      case "message_start": {
        const cutOff = this.takeCutOff();
        const usage = event.message.usage;
        this.current = {
          input: usage.input_tokens ?? 0,
          cacheWrite: usage.cache_creation_input_tokens ?? 0,
          cacheRead: usage.cache_read_input_tokens ?? 0,
          output: usage.output_tokens ?? 0,
        };
        return cutOff;
      }
      case "message_delta":
        if (this.current !== undefined) this.current.output = event.usage.output_tokens ?? this.current.output;
        return undefined;
      case "message_stop": {
        const call = this.current;
        this.current = undefined;
        if (call === undefined) return undefined;
        this.turn.outputReported += call.output;
        return this.priced(this.turn, call);
      }
      default:
        return undefined;
    }
  }

  /** The main loop's call that started and never stopped, if there is one: reported once, and no longer open. */
  private takeCutOff(): UsageDelta | undefined {
    const call = this.current;
    this.current = undefined;
    return call === undefined ? undefined : { ...this.priced(this.turn, call), cutOff: true };
  }

  /** A sub-agent's call, counted once by its message id (the header). */
  private subagentCall(type: string | undefined, id: string, usage: { readonly input_tokens?: number | null; readonly cache_creation_input_tokens?: number | null; readonly cache_read_input_tokens?: number | null; readonly output_tokens?: number | null }): UsageDelta | undefined {
    if (this.counted.has(id)) return undefined;
    this.counted.add(id);
    const tally = this.tallyOf(this.subagents.get(type ?? "")?.apiId);
    tally.outputReported += usage.output_tokens ?? 0;
    return this.priced(tally, { input: usage.input_tokens ?? 0, cacheWrite: usage.cache_creation_input_tokens ?? 0, cacheRead: usage.cache_read_input_tokens ?? 0, output: usage.output_tokens ?? 0 });
  }

  /** At a result: the output the cumulative figures hold and no call reported, each model's at its own rates (the header). */
  private atResult(modelUsage: Readonly<Record<string, { readonly outputTokens: number }>>): UsageDelta | undefined {
    const cutOff = this.takeCutOff();
    const totals = new Map<Tally, number>();
    for (const [reportedId, { outputTokens }] of Object.entries(modelUsage)) {
      const tally = this.tallyOf(reportedId.replace(LONG_WINDOW_MARK, ""));
      totals.set(tally, (totals.get(tally) ?? 0) + outputTokens);
    }
    let outputTokens = 0;
    let estimatedCostUsd = 0;
    for (const tally of [this.turn, ...this.others.values()]) {
      const unreported = Math.max(0, (totals.get(tally) ?? 0) - tally.outputReported);
      outputTokens += unreported;
      estimatedCostUsd += computeTurnCost(tally.pricing, 0, unreported, 0, 0, tally.longestPrompt);
      tally.outputReported += unreported;
      tally.longestPrompt = 0;
    }
    if (outputTokens === 0) return cutOff;
    return {
      inputTokens: cutOff?.inputTokens ?? 0,
      outputTokens: outputTokens + (cutOff?.outputTokens ?? 0),
      cacheReadTokens: cutOff?.cacheReadTokens ?? 0,
      cacheWriteTokens: cutOff?.cacheWriteTokens ?? 0,
      estimatedCostUsd: estimatedCostUsd + (cutOff?.estimatedCostUsd ?? 0),
      model: this.model,
    };
  }

  /** The tally of the model the engine asks for by `apiId`: the turn's own for every id that is no sub-agent's. */
  private tallyOf(apiId: string | undefined): Tally {
    return this.others.get(apiId ?? "") ?? this.turn;
  }

  /** One call's report, at its model's rates for its own prompt. */
  private priced(tally: Tally, call: CallCounts): UsageDelta {
    const prompt = call.input + call.cacheWrite + call.cacheRead;
    tally.longestPrompt = Math.max(tally.longestPrompt, prompt);
    return {
      inputTokens: prompt,
      outputTokens: call.output,
      cacheReadTokens: call.cacheRead,
      cacheWriteTokens: call.cacheWrite,
      estimatedCostUsd: computeTurnCost(tally.pricing, call.input, call.output, call.cacheWrite, call.cacheRead),
      model: this.model,
    };
  }
}
