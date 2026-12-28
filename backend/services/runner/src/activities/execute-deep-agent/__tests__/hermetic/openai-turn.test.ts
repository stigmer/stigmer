/**
 * Hermetic: a Stigmer turn on an OpenAI model whose reply says a line and
 * then calls a tool, through the REAL `ExecuteDeepAgent` activity, the REAL
 * model client and LangChain's OpenAI client, against a reply written frame
 * by frame as OpenAI streams it.
 *
 * What the scripted-model arms cannot show, and this does: the OpenAI
 * client's own reading of a streamed reply, through the whole engine. OpenAI
 * numbers a reply's tool calls from zero, and LangChain files a reply's text
 * under zero too, so the first call after a line of text was folded into
 * that text: its tool never ran, and where it was the reply's only call the
 * turn ended there, "Completed", on the line that said what it was about to
 * do (`shared/model-client.ts` says what the runner's model does about it;
 * `shared/__tests__/openai-client.test.ts` holds the client alone).
 *
 *  - a line of text and one call: the tool runs, and the model is asked again
 *    with its result;
 *  - a line of text and two calls: both run, each with its own arguments;
 *  - a call with no text before it, which always worked, still does.
 *
 * The engine runs where production runs it, in the agent host behind the
 * runner's real local proxy (as `gemini-turn.test.ts`), so the same wire
 * serves an OpenAI-compatible endpoint of the platform's.
 *
 * No golden: the scripted-model arms own the status shape; this one asserts
 * the provider-facing facts.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";

vi.mock("../../../../client/stigmer-client.js", async () =>
  (await import("../../../../__test-utils__/hermetic-activity.js")).hermeticStigmerClientModule(),
);

import { openAiText, writeOpenAiSse } from "@stigmer/test-support/llm-wire";

import { createHermeticEnvironment, type HermeticEnvironment } from "../../../../__test-utils__/hermetic-activity.js";
import { FakeUpstream } from "../../../../__test-utils__/fake-upstream.js";
import { writeOpenAiStream, type StreamedCall } from "../../../../__test-utils__/openai-stream.js";
import { stubRegistryFetch } from "../../../../__test-utils__/model-registry-fixture.js";
import { beginLiveDeepAgentScenario, deepAgentExecutionRecord, runDeepAgentTurn, sessionWorkspaceDir, type ActivityFactory } from "../../__test-utils__/hermetic-deep-agent.js";
import { AgentProxy } from "../../../../agent-proxy/server.js";
import { MessageType, ToolCallStatus } from "../../../../gen/turn/ai/stigmer/runner/turn/v1/enum_pb.js";

const MODEL = "openai:gpt-4.1";
const LINE = "I'll write that down.";
const CLOSING = "It is written.";

/** The adapter in an agent host behind the real local proxy (as `gemini-turn.test.ts`). */
function behindProxy(proxy: AgentProxy): ActivityFactory {
  return async (config) => {
    const { createDeepAgentAdapter } = await import("../../adapter.js");
    const { createHarnessActivities } = await import("../../../../harness/registry.js");
    const { loopbackHostedRow } = await import("../../../../__test-utils__/loopback-host.js");
    const row = loopbackHostedRow({ harness: "stigmer", adapter: createDeepAgentAdapter() }, { proxy });
    await row.adapter.boot(config);
    return (await createHarnessActivities([row], config)).ExecuteDeepAgent!;
  };
}

/** The roles of a request's messages after the system prompt. */
function rolesOf(body: string): string[] {
  const { messages } = JSON.parse(body) as { messages: { role: string }[] };
  return messages.map(({ role }) => role).filter((role) => role !== "system" && role !== "developer");
}

describe("ExecuteDeepAgent hermetic — an OpenAI turn whose reply says a line, then calls a tool", () => {
  let env: HermeticEnvironment;
  let registry: ReturnType<typeof stubRegistryFetch>;
  const upstream = new FakeUpstream();

  beforeAll(async () => {
    await upstream.start();
    env = createHermeticEnvironment();
    // The model calls go out to the upstream, which stands for the platform's proxy.
    registry = stubRegistryFetch({ live: true });
  });
  afterAll(async () => {
    registry.restore();
    env.dispose();
    await upstream.stop();
  });

  const FIRST: StreamedCall = { id: "call_first", name: "write_file", args: { file_path: "/first.txt", content: "one" } };
  const SECOND: StreamedCall = { id: "call_second", name: "write_file", args: { file_path: "/second.txt", content: "two" } };

  it.each<{ says: string; text: string; calls: readonly StreamedCall[] }>([
    { says: "a line of text and one call", text: LINE, calls: [FIRST] },
    { says: "a line of text and two calls", text: LINE, calls: [FIRST, SECOND] },
    { says: "one call and no text", text: "", calls: [FIRST] },
  ])("$says: every call runs with its own arguments, and the model is asked again", async ({ text, calls }) => {
    upstream.received.length = 0;
    // The first request is answered with the reply under test, the one that brings the results back with the closing line.
    upstream.handler = (_req, res) => (upstream.received.length === 1 ? writeOpenAiStream(res, text === "" ? calls : [text, ...calls]) : writeOpenAiSse(res, openAiText(CLOSING)));
    const record = deepAgentExecutionRecord({ message: "Write the files.", modelName: MODEL });
    const scenario = beginLiveDeepAgentScenario({ env, record, config: { proxyEndpoint: upstream.url, stigmerTokenRef: { current: "hermetic-runner-token" } } });
    const proxy = await AgentProxy.start(scenario.config);
    try {
      await runDeepAgentTurn(scenario, { activityFactory: behindProxy(proxy) });

      const final = record.lastFullStatus!;
      expect(record.persistedPhases.at(-1), final.error ?? "").toBe(RunPhase.RUN_COMPLETED);
      expect(record.toolCalls().map((tc) => ({ name: tc.name, args: tc.args, status: tc.status }))).toEqual(
        calls.map((call) => ({ name: call.name, args: call.args, status: ToolCallStatus.TOOL_CALL_COMPLETED })),
      );
      const written = calls.map((call) => readFileSync(join(sessionWorkspaceDir(env), String(call.args.file_path)), "utf8"));
      expect(written).toEqual(calls.map((call) => call.args.content));

      expect(upstream.received, "the reply's calls ran, so the model was asked again").toHaveLength(2);
      expect(rolesOf(upstream.last.body)).toEqual(["user", "assistant", ...calls.map(() => "tool")]);
      const said = record
        .rowsOf(final)
        .messages.filter((m) => m.type === MessageType.MESSAGE_AI)
        .map((m) => m.content)
        .join("");
      expect(said).toBe(text + CLOSING);
    } finally {
      await proxy.close();
    }
  });
});
