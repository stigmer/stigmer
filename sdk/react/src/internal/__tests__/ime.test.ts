import { describe, expect, it } from "vitest";
import { isImeComposition } from "../ime.js";

describe("isImeComposition", () => {
  it("is true for an Enter that accepts an input-method candidate (Chromium, Firefox)", () => {
    expect(isImeComposition({ nativeEvent: { isComposing: true } })).toBe(true);
    expect(isImeComposition({ isComposing: true })).toBe(true);
  });

  it("is true for Safari's accept key: isComposing false with keyCode 229", () => {
    expect(isImeComposition({ nativeEvent: { isComposing: false, keyCode: 229 } })).toBe(true);
    expect(isImeComposition({ keyCode: 229 })).toBe(true);
  });

  it("is false for a plain Enter, and for a hand-written key event with neither field", () => {
    expect(isImeComposition({ nativeEvent: { isComposing: false, keyCode: 13 } })).toBe(false);
    expect(isImeComposition({})).toBe(false);
  });
});
