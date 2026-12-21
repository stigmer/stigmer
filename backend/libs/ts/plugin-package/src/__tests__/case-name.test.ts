/**
 * Pins `suggestCaseName`, the one rule every surface names a case by: the
 * words lower-cased and joined by dashes, cut at a word within 48
 * characters (a first word longer than that cut itself), a name the suite's root keeps for itself given "-case", and the
 * caller's fallback, returned as given, for text with no letter or digit.
 * And that the reader skips exactly those reserved names at a suite's
 * root, so a case is never named as something the reader would not load.
 */

import { describe, expect, it } from "vitest";

import { MAX_SUGGESTED_CASE_NAME, RESERVED_CASE_NAMES, suggestCaseName } from "../evals/case-name.js";
import { readEvalFolder } from "../evals/read-eval-suite.js";
import { inMemoryPluginFiles } from "../files.js";

describe("suggestCaseName", () => {
  it("joins the words with dashes, cut at a word within the limit", () => {
    expect(suggestCaseName("Refund order #1042, please!", "fallback")).toBe("refund-order-1042-please");
    expect(suggestCaseName("one two three four five six seven eight nine ten eleven", "fallback")).toBe(
      "one-two-three-four-five-six-seven-eight-nine-ten",
    );
    expect(suggestCaseName("a".repeat(60), "fallback")).toBe("a".repeat(MAX_SUGGESTED_CASE_NAME));
  });

  it("returns the caller's fallback for text with no letter or digit, as given", () => {
    expect(suggestCaseName("?!", "case-from-run")).toBe("case-from-run");
    expect(suggestCaseName("", "written-case")).toBe("written-case");
  });

  it("gives a name the suite's root keeps for itself '-case'", () => {
    expect([...RESERVED_CASE_NAMES].map((name) => suggestCaseName(name.toUpperCase(), "fallback"))).toEqual([
      "mocks-case",
      "results-case",
    ]);
  });

  it("names the root directories the reader skips as cases", () => {
    const files = inMemoryPluginFiles(
      new Map([
        ...[...RESERVED_CASE_NAMES].map((name): [string, string] => [`${name}/prompt.md`, "Hi."]),
        ["kept/prompt.md", "Hi."],
        ["kept/graders/judge.md", "---\ntype: llm\n---\nPASS if it answers.\n"],
      ]),
    );
    expect(readEvalFolder(files).cases.map((evalCase) => evalCase.name)).toEqual(["kept"]);
  });
});
