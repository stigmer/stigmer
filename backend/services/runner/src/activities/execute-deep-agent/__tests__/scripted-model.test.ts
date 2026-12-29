/**
 * The scripted model's own contract: the properties every consumer of
 * `__test-utils__/scripted-model.ts` leans on, pinned here so a change to the
 * double is caught before it silently reshapes a golden.
 *
 *  1. The two-turn sugar `{ toolCalls, done }` means exactly "propose on round
 *     0, say `done` on every round after".
 *  2. A turn is chosen by the transcript's completed tool rounds, never by a
 *     call counter: the same instance answers a fresh thread and a resumed
 *     thread identically (the memory-replay vs sqlite-resume equivalence the
 *     hermetic HITL arms depend on), and one instance drives two whole graph
 *     runs to the same result.
 *  3. Running out of script throws with a diagnosing message; `repeatLast`
 *     keeps playing the final turn.
 *  4. Streaming produces the production event sequence: reasoning as an
 *     opener plus a delta, text as a delta, a tool call as a `tool_call_chunk`
 *     whose `args` is a JSON STRING, usage on `message-finish` (the cache
 *     buckets under `input_token_details`) — and the aggregated streamed
 *     message equals the `invoke` message.
 *  5. A `TurnPlayer` script is asked with the whole transcript and its
 *     answer is played, whatever the round.
 *  6. A turn's ending takes the call: `fail` throws after the chunks; `hang`
 *     parks on the call's abort signal (reporting the park), throws the
 *     abort when it fires, and refuses a call with no signal. On a REAL
 *     deepagents graph aborted mid-hang through the run's own signal, the
 *     parked model unparks, the stream rejects with the abort, and the
 *     process sees no orphaned rejection — the posture the contract kit's
 *     hang arms and the runtime's stall watchdog rely on (#1096
 *     measured one orphan for a forced mid-step abort of a WEDGED engine;
 *     an engine that honours its signal leaves none, and this arm is where
 *     that fact is pinned).
 *  7. The double refuses a transcript a provider would refuse: a system
 *     message anywhere but first, and a tool call not answered by its tool
 *     message directly after it (parallel calls answered in any order are
 *     fine). The refusal names the index, and the model call rejects with it.
 *  8. A context window reaches the runner's compaction middleware
 *     (`middleware/compaction.ts`, deepagents' summarizer asking for the
 *     runner's checkpoint): on a REAL graph whose tool results cross 0.85 of
 *     the window, the middleware asks the same model for a summary, the
 *     double recognizes the checkpoint prompt and answers it out of band
 *     (the script never sees the call, `onSummary` counts it), and the next
 *     scripted turn reads the summary in place of the compacted messages.
 *     Without a window the same graph never compacts (the 170,000 fallback).
 *  9. A hermetic build names its model by the build's `provider:model`
 *     (`scripted-model-module.ts`), so deepagents resolves Stigmer's harness
 *     profile on it (stigmer#3540): `named` clones share the script, the
 *     bound tools and the hooks and keep the name through `bindTools`; the
 *     module stamps `anthropic:`, `openai:` and `google:` names from the
 *     requested model and refuses an id with a colon of its own; and a REAL
 *     graph on each stamped model offers no `delete` and lists no sub-agent
 *     of deepagents' own, as `gemini-graph-profile.test.ts` pins for
 *     production's Google model.
 * 10. A hermetic build says which model it is, as production's does
 *     (stigmer#1121): a `named` clone runs the build's callbacks and keeps
 *     them through `bindTools`, and the module records the build's facts
 *     (`shared/model-facts.ts`) under the id it was asked for.
 */

import { beforeAll, describe, expect, it } from "vitest";
import {
  AIMessage,
  AIMessageChunk,
  HumanMessage,
  SystemMessage,
  ToolMessage,
  type BaseMessage,
} from "@langchain/core/messages";
import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { MemorySaver } from "@langchain/langgraph";
import { createDeepAgent, StateBackend } from "deepagents";

import { createCompactionMiddleware } from "../../../middleware/compaction.js";
import { SUMMARY_PROMPT_OPENING } from "../../../middleware/compaction-prompt.js";
import { chatModelFacts } from "../../../shared/model-facts.js";
import {
  SCRIPTED_SUMMARY,
  ScriptedModel,
  assertProviderTranscript,
  completedToolRounds,
  isSummaryRequest,
  type RoleScript,
  type ScriptedTurnInfo,
  type TurnPlayer,
} from "../__test-utils__/scripted-model.js";
import { bindScriptedModel, profileNameOf, scriptedModelClientModule } from "../__test-utils__/scripted-model-module.js";
import { registerStigmerDeepagentsProfiles } from "../deepagents-profiles.js";

const CALL = { name: "probe", args: { path: "a.txt" }, id: "call_1" };

function transcriptWithRounds(rounds: number): BaseMessage[] {
  const out: BaseMessage[] = [new SystemMessage("sys"), new HumanMessage("go")];
  for (let i = 0; i < rounds; i++) {
    out.push(new AIMessage({ content: "", tool_calls: [{ ...CALL, id: `call_${i}`, type: "tool_call" }] }));
    out.push(new ToolMessage({ content: "ok", tool_call_id: `call_${i}` }));
  }
  return out;
}

describe("ScriptedModel — refuses a transcript a provider would refuse", () => {
  const parallel = new AIMessage({
    content: "",
    tool_calls: [
      { ...CALL, id: "call_a", type: "tool_call" },
      { ...CALL, id: "call_b", type: "tool_call" },
    ],
  });

  it("accepts parallel calls answered in any order, and a user turn after the results", () => {
    expect(() =>
      assertProviderTranscript([
        new SystemMessage("sys"),
        new HumanMessage("go"),
        parallel,
        new ToolMessage({ content: "b", tool_call_id: "call_b" }),
        new ToolMessage({ content: "a", tool_call_id: "call_a" }),
        new HumanMessage("an advisory after the results"),
      ]),
    ).not.toThrow();
  });

  it("refuses a system message after the first message, naming its index", () => {
    expect(() =>
      assertProviderTranscript([...transcriptWithRounds(1), new SystemMessage("a mid-conversation warning")]),
    ).toThrow(/message 4 is a system message/);
  });

  it("refuses a message between a tool call and its result", () => {
    expect(() =>
      assertProviderTranscript([
        new HumanMessage("go"),
        parallel,
        new ToolMessage({ content: "a", tool_call_id: "call_a" }),
        new HumanMessage("too early"),
        new ToolMessage({ content: "b", tool_call_id: "call_b" }),
      ]),
    ).toThrow(/AI message at 1 proposed tool calls \[call_b\] and message 3 is a human message/);
  });

  it("refuses a tool call left unanswered at the end of the transcript", () => {
    expect(() => assertProviderTranscript([new HumanMessage("go"), parallel])).toThrow(
      /\[call_a, call_b\] and message 2 is the end of the transcript/,
    );
  });

  it("rejects the model call itself with the refusal", async () => {
    const model = new ScriptedModel(() => ({ toolCalls: [CALL], done: "finished" }));
    await expect(model.invoke([...transcriptWithRounds(1), new SystemMessage("late")])).rejects.toThrow(
      /a provider accepts one only as the first message/,
    );
  });
});

describe("ScriptedModel — the two-turn sugar", () => {
  it("proposes on round 0 and says done on every later round", async () => {
    const model = new ScriptedModel(() => ({ toolCalls: [CALL], done: "finished" }));

    const first = await model.invoke(transcriptWithRounds(0));
    expect(first.tool_calls?.map((tc) => tc.name)).toEqual(["probe"]);
    expect(first.content).toBe("");

    const second = await model.invoke(transcriptWithRounds(1));
    expect(second.tool_calls ?? []).toHaveLength(0);
    expect(second.content).toBe("finished");

    const third = await model.invoke(transcriptWithRounds(2));
    expect(third.content, "the sugar repeats its last turn").toBe("finished");
  });
});

describe("ScriptedModel — turns are indexed by the transcript, not by a counter", () => {
  const script: RoleScript = {
    turns: [{ toolCalls: [CALL] }, { toolCalls: [{ ...CALL, id: "call_b" }] }, { text: "done" }],
  };

  it("counts completed tool rounds from AI messages carrying tool_calls", () => {
    expect(completedToolRounds(transcriptWithRounds(0))).toBe(0);
    expect(completedToolRounds(transcriptWithRounds(2))).toBe(2);
    expect(completedToolRounds([new AIMessage("plain text, no tools")])).toBe(0);
  });

  it("answers the same transcript the same way regardless of what it was asked before", async () => {
    const model = new ScriptedModel(() => script);
    // A "resumed" thread asks round 1 first; a "replayed" thread asks 0 then 1.
    const resumed = await model.invoke(transcriptWithRounds(1));
    await model.invoke(transcriptWithRounds(0));
    const replayed = await model.invoke(transcriptWithRounds(1));
    expect(replayed.tool_calls).toEqual(resumed.tool_calls);
    expect(replayed.tool_calls?.[0]?.id).toBe("call_b");
  });

  it("reports the role, the round and the calls it answers to onTurn before rendering", async () => {
    const seen: ScriptedTurnInfo[] = [];
    const model = new ScriptedModel(() => script, [], { onTurn: (info) => void seen.push(info) });
    const bound = model.bindTools([{ name: "probe" }]);
    await bound.invoke(transcriptWithRounds(2));
    // The prior calls are the LAST AI message's — the results this turn
    // answers — read from the transcript, not the script.
    expect(seen).toEqual([{ boundToolNames: ["probe"], round: 2, priorToolCallIds: ["call_1"], issuedToolCallIds: [] }]);
  });

  it("reports the calls it issued on earlier turns, across the roles bindTools derives", async () => {
    const seen: ScriptedTurnInfo[] = [];
    const model = new ScriptedModel(() => script, [], { issued: new Set(), onTurn: (info) => void seen.push(info) });
    await model.bindTools([{ name: "probe" }]).invoke(transcriptWithRounds(0));
    await model.bindTools([{ name: "other" }]).invoke(transcriptWithRounds(1));
    // The second role never saw the first role's call on its own transcript;
    // the issued list is what lets the driver wait for a parent's running call.
    expect(seen.map((s) => s.issuedToolCallIds)).toEqual([[], ["call_1"]]);
  });

  it("reports no prior calls on a first turn or after a text-only turn", async () => {
    const seen: ScriptedTurnInfo[] = [];
    const model = new ScriptedModel(() => script, [], { onTurn: (info) => void seen.push(info) });
    await model.invoke(transcriptWithRounds(0));
    await model.invoke([...transcriptWithRounds(1), new AIMessage("a text-only turn"), new HumanMessage("more")]);
    expect(seen.map((s) => s.priorToolCallIds)).toEqual([[], []]);
  });

  it("throws a diagnosing error when the script runs out", async () => {
    const model = new ScriptedModel(() => script).bindTools([{ name: "probe" }, { name: "task" }]);
    await expect(model.invoke(transcriptWithRounds(3))).rejects.toThrow(
      /role \[probe, task\] has 3 turn\(s\) but the transcript already holds 3 completed tool round\(s\)/,
    );
  });

  it("repeats the final turn when repeatLast is set", async () => {
    const model = new ScriptedModel(() => ({ turns: [{ toolCalls: [CALL] }], repeatLast: true }));
    const late = await model.invoke(transcriptWithRounds(7));
    expect(late.tool_calls?.map((tc) => tc.name)).toEqual(["probe"]);
  });

  it("drives two whole graph runs from one instance to the same result", async () => {
    let executions = 0;
    const probe = tool(
      async () => {
        executions += 1;
        return "ok";
      },
      { name: "probe", description: "probe", schema: z.object({ path: z.string() }) },
    );
    const model = new ScriptedModel(() => ({ toolCalls: [CALL], done: "all done" }));
    const runOnce = async (threadId: string): Promise<string> => {
      const agent = await createDeepAgent({
        model,
        checkpointer: new MemorySaver() as never,
        backend: new StateBackend(),
        tools: [probe],
      } as unknown as Parameters<typeof createDeepAgent>[0]);
      const result = (await agent.invoke(
        { messages: [new HumanMessage("go")] },
        { configurable: { thread_id: threadId }, recursionLimit: 50 },
      )) as { messages: BaseMessage[] };
      const last = result.messages[result.messages.length - 1];
      return typeof last.content === "string" ? last.content : JSON.stringify(last.content);
    };

    expect(await runOnce("thread-a")).toBe("all done");
    expect(await runOnce("thread-b")).toBe("all done");
    expect(executions, "one tool execution per run").toBe(2);
  });
});

describe("ScriptedModel — streaming is the production event path", () => {
  const turn = {
    reasoning: "Let me think.",
    text: "Reading the file.",
    toolCalls: [CALL],
    usage: { inputTokens: 1_000, outputTokens: 40 },
  };

  it("emits opener + delta for reasoning, a text delta, a tool call's block then its JSON-string arguments, and usage on finish", async () => {
    const model = new ScriptedModel(() => ({ turns: [turn] }));
    const events: Array<Record<string, unknown>> = [];
    for await (const ev of model.streamEvents(transcriptWithRounds(0))) {
      events.push(ev as unknown as Record<string, unknown>);
    }
    const kinds = events.map((e) => e.event);
    expect(kinds[0]).toBe("message-start");
    expect(kinds.at(-1)).toBe("message-finish");

    const deltas = events.filter((e) => e.event === "content-block-delta").map((e) => e.delta as Record<string, unknown>);
    // Since @langchain/core 1.3 the bridge every `_streamResponseChunks` model
    // goes through opens a call's block with its id and name, and streams its
    // arguments as `tool-call-delta` (langchainjs#11986).
    expect(deltas.map((d) => d.type)).toEqual(["reasoning-delta", "text-delta", "tool-call-delta"]);
    expect(deltas[0].reasoning).toBe("Let me think.");
    expect(deltas[1].text).toBe("Reading the file.");
    const opened = events
      .filter((e) => e.event === "content-block-start")
      .map((e) => e.content as Record<string, unknown>)
      .find((block) => block.type === "tool_call_chunk");
    expect(opened?.id).toBe("call_1");
    expect(opened?.name).toBe("probe");
    expect(deltas[2].args, "args ride the stream as a JSON string, as every provider sends them").toBe(
      JSON.stringify(CALL.args),
    );

    const start = events[0] as { usage?: unknown };
    expect(start.usage, "usage never rides message-start").toBeUndefined();
    const finish = events.at(-1) as { usage?: { input_tokens: number; output_tokens: number; total_tokens: number } };
    expect(finish.usage).toEqual({ input_tokens: 1_000, output_tokens: 40, total_tokens: 1_040 });
  });

  it("aggregates the streamed chunks to the message invoke returns", async () => {
    const model = new ScriptedModel(() => ({ turns: [turn] }));
    const invoked = await model.invoke(transcriptWithRounds(0));
    let streamed: AIMessageChunk | undefined;
    for await (const chunk of await model.stream(transcriptWithRounds(0))) {
      streamed = streamed ? streamed.concat(chunk) : chunk;
    }
    expect(streamed).toBeDefined();
    expect(streamed!.tool_calls?.map((tc) => ({ id: tc.id, name: tc.name, args: tc.args }))).toEqual(
      invoked.tool_calls?.map((tc) => ({ id: tc.id, name: tc.name, args: tc.args })),
    );
    expect(streamed!.text).toBe(invoked.text);
    // Core's chunk merge adds empty `*_token_details` maps; the three counts the runner reads must agree.
    expect(streamed!.usage_metadata).toMatchObject(invoked.usage_metadata!);
  });

  it("keeps a plain-text turn as string content, the shape every provider gives", async () => {
    const model = new ScriptedModel(() => ({ turns: [{ text: "hello" }] }));
    const invoked = await model.invoke(transcriptWithRounds(0));
    expect(invoked.content).toBe("hello");
    let streamed: AIMessageChunk | undefined;
    for await (const chunk of await model.stream(transcriptWithRounds(0))) {
      streamed = streamed ? streamed.concat(chunk) : chunk;
    }
    expect(streamed!.content).toBe("hello");
  });

  it("puts the cache buckets under input_token_details on message-finish, the Anthropic adapter's shape", async () => {
    const model = new ScriptedModel(() => ({
      turns: [{ text: "cached", usage: { inputTokens: 30, outputTokens: 4, cacheReadTokens: 20, cacheWriteTokens: 5 } }],
    }));
    let finish: { usage?: Record<string, unknown> } | undefined;
    for await (const ev of model.streamEvents(transcriptWithRounds(0))) {
      if ((ev as { event: string }).event === "message-finish") finish = ev as typeof finish;
    }
    expect(finish?.usage).toEqual({
      input_tokens: 30,
      output_tokens: 4,
      total_tokens: 34,
      input_token_details: { cache_read: 20, cache_creation: 5 },
    });
  });
});

describe("ScriptedModel — a TurnPlayer script reads the transcript itself", () => {
  it("is asked with the whole transcript and its turn is played whatever the round", async () => {
    const asked: number[] = [];
    const player: TurnPlayer = (transcript) => {
      asked.push(transcript.length);
      return { text: `saw ${transcript.length} messages` };
    };
    const model = new ScriptedModel(() => player);
    expect((await model.invoke(transcriptWithRounds(0))).content).toBe("saw 2 messages");
    expect((await model.invoke(transcriptWithRounds(3))).content).toBe("saw 8 messages");
    expect(asked).toEqual([2, 8]);
  });
});

describe("ScriptedModel — a turn's ending takes the call", () => {
  const boom = new Error("Engine rejected the request: invalid API key");

  it("fail: streams the turn's chunks, never finishes the message, then throws the error", async () => {
    const model = new ScriptedModel(() => ({ turns: [{ text: "Checking.", ends: { kind: "fail", error: boom } }] }));
    const seen: string[] = [];
    await expect(
      (async () => {
        for await (const ev of model.streamEvents(transcriptWithRounds(0))) seen.push((ev as { event: string }).event);
      })(),
    ).rejects.toBe(boom);
    expect(seen).toContain("content-block-delta");
    expect(seen, "an ending turn never reaches message-finish").not.toContain("message-finish");
    await expect(model.invoke(transcriptWithRounds(0)), "invoke ends the same way").rejects.toBe(boom);
  });

  it("hang: refuses a call that carries no abort signal, diagnosing", async () => {
    const model = new ScriptedModel(() => ({ turns: [{ ends: { kind: "hang" } }] }));
    await expect(model.invoke(transcriptWithRounds(0))).rejects.toThrow(/parks on the call's abort signal and this call carried none/);
  });

  it("hang: parks after its chunks, reports the park, and throws the abort when the signal fires", async () => {
    let parked = false;
    const model = new ScriptedModel(() => ({ turns: [{ text: "Working…", ends: { kind: "hang" } }] }), [], { onPark: () => (parked = true) });
    const controller = new AbortController();
    const seen: string[] = [];
    const consumed = (async () => {
      for await (const ev of model.streamEvents(transcriptWithRounds(0), { signal: controller.signal })) {
        seen.push((ev as { event: string }).event);
      }
    })();
    await waitUntil(() => parked);
    expect(seen, "the text reached the consumer before the park").toContain("content-block-delta");
    controller.abort("stopped by the runtime");
    await expect(consumed).rejects.toThrow(/stopped by the runtime/);
  });

  it("hang on a REAL graph: the run's abort signal unparks the model, the stream rejects, and no rejection is orphaned", async () => {
    let parked = false;
    const model = new ScriptedModel(() => ({ turns: [{ text: "Working…", ends: { kind: "hang" } }] }), [], { onPark: () => (parked = true) });
    const agent = await createDeepAgent({
      model,
      checkpointer: new MemorySaver() as never,
      backend: new StateBackend(),
    } as unknown as Parameters<typeof createDeepAgent>[0]);
    const controller = new AbortController();
    const orphans: unknown[] = [];
    const onOrphan = (reason: unknown): void => void orphans.push(reason);
    process.on("unhandledRejection", onOrphan);
    try {
      const run = await agent.streamEvents(
        { messages: [new HumanMessage("go")] },
        { configurable: { thread_id: "hang-probe" }, version: "v3", signal: controller.signal },
      );
      const consumed = (async () => {
        let events = 0;
        for await (const _event of run) events += 1;
        return events;
      })();
      await waitUntil(() => parked);
      controller.abort("stopped by the runtime");
      await expect(consumed, "the aborted run rejects out of the pull").rejects.toThrow();
      // Give any orphan the macrotask turns it needs to surface as unhandled.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(orphans, "an engine that honours its signal leaves no orphaned rejection behind").toEqual([]);
    } finally {
      process.off("unhandledRejection", onOrphan);
    }
  });
});

describe("ScriptedModel — a context window reaches the summarization middleware", () => {
  /** Each probe result's size in characters; about 2,000 tokens to the middleware's approximate counter. */
  const RESULT_CHARS = 8_000;
  const WINDOW = 30_000;

  /** Run probes until the transcript shows a summary (or 40 rounds pass), then say which. */
  async function runUntilCompacted(contextWindow: number | undefined): Promise<{ readonly said: string; readonly summaries: number; readonly rounds: number }> {
    let summaries = 0;
    const backend = new StateBackend();
    let rounds = 0;
    const probe = tool(async () => "x".repeat(RESULT_CHARS), {
      name: "probe",
      description: "probe",
      schema: z.object({ path: z.string() }),
    });
    const player: TurnPlayer = (transcript) => {
      if (transcript.some((m) => HumanMessage.isInstance(m) && m.text.includes(SCRIPTED_SUMMARY))) return { text: "compacted" };
      if (rounds >= 40) return { text: "never compacted" };
      rounds += 1;
      return { toolCalls: [{ ...CALL, id: `probe-${rounds}` }] };
    };
    const model = new ScriptedModel(() => player, [], { contextWindow, onSummary: () => (summaries += 1) });
    // The runner's summarizer replaces deepagents' by name, as in every stack the runner builds.
    const agent = await createDeepAgent({
      model,
      checkpointer: new MemorySaver() as never,
      backend,
      tools: [probe],
      middleware: [createCompactionMiddleware({ backend })],
    } as unknown as Parameters<typeof createDeepAgent>[0]);
    const result = (await agent.invoke(
      { messages: [new HumanMessage("go")] },
      { configurable: { thread_id: `compaction-${contextWindow ?? "none"}` }, recursionLimit: 200 },
    )) as { messages: BaseMessage[] };
    return { said: result.messages.at(-1)?.text ?? "", summaries, rounds };
  }

  it("profiles the window the options name, and the base model's empty profile without one", () => {
    expect(new ScriptedModel(() => player0, [], { contextWindow: WINDOW }).profile).toEqual({ maxInputTokens: WINDOW });
    expect(new ScriptedModel(() => player0, [], { contextWindow: WINDOW }).bindTools([]).profile, "a bound clone keeps it").toEqual({ maxInputTokens: WINDOW });
    expect(new ScriptedModel(() => player0).profile).toEqual({});
  });

  it("answers a summary call out of band and counts it; the script is never asked", async () => {
    let summaries = 0;
    let asked = 0;
    const model = new ScriptedModel(() => () => ((asked += 1), { text: "scripted" }), [], { onSummary: () => (summaries += 1) });
    const reply = await model.invoke([new HumanMessage(`${SUMMARY_PROMPT_OPENING}\n\nThe conversation below is between a user and an agent.`)]);
    expect(reply.text).toBe(SCRIPTED_SUMMARY);
    expect({ summaries, asked }).toEqual({ summaries: 1, asked: 0 });
    expect(isSummaryRequest([new SystemMessage("sys"), new HumanMessage(SUMMARY_PROMPT_OPENING)]), "only a lone human message is a summary call").toBe(false);
  });

  it("on a REAL graph under the runner's middleware, tool results past 0.85 of the window compact the conversation once, and the next turn reads the summary", async () => {
    const compacted = await runUntilCompacted(WINDOW);
    expect(compacted.said, "the script saw the summary in the transcript").toBe("compacted");
    expect(compacted.summaries, "the middleware asked for one summary").toBe(1);
    expect(compacted.rounds * RESULT_CHARS / 4, "it took tool output past 0.85 of the window").toBeGreaterThan(WINDOW * 0.85 * 0.5);
  });

  it("the same graph with no window never compacts: the fallback trigger is far away", async () => {
    const plain = await runUntilCompacted(undefined);
    expect(plain).toEqual({ said: "never compacted", summaries: 0, rounds: 40 });
  });
});

/** A player that is never asked; for the profile checks. */
const player0: TurnPlayer = () => ({ text: "unused" });

/** Poll a predicate on the microtask/macrotask boundary — never a fixed sleep. */
async function waitUntil(ready: () => boolean, budgetMs = 5_000): Promise<void> {
  const deadline = Date.now() + budgetMs;
  while (!ready()) {
    if (Date.now() > deadline) throw new Error("waitUntil: the condition did not become true in time");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("ScriptedModel — a hermetic build states its provider:model name", () => {
  const CALL_TOOL = tool(async () => "ok", { name: "probe", description: "probe", schema: z.object({}) });

  beforeAll(() => {
    registerStigmerDeepagentsProfiles();
  });

  it("names a clone that shares the script, the bound tools and the hooks, and keeps the name through bindTools", async () => {
    const turns: ScriptedTurnInfo[] = [];
    const base = new ScriptedModel(() => ({ turns: [{ text: "hi" }] }), [], { onTurn: (info) => void turns.push(info) });
    const named = base.named("anthropic:claude-haiku-4.5");

    expect(base.modelName).toBeUndefined();
    expect(named.modelName).toBe("anthropic:claude-haiku-4.5");
    const bound = named.bindTools([CALL_TOOL]);
    expect(bound.modelName, "bindTools keeps the name").toBe("anthropic:claude-haiku-4.5");
    expect(base.boundTools, "the original sees the clone's bind").toEqual([CALL_TOOL]);
    await bound.invoke([new HumanMessage("go")]);
    expect(turns, "the clone runs the original's hooks").toHaveLength(1);
  });

  it("stamps each build's provider and id, and refuses an id with a colon of its own", async () => {
    bindScriptedModel(new ScriptedModel(() => ({ turns: [{ text: "hi" }] })));
    const { buildChatModel } = scriptedModelClientModule();
    const names = await Promise.all(
      ["claude-haiku-4.5", "gpt-5-mini", "gemini-3-flash", "google:gemini-3-flash"].map(async (modelName) =>
        ((await buildChatModel({ modelName })).model as ScriptedModel).modelName,
      ),
    );
    expect(names).toEqual(["anthropic:claude-haiku-4.5", "openai:gpt-5-mini", "google:gemini-3-flash", "google:gemini-3-flash"]);
    expect(() => profileNameOf("openai", "ft:gpt-5-mini:acme")).toThrow(/holds a colon/);
  });

  it("runs a build's callbacks through bindTools, and never the original's callers'", async () => {
    const runs: string[] = [];
    const recorder = BaseCallbackHandler.fromMethods({ handleChatModelStart: (_llm, _messages, runId) => void runs.push(runId) });
    const base = new ScriptedModel(() => ({ turns: [{ text: "hi" }] }));

    await base.named("anthropic:claude-haiku-4.5", [recorder]).bindTools([CALL_TOOL]).invoke([new HumanMessage("go")]);
    expect(runs).toHaveLength(1);
    await base.invoke([new HumanMessage("go")]);
    expect(runs, "the original carries none").toHaveLength(1);
  });

  it("records each build's facts, by the id it was asked for", async () => {
    bindScriptedModel(new ScriptedModel(() => ({ turns: [{ text: "hi" }] })));
    const { buildChatModel } = scriptedModelClientModule();
    const factsOf = async (modelName: string) => chatModelFacts((await buildChatModel({ modelName })).model);
    expect(await factsOf("claude-haiku-4.5")).toEqual({ provider: "anthropic", providerName: "anthropic", requestModel: "claude-haiku-4.5", responseModel: "claude-haiku-4.5" });
    expect(await factsOf("google:gemini-3-flash")).toEqual({ provider: "google", providerName: "gcp.gemini", requestModel: "google:gemini-3-flash", responseModel: "gemini-3-flash" });
  });

  for (const modelName of ["claude-haiku-4.5", "gpt-5-mini", "gemini-3-flash"]) {
    it(`builds a real graph on the stamped ${modelName} with Stigmer's profile: no delete, no general-purpose of deepagents' own`, async () => {
      let offered: readonly string[] = [];
      const scripted = new ScriptedModel((names) => {
        offered = names;
        return { turns: [{ text: "hi" }] };
      });
      bindScriptedModel(scripted);
      const { model } = await scriptedModelClientModule().buildChatModel({ modelName });

      await createDeepAgent({ model, backend: new StateBackend() } as unknown as Parameters<typeof createDeepAgent>[0]).invoke({
        messages: [new HumanMessage("go")],
      });

      expect(offered).toContain("write_file");
      expect(offered).not.toContain("delete");
      const task = scripted.boundTools.find((t) => (t as { name?: unknown }).name === "task") as { description?: unknown } | undefined;
      // deepagents lists each sub-agent on a line of its own, `- <name>: <description>` (`describeSubagentForTool`).
      const listed = [...String(task?.description).matchAll(/^\s*- ([\w-]+): /gm)].map((m) => m[1]);
      expect(listed, "the sub-agents the task tool offers").toEqual([]);
    });
  }
});
