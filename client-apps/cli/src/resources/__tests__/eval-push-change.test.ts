// Pins what a push of an evals/ folder changes in the eval it replaces
// (resources/eval.ts evalPushChange and describeChange): a first push makes
// the eval; the cases removed and added are named, from the cases the eval
// lists; past the 200 an eval lists, only a count short of the eval's is a
// sure removal ("at least N"), and a listed case the folder drops is still
// named; a push that removes nothing reads as such; a name the server lists
// is printed without its control characters.

import type { EvalSuite } from "@stigmer/plugin-package";
import { describe, expect, it } from "vitest";
import { describeChange, evalPushChange, removesCases, type PreparedEvalPush } from "../eval.js";

function folder(...names: string[]): PreparedEvalPush {
  const suite = { cases: names.map((name) => ({ name, dir: name, tags: [] })), servers: [], findings: [] } as unknown as EvalSuite;
  return { dir: "evals", suite, stats: { filesIncluded: 0, filesIgnored: 0 } as PreparedEvalPush["stats"], archive: new Uint8Array(), digest: "" };
}

describe("what an eval push changes", () => {
  it("makes the eval on a first push", () => {
    const change = evalPushChange(undefined, folder("a", "b"));
    expect([removesCases(change), describeChange("support", change)]).toEqual([false, "eval 'support' is new: this push makes it with 2 cases"]);
  });

  it("names the cases removed and added", () => {
    const change = evalPushChange({ caseNames: ["a", "b", "c"], caseCount: 3 }, folder("a", "d"));
    expect(removesCases(change)).toBe(true);
    expect(describeChange("support", change)).toBe("eval 'support' holds 3 cases; this push holds 2: removes b, c; adds d");
  });

  it("prints a case name the server lists without its control characters", () => {
    const change = evalPushChange({ caseNames: ["a", "x\u001b]52;c;aGk=\u0007\nb"], caseCount: 2 }, folder("a"));
    expect(change.removed).toEqual(["x\u001b]52;c;aGk=\u0007\nb"]);
    expect(describeChange("support", change)).toBe("eval 'support' holds 2 cases; this push holds 1: removes x ]52;c;aGk= b");
  });

  it("reads a push of the same cases as changing none", () => {
    const change = evalPushChange({ caseNames: ["a"], caseCount: 1 }, folder("a"));
    expect([removesCases(change), describeChange("support", change)]).toEqual([false, "eval 'support' holds 1 case; this push holds 1: no case added or removed"]);
  });

  it("counts a removal past the 200 listed only where the folder falls short", () => {
    const listed = Array.from({ length: 200 }, (_, i) => `case-${i}`);
    const short = evalPushChange({ caseNames: listed, caseCount: 250 }, folder(...listed.slice(1), "extra"));
    expect(short.removed).toEqual(["case-0"]);
    expect(short.removedUnlisted).toBe(49);
    expect(describeChange("big", short)).toBe("eval 'big' holds 250 cases; this push holds 200: removes case-0, at least 49 cases past the first 200 listed");
    const whole = evalPushChange({ caseNames: listed, caseCount: 250 }, folder(...listed, ...Array.from({ length: 50 }, (_, i) => `more-${i}`)));
    expect(removesCases(whole)).toBe(false);
  });
});
