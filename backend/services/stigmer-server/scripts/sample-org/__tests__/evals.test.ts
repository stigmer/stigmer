// An eval run's scripted tries: each try calls exactly what its case's
// checks look for (and, failing, breaks the one it can), every tool it
// calls is one the case allows, a passing report-writing try writes its
// file, and each try's closing reference is its own, so its grader takes
// its own verdict. And each record eval run picks its cases as a person
// does, so the console names it as the record does: every case with no
// filter, the cases it had then pushed for the run, or a pick by name.
// A run the record stopped at its cost limit gets a limit priced as the
// stack bills a scripted try, so it stops where the record does.
// Domain: development tool (the sample organization).
import { describe, expect, it } from "vitest";

import { allowedTools } from "../archives.js";
import { costStopUsd, runFilterOf, tryRef, tryScript } from "../evals.js";
import { TESTS, world } from "../record/quality.js";
import { SCENES } from "../scenes.js";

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

describe("the cases a record eval run picks", () => {
  const scenes = SCENES.filter(
    (scene) => scene.liveEvals && scene.world !== null,
  );
  const filterOf = (slug: string, id: string) => {
    const scene = scenes.find((entry) => entry.slug === slug);
    const w = world(scene?.world ?? "");
    const run = w.ran.find((entry) => entry.id === id);
    if (run === undefined) throw new Error(`no run ${id} in ${slug}`);
    return runFilterOf(run, w);
  };

  it('runs the story agent\'s every case with no filter, so the console says "All 5 of its own cases"', () => {
    for (const id of ["r2", "r4", "r5", "r9"])
      expect(filterOf("ledger-reviewer", id)).toEqual({ kind: "every" });
  });

  it("runs the cases the agent had then by pushing only those for the run", () => {
    expect(filterOf("ledger-reviewer", "r1")).toEqual({
      kind: "had-then",
      names: ["rent-over-budget", "late-invoice", "two-currencies"],
    });
    // A sixth case, the one that can't run, came after its runs of five.
    for (const id of ["r2", "r4", "r5"])
      expect(filterOf("ledger-reviewer-cant", id).kind).toBe("had-then");
  });

  it("picks by name a run of some of a source's cases", () => {
    expect(filterOf("ledger-reviewer-main", "r6")).toEqual({
      kind: "picked",
      glob: "late-invoice",
    });
    // ledger-tools holds a third case, accrual-at-month-end, that this run left out.
    expect(filterOf("ledger-reviewer", "r3")).toEqual({
      kind: "picked",
      glob: "{vendor-lookup-typo,reconcile-bank-feed}",
    });
  });

  it("runs every own case in a run that ended early, where the server's path order decides what finished", () => {
    for (const scene of scenes) {
      for (const run of world(scene.world ?? "").ran) {
        if (run.ended === "cost" || run.ended === "cancel")
          expect(runFilterOf(run, world(scene.world ?? ""))).toEqual({
            kind: "every",
          });
      }
    }
  });

  it("never filters by a tag, and a pick's glob fits the server's limit", () => {
    for (const scene of scenes) {
      const w = world(scene.world ?? "");
      for (const run of w.ran) {
        if (run.ended === "failed") continue;
        const filter = runFilterOf(run, w);
        if (filter.kind === "picked")
          expect(filter.glob.length).toBeLessThanOrEqual(256);
        if (filter.kind === "had-then")
          expect(filter.names.every((name) => w.own.includes(name))).toBe(true);
      }
    }
  });
});

describe("the cost limit of a run the record stopped at it", () => {
  it("prices a scripted try as the stack bills it: its calls and its votes at Claude Sonnet 4.6's rates", () => {
    const late = TESTS["late-invoice"];
    if (late === undefined) throw new Error("the record lost a case");
    // Billed on a scripted stack since stigmer#4206: one closing answer of
    // 100 in and 20 out, and three votes of 1200 in and 180 out, at $3 and
    // $15 a million tokens. One try's limit is half of it.
    const billed = (100 * 3 + 20 * 15 + 3 * (1200 * 3 + 180 * 15)) / 1e6;
    expect(
      costStopUsd([{ name: "late-invoice", result: [1, 1] }], {
        "late-invoice": late,
      }),
    ).toBeCloseTo(billed / 2, 9);
  });
});
