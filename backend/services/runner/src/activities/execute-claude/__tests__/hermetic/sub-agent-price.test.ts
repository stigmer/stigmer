/**
 * Hermetic: a sub-agent on a model of its own is priced at that model's
 * rates, on the real engine (stigmer#1121), as it is on the Stigmer harness
 * (`execute-deep-agent/__tests__/hermetic/sub-agent-price.test.ts`).
 *
 * The estimate is what the cost cap is enforced over. Two models a factor of
 * ten apart, each once as the turn's and once as the sub-agent's, so a wrong
 * rate cannot pass by being close. The control has the sub-agent name the
 * turn's own model: the engine then keeps one figure for the two, and the
 * main loop's output, reported call by call, must not be read out of it again.
 *
 * What only the real engine shows, and `usage.ts` stands on: a sub-agent's
 * message carries the type it was defined as, and a result's `modelUsage` is
 * keyed by the id the engine asked for. The provider answers under a dated
 * form of that id throughout, which neither may depend on.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";

vi.mock("../../../../client/stigmer-client.js", async () =>
  (await import("../../../../__test-utils__/hermetic-activity.js")).hermeticStigmerClientModule(),
);

import { ScriptedClock, createHermeticEnvironment } from "../../../../__test-utils__/hermetic-activity.js";
import { savedAgentFixture } from "../../../../__test-utils__/execution-record-fixture.js";
import { FIXTURE_CLAUDE_MODEL, REGISTRY_DOCUMENT } from "../../../../__test-utils__/model-registry-fixture.js";
import { anthropicText, anthropicToolUses, type TokenUsageOptions } from "../../__test-utils__/claude-wire.js";
import { FIXTURE, claudeExecutionRecord, claudeScenarioFile } from "../../__test-utils__/hermetic-claude.js";

const CHEAP = FIXTURE_CLAUDE_MODEL;
const DEAR = "claude-opus-4.6";
/** Dollars per million input and output tokens. */
const RATES: Record<string, readonly [number, number]> = { [CHEAP]: [3, 15], [DEAR]: [30, 150] };

const DOCUMENT = {
  models: [
    ...REGISTRY_DOCUMENT.models,
    {
      ...REGISTRY_DOCUMENT.models[1],
      id: DEAR,
      apiModelId: "claude-opus-4-6",
      displayName: "Claude Opus 4.6 (hermetic fixture)",
      pricing: { inputPricePerMillion: 30, outputPricePerMillion: 150, cacheWritePricePerMillion: 37.5, cacheReadPricePerMillion: 3 },
    },
  ],
};

const HELPER_INSTRUCTIONS = "You are the hermetic helper. Answer in one line.";
/** What each call bills: the main loop's two, and the helper's one. */
const DELEGATING = { inputTokens: 1_000, outputTokens: 60 };
const CLOSING = { inputTokens: 2_000, outputTokens: 40 };
const ANSWERING = { inputTokens: 200_000, outputTokens: 4_000 };

/** What `calls` cost on `model`: $6.60 for the helper's answer on the dear one, $0.66 on the cheap one. */
const priceOf = (model: string, ...calls: Required<Pick<TokenUsageOptions, "inputTokens" | "outputTokens">>[]): number =>
  calls.reduce((sum, usage) => sum + (usage.inputTokens * RATES[model]![0] + usage.outputTokens * RATES[model]![1]) / 1_000_000, 0);

const env = createHermeticEnvironment();
const file = claudeScenarioFile(env, new ScriptedClock(), {}, [], DOCUMENT);

describe("ExecuteClaude hermetic — the price of a sub-agent on its own model", () => {
  beforeAll(() => file.start());
  afterAll(() => file.stop());

  /** One turn on `turnModel` whose main agent delegates once to a helper on `helperModel`. */
  async function run(turnModel: string, helperModel: string, maxCostUsd = 0) {
    const helper = savedAgentFixture(
      "helper",
      { description: "Looks up fixture values.", instructions: HELPER_INSTRUCTIONS, harness: Harness.CLAUDE, tools: ["Read"], runConfig: { modelName: helperModel } },
      FIXTURE.org,
    );
    const record = claudeExecutionRecord({ message: "Ask the helper.", modelName: turnModel, subagents: [helper], maxCostUsd });
    await file.run(record, (c) => {
      const answer = c.system.includes(HELPER_INSTRUCTIONS)
        ? anthropicText("Forty-two.", ANSWERING)
        : c.issued.has("toolu_delegate")
          ? anthropicText("It is forty-two.", CLOSING)
          : anthropicToolUses([{ toolCallId: "toolu_delegate", toolName: "Agent", toolInput: { description: "look it up", prompt: "Look it up.", subagent_type: "helper" } }], DELEGATING);
      return { ...answer, model: `${c.model}-20260101` };
    });
    const status = record.lastFullStatus!;
    return { phase: status.phase, stopCause: status.stopCause, usage: status.streamingUsage!, asked: file.wire().conversations.map((c) => c.model) };
  }

  it("control: a sub-agent that names the turn's own model is priced with it, every output counted once", async () => {
    const { phase, usage } = await run(CHEAP, CHEAP);
    expect(phase).toBe(RunPhase.RUN_COMPLETED);
    expect(Number(usage.inputTokens)).toBe(DELEGATING.inputTokens + ANSWERING.inputTokens + CLOSING.inputTokens);
    expect(Number(usage.outputTokens)).toBe(DELEGATING.outputTokens + ANSWERING.outputTokens + CLOSING.outputTokens);
    expect(usage.estimatedCostUsd).toBeCloseTo(priceOf(CHEAP, DELEGATING, ANSWERING, CLOSING), 6);
  });

  it.each([
    [CHEAP, DEAR, ["claude-sonnet-4-6", "claude-opus-4-6", "claude-sonnet-4-6"]],
    [DEAR, CHEAP, ["claude-opus-4-6", "claude-sonnet-4-6", "claude-opus-4-6"]],
  ])("a %s turn's sub-agent on %s is priced at its own rates, and the summary names the turn's model", async (turnModel, helperModel, askedOf) => {
    const { usage, asked } = await run(turnModel, helperModel);
    expect(asked, "the sub-agent really runs on its own model").toEqual(askedOf);
    expect(Number(usage.outputTokens)).toBe(DELEGATING.outputTokens + ANSWERING.outputTokens + CLOSING.outputTokens);
    expect(usage.estimatedCostUsd).toBeCloseTo(priceOf(turnModel, DELEGATING, CLOSING) + priceOf(helperModel, ANSWERING), 6);
    expect(usage.model).toBe(turnModel);
  });

  it("a $2 cap stops the turn once its sub-agent's call has spent $6", async () => {
    const { stopCause } = await run(CHEAP, DEAR, 2);
    expect(stopCause).toBe("budget_reached");
  });

  it("a $2 cap lets the turn finish when its sub-agent spent $0.66", async () => {
    const { phase, stopCause } = await run(DEAR, CHEAP, 2);
    expect(stopCause).toBe("");
    expect(phase).toBe(RunPhase.RUN_COMPLETED);
  });
});
