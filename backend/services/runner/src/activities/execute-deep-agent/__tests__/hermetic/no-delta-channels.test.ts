/**
 * Hermetic guard: no graph a Stigmer turn compiles has a `DeltaChannel`.
 *
 * The runner's checkpoint savers return a checkpoint's pending writes in the
 * contract's path-less order and store no task path
 * (`shared/checkpointer/writes-order.ts`). That is sound only while nothing
 * reads a stored write order back, and LangGraph reads it for one thing: to
 * rebuild a `DeltaChannel`, which it builds for a state field declared as a
 * `DeltaValue` (`@langchain/langgraph` 1.8's `MessagesDeltaValue`, for one).
 * `langchain`'s agent state and deepagents' declare none today. The day an
 * upgrade, a middleware's state or a sub-agent brings one, this fails, and
 * the savers must store the task path LangGraph hands `putWrites` first.
 *
 * Every graph is the real one: a delegation turn runs through the activity,
 * and each `createDeepAgent` call it makes (the root, the listed sub-agent,
 * the built-in ones) is captured as it is built.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { create } from "@bufbuild/protobuf";
import { DeltaChannel } from "@langchain/langgraph";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";

const built = vi.hoisted((): unknown[] => []);

vi.mock("deepagents", async (importOriginal) => {
  const real = await importOriginal<typeof import("deepagents")>();
  return {
    ...real,
    // A pass-through spy: the generic signature is the real one's, so the cast goes through `unknown`.
    createDeepAgent: ((...args: Parameters<typeof real.createDeepAgent>) => {
      const agent = real.createDeepAgent(...args);
      built.push(agent);
      return agent;
    }) as unknown as typeof real.createDeepAgent,
  };
});
vi.mock("../../../../shared/model-client.js", async () =>
  (await import("../../__test-utils__/scripted-model-module.js")).scriptedModelClientModule(),
);
vi.mock("../../../../client/stigmer-client.js", async () =>
  (await import("../../../../__test-utils__/hermetic-activity.js")).hermeticStigmerClientModule(),
);

import {
  ScriptedClock,
  createHermeticEnvironment,
  type HermeticEnvironment,
} from "../../../../__test-utils__/hermetic-activity.js";
import { stubRegistryFetch } from "../../../../__test-utils__/model-registry-fixture.js";
import {
  beginDeepAgentScenario,
  deepAgentExecutionRecord,
  runDeepAgentTurn,
} from "../../__test-utils__/hermetic-deep-agent.js";

const HELPER_INSTRUCTIONS = "You are the hermetic helper. Answer in one line.";

/** A compiled agent's channels: deepagents returns langchain's agent, whose compiled graph is `graph`. */
function channelsOf(agent: unknown): Record<string, unknown> {
  const graph = (agent as { graph?: { channels?: Record<string, unknown> } }).graph;
  if (graph?.channels === undefined) throw new Error("a built agent exposes no compiled graph channels");
  return graph.channels;
}

describe("ExecuteDeepAgent hermetic — no graph of a turn has a DeltaChannel", () => {
  let env: HermeticEnvironment;
  let registry: ReturnType<typeof stubRegistryFetch>;
  const clock = new ScriptedClock();

  beforeAll(() => {
    env = createHermeticEnvironment();
    registry = stubRegistryFetch();
    clock.install();
  });

  afterAll(() => {
    clock.uninstall();
    registry.restore();
    env.dispose();
  });

  it("compiles the root and every sub-agent without one", async () => {
    const helper = create(AgentSchema, {
      metadata: { id: "agt_helper", name: "helper", slug: "helper" },
      spec: { description: "Looks up fixture values.", instructions: HELPER_INSTRUCTIONS },
      status: { versionHash: "e".repeat(64) },
    });
    const record = deepAgentExecutionRecord({ message: "Ask the helper.", subagents: [helper] });
    const scenario = beginDeepAgentScenario({
      env,
      clock,
      record,
      checkpointer: "sqlite",
      clientOverrides: { getAgentByReference: vi.fn(async () => helper) },
      script: (_tools, context) =>
        context.systemPrompt.includes(HELPER_INSTRUCTIONS)
          ? { turns: [{ text: "Forty-two.", usage: { inputTokens: 600, outputTokens: 4 } }] }
          : {
              turns: [
                {
                  text: "Delegating.",
                  toolCalls: [{ id: "call-hermetic-task-0001", name: "task", args: { description: "Look it up.", subagent_type: "helper" } }],
                  usage: { inputTokens: 1_500, outputTokens: 30 },
                },
                { text: "Forty-two.", usage: { inputTokens: 1_800, outputTokens: 4 } },
              ],
            },
    });

    const turn = await runDeepAgentTurn(scenario);
    expect((turn.outcome as { value: Record<string, unknown> }).value.phase).toBe("RUN_COMPLETED");

    expect(built.length, "the root and the sub-agents were built").toBeGreaterThanOrEqual(2);
    for (const agent of built) {
      const channels = channelsOf(agent);
      expect(Object.keys(channels), "the guard reads the graph's real state").toContain("messages");
      const delta = Object.entries(channels).filter(([, channel]) => channel instanceof DeltaChannel).map(([name]) => name);
      expect(delta, "a DeltaChannel replays stored writes in path order, which the savers do not keep").toEqual([]);
    }
    expect(registry.urls.every((u) => u.includes("/model-registry"))).toBe(true);
  });
});
