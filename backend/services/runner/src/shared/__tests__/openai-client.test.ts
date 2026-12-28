/**
 * LangChain's OpenAI client, as the runner builds it, against replies written
 * frame by frame as OpenAI's Chat Completions API streams them: what the
 * runner's OpenAI models, and every model on an OpenAI-compatible endpoint,
 * rest on.
 *
 * Each case is one contract the agent loop needs from the client:
 *
 *  - A reply that says a line and then calls a tool, streamed as the agent
 *    loop streams (`streamEvents`, v3): the tool runs. OpenAI numbers a
 *    reply's calls from zero and core files a reply's text under zero, so
 *    the library's own class folds that call into the text
 *    (`model-client.ts`); the last case holds that it still does.
 *  - A line and two calls: both tools run, each with its own arguments.
 *  - A call first and a line after it, an order an OpenAI-compatible server
 *    may stream: the call and the line are both kept.
 *  - A call alone, which the library's class always read, still runs.
 *  - The client's chunk path hands over the line and both calls, under
 *    OpenAI's own numbers: the correction is the event stream's alone.
 *  - The library's class has no event stream of its own and loses the call.
 *    Once it has one and keeps it (`@langchain/openai` 1.5.0 on), this case
 *    fails and the runner's correction goes. Later releases also move to
 *    the next major of OpenAI's SDK (by 1.5.13) and send every `gpt-5.6`
 *    name to the Responses API (by 1.8.8), so that upgrade is a change of
 *    its own.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ChatOpenAI as LangChainChatOpenAI } from "@langchain/openai";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { HumanMessage, type AIMessage, type AIMessageChunk, type BaseMessage } from "@langchain/core/messages";
import { createAgent, tool } from "langchain";
import { z } from "zod";
import { openAiText, writeOpenAiSse } from "@stigmer/test-support/llm-wire";

import { buildChatModel } from "../model-client.js";
import { _resetRegistryCache } from "../model-registry.js";
import { FakeUpstream } from "../../__test-utils__/fake-upstream.js";
import { stubRegistryFetch } from "../../__test-utils__/model-registry-fixture.js";
import { writeOpenAiStream, type StreamedCall } from "../../__test-utils__/openai-stream.js";

const MODEL = "openai:gpt-4.1";
const LINE = "I'll look that up.";
const CLOSING = "Paris is at 21 degrees.";

const upstream = new FakeUpstream();
let registry: ReturnType<typeof stubRegistryFetch>;
/** The cities each tool was called with, in the order the calls ran. */
const ran: Array<readonly [string, string]> = [];

beforeAll(async () => {
  await upstream.start();
  // The fixture registry's own fetch is stubbed; every other fetch (the upstream) goes out.
  _resetRegistryCache();
  registry = stubRegistryFetch({ live: true });
});

beforeEach(() => {
  upstream.received.length = 0;
  ran.length = 0;
});

afterAll(async () => {
  registry.restore();
  await upstream.stop();
});

const lookup = tool(
  async ({ city }: { city: string }) => {
    ran.push(["lookup_weather", city]);
    return `${city}: 21 degrees`;
  },
  { name: "lookup_weather", description: "Look up the weather in a city.", schema: z.object({ city: z.string() }) },
);

const localTime = tool(
  async ({ city }: { city: string }) => {
    ran.push(["local_time", city]);
    return `${city}: noon`;
  },
  { name: "local_time", description: "Tell the local time in a city.", schema: z.object({ city: z.string() }) },
);

const WEATHER: StreamedCall = { id: "call_weather", name: "lookup_weather", args: { city: "Paris" } };
const TIME: StreamedCall = { id: "call_time", name: "local_time", args: { city: "Oslo" } };

/** The model the runner builds for an OpenAI name, its calls sent to the upstream. */
async function openAi(): Promise<BaseChatModel> {
  const built = await buildChatModel({ modelName: MODEL, proxyEndpoint: upstream.url, stigmerToken: "run-credential", temperature: null });
  return built.model;
}

/** Answers the question with `parts`, and the request that brings a tool's result back with the closing line. */
function answerWith(parts: readonly (string | StreamedCall)[]): void {
  upstream.handler = (_req, res) => {
    const { messages } = JSON.parse(upstream.last.body) as { messages: { role: string }[] };
    if (messages.some(({ role }) => role === "tool")) writeOpenAiSse(res, openAiText(CLOSING));
    else writeOpenAiStream(res, parts);
  };
}

/** A tool loop on `model`, streamed as the agent loop streams; the conversation it ends with. */
async function runLoop(model: BaseChatModel): Promise<BaseMessage[]> {
  const agent = createAgent({ model, tools: [lookup, localTime] });
  const run = await agent.streamEvents({ messages: [new HumanMessage("What is the weather in Paris?")] }, { version: "v3" });
  for await (const _event of run) {
    // Drained as the agent loop drains it; the conversation is read from the output.
  }
  return ((await run.output) as { messages: BaseMessage[] }).messages;
}

/** What the model's first reply came to: its text and its calls. */
function firstReply(messages: BaseMessage[]): { text: string; calls: Array<{ name: string; args: unknown }> } {
  const reply = messages.find((message) => message.getType() === "ai") as AIMessage;
  return { text: reply.text, calls: (reply.tool_calls ?? []).map(({ name, args }) => ({ name, args })) };
}

const called = (...calls: StreamedCall[]) => calls.map(({ name, args }) => ({ name, args }));

describe("the OpenAI client as the runner builds it", () => {
  it("runs the call of a reply that says a line first, streamed as the agent loop streams", async () => {
    answerWith([LINE, WEATHER]);

    const messages = await runLoop(await openAi());

    expect(firstReply(messages)).toEqual({ text: LINE, calls: called(WEATHER) });
    expect(ran).toEqual([["lookup_weather", "Paris"]]);
    expect(upstream.received, "the tool ran, so the model was asked again").toHaveLength(2);
    expect(messages.at(-1)?.text).toBe(CLOSING);
  });

  it("runs both calls of a reply that says a line first, each with its own arguments", async () => {
    answerWith([LINE, WEATHER, TIME]);

    const messages = await runLoop(await openAi());

    expect(firstReply(messages)).toEqual({ text: LINE, calls: called(WEATHER, TIME) });
    expect([...ran].sort()).toEqual([
      ["local_time", "Oslo"],
      ["lookup_weather", "Paris"],
    ]);
    expect(messages.filter((message) => message.getType() === "tool").map((message) => message.text).sort()).toEqual(["Oslo: noon", "Paris: 21 degrees"]);
  });

  it("keeps a call and the line an OpenAI-compatible server streams after it", async () => {
    answerWith([WEATHER, LINE]);

    const messages = await runLoop(await openAi());

    expect(firstReply(messages)).toEqual({ text: LINE, calls: called(WEATHER) });
    expect(ran).toEqual([["lookup_weather", "Paris"]]);
  });

  it("runs a call that comes with no text", async () => {
    answerWith([WEATHER]);

    const messages = await runLoop(await openAi());

    expect(firstReply(messages)).toEqual({ text: "", calls: called(WEATHER) });
    expect(ran).toEqual([["lookup_weather", "Paris"]]);
  });

  it("hands over the line and both calls on the chunk path, under OpenAI's own numbers", async () => {
    answerWith([LINE, WEATHER, TIME]);
    const model = (await openAi()).bindTools!([lookup, localTime]);

    let whole: AIMessageChunk | undefined;
    for await (const chunk of await model.stream([new HumanMessage("What is the weather in Paris?")])) whole = whole === undefined ? chunk : whole.concat(chunk);

    expect(whole?.text).toBe(LINE);
    expect(whole?.tool_calls?.map(({ name, args }) => ({ name, args }))).toEqual(called(WEATHER, TIME));
    expect(whole?.tool_call_chunks?.map(({ index }) => index)).toEqual([0, 1]);
  });

  it("corrects a fault the library's own class still has: no event stream of its own, and the call folded into the text", async () => {
    expect(
      Object.hasOwn(LangChainChatOpenAI.prototype, "_streamChatModelEvents"),
      "@langchain/openai streams its own events now: if the reply below keeps its call, delete the runner's ChatOpenAI (model-client.ts)",
    ).toBe(false);

    answerWith([LINE, WEATHER]);
    const library = new LangChainChatOpenAI({ model: "gpt-4.1", apiKey: "library-test", maxRetries: 0, configuration: { baseURL: `${upstream.url}/v1` } });

    const messages = await runLoop(library);

    expect(firstReply(messages), "the library reads this reply whole now: delete the runner's ChatOpenAI (model-client.ts)").toEqual({ text: LINE, calls: [] });
    expect(ran).toEqual([]);
  });
});
