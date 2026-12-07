/**
 * Pins the live tests' one cross-package read (`real-model-registry.ts`):
 * the server's committed registry is where the helper looks, it parses to
 * the shape the live tests read, the Stigmer live model is there with a
 * provider id of its own, `stigmerRowsAt` keeps one provider's rows, and
 * `parseRealRegistry` refuses each malformed shape, naming the file.
 *
 * Runs in the ordinary suite, so the day the server moves or reshapes the
 * file this goes red on that pull request, not in the live lane after a
 * release.
 */
import { describe, expect, it } from "vitest";

import { stigmerRows, stigmerRowsAt, parseRealRegistry, providerModelId, realModelRegistry } from "../real-model-registry.js";

describe("realModelRegistry", () => {
  const document = realModelRegistry();

  it("reads the server's committed registry, Stigmer rows present", () => {
    expect(stigmerRows(document).length).toBeGreaterThan(0);
  });

  it("carries the Stigmer live model with a provider id that is not its registry id", () => {
    const haiku = stigmerRows(document).find((m) => m.id === "claude-haiku-4.5");
    expect(haiku, "the Stigmer live cases run on claude-haiku-4.5").toBeDefined();
    expect(providerModelId(haiku!)).not.toBe("claude-haiku-4.5");
  });
});

describe("stigmerRowsAt", () => {
  const document = parseRealRegistry(
    JSON.stringify({
      models: [
        { id: "a-stigmer", provider: "anthropic", harness: "stigmer" },
        { id: "a-claude", provider: "anthropic", harness: "claude" },
        { id: "g-stigmer", provider: "google", harness: "stigmer" },
        { id: "o-stigmer", provider: "openai", harness: "stigmer" },
      ],
    }),
    "f.json",
  );

  it("keeps only the Stigmer rows of the provider named", () => {
    expect(stigmerRowsAt(document, "anthropic").map((m) => m.id)).toEqual(["a-stigmer"]);
    expect(stigmerRowsAt(document, "google").map((m) => m.id)).toEqual(["g-stigmer"]);
  });

  it("finds nothing for a provider with no rows", () => {
    expect(stigmerRowsAt(document, "ollama")).toEqual([]);
  });

  it("finds the committed registry's Anthropic and Google rows, the two providers the live lane holds a key for", () => {
    const committed = realModelRegistry();
    expect(stigmerRowsAt(committed, "anthropic").length).toBeGreaterThan(0);
    expect(stigmerRowsAt(committed, "google").length).toBeGreaterThan(0);
  });
});

describe("parseRealRegistry", () => {
  const row = { id: "m", provider: "anthropic", harness: "stigmer" };

  it("accepts a document of rows, a provider id optional", () => {
    expect(parseRealRegistry(JSON.stringify({ models: [row, { ...row, apiModelId: "m-1" }] }), "f.json").models).toHaveLength(2);
  });

  it.each([
    ["no models array", {}],
    ["models not an array", { models: {} }],
    ["a row missing its harness", { models: [{ id: "m", provider: "anthropic" }] }],
    ["a provider id that is not a string", { models: [{ ...row, apiModelId: 7 }] }],
    ["not an object at all", null],
  ])("refuses %s, naming the file", (_case, document) => {
    expect(() => parseRealRegistry(JSON.stringify(document), "data/model-registry.json")).toThrow(
      /data\/model-registry\.json is not a model registry document/,
    );
  });
});
