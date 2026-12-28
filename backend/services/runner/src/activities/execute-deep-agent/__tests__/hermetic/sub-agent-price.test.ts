/**
 * Hermetic: a sub-agent on a model of its own is priced at that model's
 * rates, through the whole `ExecuteDeepAgent` activity on the real graph with
 * the scripted model (stigmer#1121).
 *
 * The estimate is what the cost cap is enforced over, and every call of the
 * turn counts towards it, the sub-agent's included. Two models a factor of
 * ten apart, each once as the parent's and once as the sub-agent's, so a
 * wrong rate cannot pass by being close: at the parent's rates, a $1 cap lets
 * $2.20 of a dear sub-agent's work finish, and stops a run whose cheap one
 * spent $0.22. The control has the sub-agent inherit its parent's model.
 *
 * What the arms pin:
 *  - the estimate, both ways round, while the summary keeps naming the model
 *    the turn runs on;
 *  - the cap, both ways round;
 *  - the call that compacts the sub-agent's context, whose usage the stream
 *    never shows (`middleware/compaction.ts`);
 *  - the cost advisory, which warns from a tally of its own
 *    (`middleware/cost-advisory.ts`);
 *  - a turn that resumes inside the sub-agent after an approval (sqlite),
 *    whose engine never saw the delegation start.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { HumanMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";

vi.mock("../../../../shared/model-client.js", async () =>
  (await import("../../__test-utils__/scripted-model-module.js")).scriptedModelClientModule(),
);
vi.mock("../../../../client/stigmer-client.js", async () =>
  (await import("../../../../__test-utils__/hermetic-activity.js")).hermeticStigmerClientModule(),
);

import { ScriptedClock, createHermeticEnvironment, type HermeticEnvironment } from "../../../../__test-utils__/hermetic-activity.js";
import { savedAgentFixture } from "../../../../__test-utils__/execution-record-fixture.js";
import { withStopOrphans } from "../../../../__test-utils__/harness-contract/runtime-contract.js";
import { REGISTRY_DOCUMENT, stubRegistryFetch } from "../../../../__test-utils__/model-registry-fixture.js";
import { ApprovalAction } from "../../../../gen/turn/ai/stigmer/runner/turn/v1/enum_pb.js";
import { ADVISORY_LEAD_IN } from "../../../../middleware/advisory-message.js";
import { beginDeepAgentScenario, deepAgentExecutionRecord, runDeepAgentTurn, type HermeticCheckpointer } from "../../__test-utils__/hermetic-deep-agent.js";
import { recordedModelBuilds } from "../../__test-utils__/scripted-model-module.js";
import { SCRIPTED_SUMMARY_USAGE, type ScriptedToolCall, type ScriptedUsage } from "../../__test-utils__/scripted-model.js";

const CHEAP = "claude-haiku-4.5";
const DEAR = "claude-opus-4.6";
/** Dollars per million input and output tokens. */
const RATES: Record<string, readonly [number, number]> = { [CHEAP]: [1, 5], [DEAR]: [10, 50] };

const DOCUMENT = {
  models: [
    ...REGISTRY_DOCUMENT.models,
    {
      ...REGISTRY_DOCUMENT.models[0],
      id: DEAR,
      displayName: "Claude Opus (hermetic fixture)",
      featured: false,
      // Small enough for LONG_TASK alone to fill, and no other arm's request.
      contextWindowTokens: 20_000,
      pricing: { inputPricePerMillion: 10, outputPricePerMillion: 50, cacheWritePricePerMillion: 12.5, cacheReadPricePerMillion: 1 },
    },
  ],
};

const HELPER_INSTRUCTIONS = "You are the hermetic helper. Answer in one line.";
/** About 18,000 tokens at the summarizer's four characters each: past 0.85 of the window above. */
const LONG_TASK = "Look it up. ".repeat(6_000);

/** What each call bills: the parent's first and last, the helper's gated proposal, and the helper's answer. */
const DELEGATING = { inputTokens: 1_000, outputTokens: 60 };
const CLOSING = { inputTokens: 2_000, outputTokens: 40 };
const PROPOSING = { inputTokens: 1_000, outputTokens: 20 };
const ANSWERING = { inputTokens: 200_000, outputTokens: 4_000 };

/** What `calls` cost on `model`: $2.20 for the helper's answer on the dear one, $0.22 on the cheap one. */
const priceOf = (model: string, ...calls: ScriptedUsage[]): number =>
  calls.reduce((sum, usage) => sum + (usage.inputTokens * RATES[model]![0] + usage.outputTokens * RATES[model]![1]) / 1_000_000, 0);

const isAdvisory = (message: BaseMessage): boolean => HumanMessage.isInstance(message) && message.text.startsWith(ADVISORY_LEAD_IN);

/**
 * What stopping a turn while its sub-agent runs leaves orphaned: the run's
 * abort (`harness-contract.test.ts`), and the sub-agent's own end, which
 * LangChain's stream of sub-agents rejects and the harness never reads.
 */
const isStopOrphan = (reason: unknown): boolean =>
  ["stopped by the runtime", "Subagent helper failed"].includes(reason instanceof Error ? reason.message : String(reason));

interface Arrangement {
  readonly parent: string;
  /** The helper's own model; absent, it inherits its parent's. */
  readonly helper?: string;
  readonly maxCostUsd?: number;
  /** What the parent asks of the helper. */
  readonly task?: string;
  /** A call the helper makes before it answers. */
  readonly helperCall?: ScriptedToolCall;
  readonly checkpointer?: HermeticCheckpointer;
}

describe("ExecuteDeepAgent hermetic — the price of a sub-agent on its own model", () => {
  let env: HermeticEnvironment;
  let registry: ReturnType<typeof stubRegistryFetch>;
  const clock = new ScriptedClock();

  beforeAll(() => {
    env = createHermeticEnvironment();
    registry = stubRegistryFetch({ document: DOCUMENT });
    clock.install();
  });

  afterAll(() => {
    clock.uninstall();
    registry.restore();
    env.dispose();
  });

  /** A run whose parent delegates once and closes on the helper's answer. */
  function arrange({ parent, helper, maxCostUsd = 0, task = "Look it up.", helperCall, checkpointer }: Arrangement) {
    clock.reset();
    const agent = savedAgentFixture("helper", {
      description: "Looks up fixture values.",
      instructions: HELPER_INSTRUCTIONS,
      harness: Harness.STIGMER,
      ...(helper === undefined ? {} : { runConfig: { modelName: helper } }),
    });
    const record = deepAgentExecutionRecord({ message: "Ask the helper.", modelName: parent, subagents: [agent], maxCostUsd });
    /** What the parent's model was asked with, call by call. */
    const parentCalls: BaseMessage[][] = [];
    const answered = (transcript: readonly BaseMessage[]) => transcript.some((message) => ToolMessage.isInstance(message));
    const scenario = beginDeepAgentScenario({
      env,
      clock,
      record,
      checkpointer,
      clientOverrides: { getAgentByReference: vi.fn(async () => agent) },
      script: (_tools, context) =>
        context.systemPrompt.includes(HELPER_INSTRUCTIONS)
          ? (transcript) => (helperCall && !answered(transcript) ? { toolCalls: [helperCall], usage: PROPOSING } : { text: "Forty-two.", usage: ANSWERING })
          : (transcript) => {
              parentCalls.push([...transcript]);
              return answered(transcript)
                ? { text: "It is forty-two.", usage: CLOSING }
                : { toolCalls: [{ id: "call-task", name: "task", args: { description: task, subagent_type: "helper" } }], usage: DELEGATING };
            },
    });
    const turn = async (turnSeq = 0) => {
      await runDeepAgentTurn(scenario, { turnSeq });
      const { phase, stopCause, streamingUsage } = record.lastFullStatus!;
      return { phase, stopCause, usage: streamingUsage! };
    };
    return { record, parentCalls, turn };
  }

  it("control: a sub-agent that inherits is priced at the parent's rates", async () => {
    const { phase, usage } = await arrange({ parent: CHEAP }).turn();
    expect(phase).toBe(RunPhase.RUN_COMPLETED);
    expect(Number(usage.inputTokens)).toBe(DELEGATING.inputTokens + ANSWERING.inputTokens + CLOSING.inputTokens);
    expect(usage.estimatedCostUsd).toBeCloseTo(priceOf(CHEAP, DELEGATING, ANSWERING, CLOSING), 6);
  });

  it.each([
    [CHEAP, DEAR],
    [DEAR, CHEAP],
  ])("a %s parent's sub-agent on %s is priced at its own rates, and the summary names the parent's model", async (parent, helper) => {
    const { usage } = await arrange({ parent, helper }).turn();
    expect(recordedModelBuilds().map((build) => build.modelName), "the sub-agent really runs on its own model").toContain(helper);
    expect(usage.estimatedCostUsd).toBeCloseTo(priceOf(parent, DELEGATING, CLOSING) + priceOf(helper, ANSWERING), 6);
    expect(usage.model).toBe(parent);
  });

  it("a $1 cap stops the turn once its sub-agent has spent $2.20", async () => {
    await withStopOrphans("a turn stopped inside its delegation", isStopOrphan, async () => {
      const { stopCause } = await arrange({ parent: CHEAP, helper: DEAR, maxCostUsd: 1 }).turn();
      expect(stopCause).toBe("budget_reached");
    });
  });

  it("a $1 cap lets the turn finish when its sub-agent spent $0.22", async () => {
    const { phase, stopCause } = await arrange({ parent: DEAR, helper: CHEAP, maxCostUsd: 1 }).turn();
    expect(stopCause).toBe("");
    expect(phase).toBe(RunPhase.RUN_COMPLETED);
  });

  it("the call that compacts the sub-agent's context is priced at the sub-agent's rates", async () => {
    const { usage } = await arrange({ parent: CHEAP, helper: DEAR, task: LONG_TASK }).turn();
    expect(Number(usage.inputTokens), "the summary is counted").toBe(
      DELEGATING.inputTokens + SCRIPTED_SUMMARY_USAGE.inputTokens + ANSWERING.inputTokens + CLOSING.inputTokens,
    );
    expect(usage.estimatedCostUsd).toBeCloseTo(priceOf(CHEAP, DELEGATING, CLOSING) + priceOf(DEAR, SCRIPTED_SUMMARY_USAGE, ANSWERING), 6);
  });

  it.each([
    [CHEAP, DEAR, true],
    [DEAR, CHEAP, false],
  ])("a %s parent with a 2.50 cap: the advisory counts its sub-agent's spend at the rates of %s (advised: %s)", async (parent, helper, advised) => {
    const { parentCalls, turn } = arrange({ parent, helper, maxCostUsd: 2.5 });
    const { phase } = await turn();
    expect(phase).toBe(RunPhase.RUN_COMPLETED);
    expect(parentCalls.map((transcript) => transcript.some(isAdvisory)), "the parent's call after the delegation").toEqual([false, advised]);
  });

  it("a turn that resumes inside the sub-agent prices the calls it makes at the sub-agent's rates (sqlite)", async () => {
    const helperCall: ScriptedToolCall = { id: "call-sub-exec", name: "execute", args: { command: "echo forty-two" } };
    const { record, turn } = arrange({ parent: CHEAP, helper: DEAR, helperCall, checkpointer: "sqlite" });

    const paused = await turn(0);
    expect(paused.phase).toBe(RunPhase.RUN_WAITING_FOR_APPROVAL);
    expect(paused.usage.estimatedCostUsd).toBeCloseTo(priceOf(CHEAP, DELEGATING) + priceOf(DEAR, PROPOSING), 6);
    expect(record.decideWaitingToolCalls(ApprovalAction.APPROVE, "2026-01-01T00:00:30.000Z")).toBe(1);

    // The resumed turn starts a fresh count (`usage-accumulator.ts`).
    const resumed = await turn(1);
    expect(resumed.phase).toBe(RunPhase.RUN_COMPLETED);
    expect(resumed.usage.estimatedCostUsd).toBeCloseTo(priceOf(DEAR, ANSWERING) + priceOf(CHEAP, CLOSING), 6);
  });
});
