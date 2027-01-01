/**
 * Pins the highlighter's fall-back: when tokenizing throws, a numbered view
 * is handed null and draws the text flat rather than failing the page.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("lowlight", async (importOriginal) => {
  const real = await importOriginal<typeof import("lowlight")>();
  return {
    ...real,
    createLowlight: (...args: Parameters<typeof real.createLowlight>) => {
      const lowlight = real.createLowlight(...args);
      return {
        ...lowlight,
        highlight: () => {
          throw new Error("tokenizer failed");
        },
      };
    },
  };
});

const { highlightLines } = await import("../code-highlight");

describe("highlightLines when tokenizing throws", () => {
  it("answers null", () => {
    expect(highlightLines("x = 1", "py")).toBeNull();
  });
});
