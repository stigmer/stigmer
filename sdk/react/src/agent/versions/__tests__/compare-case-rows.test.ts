/**
 * Pins `compareCaseRowsOf`, the rows of Compare's How each did that put
 * each case's result on two versions side by side:
 * - the agent's own cases come before its plugins' cases, and within each,
 *   a case whose result differs between the two comes first;
 * - each cell reads how its tries went, "Passed 3 of 3" or "Failed 2 of
 *   3", or "Not run" for a version that has no result for the case; a
 *   case differs when it ran on only one, or passed on one and not the
 *   other;
 * - a case is named in words, a plugin's with its plugin, "Name (plugin)",
 *   and two plugins' cases of one name stay two rows;
 * - among equals, the second version's order holds, then the cases only
 *   the first version ran.
 */
import { describe, expect, it } from "vitest";
import type { VersionCaseResult } from "../../../score/quality-view";
import { compareCaseRowsOf } from "../CompareVersionsDialog";

function own(caseName: string, passed: boolean): VersionCaseResult {
  return { set: "agent", plugin: "", caseName, passed, tries: 3, triesPassed: passed ? 3 : 0, why: "", runId: "evr_1" };
}

function theirs(plugin: string, caseName: string, passed: boolean): VersionCaseResult {
  return { set: "plugin", plugin, caseName, passed, tries: 3, triesPassed: passed ? 3 : 1, why: "", runId: "evr_1" };
}

describe("compareCaseRowsOf", () => {
  it("puts the agent's own cases first, and a case whose result differs first within each", () => {
    const first = [own("alpha", true), own("beta", true), theirs("billing", "refund", false)];
    const second = [theirs("billing", "refund", true), own("alpha", true), own("beta", false), own("gamma", true)];
    expect(compareCaseRowsOf(first, second).map(({ key: _key, ...row }) => row)).toEqual([
      { label: "Beta", first: "Passed 3 of 3", second: "Failed 3 of 3", differs: true, own: true },
      { label: "Gamma", first: "Not run", second: "Passed 3 of 3", differs: true, own: true },
      { label: "Alpha", first: "Passed 3 of 3", second: "Passed 3 of 3", differs: false, own: true },
      { label: "Refund (billing)", first: "Failed 2 of 3", second: "Passed 3 of 3", differs: true, own: false },
    ]);
  });

  it("names a plugin's case by the plugin's slug when the result holds its id", () => {
    const result: VersionCaseResult = { set: "plugin", plugin: "plg_01jabc", pluginSlug: "billing", caseName: "refund", passed: true, tries: 3, triesPassed: 3, why: "", runId: "evr_1" };
    expect(compareCaseRowsOf([result], [])[0]?.label).toBe("Refund (billing)");
  });

  it("says Not run for the version that has no result for a case", () => {
    const rows = compareCaseRowsOf([own("only-first", false)], []);
    expect(rows.map(({ key: _key, ...row }) => row)).toEqual([
      { label: "Only first", first: "Failed 3 of 3", second: "Not run", differs: true, own: true },
    ]);
  });

  it("keeps two plugins' cases of one name apart, each labelled with its plugin", () => {
    const rows = compareCaseRowsOf(
      [theirs("billing", "refund", true), theirs("payroll", "refund", true)],
      [theirs("billing", "refund", true), theirs("payroll", "refund", false)],
    );
    expect(rows.map((row) => [row.label, row.first, row.second])).toEqual([
      ["Refund (payroll)", "Passed 3 of 3", "Failed 2 of 3"],
      ["Refund (billing)", "Passed 3 of 3", "Passed 3 of 3"],
    ]);
  });

  it("keeps the second version's order among equals, then the cases only the first version ran", () => {
    const same = compareCaseRowsOf([own("x", true), own("y", true), own("w", false)], [own("y", true), own("x", true), own("w", false)]);
    expect(same.map((row) => row.label)).toEqual(["Y", "X", "W"]);
    const differing = compareCaseRowsOf([own("p", true), own("q", true)], [own("p", false), own("r", true)]);
    expect(differing.map((row) => row.label)).toEqual(["P", "R", "Q"]);
  });

  it("has no rows when neither version has a result", () => {
    expect(compareCaseRowsOf([], [])).toEqual([]);
  });
});
