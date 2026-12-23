/**
 * Pins the one rule that picks a model for an engine when the agent names
 * none (../engine-model.ts): this browser's pick, then the account's, each
 * only while the registry lists it, then nothing (the engine's default).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { engineModelOf, rememberedModel } from "../engine-model";
import { modelStorageKey } from "../usePersistedModel";

const getModel = (id: string) => (["a", "b"].includes(id) ? { id } : undefined);
const account = { stigmerModel: "b", claudeModel: "a" };
const pick = (remembered: string | undefined, accountDefaults: typeof account | { stigmerModel: string } | undefined) =>
  engineModelOf({ harness: "stigmer", remembered, accountDefaults, getModel });

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("the model an engine runs when the agent names none", () => {
  it("is the browser's pick, then the account's, each only while listed", () => {
    expect(pick("a", account)).toBe("a");
    expect(pick("gone", account)).toBe("b");
    expect(pick(undefined, account)).toBe("b");
    expect(pick("", account)).toBe("b");
    expect(pick("gone", { stigmerModel: "gone too" })).toBeUndefined();
    expect(pick(undefined, undefined)).toBeUndefined();
  });

  it("reads the browser's pick per engine, and none where storage is blocked", () => {
    window.localStorage.setItem(modelStorageKey("claude"), "a");
    expect(rememberedModel("claude")).toBe("a");
    expect(rememberedModel("stigmer")).toBeUndefined();
    vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    expect(rememberedModel("claude")).toBeUndefined();
  });
});
