// Pins what a push of an evals/ folder changes in the agent's evals it
// replaces (resources/eval.ts evalPushChange and describeChange): a first
// push makes the agent's evals; the cases removed and added are named, from
// the cases the evals list; past the 200 the evals list, only a count short
// of theirs is a sure removal ("at least N"), and a listed case the folder
// drops is still named; a push that removes nothing reads as such; a name
// the server lists is printed without its control characters.

import type { EvalSuite } from "@stigmer/plugin-package";
import { describe, expect, it } from "vitest";
import { describeChange, evalPushChange, removesCases, type PreparedEvalPush } from "../eval.js";

function folder(...names: string[]): PreparedEvalPush {
  const suite = { cases: names.map((name) => ({ name, dir: name, tags: [] })), servers: [], findings: [] } as unknown as EvalSuite;
  return { dir: "evals", suite, stats: { filesIncluded: 0, filesIgnored: 0 } as PreparedEvalPush["stats"], archive: new Uint8Array(), digest: "" };
}

describe("what a push of an agent's evals changes", () => {
  it("makes the agent's evals on a first push", () => {
    const change = evalPushChange(undefined, folder("a", "b"));
    expect([removesCases(change), describeChange("support", change)]).toEqual([false, "support has no evals yet: this push makes them with 2 cases"]);
  });

  it("names the cases removed and added", () => {
    const change = evalPushChange({ caseNames: ["a", "b", "c"], caseCount: 3, digest: "" }, folder("a", "d"));
    expect(removesCases(change)).toBe(true);
    expect(describeChange("support", change)).toBe("support's evals hold 3 cases; this push holds 2: removes b, c; adds d");
  });

  it("prints a case name the server lists without its control characters", () => {
    const change = evalPushChange({ caseNames: ["a", "x\u001b]52;c;aGk=\u0007\nb"], caseCount: 2, digest: "" }, folder("a"));
    expect(change.removed).toEqual(["x\u001b]52;c;aGk=\u0007\nb"]);
    expect(describeChange("support", change)).toBe("support's evals hold 2 cases; this push holds 1: removes x ]52;c;aGk= b");
  });

  it("reads a push of the same cases as changing none", () => {
    const change = evalPushChange({ caseNames: ["a"], caseCount: 1, digest: "" }, folder("a"));
    expect([removesCases(change), describeChange("support", change)]).toEqual([false, "support's evals hold 1 case; this push holds 1: no case added or removed"]);
  });

  it("counts a removal past the 200 listed only where the folder falls short", () => {
    const listed = Array.from({ length: 200 }, (_, i) => `case-${i}`);
    const short = evalPushChange({ caseNames: listed, caseCount: 250, digest: "" }, folder(...listed.slice(1), "extra"));
    expect(short.removed).toEqual(["case-0"]);
    expect(short.removedUnlisted).toBe(49);
    expect(describeChange("big", short)).toBe("big's evals hold 250 cases; this push holds 200: removes case-0, at least 49 cases past the first 200 listed");
    const whole = evalPushChange({ caseNames: listed, caseCount: 250, digest: "" }, folder(...listed, ...Array.from({ length: 50 }, (_, i) => `more-${i}`)));
    expect(removesCases(whole)).toBe(false);
  });
});
