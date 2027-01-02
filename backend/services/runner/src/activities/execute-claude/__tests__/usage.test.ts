/**
 * Pins the Claude engine's usage reports (`usage.ts`): one priced report per
 * main-loop model call, made when the call's `message_stop` arrives, from the
 * counts its `message_start` and last `message_delta` streamed; one per
 * sub-agent call, its input, as its forwarded message arrives; and at each
 * result, the output the result's cumulative figure holds that no call
 * reported (a sub-agent's, which its messages carry as zero). A call cut off
 * mid-reply is marked `cutOff`, and no other report is.
 *
 * Why it matters: the runtime enforces the cost cap from these reports, so a
 * call counted twice overcharges, a call never counted escapes the cap, and
 * a sub-agent's stream folded into the main loop's would double its spend.
 * The counts follow the Stigmer harness's convention (`input` includes both
 * cache buckets) and the price is the shared table's over the disjoint ones.
 * A model priced by prompt length (stigmer#3131) prices each call at its own
 * prompt, and a result's remainder at the longest prompt since the last one.
 * A sub-agent on a model of its own (stigmer#1121) is priced at that model's
 * rates, its calls' input by the type its messages name and its output by the
 * model a result lists it under, while every report names the turn's model.
 * `__tests__/hermetic/sub-agent-price.test.ts` shows the same on the engine.
 */

import { describe, it, expect } from "vitest";
import type { SDKMessage, SDKPartialAssistantMessage } from "@anthropic-ai/claude-agent-sdk";

import { ClaudeUsage, type SubagentModel } from "../usage.js";
import type { ModelPricing } from "../../../shared/model-pricing.js";

const PRICING: ModelPricing = {
  model: "claude-sonnet-4-6",
  displayName: "Claude Sonnet 4.6",
  costTier: "standard",
  inputPricePerMillion: 3,
  outputPricePerMillion: 15,
  cacheWritePricePerMillion: 3.75,
  cacheReadPricePerMillion: 0.3,
};

/** Ten times {@link PRICING}, for a sub-agent's own model: a wrong rate cannot pass by being close. */
const DEAR: ModelPricing = {
  model: "claude-opus-4-6",
  displayName: "Claude Opus 4.6",
  costTier: "premium",
  inputPricePerMillion: 30,
  outputPricePerMillion: 150,
  cacheWritePricePerMillion: 37.5,
  cacheReadPricePerMillion: 3,
};

type StreamEvent = SDKPartialAssistantMessage["event"];

function stream(event: StreamEvent, parent: string | null = null): SDKPartialAssistantMessage {
  return { type: "stream_event", event, parent_tool_use_id: parent, uuid: "00000000-0000-4000-8000-000000000001", session_id: "s" };
}

function start(usage: { input: number | null; cacheWrite: number | null; cacheRead: number | null; output: number }, parent: string | null = null): SDKPartialAssistantMessage {
  return stream(
    {
      type: "message_start",
      message: {
        id: "msg_1",
        usage: {
          input_tokens: usage.input,
          cache_creation_input_tokens: usage.cacheWrite,
          cache_read_input_tokens: usage.cacheRead,
          output_tokens: usage.output,
        },
      },
    } as StreamEvent,
    parent,
  );
}

function delta(output: number, parent: string | null = null): SDKPartialAssistantMessage {
  return stream({ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: output } } as StreamEvent, parent);
}

function stop(parent: string | null = null): SDKPartialAssistantMessage {
  return stream({ type: "message_stop" }, parent);
}

describe("ClaudeUsage", () => {
  it("reports one priced call when its stop arrives, from its start's counts and its last delta's output", () => {
    const usage = new ClaudeUsage(PRICING, "claude-sonnet-4-6");
    expect(usage.observe(start({ input: 1000, cacheWrite: 2000, cacheRead: 4000, output: 1 }))).toBeUndefined();
    expect(usage.observe(delta(50))).toBeUndefined();
    expect(usage.observe(delta(300))).toBeUndefined();
    const report = usage.observe(stop());
    expect(report).toEqual({
      inputTokens: 7000,
      outputTokens: 300,
      cacheReadTokens: 4000,
      cacheWriteTokens: 2000,
      estimatedCostUsd: (1000 * 3 + 300 * 15 + 2000 * 3.75 + 4000 * 0.3) / 1_000_000,
      model: "claude-sonnet-4-6",
    });
  });

  it("reports a call once: a second stop with no new start reports nothing", () => {
    const usage = new ClaudeUsage(PRICING, "m");
    usage.observe(start({ input: 10, cacheWrite: 0, cacheRead: 0, output: 0 }));
    expect(usage.observe(stop())).toBeDefined();
    expect(usage.observe(stop())).toBeUndefined();
  });

  it("reports each of several calls on its own", () => {
    const usage = new ClaudeUsage(PRICING, "m");
    usage.observe(start({ input: 10, cacheWrite: 0, cacheRead: 0, output: 0 }));
    usage.observe(delta(5));
    const first = usage.observe(stop());
    usage.observe(start({ input: 20, cacheWrite: 0, cacheRead: 0, output: 0 }));
    usage.observe(delta(7));
    const second = usage.observe(stop());
    expect([first?.inputTokens, first?.outputTokens]).toEqual([10, 5]);
    expect([second?.inputTokens, second?.outputTokens]).toEqual([20, 7]);
  });

  it("reports a call cut off mid-reply once, with the counts it had streamed, when the retry starts (#3524)", () => {
    const usage = new ClaudeUsage(PRICING, "m");
    usage.observe(start({ input: 1000, cacheWrite: 0, cacheRead: 500, output: 2 }));
    expect(usage.observe(start({ input: 1000, cacheWrite: 0, cacheRead: 500, output: 1 })), "the cut-off call").toEqual({
      inputTokens: 1500,
      outputTokens: 2,
      cacheReadTokens: 500,
      cacheWriteTokens: 0,
      estimatedCostUsd: (1000 * 3 + 2 * 15 + 500 * 0.3) / 1_000_000,
      model: "m",
      cutOff: true,
    });
    usage.observe(delta(40));
    const retry = usage.observe(stop());
    expect(retry, "the retry").toMatchObject({ inputTokens: 1500, outputTokens: 40 });
    expect(retry?.cutOff, "the retry completed").toBeUndefined();
    expect(usage.observe(resultWith({ "claude-sonnet-4-6": 40 }))).toBeUndefined();
  });

  it("reports a cut-off call that nothing followed at the result, apart from the output the result adds", () => {
    const usage = new ClaudeUsage(PRICING, "m");
    usage.observe(start({ input: 100, cacheWrite: 20, cacheRead: 300, output: 2 }));
    expect(usage.observe(resultWith({ "claude-sonnet-4-6": 0 }))).toMatchObject({ inputTokens: 420, outputTokens: 2, cutOff: true });

    usage.observe(start({ input: 100, cacheWrite: 20, cacheRead: 300, output: 2 }));
    const both = usage.observe(resultWith({ "claude-sonnet-4-6": 30 }));
    expect(both).toMatchObject({ inputTokens: 420, outputTokens: 32, cacheReadTokens: 300, cacheWriteTokens: 20 });
    expect(both?.estimatedCostUsd).toBeCloseTo((100 * 3 + 20 * 3.75 + 300 * 0.3 + 32 * 15) / 1_000_000, 12);
    expect(usage.observe(resultWith({ "claude-sonnet-4-6": 30 })), "nothing is left open").toBeUndefined();
  });

  it("keeps the start's output when no delta arrives", () => {
    const usage = new ClaudeUsage(PRICING, "m");
    usage.observe(start({ input: 1, cacheWrite: 0, cacheRead: 0, output: 4 }));
    expect(usage.observe(stop())?.outputTokens).toBe(4);
  });

  it("reads a start's absent counts as zero", () => {
    const usage = new ClaudeUsage(PRICING, "m");
    usage.observe(start({ input: null, cacheWrite: null, cacheRead: null, output: 0 }));
    expect(usage.observe(stop())).toMatchObject({ inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, estimatedCostUsd: 0 });
  });

  it("ignores a delta that arrives with no call open", () => {
    const usage = new ClaudeUsage(PRICING, "m");
    expect(usage.observe(delta(99))).toBeUndefined();
    expect(usage.observe(stop())).toBeUndefined();
  });

  it("never counts a sub-agent's stream, and a sub-agent's events leave the main call untouched", () => {
    const usage = new ClaudeUsage(PRICING, "m");
    usage.observe(start({ input: 100, cacheWrite: 0, cacheRead: 0, output: 0 }));
    expect(usage.observe(start({ input: 9999, cacheWrite: 0, cacheRead: 0, output: 0 }, "toolu_agent"))).toBeUndefined();
    expect(usage.observe(delta(8888, "toolu_agent"))).toBeUndefined();
    expect(usage.observe(stop("toolu_agent"))).toBeUndefined();
    usage.observe(delta(3));
    expect(usage.observe(stop())).toMatchObject({ inputTokens: 100, outputTokens: 3 });
  });

  it("reports nothing for a message that is not a stream event, nor for other stream events", () => {
    const usage = new ClaudeUsage(PRICING, "m");
    const notStream = { type: "system", subtype: "status", status: null, uuid: "00000000-0000-4000-8000-000000000002", session_id: "s" } as SDKMessage;
    expect(usage.observe(notStream)).toBeUndefined();
    usage.observe(start({ input: 1, cacheWrite: 0, cacheRead: 0, output: 0 }));
    expect(usage.observe(stream({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "x" } }))).toBeUndefined();
    expect(usage.observe(stop())?.inputTokens).toBe(1);
  });

  it("reports a sub-agent's call once by its message id, its input and cache buckets, priced at the turn's model", () => {
    const usage = new ClaudeUsage(PRICING, "claude-sonnet-4-6");
    const call = subagentMessage("msg_sub_1", { input: 100, cacheWrite: 20, cacheRead: 300 });
    expect(usage.observe(call)).toEqual({
      inputTokens: 420,
      outputTokens: 0,
      cacheReadTokens: 300,
      cacheWriteTokens: 20,
      estimatedCostUsd: (100 * 3 + 20 * 3.75 + 300 * 0.3) / 1_000_000,
      model: "claude-sonnet-4-6",
    });
    expect(usage.observe(subagentMessage("msg_sub_1", { input: 100, cacheWrite: 20, cacheRead: 300 })), "the same call's next block").toBeUndefined();
    expect(usage.observe({ ...subagentMessage("msg_main", { input: 5, cacheWrite: 0, cacheRead: 0 }), parent_tool_use_id: null } as SDKMessage), "the main loop's whole messages are the stream's").toBeUndefined();
  });

  it("reports at each result the output its cumulative figure holds and no call reported, and nothing more", () => {
    const usage = new ClaudeUsage(PRICING, "m");
    usage.observe(start({ input: 10, cacheWrite: 0, cacheRead: 0, output: 0 }));
    usage.observe(delta(3));
    usage.observe(stop());
    usage.observe(subagentMessage("msg_sub_1", { input: 100, cacheWrite: 0, cacheRead: 0 }));
    usage.observe(subagentMessage("msg_sub_2", { input: 200, cacheWrite: 0, cacheRead: 0 }));
    expect(usage.observe(resultWith({ "claude-sonnet-4-6": 33 }))).toMatchObject({ inputTokens: 0, outputTokens: 30, estimatedCostUsd: (30 * 15) / 1_000_000 });
    expect(usage.observe(resultWith({ "claude-sonnet-4-6": 33 })), "a second result with nothing new").toBeUndefined();
    usage.observe(start({ input: 10, cacheWrite: 0, cacheRead: 0, output: 0 }));
    usage.observe(delta(4));
    usage.observe(stop());
    expect(usage.observe(resultWith({ "claude-sonnet-4-6": 47, "claude-haiku-4-5": 5 })), "summed over every model, cumulative over the run").toMatchObject({ outputTokens: 15 });
  });

  describe("a sub-agent on a model of its own (#1121)", () => {
    const OWN: ReadonlyMap<string, SubagentModel> = new Map([
      ["reviewer", { apiId: "claude-opus-4-6", pricing: DEAR }],
      ["planner", { apiId: "claude-opus-4-6", pricing: DEAR }],
    ]);

    it("prices its call at its model's rates by the type the message names, any other at the turn's, and names the turn's model on both", () => {
      const usage = new ClaudeUsage(PRICING, "m", OWN);
      const counts = { input: 100, cacheWrite: 20, cacheRead: 300 };
      expect(usage.observe(subagentMessage("msg_own", counts, "reviewer"))).toMatchObject({ estimatedCostUsd: (100 * 30 + 20 * 37.5 + 300 * 3) / 1_000_000, model: "m" });
      expect(usage.observe(subagentMessage("msg_inherits", counts, "helper"))).toMatchObject({ estimatedCostUsd: (100 * 3 + 20 * 3.75 + 300 * 0.3) / 1_000_000, model: "m" });
      expect(usage.observe(subagentMessage("msg_unnamed", counts))).toMatchObject({ estimatedCostUsd: (100 * 3 + 20 * 3.75 + 300 * 0.3) / 1_000_000, model: "m" });
    });

    it("splits a result's remainder by model, each at its own rates, the main loop's output counted once", () => {
      const usage = new ClaudeUsage(PRICING, "m", OWN);
      usage.observe(start({ input: 10, cacheWrite: 0, cacheRead: 0, output: 0 }));
      usage.observe(delta(3));
      usage.observe(stop());
      const report = usage.observe(resultWith({ "claude-sonnet-4-6": 13, "claude-opus-4-6[1m]": 40 }));
      expect(report).toMatchObject({ inputTokens: 0, outputTokens: 50, model: "m" });
      expect(report?.estimatedCostUsd).toBeCloseTo((10 * 15 + 40 * 150) / 1_000_000, 12);
      expect(usage.observe(resultWith({ "claude-sonnet-4-6": 13, "claude-opus-4-6[1m]": 45 })), "cumulative for each model").toMatchObject({ outputTokens: 5, estimatedCostUsd: (5 * 150) / 1_000_000 });
    });

    it("prices the output of a model no sub-agent was given at the turn's rates", () => {
      const usage = new ClaudeUsage(PRICING, "m", OWN);
      expect(usage.observe(resultWith({ "claude-sonnet-4-6": 10, "claude-haiku-4-5": 5 }))).toMatchObject({ outputTokens: 15, estimatedCostUsd: (15 * 15) / 1_000_000 });
    });
  });

  describe("a model priced by prompt length (#3131)", () => {
    const STEPPED: ModelPricing = {
      ...PRICING,
      longContext: {
        thresholdTokens: 100_000,
        inputPricePerMillion: 6,
        outputPricePerMillion: 22.5,
        cacheWritePricePerMillion: 7.5,
        cacheReadPricePerMillion: 0.6,
      },
    };

    it("prices a long main-loop call at the step, its cache reads counted toward the prompt", () => {
      const usage = new ClaudeUsage(STEPPED, "m");
      usage.observe(start({ input: 10_000, cacheWrite: 0, cacheRead: 95_000, output: 0 }));
      usage.observe(delta(1_000));
      expect(usage.observe(stop())?.estimatedCostUsd).toBeCloseTo((10_000 * 6 + 1_000 * 22.5 + 95_000 * 0.6) / 1_000_000, 12);
    });

    it("prices a short call after a long one at the base rates", () => {
      const usage = new ClaudeUsage(STEPPED, "m");
      usage.observe(subagentMessage("msg_long", { input: 150_000, cacheWrite: 0, cacheRead: 0 }));
      usage.observe(start({ input: 1_000, cacheWrite: 0, cacheRead: 0, output: 0 }));
      usage.observe(delta(10));
      expect(usage.observe(stop())?.estimatedCostUsd).toBeCloseTo((1_000 * 3 + 10 * 15) / 1_000_000, 12);
    });

    it("prices a result's remainder at the longest prompt since the last result, then starts over", () => {
      const usage = new ClaudeUsage(STEPPED, "m");
      usage.observe(subagentMessage("msg_sub_1", { input: 2_000, cacheWrite: 0, cacheRead: 0 }));
      usage.observe(subagentMessage("msg_sub_2", { input: 20_000, cacheWrite: 0, cacheRead: 130_000 }));
      expect(usage.observe(resultWith({ m: 1_000 }))?.estimatedCostUsd, "a long sub-agent call ran: the step").toBeCloseTo((1_000 * 22.5) / 1_000_000, 12);
      usage.observe(subagentMessage("msg_sub_3", { input: 2_000, cacheWrite: 0, cacheRead: 0 }));
      expect(usage.observe(resultWith({ m: 1_400 }))?.estimatedCostUsd, "only short calls since: the base rate").toBeCloseTo((400 * 15) / 1_000_000, 12);
    });

    it("prices each model's remainder at the longest prompt of its own calls", () => {
      const usage = new ClaudeUsage(STEPPED, "m", new Map([["reviewer", { apiId: "own", pricing: { ...STEPPED, outputPricePerMillion: 150 } }]]));
      usage.observe(subagentMessage("msg_inherits", { input: 150_000, cacheWrite: 0, cacheRead: 0 }, "helper"));
      usage.observe(subagentMessage("msg_own", { input: 2_000, cacheWrite: 0, cacheRead: 0 }, "reviewer"));
      expect(usage.observe(resultWith({ m: 1_000, own: 1_000 }))?.estimatedCostUsd, "the step for the turn's model, the base rate for the sub-agent's").toBeCloseTo((1_000 * 22.5 + 1_000 * 150) / 1_000_000, 12);
    });

    it("forgets a long call at a result that had no remainder to price", () => {
      const usage = new ClaudeUsage(STEPPED, "m");
      usage.observe(start({ input: 150_000, cacheWrite: 0, cacheRead: 0, output: 0 }));
      usage.observe(delta(5));
      usage.observe(stop());
      expect(usage.observe(resultWith({ m: 5 }))).toBeUndefined();
      usage.observe(subagentMessage("msg_sub", { input: 1_000, cacheWrite: 0, cacheRead: 0 }));
      expect(usage.observe(resultWith({ m: 105 }))?.estimatedCostUsd).toBeCloseTo((100 * 15) / 1_000_000, 12);
    });
  });
});

function subagentMessage(id: string, usage: { input: number; cacheWrite: number; cacheRead: number }, type?: string): SDKMessage {
  return {
    type: "assistant",
    parent_tool_use_id: "toolu_agent",
    subagent_type: type,
    message: { id, usage: { input_tokens: usage.input, cache_creation_input_tokens: usage.cacheWrite, cache_read_input_tokens: usage.cacheRead, output_tokens: 0 }, content: [] },
    uuid: "00000000-0000-4000-8000-000000000003",
    session_id: "s",
  } as unknown as SDKMessage;
}

function resultWith(outputByModel: Record<string, number>): SDKMessage {
  return {
    type: "result",
    subtype: "success",
    modelUsage: Object.fromEntries(Object.entries(outputByModel).map(([model, outputTokens]) => [model, { inputTokens: 0, outputTokens, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 }])),
    uuid: "00000000-0000-4000-8000-000000000004",
    session_id: "s",
  } as unknown as SDKMessage;
}
