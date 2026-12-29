/**
 * Pins the pricing lookup and cost arithmetic (`model-pricing.ts`): the turn
 * cost over disjoint token buckets, the long-prompt price step (stigmer#3131),
 * the fallback pricing for an unknown model and the one log line naming its
 * rate (stigmer#2548), a prefixed name priced by the row it names
 * (`catalog-name.ts`), the pricing table's failure caching, the lookup
 * following the table past a failed first fetch, one turn's rates by model,
 * held for the turn (stigmer#1121), a model named by its provider's id
 * priced by its row (the name `getDefaultModel` gives a run that names no
 * model), and how the table parses a step.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { computeTurnCost, getModelPricing } from "../model-pricing.js";
import {
  getPricingTable,
  _resetPricingCache,
  DEFAULT_PRICING,
  type ModelPricing,
} from "../model-pricing-data.js";

describe("computeTurnCost", () => {
  const testPricing: ModelPricing = {
    model: "test-model",
    displayName: "Test Model",
    costTier: "standard",
    inputPricePerMillion: 3.0,
    outputPricePerMillion: 15.0,
    cacheWritePricePerMillion: 3.75,
    cacheReadPricePerMillion: 0.30,
  };

  it("computes cost from input and output tokens", () => {
    // 1000 input * $3/M = $0.003
    // 500 output * $15/M = $0.0075
    const cost = computeTurnCost(testPricing, 1000, 500, 0, 0);
    expect(cost).toBeCloseTo(0.0105, 6);
  });

  it("includes cache token costs", () => {
    const cost = computeTurnCost(testPricing, 0, 0, 1_000_000, 1_000_000);
    expect(cost).toBeCloseTo(3.75 + 0.30, 6);
  });

  it("returns zero for zero tokens", () => {
    const cost = computeTurnCost(testPricing, 0, 0, 0, 0);
    expect(cost).toBe(0);
  });

  it("handles large token counts", () => {
    // 1M input * $3/M = $3.00
    const cost = computeTurnCost(testPricing, 1_000_000, 0, 0, 0);
    expect(cost).toBeCloseTo(3.0, 6);
  });
});

describe("computeTurnCost with a long-prompt step (#3131)", () => {
  // Claude Haiku 5.5's published shape: five times the rates above 100,000
  // prompt tokens, for every token class.
  const stepped: ModelPricing = {
    model: "stepped-model",
    displayName: "Stepped Model",
    costTier: "economy",
    inputPricePerMillion: 0.1,
    outputPricePerMillion: 0.5,
    cacheWritePricePerMillion: 0.125,
    cacheReadPricePerMillion: 0.01,
    longContext: {
      thresholdTokens: 100_000,
      inputPricePerMillion: 0.5,
      outputPricePerMillion: 2.5,
      cacheWritePricePerMillion: 0.625,
      cacheReadPricePerMillion: 0.05,
    },
  };

  it("prices a call over the threshold at the step's rates", () => {
    expect(computeTurnCost(stepped, 150_000, 0, 0, 0)).toBeCloseTo(0.075, 9);
    expect(computeTurnCost(stepped, 150_000, 1_000, 0, 0)).toBeCloseTo(0.075 + 0.0025, 9);
  });

  it("prices a call of exactly the threshold at the base rates", () => {
    expect(computeTurnCost(stepped, 100_000, 1_000, 0, 0)).toBeCloseTo(0.01 + 0.0005, 9);
  });

  it("counts cache reads and writes toward the prompt, and steps every class", () => {
    // 40k uncached + 10k written + 60k read = 110k prompt: over the line.
    const cost = computeTurnCost(stepped, 40_000, 2_000, 10_000, 60_000);
    const expected = (40_000 * 0.5 + 2_000 * 2.5 + 10_000 * 0.625 + 60_000 * 0.05) / 1_000_000;
    expect(cost).toBeCloseTo(expected, 9);
  });

  it("takes an explicit prompt length for counts that are not one call's", () => {
    // Output no call carried, priced at the prompt it ran beside.
    expect(computeTurnCost(stepped, 0, 1_000, 0, 0, 150_000)).toBeCloseTo(0.0025, 9);
    expect(computeTurnCost(stepped, 0, 1_000, 0, 0, 90_000)).toBeCloseTo(0.0005, 9);
  });

  it("leaves a model with no step at one rate at every length", () => {
    const flat: ModelPricing = { ...stepped, longContext: undefined };
    expect(computeTurnCost(flat, 150_000, 0, 0, 0)).toBeCloseTo(0.015, 9);
  });
});

describe("getModelPricing", () => {
  it("returns DEFAULT_PRICING for unknown models", () => {
    const pricing = getModelPricing("some-unknown-model");
    expect(pricing.model).toBe("some-unknown-model");
    expect(pricing.inputPricePerMillion).toBe(1.25);
    expect(pricing.outputPricePerMillion).toBe(6.0);
  });

  it("overrides model field in fallback pricing", () => {
    const pricing = getModelPricing("custom-model");
    expect(pricing.model).toBe("custom-model");
  });
});

describe("getModelPricing over a loaded table", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  const hydrogen = {
    id: "gemini-4-hydrogen",
    displayName: "Gemini 4 Hydrogen",
    provider: "google",
    harness: "stigmer",
    costTier: "standard",
    pricing: {
      inputPricePerMillion: 1.5,
      outputPricePerMillion: 7.5,
      cacheWritePricePerMillion: 1.5,
      cacheReadPricePerMillion: 0.075,
    },
  };

  const registryHoldingHydrogen = () =>
    new Response(JSON.stringify({ models: [hydrogen] }), { status: 200, headers: { "Content-Type": "application/json" } });

  /** A fresh copy of the pricer over a table holding only Gemini 4 Hydrogen: the module keeps its lookup and its log for the process. */
  async function loadedPricer(): Promise<typeof import("../model-pricing.js")> {
    vi.resetModules();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(registryHoldingHydrogen());
    const pricer = await import("../model-pricing.js");
    await pricer.ensureLoaded();
    return pricer;
  }

  /** Every `console.warn` line that names the default rate. */
  function defaultRateLines(warn: { mock: { calls: unknown[][] } }): string[] {
    return warn.mock.calls.map((c) => String(c[0])).filter((line) => line.includes("has no catalog price"));
  }

  it("prices a prefixed name at its row's rates, never the default's", async () => {
    const pricer = await loadedPricer();
    const pricing = pricer.getModelPricing("google:gemini-4-hydrogen");
    expect(pricing.model).toBe("gemini-4-hydrogen");
    expect(pricing.outputPricePerMillion).toBe(7.5);
  });

  it("prices a prefix of another provider than the row's at the default", async () => {
    const pricer = await loadedPricer();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(pricer.getModelPricing("openai:gemini-4-hydrogen").outputPricePerMillion).toBe(DEFAULT_PRICING.outputPricePerMillion);
  });

  it("names the default rate once per unpriced model, and never for a priced one (#2548)", async () => {
    const pricer = await loadedPricer();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    pricer.getModelPricing("openai:llama-3.3-70b");
    pricer.getModelPricing("openai:llama-3.3-70b");
    pricer.getModelPricing("gemini-4-hydrogen");
    pricer.getModelPricing("openai:qwen-3-32b");

    expect(defaultRateLines(warn)).toEqual([
      '[PRICING] model "openai:llama-3.3-70b" has no catalog price; the cost cap and eval cost count it at the default rate ($1.25 input, $6.00 output per million tokens)',
      '[PRICING] model "openai:qwen-3-32b" has no catalog price; the cost cap and eval cost count it at the default rate ($1.25 input, $6.00 output per million tokens)',
    ]);
  });

  it("blames no model while the registry is unreachable: the table's own warning says so", async () => {
    vi.resetModules();
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network error"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const pricer = await import("../model-pricing.js");
    await pricer.ensureLoaded();

    expect(pricer.getModelPricing("gemini-4-hydrogen").outputPricePerMillion).toBe(DEFAULT_PRICING.outputPricePerMillion);
    expect(defaultRateLines(warn)).toEqual([]);
  });

  it("prices at the catalog's rates once the registry answers after a failed first fetch, not the default for the runner's life", async () => {
    vi.resetModules();
    vi.spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new Error("network error"))
      .mockResolvedValueOnce(registryHoldingHydrogen());
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const pricer = await import("../model-pricing.js");
    const data = await import("../model-pricing-data.js");

    await pricer.ensureLoaded();
    expect(pricer.getModelPricing("gemini-4-hydrogen").outputPricePerMillion).toBe(DEFAULT_PRICING.outputPricePerMillion);

    // The table module's failure cache lapses (a minute in production).
    data._resetPricingCache();
    await pricer.ensureLoaded();
    expect(pricer.getModelPricing("gemini-4-hydrogen").outputPricePerMillion).toBe(7.5);
  });
});

describe("turnPricing: one turn's rates, by model (#1121)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  const row = (id: string, inputPricePerMillion: number) => ({
    id,
    displayName: id,
    provider: "anthropic",
    costTier: "standard",
    pricing: { inputPricePerMillion, outputPricePerMillion: inputPricePerMillion * 5, cacheWritePricePerMillion: inputPricePerMillion, cacheReadPricePerMillion: 0 },
  });

  const registryPricing = (parent: number, helper: number) =>
    new Response(JSON.stringify({ models: [row("parent-model", parent), row("helper-model", helper)] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });

  it("prices a call that names no model at the turn's own, one that does at that model's, and an unlisted one at the default", async () => {
    vi.resetModules();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(registryPricing(1, 10));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const pricer = await import("../model-pricing.js");
    await pricer.ensureLoaded();

    const pricingOf = pricer.turnPricing("parent-model");
    expect(pricingOf().inputPricePerMillion).toBe(1);
    expect(pricingOf("parent-model").inputPricePerMillion).toBe(1);
    expect(pricingOf("helper-model").inputPricePerMillion).toBe(10);
    expect(pricingOf("openai:llama-3.3-70b").inputPricePerMillion).toBe(DEFAULT_PRICING.inputPricePerMillion);
  });

  it("keeps a running turn's rates when the table refreshes, the models it has not priced yet included", async () => {
    vi.resetModules();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(registryPricing(1, 10)).mockResolvedValueOnce(registryPricing(2, 20));
    const pricer = await import("../model-pricing.js");
    const data = await import("../model-pricing-data.js");
    await pricer.ensureLoaded();
    const running = pricer.turnPricing("parent-model");

    // The table's hour lapses, and another turn's setup refreshes it.
    data._resetPricingCache();
    await pricer.ensureLoaded();

    const next = pricer.turnPricing("parent-model");
    expect([running(), running("helper-model")].map((rates) => rates.inputPricePerMillion)).toEqual([1, 10]);
    expect([next(), next("helper-model")].map((rates) => rates.inputPricePerMillion)).toEqual([2, 20]);
  });
});

describe("getModelPricing for a model named by its provider's id", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  const row = (id: string, apiModelId: string | undefined, inputPricePerMillion: number) => ({
    id,
    ...(apiModelId === undefined ? {} : { apiModelId }),
    displayName: id,
    provider: "anthropic",
    harness: "stigmer",
    costTier: "standard",
    pricing: { inputPricePerMillion, outputPricePerMillion: inputPricePerMillion * 5, cacheWritePricePerMillion: inputPricePerMillion, cacheReadPricePerMillion: 0 },
  });

  /** A fresh copy of the pricer over `rows`: the module keeps its lookup and its log for the process. */
  async function pricerOver(...rows: object[]): Promise<typeof import("../model-pricing.js")> {
    vi.resetModules();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ models: rows }), { status: 200, headers: { "Content-Type": "application/json" } }),
    );
    const pricer = await import("../model-pricing.js");
    await pricer.ensureLoaded();
    return pricer;
  }

  it("prices the provider's id at its row's rates, and names no default rate for it", async () => {
    const pricer = await pricerOver(row("claude-sonnet-4.6", "claude-sonnet-4-6", 3));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const pricing = pricer.getModelPricing("claude-sonnet-4-6");
    expect(pricing.model).toBe("claude-sonnet-4.6");
    expect([pricing.inputPricePerMillion, pricing.outputPricePerMillion]).toEqual([3, 15]);
    expect(pricer.getModelPricing("claude-sonnet-4.6")).toBe(pricing);
    expect(warn).not.toHaveBeenCalled();
  });

  it("prices a turn on the provider's id, and a call of it that names that id, at the row's rates", async () => {
    const pricer = await pricerOver(row("claude-sonnet-4.6", "claude-sonnet-4-6", 3));
    const pricingOf = pricer.turnPricing("claude-sonnet-4-6");
    expect(pricingOf().inputPricePerMillion).toBe(3);
    expect(pricingOf("claude-sonnet-4-6").inputPricePerMillion).toBe(3);
  });

  it("prices a prefixed provider's id by the row it names, and another provider's prefix at the default", async () => {
    const pricer = await pricerOver(row("claude-sonnet-4.6", "claude-sonnet-4-6", 3));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(pricer.getModelPricing("anthropic:claude-sonnet-4-6").inputPricePerMillion).toBe(3);
    expect(pricer.getModelPricing("openai:claude-sonnet-4-6").inputPricePerMillion).toBe(DEFAULT_PRICING.inputPricePerMillion);
  });

  it("keeps an id for its own row when another row's provider id is the same name, in either order", async () => {
    const alias = row("model-latest", "model-1", 9);
    const own = row("model-1", undefined, 2);
    for (const rows of [[alias, own], [own, alias]]) {
      const pricer = await pricerOver(...rows);
      expect(pricer.getModelPricing("model-1").inputPricePerMillion).toBe(2);
      expect(pricer.getModelPricing("model-latest").inputPricePerMillion).toBe(9);
    }
  });

  it("prices both ids of a model two engines' sections list at one row's rates", async () => {
    const pricer = await pricerOver(row("claude-sonnet-4.6", "claude-sonnet-4-6", 3), { ...row("claude-sonnet-4.6", "claude-sonnet-4-6", 4), harness: "claude" });
    expect(pricer.getModelPricing("claude-sonnet-4-6")).toBe(pricer.getModelPricing("claude-sonnet-4.6"));
  });

  it("still counts a name no row lists by either id at the default rate", async () => {
    const pricer = await pricerOver(row("claude-sonnet-4.6", "claude-sonnet-4-6", 3));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(pricer.getModelPricing("claude-sonnet-4-6-20260101").inputPricePerMillion).toBe(DEFAULT_PRICING.inputPricePerMillion);
  });
});

describe("getPricingTable failure caching (#468)", () => {
  beforeEach(() => {
    _resetPricingCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    _resetPricingCache();
    vi.useRealTimers();
  });

  const registryResponse = () =>
    new Response(
      JSON.stringify({
        models: [
          {
            id: "claude-sonnet-4-6",
            displayName: "Claude Sonnet",
            costTier: "standard",
            pricing: {
              inputPricePerMillion: 3.0,
              outputPricePerMillion: 15.0,
              cacheWritePricePerMillion: 3.75,
              cacheReadPricePerMillion: 0.3,
            },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );

  it("retries after the short failure TTL instead of pinning DEFAULT_PRICING for an hour", async () => {
    // The model-registry.ts failure-cache policy, applied here: wrong default
    // rates for cost tracking must not persist a full success TTL.
    vi.useFakeTimers();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new Error("network error"))
      .mockResolvedValueOnce(registryResponse());

    // First call fails and degrades to the default table.
    expect((await getPricingTable())[0]).toBe(DEFAULT_PRICING);

    // Within the failure TTL the fallback stays cached (no refetch).
    vi.advanceTimersByTime(30_000);
    expect((await getPricingTable())[0]).toBe(DEFAULT_PRICING);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Past the failure TTL the registry is refetched and real rates recover.
    vi.advanceTimersByTime(31_000);
    expect((await getPricingTable())[0]?.model).toBe("claude-sonnet-4-6");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});

describe("getPricingTable parses a long-prompt step (#3131)", () => {
  beforeEach(() => {
    _resetPricingCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    _resetPricingCache();
  });

  const base = {
    inputPricePerMillion: 0.1,
    outputPricePerMillion: 0.5,
    cacheWritePricePerMillion: 0.125,
    cacheReadPricePerMillion: 0.01,
  };
  const step = {
    thresholdTokens: 100_000,
    inputPricePerMillion: 0.5,
    outputPricePerMillion: 2.5,
    cacheWritePricePerMillion: 0.625,
    cacheReadPricePerMillion: 0.05,
  };
  const serve = (longContext: unknown) =>
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          models: [
            { id: "stepped-model", displayName: "Stepped", pricing: { ...base, longContext } },
            { id: "flat-model", displayName: "Flat", pricing: base },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

  it("carries a well-formed step and leaves a flat model without one", async () => {
    serve(step);
    const table = await getPricingTable();
    expect(table.find((p) => p.model === "stepped-model")?.longContext).toEqual(step);
    expect(table.find((p) => p.model === "flat-model")?.longContext).toBeUndefined();
  });

  it.each([
    ["a zero threshold", { ...step, thresholdTokens: 0 }],
    ["a fractional threshold", { ...step, thresholdTokens: 100_000.5 }],
    ["a negative rate", { ...step, outputPricePerMillion: -1 }],
    ["a missing rate", { thresholdTokens: 100_000, inputPricePerMillion: 0.5 }],
    ["a string rate", { ...step, inputPricePerMillion: "0.5" }],
    ["a non-object", 100_000],
  ])("drops a step with %s, warns once naming the model, and keeps the base rates", async (_label, bad) => {
    serve(bad);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const table = await getPricingTable();
    const entry = table.find((p) => p.model === "stepped-model");
    expect(entry?.longContext).toBeUndefined();
    expect(entry?.inputPricePerMillion).toBe(0.1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("stepped-model");
  });
});
