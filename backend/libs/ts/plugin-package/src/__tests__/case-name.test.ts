/**
 * Pins `suggestCaseName`, the one rule every surface names a case by: the
 * first sentence's words, apostrophes folded, lower-cased and joined by dashes, cut at a word within 48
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

  it("names a case from its first sentence, apostrophes folded and a possessive dropped", () => {
    expect(suggestCaseName("Accrue July's electricity. The bill hasn't come yet.", "fallback")).toBe("accrue-july-electricity");
    expect(suggestCaseName("Why didn\u2019t it post? It was approved.", "fallback")).toBe("why-didnt-it-post");
    expect(suggestCaseName("Is it done! Check the ledger", "fallback")).toBe("is-it-done");
  });

  it("reads a stop after an abbreviation as no sentence's end, naming the case from the whole text", () => {
    expect(suggestCaseName("Mr. Patel's refund was rejected", "fallback")).toBe("mr-patel-refund-was-rejected");
    expect(suggestCaseName("Q3 vs. Q2 variance for the rent account", "fallback")).toBe("q3-vs-q2-variance-for-the-rent-account");
    expect(suggestCaseName("e.g. the electricity bill", "fallback")).toBe("e-g-the-electricity-bill");
    expect(suggestCaseName("Book the hotel now. Then email Ann.", "fallback")).toBe("book-the-hotel-now");
  });

  it("ends a sentence only at a stop followed by a space", () => {
    expect(suggestCaseName("Upgrade to v1.2 and log 3.5 hours", "fallback")).toBe("upgrade-to-v1-2-and-log-3-5-hours");
    expect(suggestCaseName("Total it.Then post", "fallback")).toBe("total-it-then-post");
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
