import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  getSummarizationModel,
  getEconomyModel,
  getDefaultModel,
  getModelVisionCapability,
  getRequestProfile,
  isModelListedFor,
  resolveToApiModelId,
  _resetRegistryCache,
  registryIdOf,
} from "../model-registry.js";

/** The platform proxy a runner may be given, as config or as `STIGMER_PROXY_ENDPOINT`. */
const PROXY = "https://api.stigmer.ai";

describe("getSummarizationModel", () => {
  beforeEach(() => {
    _resetRegistryCache();
    vi.restoreAllMocks();
    // Direct mode on OpenAI's own address unless a case says otherwise.
    vi.stubEnv("STIGMER_PROXY_ENDPOINT", "");
    vi.stubEnv("OPENAI_BASE_URL", "");
  });

  afterEach(() => {
    _resetRegistryCache();
    vi.unstubAllEnvs();
  });

  it("returns gpt-4o-mini for an OpenAI model", async () => {
    mockRegistryResponse([
      { id: "gpt-4.1", provider: "openai", costTier: "standard", harness: "stigmer" },
      { id: "gpt-4o-mini", provider: "openai", costTier: "economy", harness: "stigmer" },
    ]);

    const result = await getSummarizationModel("gpt-4.1", null);
    expect(result).toBe("gpt-4o-mini");
  });

  it("returns claude-haiku-4.5 for an Anthropic model", async () => {
    mockRegistryResponse([
      { id: "claude-opus-4", provider: "anthropic", costTier: "premium", harness: "stigmer" },
      { id: "claude-haiku-4.5", provider: "anthropic", costTier: "economy", harness: "stigmer" },
    ]);

    const result = await getSummarizationModel("claude-opus-4", null);
    expect(result).toBe("claude-haiku-4.5");
  });

  it("resolves to the primary model itself for a single-model provider", async () => {
    // Fabricated provider: exercises generic same-provider economy resolution
    // for providers with exactly one (economy) model.
    mockRegistryResponse([
      { id: "solo-model-1", provider: "someprovider", costTier: "economy", harness: "stigmer" },
    ]);

    const result = await getSummarizationModel("solo-model-1", null);
    expect(result).toBe("solo-model-1");
  });

  it("never crosses providers: a model with no economy row of its provider is its own economy model", async () => {
    mockRegistryResponse([
      { id: "gpt-4.1", provider: "openai", costTier: "standard", harness: "stigmer" },
      { id: "claude-haiku-4.5", provider: "anthropic", costTier: "economy", harness: "stigmer" },
    ]);

    expect(await getSummarizationModel("gpt-4.1", null), "an OpenAI-only runner keeps its titles on OpenAI").toBe("gpt-4.1");
    expect(await getSummarizationModel("google:gemini-3-flash", null), "a Gemini-only runner keeps them on Google").toBe("google:gemini-3-flash");
    expect(await getSummarizationModel("unknown-model-xyz", null)).toBe("unknown-model-xyz");
  });

  it("places a turn that names no model by the harness's default model", async () => {
    mockRegistryResponse([
      { id: "claude-sonnet-4.6", apiModelId: "claude-sonnet-4-6", provider: "anthropic", costTier: "standard", harness: "stigmer" },
      { id: "claude-haiku-4.5", provider: "anthropic", costTier: "economy", harness: "stigmer" },
    ]);

    expect(await getSummarizationModel("", null)).toBe("claude-haiku-4.5");
    expect(await getSummarizationModel("default", null)).toBe("claude-haiku-4.5");
  });

  it("keeps a model the registry does not list as its own economy model, even when its provider has an economy row (#2549)", async () => {
    // An unlisted name is most often a model on the team's own endpoint,
    // which serves none of the catalog's rows; in proxy mode the runner
    // cannot tell it from a new provider model the catalog has not listed
    // yet. The turn's own model is the one its slot is known to serve; the
    // cost is a pricier title for a new provider model until it is listed.
    mockRegistryResponse([
      { id: "claude-haiku-4.5", provider: "anthropic", costTier: "economy", harness: "stigmer" },
      { id: "gemini-3-flash-lite", provider: "google", costTier: "economy", harness: "stigmer" },
      { id: "gpt-3.5-turbo", provider: "openai", costTier: "economy", harness: "stigmer" },
    ]);

    expect(await getSummarizationModel("google:gemini-3-pro", null)).toBe("google:gemini-3-pro");
    expect(await getSummarizationModel("openai:llama-3.3-70b", null), "a team's own model never asks its endpoint for gpt-3.5-turbo").toBe(
      "openai:llama-3.3-70b",
    );
    expect(await getSummarizationModel("openai:llama-3.3-70b", PROXY), "the same under the platform's proxy").toBe("openai:llama-3.3-70b");
  });

  it("keeps a listed OpenAI model as its own economy model when the runner's OpenAI slot is the team's own endpoint", async () => {
    mockRegistryResponse([
      { id: "gpt-4.1", provider: "openai", costTier: "standard", harness: "stigmer" },
      { id: "gpt-4o-mini", provider: "openai", costTier: "economy", harness: "stigmer" },
      { id: "claude-sonnet-4.6", provider: "anthropic", costTier: "standard", harness: "stigmer" },
      { id: "claude-haiku-4.5", provider: "anthropic", costTier: "economy", harness: "stigmer" },
    ]);
    vi.stubEnv("OPENAI_BASE_URL", "http://vllm.internal:8000/v1");

    expect(await getSummarizationModel("gpt-4.1", null), "the team's endpoint serves what the team named").toBe("gpt-4.1");
    expect(await getSummarizationModel("claude-sonnet-4.6", null), "another provider's slot is untouched").toBe("claude-haiku-4.5");

    vi.stubEnv("OPENAI_BASE_URL", "https://api.openai.com/v1");
    expect(await getSummarizationModel("gpt-4.1", null), "OpenAI's own address keeps the economy row").toBe("gpt-4o-mini");

    vi.stubEnv("OPENAI_BASE_URL", "http://vllm.internal:8000/v1");
    expect(await getSummarizationModel("gpt-4.1", PROXY), "a proxy the runner was given routes the slot, so the variable is inert").toBe("gpt-4o-mini");
    vi.stubEnv("STIGMER_PROXY_ENDPOINT", PROXY);
    expect(await getSummarizationModel("gpt-4.1", null), "and so does the proxy variable").toBe("gpt-4o-mini");
  });

  it("returns the primary model when registry fetch fails", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("network error"));

    const result = await getSummarizationModel("gpt-4.1", null);
    expect(result).toBe("gpt-4.1");
  });

  it("caches registry data across multiple calls", async () => {
    const fetchSpy = mockRegistryResponse([
      { id: "gpt-4.1", provider: "openai", costTier: "standard", harness: "stigmer" },
      { id: "gpt-4o-mini", provider: "openai", costTier: "economy", harness: "stigmer" },
    ]);

    await getSummarizationModel("gpt-4.1", null);
    await getSummarizationModel("gpt-4.1", null);
    await getSummarizationModel("gpt-4.1", null);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("prefers same-provider economy model over cross-provider", async () => {
    mockRegistryResponse([
      { id: "gpt-4.1", provider: "openai", costTier: "standard", harness: "stigmer" },
      { id: "gpt-4o-mini", provider: "openai", costTier: "economy", harness: "stigmer" },
      { id: "claude-haiku-4.5", provider: "anthropic", costTier: "economy", harness: "stigmer" },
    ]);

    const result = await getEconomyModel("gpt-4.1", null);
    expect(result).toBe("gpt-4o-mini");
  });

  it("only selects Stigmer harness models for extraction", async () => {
    mockRegistryResponse([
      { id: "claude-sonnet-4", provider: "anthropic", costTier: "standard", harness: "claude" },
      { id: "claude-haiku-4-5", provider: "anthropic", costTier: "economy", harness: "claude" },
      { id: "claude-haiku-4.5", provider: "anthropic", costTier: "economy", harness: "stigmer" },
    ]);

    const result = await getEconomyModel("claude-sonnet-4", null);
    expect(result).toBe("claude-haiku-4.5");
  });
});

describe("getDefaultModel", () => {
  beforeEach(() => {
    _resetRegistryCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    _resetRegistryCache();
  });

  it("returns apiModelId of featured+standard+Stigmer-harness model", async () => {
    mockRegistryResponse([
      { id: "claude-opus-4.6", provider: "anthropic", costTier: "premium", harness: "stigmer", featured: true },
      { id: "claude-sonnet-4.6", apiModelId: "claude-sonnet-4-6", provider: "anthropic", costTier: "standard", harness: "stigmer", featured: true },
      { id: "claude-haiku-4.5", provider: "anthropic", costTier: "economy", harness: "stigmer", featured: true },
    ]);

    const result = await getDefaultModel("stigmer");
    expect(result).toBe("claude-sonnet-4-6");
  });

  it("falls back to non-featured standard+stigmer when no featured model", async () => {
    mockRegistryResponse([
      { id: "claude-sonnet-4.6", apiModelId: "claude-sonnet-4-6", provider: "anthropic", costTier: "standard", harness: "stigmer" },
      { id: "claude-haiku-4.5", provider: "anthropic", costTier: "economy", harness: "stigmer" },
    ]);

    const result = await getDefaultModel("stigmer");
    expect(result).toBe("claude-sonnet-4-6");
  });

  it("returns hardcoded fallback when registry is empty", async () => {
    mockRegistryResponse([]);

    const result = await getDefaultModel("stigmer");
    expect(result).toBe("claude-sonnet-4-6");
  });

  it("returns hardcoded fallback when fetch fails", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("network error"));

    const result = await getDefaultModel("stigmer");
    expect(result).toBe("claude-sonnet-4-6");
  });

  it("respects registry ordering (first featured+standard+stigmer wins)", async () => {
    mockRegistryResponse([
      { id: "claude-sonnet-4.6", apiModelId: "claude-sonnet-4-6", provider: "anthropic", costTier: "standard", harness: "stigmer", featured: true },
      { id: "gpt-4.1", apiModelId: "gpt-4.1", provider: "openai", costTier: "standard", harness: "stigmer", featured: true },
    ]);

    const result = await getDefaultModel("stigmer");
    expect(result).toBe("claude-sonnet-4-6");
  });

  it("skips another harness's models", async () => {
    mockRegistryResponse([
      { id: "claude-sonnet-4-6", provider: "anthropic", costTier: "standard", harness: "claude", featured: true },
      { id: "gpt-4.1", apiModelId: "gpt-4.1", provider: "openai", costTier: "standard", harness: "stigmer" },
    ]);

    const result = await getDefaultModel("stigmer");
    expect(result).toBe("gpt-4.1");
  });

  it("reads each engine's own section: the Claude engine's default is its own row's", async () => {
    mockRegistryResponse([
      { id: "claude-sonnet-4.6", apiModelId: "claude-sonnet-4-6", provider: "anthropic", costTier: "standard", harness: "stigmer", featured: true },
      { id: "claude-sonnet-5", apiModelId: "claude-sonnet-5", provider: "anthropic", costTier: "standard", harness: "claude", featured: true },
    ]);

    expect(await getDefaultModel("claude")).toBe("claude-sonnet-5");
    expect(await getDefaultModel("stigmer")).toBe("claude-sonnet-4-6");
  });

  it("falls back to id when apiModelId is absent", async () => {
    mockRegistryResponse([
      { id: "gpt-4o-mini", provider: "openai", costTier: "standard", harness: "stigmer", featured: true },
    ]);

    const result = await getDefaultModel("stigmer");
    expect(result).toBe("gpt-4o-mini");
  });

  it("returns fallback when only economy and premium models exist", async () => {
    mockRegistryResponse([
      { id: "claude-opus-4.6", provider: "anthropic", costTier: "premium", harness: "stigmer", featured: true },
      { id: "claude-haiku-4.5", provider: "anthropic", costTier: "economy", harness: "stigmer", featured: true },
    ]);

    const result = await getDefaultModel("stigmer");
    expect(result).toBe("claude-sonnet-4-6");
  });
});

describe("resolveToApiModelId", () => {
  beforeEach(() => {
    _resetRegistryCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    _resetRegistryCache();
    vi.useRealTimers();
  });

  it("resolves a canonical registry id to the provider api id", async () => {
    mockRegistryResponse([
      { id: "claude-haiku-4.5", apiModelId: "claude-haiku-4-5-20251001", provider: "anthropic", costTier: "economy", harness: "stigmer" },
    ]);

    const result = await resolveToApiModelId("claude-haiku-4.5");
    expect(result).toBe("claude-haiku-4-5-20251001");
  });

  it("passes unknown ids through unchanged (provider api ids stay verbatim)", async () => {
    mockRegistryResponse([
      { id: "claude-haiku-4.5", apiModelId: "claude-haiku-4-5-20251001", provider: "anthropic", costTier: "economy", harness: "stigmer" },
    ]);

    const result = await resolveToApiModelId("claude-haiku-4-5-20251001");
    expect(result).toBe("claude-haiku-4-5-20251001");
  });

  it("degrades to pass-through when the registry fetch fails", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("network error"));

    const result = await resolveToApiModelId("claude-haiku-4.5");
    expect(result).toBe("claude-haiku-4.5");
  });

  it("recovers from a transient network failure without engaging the failure cache (#468)", async () => {
    // undici's retryable shape (TypeError) — the shared bounded-backoff loop
    // absorbs it, so resolution succeeds on the SAME call and the 60 s
    // degraded window never opens. Pre-#468 code failed the fetch outright.
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            models: [
              { id: "claude-haiku-4.5", apiModelId: "claude-haiku-4-5-20251001", provider: "anthropic", costTier: "economy", harness: "stigmer" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    expect(await resolveToApiModelId("claude-haiku-4.5")).toBe("claude-haiku-4-5-20251001");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("retries after the short failure TTL instead of caching the failure for an hour", async () => {
    vi.useFakeTimers();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new Error("network error"))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            models: [
              { id: "claude-haiku-4.5", apiModelId: "claude-haiku-4-5-20251001", provider: "anthropic", costTier: "economy", harness: "stigmer" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    // First call fails and degrades to pass-through.
    expect(await resolveToApiModelId("claude-haiku-4.5")).toBe("claude-haiku-4.5");

    // Within the failure TTL the empty result stays cached (no refetch).
    vi.advanceTimersByTime(30_000);
    expect(await resolveToApiModelId("claude-haiku-4.5")).toBe("claude-haiku-4.5");
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Past the failure TTL the registry is refetched and resolution recovers.
    vi.advanceTimersByTime(31_000);
    expect(await resolveToApiModelId("claude-haiku-4.5")).toBe("claude-haiku-4-5-20251001");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});

describe("getModelVisionCapability", () => {
  beforeEach(() => {
    _resetRegistryCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    _resetRegistryCache();
  });

  it("returns the explicit vision flag when the capabilities block is present", async () => {
    mockRegistryResponse([
      { id: "claude-sonnet-4.6", provider: "anthropic", costTier: "standard", harness: "stigmer", capabilities: { vision: true, toolUse: true } },
      { id: "llama3.1", provider: "ollama", costTier: "economy", harness: "stigmer", capabilities: { vision: false, toolUse: true } },
    ]);

    expect(await getModelVisionCapability("claude-sonnet-4.6")).toBe(true);
    _resetRegistryCache();
    mockRegistryResponse([
      { id: "llama3.1", provider: "ollama", costTier: "economy", harness: "stigmer", capabilities: { vision: false } },
    ]);
    expect(await getModelVisionCapability("llama3.1")).toBe(false);
  });

  it("returns undefined when the capabilities block is absent (never assessed ≠ blind)", async () => {
    // A row with pricing and UI fields and no capabilities block must stay
    // undefined, never coerce to false.
    mockRegistryResponse([
      { id: "claude-unassessed", provider: "anthropic", costTier: "economy", harness: "stigmer" },
    ]);

    expect(await getModelVisionCapability("claude-unassessed")).toBeUndefined();
  });

  it("matches by apiModelId as well as registry id", async () => {
    // getDefaultModel("stigmer") hands the deep-agent harness the provider API id, so
    // both identifier forms must resolve to the same capability.
    mockRegistryResponse([
      { id: "claude-sonnet-4.6", apiModelId: "claude-sonnet-4-6", provider: "anthropic", costTier: "standard", harness: "stigmer", capabilities: { vision: true } },
    ]);

    expect(await getModelVisionCapability("claude-sonnet-4-6")).toBe(true);
  });

  it("returns undefined for unknown names, the empty string, and the Auto pool", async () => {
    mockRegistryResponse([
      { id: "claude-sonnet-4.6", provider: "anthropic", costTier: "standard", harness: "stigmer", capabilities: { vision: true } },
    ]);

    expect(await getModelVisionCapability("never-heard-of-it")).toBeUndefined();
    expect(await getModelVisionCapability("")).toBeUndefined();
    expect(await getModelVisionCapability("default")).toBeUndefined();
  });

  it("returns undefined when the registry fetch fails (fail-open)", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("network error"));

    expect(await getModelVisionCapability("claude-sonnet-4.6")).toBeUndefined();
  });

  it("treats a malformed capabilities value as undefined", async () => {
    mockRegistryResponse([
      { id: "weird-model", provider: "anthropic", costTier: "standard", harness: "stigmer", capabilities: "yes" as unknown as { vision?: boolean } },
    ]);

    expect(await getModelVisionCapability("weird-model")).toBeUndefined();
  });
});

describe("getRequestProfile", () => {
  beforeEach(() => {
    _resetRegistryCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    _resetRegistryCache();
  });

  const NO_THINKING = { shape: "none", required: undefined } as const;

  it("reads the Stigmer harness's row, never the same id's claude row", async () => {
    mockRegistryResponse([
      { id: "claude-sonnet-5", provider: "anthropic", costTier: "standard", harness: "claude", maxOutputTokens: 64000, capabilities: { thinking: true, adaptiveThinking: false } },
      { id: "claude-sonnet-5", apiModelId: "claude-sonnet-5", provider: "anthropic", costTier: "standard", harness: "stigmer", maxOutputTokens: 128000, capabilities: { thinking: false, adaptiveThinking: true, thinkingRequired: false } },
    ]);

    expect(await getRequestProfile("claude-sonnet-5", "stigmer")).toEqual({
      maxOutputTokens: 128000,
      thinking: { shape: "adaptive", required: false },
    });
  });

  it("reads the asked engine's own row: the Claude row for the Claude engine, none on an engine that does not list the model", async () => {
    mockRegistryResponse([
      { id: "claude-opus-4.5", provider: "anthropic", costTier: "premium", harness: "stigmer", capabilities: { thinking: true, adaptiveThinking: false, thinkingRequired: false } },
      { id: "claude-opus-4.5", provider: "anthropic", costTier: "premium", harness: "claude", capabilities: { thinking: false, adaptiveThinking: true, thinkingRequired: true } },
      { id: "stigmer-only", provider: "anthropic", costTier: "standard", harness: "stigmer", capabilities: { adaptiveThinking: true } },
    ]);

    expect((await getRequestProfile("claude-opus-4.5", "claude"))?.thinking).toEqual({ shape: "adaptive", required: true });
    expect((await getRequestProfile("claude-opus-4.5", "stigmer"))?.thinking).toEqual({ shape: "budget", required: false });
    expect(await getRequestProfile("stigmer-only", "claude")).toBeUndefined();
  });

  it("matches the provider api id as well as the registry id", async () => {
    mockRegistryResponse([
      { id: "claude-sonnet-4.6", apiModelId: "claude-sonnet-4-6", provider: "anthropic", costTier: "standard", harness: "stigmer", maxOutputTokens: 65536 },
    ]);

    expect(await getRequestProfile("claude-sonnet-4-6", "stigmer")).toEqual({ maxOutputTokens: 65536, thinking: NO_THINKING });
    expect(await getRequestProfile("claude-sonnet-4.6", "stigmer")).toEqual({ maxOutputTokens: 65536, thinking: NO_THINKING });
  });

  it("derives the thinking shape from the capability flags, adaptive winning over budget", async () => {
    mockRegistryResponse([
      { id: "budget", provider: "anthropic", costTier: "standard", harness: "stigmer", capabilities: { thinking: true, adaptiveThinking: false } },
      { id: "adaptive", provider: "anthropic", costTier: "standard", harness: "stigmer", capabilities: { thinking: false, adaptiveThinking: true } },
      { id: "both", provider: "anthropic", costTier: "standard", harness: "stigmer", capabilities: { thinking: true, adaptiveThinking: true } },
      { id: "neither", provider: "anthropic", costTier: "standard", harness: "stigmer", capabilities: { thinking: false, adaptiveThinking: false } },
    ]);

    expect((await getRequestProfile("budget", "stigmer"))?.thinking.shape).toBe("budget");
    expect((await getRequestProfile("adaptive", "stigmer"))?.thinking.shape).toBe("adaptive");
    expect((await getRequestProfile("both", "stigmer"))?.thinking.shape).toBe("adaptive");
    expect((await getRequestProfile("neither", "stigmer"))?.thinking.shape).toBe("none");
  });

  it("keeps thinkingRequired tri-state: stated true, stated false, and never assessed", async () => {
    mockRegistryResponse([
      { id: "always", provider: "anthropic", costTier: "premium", harness: "stigmer", capabilities: { adaptiveThinking: true, thinkingRequired: true } },
      { id: "optional", provider: "anthropic", costTier: "standard", harness: "stigmer", capabilities: { adaptiveThinking: true, thinkingRequired: false } },
      { id: "unassessed", provider: "anthropic", costTier: "standard", harness: "stigmer", capabilities: { adaptiveThinking: true } },
      { id: "malformed", provider: "anthropic", costTier: "standard", harness: "stigmer", capabilities: { adaptiveThinking: true, thinkingRequired: "yes" } },
      { id: "no-block", provider: "anthropic", costTier: "standard", harness: "stigmer" },
    ]);

    expect((await getRequestProfile("always", "stigmer"))?.thinking.required).toBe(true);
    expect((await getRequestProfile("optional", "stigmer"))?.thinking.required).toBe(false);
    expect((await getRequestProfile("unassessed", "stigmer"))?.thinking.required).toBeUndefined();
    expect((await getRequestProfile("malformed", "stigmer"))?.thinking.required).toBeUndefined();
    expect((await getRequestProfile("no-block", "stigmer"))?.thinking).toEqual(NO_THINKING);
  });

  it("states no ceiling when the row's value is absent or not a positive integer", async () => {
    mockRegistryResponse([
      { id: "a", provider: "anthropic", costTier: "standard", harness: "stigmer" },
      { id: "b", provider: "anthropic", costTier: "standard", harness: "stigmer", maxOutputTokens: "128000" },
      { id: "c", provider: "anthropic", costTier: "standard", harness: "stigmer", maxOutputTokens: 0 },
      { id: "d", provider: "anthropic", costTier: "standard", harness: "stigmer", maxOutputTokens: 1.5 },
    ]);

    for (const id of ["a", "b", "c", "d"]) {
      expect((await getRequestProfile(id, "stigmer"))?.maxOutputTokens).toBeUndefined();
    }
  });

  it("reads the row's context window, and states none when it is absent or not a positive integer", async () => {
    mockRegistryResponse([
      { id: "sized", provider: "anthropic", costTier: "standard", harness: "stigmer", contextWindowTokens: 1_000_000 },
      { id: "unsized", provider: "anthropic", costTier: "standard", harness: "stigmer" },
      { id: "malformed", provider: "anthropic", costTier: "standard", harness: "stigmer", contextWindowTokens: "200000" },
    ]);

    expect((await getRequestProfile("sized", "stigmer"))?.contextWindowTokens).toBe(1_000_000);
    expect((await getRequestProfile("unsized", "stigmer"))?.contextWindowTokens).toBeUndefined();
    expect((await getRequestProfile("malformed", "stigmer"))?.contextWindowTokens).toBeUndefined();
  });

  it("returns undefined for no concrete model, an unknown model, another harness's model, and an unreachable registry", async () => {
    mockRegistryResponse([
      { id: "claude-only", provider: "anthropic", costTier: "economy", harness: "claude", maxOutputTokens: 64000 },
    ]);

    expect(await getRequestProfile("default", "stigmer")).toBeUndefined();
    expect(await getRequestProfile("", "stigmer")).toBeUndefined();
    expect(await getRequestProfile("claude-only", "stigmer")).toBeUndefined();
    expect(await getRequestProfile("no-such-model", "stigmer")).toBeUndefined();

    _resetRegistryCache();
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("network down"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await getRequestProfile("claude-sonnet-5", "stigmer")).toBeUndefined();
  });
});

interface MockModel {
  id: string;
  apiModelId?: string;
  provider: string;
  costTier: string;
  harness: string;
  featured?: boolean;
  capabilities?: { vision?: boolean; toolUse?: boolean; thinking?: boolean; adaptiveThinking?: boolean; thinkingRequired?: unknown };
  maxOutputTokens?: unknown;
  contextWindowTokens?: unknown;
}

function mockRegistryResponse(models: MockModel[]) {
  return vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
    new Response(JSON.stringify({ models }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

describe("registryIdOf", () => {
  beforeEach(() => {
    _resetRegistryCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    _resetRegistryCache();
  });

  it("names a model by the registry's own id, whether the turn named it so or by the provider's id", async () => {
    mockRegistryResponse([
      { id: "claude-haiku-4.5", apiModelId: "claude-haiku-4-5-20251001", provider: "anthropic", costTier: "economy", harness: "stigmer" },
    ]);

    expect(await registryIdOf("claude-haiku-4.5")).toBe("claude-haiku-4.5");
    expect(await registryIdOf("claude-haiku-4-5-20251001")).toBe("claude-haiku-4.5");
    expect(await registryIdOf("a-model-it-does-not-list")).toBe("a-model-it-does-not-list");
  });

  it("passes the name through when the registry fetch fails", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("network error"));

    expect(await registryIdOf("claude-haiku-4-5-20251001")).toBe("claude-haiku-4-5-20251001");
  });
});

describe("a prefixed name is the row it names (catalog-name.ts)", () => {
  beforeEach(() => {
    _resetRegistryCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    _resetRegistryCache();
  });

  const ROWS: MockModel[] = [
    {
      id: "gemini-4-hydrogen",
      provider: "google",
      costTier: "standard",
      harness: "stigmer",
      maxOutputTokens: 65_536,
      contextWindowTokens: 1_048_576,
      capabilities: { toolUse: true, vision: true, thinking: false, adaptiveThinking: true, thinkingRequired: true },
    },
    { id: "gemini-3.5-flash-lite", provider: "google", costTier: "economy", harness: "stigmer" },
    { id: "claude-haiku-4.5", apiModelId: "claude-haiku-4-5-20251001", provider: "anthropic", costTier: "economy", harness: "stigmer" },
    { id: "claude-haiku-4.5", apiModelId: "claude-haiku-4-5-20251001", provider: "anthropic", costTier: "economy", harness: "claude" },
  ];

  it("reads a prefixed Google name's limits and thinking from its row", async () => {
    mockRegistryResponse(ROWS);
    expect(await getRequestProfile("google:gemini-4-hydrogen", "stigmer")).toEqual({
      maxOutputTokens: 65_536,
      contextWindowTokens: 1_048_576,
      thinking: { shape: "adaptive", required: true },
    });
    expect(await getModelVisionCapability("google:gemini-4-hydrogen")).toBe(true);
  });

  it("resolves a prefixed name to its row's provider id, unprefixed, as the bare name does", async () => {
    mockRegistryResponse(ROWS);
    expect(await resolveToApiModelId("google:gemini-4-hydrogen")).toBe("gemini-4-hydrogen");
    expect(await resolveToApiModelId("anthropic:claude-haiku-4.5")).toBe("claude-haiku-4-5-20251001");
    expect(await registryIdOf("anthropic:claude-haiku-4-5-20251001")).toBe("claude-haiku-4.5");
  });

  it("lists a prefixed name on the engine whose section lists its row, and picks its provider's economy row", async () => {
    mockRegistryResponse(ROWS);
    expect(await isModelListedFor("anthropic:claude-haiku-4.5", "claude")).toBe(true);
    expect(await isModelListedFor("google:gemini-4-hydrogen", "claude")).toBe(false);
    expect(await getEconomyModel("google:gemini-4-hydrogen", null)).toBe("gemini-3.5-flash-lite");
  });

  it("leaves a prefix of another provider than the row's, and a rest no row lists, unmatched", async () => {
    mockRegistryResponse(ROWS);
    expect(await getRequestProfile("openai:gemini-4-hydrogen", "stigmer")).toBeUndefined();
    expect(await resolveToApiModelId("google:gemini-9-unlisted")).toBe("google:gemini-9-unlisted");
    expect(await registryIdOf("google:gemini-9-unlisted")).toBe("google:gemini-9-unlisted");
  });
});
