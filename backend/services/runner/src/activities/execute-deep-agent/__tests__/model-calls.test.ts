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
 */

import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { HumanMessage } from "@langchain/core/messages";
import { createAgent, tool } from "langchain";
import { z } from "zod";
import { anthropicText, openAiText, writeAnthropicSse, writeGeminiSse, writeOpenAiSse } from "@stigmer/test-support/llm-wire";

import { buildChatModel } from "../../../shared/model-client.js";
import { _resetRegistryCache } from "../../../shared/model-registry.js";
import { stubRegistryFetch } from "../../../__test-utils__/model-registry-fixture.js";
import { ModelCalls } from "../model-calls.js";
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
