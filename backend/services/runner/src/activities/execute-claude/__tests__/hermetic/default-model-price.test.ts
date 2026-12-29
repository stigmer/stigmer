/**
 * Hermetic: a turn that names no model is priced at the rates of the model
 * it runs on, on the real engine, as it is on the Stigmer harness
 * (`execute-deep-agent/__tests__/hermetic/default-model-price.test.ts`).
 *
 * Such a turn runs on the registry's default (`getDefaultModel`), which
 * answers the default row's `apiModelId`: `claude-sonnet-4-6` for the row
 * `claude-sonnet-4.6`. The pricing table listed that row by its `id` alone,
 * so the model a run gets without choosing was the one counted at
 * `DEFAULT_PRICING`, $1.25 and $6 per million tokens where the row says $3
 * and $15, and a cost cap let two and a half times its money through.
 *
 * The estimate is what the cap is enforced over, so both are pinned: the
 * figure, and a cap that lies between the two prices of one call. The
 * control names the same model by its registry id, which was always priced
 * by its row.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";

vi.mock("../../../../client/stigmer-client.js", async () =>
  (await import("../../../../__test-utils__/hermetic-activity.js")).hermeticStigmerClientModule(),
);

import { ScriptedClock, createHermeticEnvironment } from "../../../../__test-utils__/hermetic-activity.js";
import { FIXTURE_CLAUDE_API_MODEL, FIXTURE_CLAUDE_MODEL } from "../../../../__test-utils__/model-registry-fixture.js";
import { DEFAULT_PRICING } from "../../../../shared/model-pricing-data.js";
import { anthropicText } from "../../__test-utils__/claude-wire.js";
import { claudeExecutionRecord, claudeScenarioFile } from "../../__test-utils__/hermetic-claude.js";

/** The one call's bill: $0.66 at the fixture's Claude row ($3 and $15), $0.274 at the default rate. */
const ANSWERING = { inputTokens: 200_000, outputTokens: 4_000 };
const AT_THE_ROW = (ANSWERING.inputTokens * 3 + ANSWERING.outputTokens * 15) / 1_000_000;
const AT_THE_DEFAULT =
  (ANSWERING.inputTokens * DEFAULT_PRICING.inputPricePerMillion + ANSWERING.outputTokens * DEFAULT_PRICING.outputPricePerMillion) / 1_000_000;
/** A cap the call is over at its row's rates and under at the default rate. */
const CAP_BETWEEN = 0.5;

const env = createHermeticEnvironment();
const file = claudeScenarioFile(env, new ScriptedClock());

describe("ExecuteClaude hermetic — the price of a turn that names no model", () => {
  beforeAll(() => file.start());
  afterAll(() => file.stop());

  /** One turn of one answer; `modelName` is `""` for a turn whose settings name no model. */
  async function run(modelName: string, maxCostUsd = 0) {
    const record = claudeExecutionRecord({ message: "Say hello.", modelName, maxCostUsd });
    await file.run(record, () => anthropicText("Hello.", ANSWERING));
    const status = record.lastFullStatus!;
    return { phase: status.phase, stopCause: status.stopCause, usage: status.streamingUsage!, asked: file.wire().conversations.map((c) => c.model) };
  }

  it("the cap's two readings of the call are apart, so a wrong rate cannot pass by being close", () => {
    expect(AT_THE_DEFAULT).toBeLessThan(CAP_BETWEEN);
    expect(AT_THE_ROW).toBeGreaterThan(CAP_BETWEEN);
  });

  it("control: a turn that names the model by its registry id is priced at its row's rates", async () => {
    const { phase, usage } = await run(FIXTURE_CLAUDE_MODEL);
    expect(phase).toBe(RunPhase.RUN_COMPLETED);
    expect(usage.estimatedCostUsd).toBeCloseTo(AT_THE_ROW, 6);
  });

  it("a turn that names no model runs on the default and is priced at that model's rates, not the default rate", async () => {
    const { phase, usage, asked } = await run("");
    expect(phase).toBe(RunPhase.RUN_COMPLETED);
    expect(asked, "the turn really runs on the registry's default").toEqual([FIXTURE_CLAUDE_API_MODEL]);
    expect(usage.estimatedCostUsd).toBeCloseTo(AT_THE_ROW, 6);
  });

  it("a $0.50 cap stops a turn that names no model once its call has spent $0.66", async () => {
    const { stopCause } = await run("", CAP_BETWEEN);
    expect(stopCause).toBe("budget_reached");
  });
});
