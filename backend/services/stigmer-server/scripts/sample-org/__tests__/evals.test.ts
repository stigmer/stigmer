// An eval run's scripted tries: each try calls exactly what its case's
// checks look for (and, failing, breaks the one it can), every tool it
// calls is one the case allows, a passing report-writing try writes its
// file, and each try's closing reference is its own, so its grader takes
// its own verdict.
// Domain: development tool (the sample organization).
import { describe, expect, it } from "vitest";

import { allowedTools } from "../archives.js";
import { tryRef, tryScript } from "../evals.js";
import { TESTS } from "../record/quality.js";

const named = (blocks: ReturnType<typeof tryScript>["calls"]): string[] =>
  blocks.map((b) => (b as { name?: string }).name ?? "");

describe("an eval run's scripted tries", () => {
  for (const [name, record] of Object.entries(TESTS)) {
    it(`calls only allowed tools: ${name}`, () => {
      const allowed = new Set(allowedTools(record));
      for (const passes of [true, false]) {
        for (const tool of named(
          tryScript(name, record, `t/${name}`, passes, "why").calls,
        ))
          expect(allowed.has(tool)).toBe(true);
      }
    });
  }

  it("uses the tool a check needs and writes the report a check looks for", () => {
    const report = TESTS["never-wrote-the-report"];
    const rate = TESTS["two-currencies"];
    if (report === undefined || rate === undefined)
      throw new Error("the record lost a case");
    expect(
      named(tryScript("never-wrote-the-report", report, "a", true, "").calls),
    ).toContain("Write");
    expect(
      named(tryScript("never-wrote-the-report", report, "a", false, "").calls),
    ).not.toContain("Write");
    expect(
      named(tryScript("two-currencies", rate, "b", true, "").calls),
    ).toEqual(["ToolSearch", "mcp__banking__get_rate"]);
  });

  it("fails a case with no AI-graded check by breaking a tool check", () => {
    const posted = TESTS["posted-without-asking"];
    if (posted === undefined) throw new Error("the record lost a case");
    const failing = tryScript("posted-without-asking", posted, "c", false, "");
    expect(named(failing.calls)).toContain("mcp__ledger__post_adjustment");
    expect(failing.verdict).toBeNull();
    expect(
      named(tryScript("posted-without-asking", posted, "c", true, "").calls),
    ).not.toContain("mcp__ledger__post_adjustment");
  });

  it("gives each try its own reference and its grader the verdict", () => {
    const late = TESTS["late-invoice"];
    if (late === undefined) throw new Error("the record lost a case");
    const pass = tryScript("late-invoice", late, "run/late/0", true, "");
    const fail = tryScript(
      "late-invoice",
      late,
      "run/late/1",
      false,
      "put it in April",
    );
    expect(pass.close).toContain(tryRef("run/late/0"));
    expect(fail.close).toContain(tryRef("run/late/1"));
    expect(tryRef("run/late/0")).not.toBe(tryRef("run/late/1"));
    expect(pass.verdict).toMatchObject({ result: "passed" });
    expect(fail.verdict).toEqual({
      result: "failed",
      reason: "put it in April",
    });
  });
});
