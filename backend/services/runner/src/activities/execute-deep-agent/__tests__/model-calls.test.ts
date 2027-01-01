/**
 * The turn's record of its model calls (`model-calls.ts`), on each provider's
 * REAL client as `buildChatModel` builds it, with a tool bound to it by a real
 * agent graph and its replies streamed as the turn streams them
 * (`streamEvents`, v3). A local server answers in the provider's own wire.
 *
 * What only the real clients can show is that the recorder is still on the
 * model the graph calls. Binding a tool wraps the Anthropic and Google models,
 * but builds a second OpenAI model from the first one's constructor fields,
 * so a recorder set on the built model instead would lose every call of an
 * OpenAI graph and price a sub-agent on one at its parent's rate
 * (stigmer#1121).
 *
 * The record names the registry id a model was built for, never the id the
 * provider was sent; each run once, whichever of the turn's models started
 * it; and a run it never saw as unknown.
 *
 * It also reports what a reply cut off mid-stream had used, in the counts each
 * provider's client really streams before the end: Anthropic's and Google's
 * do, and OpenAI's wire states usage only after the finish, so there is
 * nothing to report for it (stigmer#3524).
 */

import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { HumanMessage } from "@langchain/core/messages";
import { createAgent, tool } from "langchain";
import { z } from "zod";
import { anthropicText, geminiResponseOf, openAiText, writeAnthropicSse, writeAnthropicSseEvents, writeGeminiSse, writeOpenAiSse, writeSseFrame } from "@stigmer/test-support/llm-wire";

import { buildChatModel } from "../../../shared/model-client.js";
import { _resetRegistryCache } from "../../../shared/model-registry.js";
import { stubRegistryFetch } from "../../../__test-utils__/model-registry-fixture.js";
import { ModelCalls, type CutOffCall } from "../model-calls.js";
import { usageOf } from "../translator.js";
import type { V3ProtocolEvent } from "../v3-event-recorder.js";
import { makeModelCalls } from "../__test-utils__/v3-event-fixtures.js";

const REGISTRY = {
  models: [
    { id: "claude-haiku-4.5", apiModelId: "claude-haiku-4-5-20251001", provider: "anthropic", harness: "stigmer" },
    { id: "gpt-4.1", apiModelId: "gpt-4.1-2025-04-14", provider: "openai", harness: "stigmer" },
    { id: "gemini-3-flash", apiModelId: "gemini-3-flash-preview", provider: "google", harness: "stigmer" },
  ],
};

const lookup = tool(async () => "forty-two", {
  name: "lookup",
  description: "Look a value up.",
  schema: z.object({ key: z.string() }),
});

describe("ModelCalls", () => {
  let registry: ReturnType<typeof stubRegistryFetch>;
  let server: Server | undefined;

  beforeAll(() => {
    _resetRegistryCache();
    registry = stubRegistryFetch({ live: true, document: REGISTRY });
  });

  afterEach(async () => {
    server?.closeAllConnections();
    await new Promise((resolve) => (server === undefined ? resolve(undefined) : server.close(resolve)));
    server = undefined;
  });

  afterAll(() => {
    registry.restore();
    _resetRegistryCache();
  });

  /** A server that gives every request the one answer; its address. */
  async function answering(answer: (res: ServerResponse) => void): Promise<string> {
    server = createServer((req, res) => {
      req.resume();
      answer(res);
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  it.each<[string, (res: ServerResponse) => void]>([
    ["claude-haiku-4.5", (res) => writeAnthropicSse(res, anthropicText("Forty-two."))],
    ["gpt-4.1", (res) => writeOpenAiSse(res, openAiText("Forty-two."))],
    ["gemini-3-flash", (res) => writeGeminiSse(res, anthropicText("Forty-two."))],
  ])("names %s for every call its graph makes with a tool bound to it", async (modelName, answer) => {
    const calls = new ModelCalls();
    const { model } = await buildChatModel({
      modelName,
      proxyEndpoint: await answering(answer),
      stigmerToken: "run-credential",
      temperature: null,
      streaming: true,
      callbacks: [calls.recorderFor(modelName)],
    });

    const run = await createAgent({ model, tools: [lookup] }).streamEvents({ messages: [new HumanMessage("Look it up.")] }, { version: "v3" });
    const named: Array<string | undefined> = [];
    for await (const event of run as AsyncIterable<unknown>) {
      const usage = usageOf(event as V3ProtocolEvent, calls);
      if (usage !== undefined) named.push(usage.model);
    }

    expect(named).toEqual([modelName]);
  });

  /** Streams what `write` writes, then drops the connection: a reply that began and never finished. */
  function cutOffAfter(write: (res: ServerResponse) => void): (res: ServerResponse) => void {
    return (res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      write(res);
      setTimeout(() => res.destroy(), 50);
    };
  }

  const PARTIAL = anthropicText("Forty-", { inputTokens: 1_000, outputTokens: 20, cacheReadInputTokens: 300 });

  /** Runs one call to `modelName` against `answer` to its end; the cut-off calls reported, and whether the run failed. */
  async function cutOffCalls(modelName: string, answer: (res: ServerResponse) => void): Promise<{ reported: CutOffCall[]; failed: boolean }> {
    const calls = new ModelCalls();
    const reported: CutOffCall[] = [];
    calls.onCutOff((call) => reported.push(call));
    const { model } = await buildChatModel({
      modelName,
      proxyEndpoint: await answering(answer),
      stigmerToken: "run-credential",
      temperature: null,
      streaming: true,
      callbacks: [calls.recorderFor(modelName)],
    });
    const run = await createAgent({ model, tools: [lookup] }).streamEvents({ messages: [new HumanMessage("Look it up.")] }, { version: "v3" });
    void Promise.resolve(run.output).catch(() => undefined);
    const failed = await (async () => {
      for await (const _event of run as AsyncIterable<unknown>);
    })().then(
      () => false,
      () => true,
    );
    return { reported, failed };
  }

  it("reports the last count an Anthropic reply streamed before it was cut off, cache included", async () => {
    // The start and the text, without the delta that closes the message.
    const { reported, failed } = await cutOffCalls("claude-haiku-4.5", cutOffAfter((res) => writeAnthropicSseEvents(res, PARTIAL, 3)));
    expect(failed).toBe(true);
    expect(reported).toHaveLength(1);
    expect(reported[0]).toMatchObject({ model: "claude-haiku-4.5", usage: { input_tokens: 1_300, output_tokens: 0, input_token_details: { cache_read: 300 } } });
  });

  it("reports the last count a Google reply streamed before it was cut off, once", async () => {
    const whole = geminiResponseOf(PARTIAL);
    const frame = (candidatesTokenCount: number) => ({
      candidates: [{ content: whole.candidates[0]!.content, index: 0 }],
      usageMetadata: { promptTokenCount: 1_000, candidatesTokenCount, totalTokenCount: 1_000 + candidatesTokenCount },
      modelVersion: whole.modelVersion,
      responseId: whole.responseId,
    });
    const { reported, failed } = await cutOffCalls(
      "gemini-3-flash",
      cutOffAfter((res) => {
        writeSseFrame(res, frame(5));
        writeSseFrame(res, frame(20));
      }),
    );
    expect(failed).toBe(true);
    expect(reported).toHaveLength(1);
    expect(reported[0]).toMatchObject({ model: "gemini-3-flash", usage: { input_tokens: 1_000, output_tokens: 20 } });
  });

  it("reports nothing for an OpenAI reply cut off before the usage its wire sends last", async () => {
    const body = openAiText("Forty-");
    const { reported, failed } = await cutOffCalls(
      "gpt-4.1",
      cutOffAfter((res) =>
        writeSseFrame(res, { id: body.id, object: "chat.completion.chunk", created: body.created, model: body.model, choices: [{ index: 0, delta: { role: "assistant", content: "Forty-" }, finish_reason: null }] }),
      ),
    );
    expect(failed).toBe(true);
    expect(reported).toEqual([]);
  });

  it.each<[string, (res: ServerResponse) => void]>([
    ["claude-haiku-4.5", (res) => writeAnthropicSse(res, PARTIAL)],
    ["gpt-4.1", (res) => writeOpenAiSse(res, openAiText("Forty-two."))],
    ["gemini-3-flash", (res) => writeGeminiSse(res, PARTIAL)],
  ])("reports no cut-off call for a %s reply that finished", async (modelName, answer) => {
    expect(await cutOffCalls(modelName, answer)).toEqual({ reported: [], failed: false });
  });

  it("reports nothing for a call that fails after its finish, or before any count", () => {
    const calls = new ModelCalls();
    const reported: CutOffCall[] = [];
    calls.onCutOff((call) => reported.push(call));
    const recorder = calls.recorderFor("claude-haiku-4.5");
    recorder.handleChatModelStreamEvent?.({ event: "usage", usage: { input_tokens: 10, output_tokens: 1, total_tokens: 11 } }, "run-finished");
    recorder.handleChatModelStreamEvent?.({ event: "message-finish", reason: "stop" }, "run-finished");
    recorder.handleLLMError?.(new Error("late"), "run-finished");
    recorder.handleLLMError?.(new Error("refused"), "run-refused");
    expect(reported).toEqual([]);
  });

  it("keeps the runs of two models apart, and knows no model for a run it never saw", () => {
    const calls = makeModelCalls({ "run-parent": "claude-haiku-4.5", "run-helper": "claude-opus-4.6", "run-parent-2": "claude-haiku-4.5" });
    expect(["run-parent", "run-helper", "run-parent-2", "run-unknown"].map((runId) => calls.modelOf(runId))).toEqual([
      "claude-haiku-4.5",
      "claude-opus-4.6",
      "claude-haiku-4.5",
      undefined,
    ]);
  });
});
