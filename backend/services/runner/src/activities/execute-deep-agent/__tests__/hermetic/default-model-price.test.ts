/**
 * Hermetic: a turn that names no model is priced at the rates of the model
 * it runs on, through the real `ExecuteDeepAgent` activity, as it is on the
 * Claude engine (`execute-claude/__tests__/hermetic/default-model-price.test.ts`).
 *
 * Such a turn runs on the registry's default (`getDefaultModel`), which
 * answers the default row's `apiModelId` where the row carries one. The
 * pricing table listed a row by its `id` alone, so the default model, the
 * one a run gets without choosing, was counted at `DEFAULT_PRICING`: for the
 * catalog's `claude-sonnet-4.6` ($3 and $15 per million tokens) $1.25 and
 * $6, and a cost cap let two and a half times its money through.
 *
 * The hermetic fixture's Stigmer row carries no `apiModelId`, so its default
 * is its `id` and was always priced. This document's default is a row shaped
 * as the catalog's is: an `id` with a dot, a provider's id with a dash.
 *
 * The estimate is what the cap is enforced over, so both are pinned: the
 * figure, and a cap that lies between the two prices of one call. The
 * control names the same model by its registry id.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";

vi.mock("../../../../shared/model-client.js", async () =>
  (await import("../../__test-utils__/scripted-model-module.js")).scriptedModelClientModule(),
);
vi.mock("../../../../client/stigmer-client.js", async () =>
  (await import("../../../../__test-utils__/hermetic-activity.js")).hermeticStigmerClientModule(),
);

import { ScriptedClock, createHermeticEnvironment, type HermeticEnvironment } from "../../../../__test-utils__/hermetic-activity.js";
import { REGISTRY_DOCUMENT, stubRegistryFetch } from "../../../../__test-utils__/model-registry-fixture.js";
import { DEFAULT_PRICING } from "../../../../shared/model-pricing-data.js";
import { beginDeepAgentScenario, deepAgentExecutionRecord, runDeepAgentTurn } from "../../__test-utils__/hermetic-deep-agent.js";
import { recordedModelBuilds } from "../../__test-utils__/scripted-model-module.js";

const DEFAULT_MODEL = "claude-sonnet-4.6";
const DEFAULT_API_MODEL = "claude-sonnet-4-6";

/** The fixture's rows after a featured standard row for the Stigmer harness, which the default is read from. */
const DOCUMENT = {
  models: [
    {
      ...REGISTRY_DOCUMENT.models[0],
      id: DEFAULT_MODEL,
      apiModelId: DEFAULT_API_MODEL,
      displayName: "Claude Sonnet 4.6 (hermetic fixture)",
      pricing: { inputPricePerMillion: 3, outputPricePerMillion: 15, cacheWritePricePerMillion: 3.75, cacheReadPricePerMillion: 0.3 },
    },
    ...REGISTRY_DOCUMENT.models.map((row) => ({ ...row, featured: false })),
  ],
};

/** The one call's bill: $0.66 at the row's rates, $0.274 at the default rate. */
const ANSWERING = { inputTokens: 200_000, outputTokens: 4_000 };
const AT_THE_ROW = (ANSWERING.inputTokens * 3 + ANSWERING.outputTokens * 15) / 1_000_000;
const AT_THE_DEFAULT =
  (ANSWERING.inputTokens * DEFAULT_PRICING.inputPricePerMillion + ANSWERING.outputTokens * DEFAULT_PRICING.outputPricePerMillion) / 1_000_000;
/** A cap the call is over at its row's rates and under at the default rate. */
const CAP_BETWEEN = 0.5;

describe("ExecuteDeepAgent hermetic — the price of a turn that names no model", () => {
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

  /** One turn of one answer; `modelName` is `""` for a turn whose settings name no model. */
  async function run(modelName: string, maxCostUsd = 0) {
    clock.reset();
    const record = deepAgentExecutionRecord({ message: "Say hello.", modelName, maxCostUsd });
    const scenario = beginDeepAgentScenario({ env, clock, record, script: () => () => ({ text: "Hello.", usage: ANSWERING }) });
    await runDeepAgentTurn(scenario);
    const { phase, stopCause, streamingUsage } = record.lastFullStatus!;
    return { phase, stopCause, usage: streamingUsage!, built: recordedModelBuilds().map((build) => build.modelName) };
  }

  it("the cap's two readings of the call are apart, so a wrong rate cannot pass by being close", () => {
    expect(AT_THE_DEFAULT).toBeLessThan(CAP_BETWEEN);
    expect(AT_THE_ROW).toBeGreaterThan(CAP_BETWEEN);
  });

  it("control: a turn that names the model by its registry id is priced at its row's rates", async () => {
    const { phase, usage } = await run(DEFAULT_MODEL);
    expect(phase).toBe(RunPhase.RUN_COMPLETED);
    expect(usage.estimatedCostUsd).toBeCloseTo(AT_THE_ROW, 6);
  });

  it("a turn that names no model runs on the default and is priced at that model's rates, not the default rate", async () => {
    const { phase, usage, built } = await run("");
    expect(phase).toBe(RunPhase.RUN_COMPLETED);
    expect(built, "the turn really runs on the registry's default, by the provider's id").toContain(DEFAULT_API_MODEL);
    expect(usage.estimatedCostUsd).toBeCloseTo(AT_THE_ROW, 6);
  });

  it("a $0.50 cap stops a turn that names no model once its call has spent $0.66", async () => {
    const { stopCause } = await run("", CAP_BETWEEN);
    expect(stopCause).toBe("budget_reached");
  });
});
