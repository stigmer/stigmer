/**
 * What leaves the runner for the images of one round of tool results
 * (stigmer/stigmer#3102), per provider: the request each provider's own
 * client writes from the messages `../image-ref-middleware.ts` hands on,
 * read at a fake of the provider (`__test-utils__/fake-upstream.ts`).
 *
 *  - Anthropic is sent each image inside the result of the call it came from.
 *  - OpenAI, on its chat completions and its Responses API, and Gemini are
 *    sent text alone in the results, and the images in one user message
 *    after the last of them, each under its call.
 *
 * Each is asked with the pointers a thread holds, and with the images inline
 * as `read_file` returns them, which is how a thread saved before pointers
 * holds them (Gemini's client leaves that block out of a tool's result).
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage, type MessageContent } from "@langchain/core/messages";
import type { AnyBackendProtocol } from "deepagents";

import { FakeUpstream } from "../../../__test-utils__/fake-upstream.js";
import { stubRegistryFetch } from "../../../__test-utils__/model-registry-fixture.js";
import { pngFixture } from "../../../__test-utils__/png-fixture.js";
import { keptImage, keptImageText } from "../../../middleware/tool-images.js";
import { buildChatModel } from "../../../shared/model-client.js";
import { _resetRegistryCache } from "../../../shared/model-registry.js";
import { createImageRefMiddleware, TOOL_IMAGE_LINE } from "../image-ref-middleware.js";

const FIRST = pngFixture(100, { seed: "first" });
const SECOND = pngFixture(100, { seed: "second" });
const KEPT = new Map([FIRST, SECOND].map((image) => [keptImage(image, "image/png").path, image]));
const backend = {
  downloadFiles: async (paths: string[]) => paths.map((path) => ({ path, content: KEPT.get(path)!, error: null })),
} as unknown as AnyBackendProtocol;

type Holds = (image: Buffer) => object;
const pointer: Holds = (image) => ({ type: "text", text: keptImageText(keptImage(image, "image/png")) });
const inline: Holds = (image) => ({ type: "image", mimeType: "image/png", data: image.toString("base64") });

const { lead, after } = TOOL_IMAGE_LINE;
const [fromFirst, fromSecond] = ["From screenshot (call_1):", "From screenshot (call_2):"];
const dataUrl = (image: Buffer) => `data:image/png;base64,${image.toString("base64")}`;

const upstream = new FakeUpstream();
let registry: ReturnType<typeof stubRegistryFetch>;

beforeAll(async () => {
  await upstream.start();
  // Refused, so no client retries or needs an answer of its own shape: only the request is read.
  upstream.answer = { status: 400, headers: { "content-type": "application/json" }, body: JSON.stringify({ error: { message: "only the request is read" } }) };
  _resetRegistryCache();
  registry = stubRegistryFetch({ live: true });
});

afterAll(async () => {
  registry.restore();
  await upstream.stop();
});

type WrapModelCall = (request: object, handler: (request: { messages: BaseMessage[] }) => Promise<unknown>) => Promise<unknown>;

/** The body `modelName`'s client sends after two calls of one round each returned an image. */
async function sentFor(modelName: string, holds: Holds): Promise<Record<"messages" | "input" | "contents", unknown[]>> {
  const { model } = await buildChatModel({
    modelName,
    proxyEndpoint: upstream.url,
    stigmerToken: "run-credential",
    headerScope: { executionId: "run_tool_images" },
    temperature: null,
  });
  const messages = [
    new HumanMessage("Compare the two screens."),
    new AIMessage({ content: "", tool_calls: ["call_1", "call_2"].map((id) => ({ id, name: "screenshot", args: {} })) }),
    new ToolMessage({ content: [{ type: "text", text: "Before." }, holds(FIRST)] as MessageContent, tool_call_id: "call_1", name: "screenshot" }),
    new ToolMessage({ content: [holds(SECOND)] as MessageContent, tool_call_id: "call_2", name: "screenshot" }),
  ];
  const { wrapModelCall } = createImageRefMiddleware({ backend }) as unknown as { wrapModelCall: WrapModelCall };
  await expect(wrapModelCall({ messages, model }, (request) => model.invoke(request.messages))).rejects.toThrow("only the request is read");
  return JSON.parse(upstream.last.body) as Record<"messages" | "input" | "contents", unknown[]>;
}

describe.each([["pointers", pointer], ["images inline", inline]] as const)("a round of tool results that holds %s", (_, holds) => {
  it("Anthropic: each image inside the result of its call", async () => {
    const { messages } = await sentFor("claude-haiku-4.5", holds);
    const image = (of: Buffer) => ({ type: "image", source: { type: "base64", media_type: "image/png", data: of.toString("base64") } });
    expect(messages.slice(-1)).toEqual([{
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "call_1", content: [{ type: "text", text: "Before." }, image(FIRST)] },
        { type: "tool_result", tool_use_id: "call_2", content: [image(SECOND)] },
      ],
    }]);
  });

  it("OpenAI's chat completions: the images in a user message after the results", async () => {
    const { messages } = await sentFor("openai:gpt-4.1", holds);
    const text = (line: string) => ({ type: "text", text: line });
    const image = (of: Buffer) => ({ type: "image_url", image_url: { url: dataUrl(of) } });
    expect(messages.slice(-3)).toEqual([
      { role: "tool", tool_call_id: "call_1", name: "screenshot", content: [text("Before."), text(after)] },
      { role: "tool", tool_call_id: "call_2", name: "screenshot", content: [text(after)] },
      { role: "user", content: [text(lead), text(fromFirst), image(FIRST), text(fromSecond), image(SECOND)] },
    ]);
  });

  it("OpenAI's Responses API: the images in a user message after the outputs", async () => {
    const { input } = await sentFor("openai:gpt-5.1-codex", holds);
    const text = (line: string) => ({ type: "input_text", text: line });
    const image = (of: Buffer) => ({ type: "input_image", image_url: dataUrl(of) });
    const output = (...lines: string[]) => JSON.stringify(lines.map((line) => ({ type: "text", text: line })));
    expect(input.slice(-3)).toEqual([
      { type: "function_call_output", call_id: "call_1", output: output("Before.", after) },
      { type: "function_call_output", call_id: "call_2", output: output(after) },
      { type: "message", role: "user", content: [text(lead), text(fromFirst), image(FIRST), text(fromSecond), image(SECOND)] },
    ]);
  });

  it("Gemini: the images in a user turn of their own after the function responses", async () => {
    const { contents } = await sentFor("google:gemini-3-flash", holds);
    const response = (id: string, ...lines: string[]) => ({
      functionResponse: { id, name: "screenshot", response: { result: lines.map((line) => ({ type: "text", text: line })) } },
    });
    const image = (of: Buffer) => ({ inlineData: { mimeType: "image/png", data: of.toString("base64") } });
    expect(contents.slice(-2)).toEqual([
      { role: "user", parts: [response("call_1", "Before.", after), response("call_2", after)] },
      { role: "user", parts: [{ text: lead }, { text: fromFirst }, image(FIRST), { text: fromSecond }, image(SECOND)] },
    ]);
  });
});
