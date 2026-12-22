// Pins New agent's word rules: the one line a brief's first sentence makes,
// the contract's web address rule and the address a name that breaks it is
// offered, the next free name after a taken one, and how a tool an agent
// starts without is said.

import { describe, it, expect } from "vitest";
import {
  firstSentence,
  isWebAddress,
  nextFreeName,
  suggestWebAddress,
  toolInWords,
} from "../new-agent-words";

describe("firstSentence", () => {
  it("is the first line's first sentence, skipping headings and blank lines", () => {
    expect(
      firstSentence(
        "\n## Job\nReview each month's ledger and flag unusual expenses. Then ask.\n",
      ),
    ).toBe("Review each month's ledger and flag unusual expenses.");
    expect(firstSentence("Review the ledger")).toBe("Review the ledger");
    expect(firstSentence("Is v2.1 out? Then say so.")).toBe("Is v2.1 out?");
    expect(firstSentence("   \n## Only a heading")).toBe("");
  });

  it("cuts a long sentence at a word near 160 characters", () => {
    const long = `${"word ".repeat(50)}end.`;
    const line = firstSentence(long);
    expect(line.endsWith("…")).toBe(true);
    expect(line.length).toBeLessThanOrEqual(161);
    expect(line).not.toMatch(/\s…$/);
  });
});

describe("web addresses", () => {
  it("holds the contract's rule: small letters, numbers and hyphens, starting with a letter", () => {
    expect(isWebAddress("month-end-reviewer")).toBe(true);
    expect(isWebAddress("budget-2026")).toBe(true);
    expect(isWebAddress("2026-budget")).toBe(false);
    expect(isWebAddress("a")).toBe(false);
    expect(isWebAddress("ends-")).toBe(false);
    expect(isWebAddress("x".repeat(64))).toBe(false);
  });

  it("offers the name's own address, the numbers moved to the end when it starts with one, or none", () => {
    expect(suggestWebAddress("Month-end reviewer")).toBe("month-end-reviewer");
    expect(suggestWebAddress("2026 budget")).toBe("budget-2026");
    expect(suggestWebAddress("2026")).toBe("");
    expect(suggestWebAddress("बजट")).toBe("");
  });
});

describe("nextFreeName and toolInWords", () => {
  it("numbers a taken name, or counts up its number", () => {
    expect(nextFreeName("Ledger reviewer")).toBe("Ledger reviewer 2");
    expect(nextFreeName("Ledger reviewer 2 ")).toBe("Ledger reviewer 3");
  });

  it("says the shell as running commands and any other tool by its own name", () => {
    expect(toolInWords("Bash")).toBe("run commands");
    expect(toolInWords("mcp__github__*")).toBe("mcp__github__*");
  });
});
