/**
 * Hermetic: a turn whose model stops with nothing to show for it, through the
 * whole `ExecuteDeepAgent` activity (stigmer/stigmer#4047).
 *
 * The graph ends a turn on any model reply that calls no tool, whatever it
 * holds. So a last reply of thinking alone, or a file write cut at the
 * output limit, once left a run that said "Completed" with no reply, no file
 * and no word why.
 *
 * On the scripted model, the turn a person had (a tool round, then thinking
 * alone):
 *  - the model is asked once to go on, its answer is the reply, and the run
 *    counts both calls;
 *  - a model that stops the same way again completes with a note that says so,
 *    also when the runner is lost before that ending is written;
 *  - a sub-agent is asked too, so its parent reads its report and not what it
 *    said beside an earlier tool call;
 *  - a turn that asks for structured output is neither asked nor noted.
 *
 * On the real provider clients, against replies written byte by byte, what a
 * person is told of each ending and after how many model calls, then the
 * session's next message, whose request leaves out the reply that held
 * nothing (Anthropic refuses an assistant message with no content):
 *  - Anthropic: thinking alone; a `write_file` call cut at `max_tokens`, with
 *    nothing beside it and after a line of text;
 *  - Gemini: thoughts and `STOP`; thoughts and no finish reason at all;
 *    thoughts and `MALFORMED_FUNCTION_CALL`, which LangChain's Google client
 *    reports as an ordinary stop; thoughts cut at `MAX_TOKENS`;
 *  - OpenAI: nothing at all; a `write_file` call cut at `length`.
 */

import type { ServerResponse } from "node:http";
import { mkdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { create } from "@bufbuild/protobuf";
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";

const scripted = vi.hoisted(() => ({ on: true }));
vi.mock("../../../../shared/model-client.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../../shared/model-client.js")>();
  const fake = (await import("../../__test-utils__/scripted-model-module.js")).scriptedModelClientModule();
  return { ...real, buildChatModel: (...args: Parameters<typeof real.buildChatModel>) => (scripted.on ? fake.buildChatModel : real.buildChatModel)(...args) };
});
vi.mock("../../../../client/stigmer-client.js", async () =>
  (await import("../../../../__test-utils__/hermetic-activity.js")).hermeticStigmerClientModule(),
);

import { anthropicText, openAiText, writeAnthropicSse, writeGeminiSse, writeOpenAiSse, writeSseFrame } from "@stigmer/test-support/llm-wire";

import { ScriptedClock, bindHermeticClient, createHermeticEnvironment, type ExecutionRecord, type HermeticEnvironment } from "../../../../__test-utils__/hermetic-activity.js";
import { FakeUpstream } from "../../../../__test-utils__/fake-upstream.js";
import { stubRegistryFetch } from "../../../../__test-utils__/model-registry-fixture.js";
import {
  beginDeepAgentScenario,
  beginLiveDeepAgentScenario,
  deepAgentExecutionRecord,
  runDeepAgentTurn,
  sessionWorkspaceDir,
  type ActivityFactory,
  type DeepAgentRecordOptions,
} from "../../__test-utils__/hermetic-deep-agent.js";
import type { ScriptedTurn } from "../../__test-utils__/scripted-model.js";
import { AgentProxy } from "../../../../agent-proxy/server.js";
import { MessageType } from "../../../../gen/turn/ai/stigmer/runner/turn/v1/enum_pb.js";
import { TERMINAL_COPY } from "../../../../harness/terminal-table.js";
import { ADVISORY_LEAD_IN } from "../../../../middleware/advisory-message.js";
import { CUT_REPLY_NOTE, EMPTY_REPLY_NOTE } from "../../../../shared/reply-ending.js";

const TASK = "Report the variances.";
const THOUGHT = "Calculating account budget variances.";
const REPLY = "Travel is over budget by 12%.";

/** The note a turn behind the platform's proxy opens with here (no credential scoped to the run); it says nothing about the ending. */
const OPENING_NOTE = "The platform's own tools";

/** What the run says of its ending: the reply, and whatever tells a person it was not an ordinary one. */
function ending(record: ExecutionRecord) {
  const status = record.lastFullStatus!;
  const rows = record.rowsOf(status).messages;
  return {
    phase: record.persistedPhases.at(-1),
    reply: rows.filter((m) => m.type === MessageType.MESSAGE_AI).map((m) => m.content).join(""),
    told: [status.error, status.stopCause, ...rows.filter((m) => m.type === MessageType.MESSAGE_SYSTEM && !m.content.startsWith(OPENING_NOTE)).map((m) => m.content)].filter((text) => text !== ""),
  };
}

const completed = (reply: string, ...told: string[]) => ({ phase: RunPhase.RUN_COMPLETED, reply, told });

describe("ExecuteDeepAgent hermetic — a turn whose model ends without an answer", () => {
  let env: HermeticEnvironment;

  beforeAll(() => {
    env = createHermeticEnvironment();
  });
  afterAll(() => env.dispose());

  describe("the person's run: a tool round, then thinking alone", () => {
    const clock = new ScriptedClock();
    let registry: ReturnType<typeof stubRegistryFetch>;
    beforeAll(() => {
      scripted.on = true;
      registry = stubRegistryFetch();
      clock.install();
    });
    afterAll(() => {
      clock.uninstall();
      registry.restore();
    });

    const USAGE = { inputTokens: 1_000, outputTokens: 10 };

    /** Lists the folder, then plays `last` in turn; the scenario, its record, and each request's messages. */
    async function run(last: readonly ScriptedTurn[], options: Partial<DeepAgentRecordOptions> = {}) {
      clock.reset();
      const record = deepAgentExecutionRecord({ message: TASK, ...options });
      const requests: (readonly BaseMessage[])[] = [];
      let next = 0;
      const scenario = beginDeepAgentScenario({
        env,
        clock,
        record,
        checkpointer: "sqlite",
        script: () => (transcript) => {
          requests.push([...transcript]);
          if (!transcript.some((m) => ToolMessage.isInstance(m))) return { toolCalls: [{ id: "call-ls", name: "ls", args: { path: "/" } }], usage: USAGE };
          return { usage: USAGE, ...last[Math.min(next++, last.length - 1)]! };
        },
      });
      mkdirSync(sessionWorkspaceDir(env), { recursive: true });
      await runDeepAgentTurn(scenario);
      return { scenario, record, requests };
    }

    it("control: a reply ends the turn, and the model is not asked again", async () => {
      const { record, requests } = await run([{ reasoning: THOUGHT, text: REPLY }]);
      expect(ending(record)).toEqual(completed(REPLY));
      expect(requests).toHaveLength(2);
    });

    it("the model is asked once to go on, its answer is the reply, and both calls are counted", async () => {
      const { record, requests } = await run([{ reasoning: THOUGHT }, { text: REPLY }]);
      expect(ending(record)).toEqual(completed(REPLY));
      expect(requests, "one more request after the reply of thinking alone").toHaveLength(3);
      const [asked] = requests.slice(-1);
      expect(asked!.slice(0, -1).map((m) => m.getType()), "the same conversation, without the reply that held nothing").toEqual(requests[1]!.map((m) => m.getType()));
      expect(HumanMessage.isInstance(asked!.at(-1)) && asked!.at(-1)!.text.startsWith(ADVISORY_LEAD_IN), "and an advisory after it").toBe(true);
      expect(record.lastFullStatus!.streamingUsage).toMatchObject({ inputTokens: 3_000n, outputTokens: 30n });
    });

    it("a model that ends on thinking alone again completes with a note, and is asked no more", async () => {
      const { record, requests } = await run([{ reasoning: THOUGHT }]);
      expect(ending(record)).toEqual(completed("", EMPTY_REPLY_NOTE));
      expect(requests).toHaveLength(3);
    });

    it("on a runner lost before that ending was written, the next one tells the person and asks the model nothing", async () => {
      const { scenario, record, requests } = await run([{ reasoning: THOUGHT }]);
      // The ending never landed: the server still holds the run working.
      Object.assign(record.status!, { phase: RunPhase.RUN_IN_PROGRESS, completedAt: "" });
      await runDeepAgentTurn(scenario);
      expect(ending(record)).toEqual(completed("", TERMINAL_COPY.continuation.lostRunnerNote, EMPTY_REPLY_NOTE));
      expect(requests).toHaveLength(3);
    });

    it("a turn that asks for structured output is neither asked again nor noted", async () => {
      const { record, requests } = await run([{ reasoning: THOUGHT }], { structuredOutputSchema: { type: "object", properties: { total: { type: "number" } } } });
      expect(ending(record)).toEqual(completed(""));
      expect(requests).toHaveLength(2);
    });

    it("a sub-agent is asked too, and its parent reads the answer, not what came before a tool call", async () => {
      clock.reset();
      const INSTRUCTIONS = "You are the hermetic budget analyst. Report the result.";
      const DELEGATION = "call-delegate";
      const analyst = create(AgentSchema, {
        metadata: { id: "agt_analyst", name: "analyst", slug: "analyst" },
        spec: { description: "Works out the variances.", instructions: INSTRUCTIONS },
        status: { versionHash: "f".repeat(64) },
      });
      const record = deepAgentExecutionRecord({ message: TASK, subagents: [analyst], autoApproveAll: true });
      const replies: ScriptedTurn[] = [
        { text: "Let me list the accounts.", toolCalls: [{ id: "call-analyst-ls", name: "ls", args: { path: "/" } }] },
        { reasoning: THOUGHT },
        { text: REPLY },
      ];
      let report = "";
      const scenario = beginDeepAgentScenario({
        env,
        clock,
        record,
        clientOverrides: { getAgentByReference: vi.fn(async () => analyst) },
        script: (_tools, { systemPrompt }) => (transcript): ScriptedTurn => {
          if (systemPrompt.includes(INSTRUCTIONS)) return replies.shift()!;
          const answered = transcript.find((m) => ToolMessage.isInstance(m) && m.tool_call_id === DELEGATION);
          if (answered === undefined) return { toolCalls: [{ id: DELEGATION, name: "task", args: { description: TASK, subagent_type: "analyst" } }] };
          report = answered.text;
          return { text: "The analyst reported." };
        },
      });

      mkdirSync(sessionWorkspaceDir(env), { recursive: true });

      await runDeepAgentTurn(scenario);

      expect(ending(record)).toEqual(completed("The analyst reported."));
      expect(replies, "all of its replies were asked for").toHaveLength(0);
      expect(report).toBe(REPLY);
    });
  });

  describe("on the providers' own wires", () => {
    const upstream = new FakeUpstream();
    let registry: ReturnType<typeof stubRegistryFetch>;
    beforeAll(async () => {
      scripted.on = false;
      await upstream.start();
      registry = stubRegistryFetch({ live: true });
    });
    afterAll(async () => {
      registry.restore();
      await upstream.stop();
    });

    /** The adapter in an agent host behind the real local proxy (as `gemini-turn.test.ts`). */
    const behind = (proxy: AgentProxy): ActivityFactory => async (config) => {
      const { createDeepAgentAdapter } = await import("../../adapter.js");
      const { createHarnessActivities } = await import("../../../../harness/registry.js");
      const { loopbackHostedRow } = await import("../../../../__test-utils__/loopback-host.js");
      const row = loopbackHostedRow({ harness: "stigmer", adapter: createDeepAgentAdapter() }, { proxy });
      await row.adapter.boot(config);
      return (await createHarnessActivities([row], config)).ExecuteDeepAgent!;
    };

    type Reply = (res: ServerResponse) => void;
    const HALF_A_WRITE = '{"file_path":"/report.md","content":"# Variances\\nTravel is over by';
    const open = (res: ServerResponse) => res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });

    /** An Anthropic reply of these content blocks, each its opening and its deltas, that stops by `stopReason`. */
    const anthropic = (stopReason: string, ...blocks: readonly (readonly [object, ...object[]])[]): Reply => (res) => {
      open(res);
      const event = (type: string, data: object = {}) => writeSseFrame(res, { type, ...data }, type);
      event("message_start", { message: { ...anthropicText(""), content: [], stop_reason: null } });
      blocks.forEach(([content_block, ...deltas], index) => {
        event("content_block_start", { index, content_block });
        for (const delta of deltas) event("content_block_delta", { index, delta });
        event("content_block_stop", { index });
      });
      event("message_delta", { delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 64_000 } });
      event("message_stop");
      res.end();
    };
    const THINKING = [{ type: "thinking", thinking: "" }, { type: "thinking_delta", thinking: THOUGHT }, { type: "signature_delta", signature: "signed" }] as const;
    const WRITING = [{ type: "text", text: "" }, { type: "text_delta", text: "Writing it." }] as const;
    const CUT_WRITE = [{ type: "tool_use", id: "toolu_1", name: "write_file", input: {} }, { type: "input_json_delta", partial_json: HALF_A_WRITE }] as const;

    /** A Gemini reply that thinks, then ends with `finishReason`, or with none. */
    const gemini = (finishReason?: string): Reply => (res) => {
      open(res);
      const frame = (candidate: object) =>
        writeSseFrame(res, { candidates: [{ index: 0, ...candidate }], usageMetadata: { promptTokenCount: 1_000, candidatesTokenCount: 50, totalTokenCount: 1_050 }, modelVersion: "gemini-mock", responseId: anthropicText("").id });
      frame({ content: { role: "model", parts: [{ text: THOUGHT, thought: true }] } });
      if (finishReason !== undefined) frame({ finishReason });
      res.end();
    };

    /** An OpenAI reply of one delta that finishes by `finishReason`. */
    const openAi = (finishReason: string, delta: object = {}): Reply => (res) => {
      open(res);
      const body = openAiText("");
      const frame = (choices: object[], more: object = {}) => writeSseFrame(res, { id: body.id, object: "chat.completion.chunk", created: body.created, model: body.model, choices, ...more });
      frame([{ index: 0, delta: { role: "assistant", content: "", ...delta }, finish_reason: null }]);
      frame([{ index: 0, delta: {}, finish_reason: finishReason }]);
      frame([], { usage: body.usage });
      writeSseFrame(res, "[DONE]");
      res.end();
    };
    const OPENAI_CUT_WRITE = { tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "write_file", arguments: HALF_A_WRITE } }] };

    const CLAUDE = { modelName: "claude-haiku-4.5", answer: (res: ServerResponse) => writeAnthropicSse(res, anthropicText(REPLY)) };
    const GEMINI = { modelName: "google:gemini-3-flash", answer: (res: ServerResponse) => writeGeminiSse(res, anthropicText(REPLY)) };
    const GPT = { modelName: "openai:gpt-4.1", answer: (res: ServerResponse) => writeOpenAiSse(res, openAiText(REPLY)) };

    /** The model's own earlier replies in a request, on any of the three wires. */
    const earlierReplies = (body: string): object[] => {
      const { messages, contents } = JSON.parse(body) as Partial<Record<"messages" | "contents", { role: string }[]>>;
      return (messages ?? contents)!.filter(({ role }) => role === "assistant" || role === "model");
    };

    it.each<{ on: { modelName: string; answer: Reply }; ends: string; reply: Reply; calls: number; said?: string; note: string }>([
      { on: CLAUDE, ends: "thinking alone", reply: anthropic("end_turn", THINKING), calls: 2, note: EMPTY_REPLY_NOTE },
      { on: CLAUDE, ends: "a write_file call cut at max_tokens", reply: anthropic("max_tokens", THINKING, CUT_WRITE), calls: 1, note: CUT_REPLY_NOTE },
      { on: CLAUDE, ends: "a line of text and a write_file call cut at max_tokens", reply: anthropic("max_tokens", WRITING, CUT_WRITE), calls: 1, said: "Writing it.", note: CUT_REPLY_NOTE },
      { on: GEMINI, ends: "thoughts, then STOP", reply: gemini("STOP"), calls: 2, note: EMPTY_REPLY_NOTE },
      { on: GEMINI, ends: "thoughts, then no finish reason", reply: gemini(), calls: 2, note: EMPTY_REPLY_NOTE },
      { on: GEMINI, ends: "thoughts, then MALFORMED_FUNCTION_CALL", reply: gemini("MALFORMED_FUNCTION_CALL"), calls: 2, note: EMPTY_REPLY_NOTE },
      { on: GEMINI, ends: "thoughts, then MAX_TOKENS", reply: gemini("MAX_TOKENS"), calls: 1, note: CUT_REPLY_NOTE },
      { on: GPT, ends: "nothing at all", reply: openAi("stop"), calls: 2, note: EMPTY_REPLY_NOTE },
      { on: GPT, ends: "a write_file call cut at length", reply: openAi("length", OPENAI_CUT_WRITE), calls: 1, note: CUT_REPLY_NOTE },
    ])("$on.modelName, $ends: the person is told after $calls call(s), and the next message is answered", async ({ on, reply, calls, said = "", note }) => {
      upstream.received.length = 0;
      upstream.handler = (_req, res) => reply(res);
      const first = deepAgentExecutionRecord({ message: TASK, modelName: on.modelName });
      const scenario = beginLiveDeepAgentScenario({ env, record: first, config: { checkpointerType: "sqlite", proxyEndpoint: upstream.url, stigmerTokenRef: { current: "hermetic-runner-token" } } });
      const proxy = await AgentProxy.start(scenario.config);
      const activityFactory = behind(proxy);
      try {
        await runDeepAgentTurn(scenario, { activityFactory });
        expect(ending(first)).toEqual(completed(said, note));
        expect(upstream.received).toHaveLength(calls);

        upstream.handler = (_req, res) => on.answer(res);
        const executionId = "run_hermetic_0002";
        const second = deepAgentExecutionRecord({ message: "And now?", modelName: on.modelName, executionId });
        bindHermeticClient(second.client());
        await runDeepAgentTurn({ ...scenario, record: second }, { executionId, activityFactory });
        expect(ending(second)).toEqual(completed(REPLY));
        expect(upstream.received).toHaveLength(calls + 1);
        expect(earlierReplies(upstream.last.body), "a reply that said something is sent back, one that held nothing is not").toHaveLength(said === "" ? 0 : 1);
      } finally {
        await proxy.close();
      }
    });
  });
});
