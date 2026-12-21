/**
 * Pins `evalPushChange`, what a push of an evals/ folder changes in the
 * agent's evals it replaces, as every client says it before pushing: a
 * first push makes them and removes nothing; the listed cases the folder
 * lacks are removed and the folder's new cases added; past the 200 names
 * the evals list, only a count short of theirs is a sure removal, and an
 * unlisted case is never called added; a folder of the same cases changes
 * none. `removesCases` is true exactly when a case would go.
 */

import { describe, expect, it } from "vitest";

import { evalPushChange, removesCases } from "../client/eval-change.js";

function suite(...names: string[]): { cases: Array<{ name: string }> } {
  return { cases: names.map((name) => ({ name })) };
}

function head(caseNames: string[], caseCount = caseNames.length): { caseNames: string[]; caseCount: number; digest: string } {
  return { caseNames, caseCount, digest: "d".repeat(64) };
}

describe("evalPushChange", () => {
  it("reads a first push as making the evals, removing nothing", () => {
    const change = evalPushChange(undefined, suite("a", "b"));
    expect(change).toEqual({ exists: false, held: 0, holds: 2, removed: [], removedUnlisted: 0, added: ["a", "b"] });
    expect(removesCases(change)).toBe(false);
  });

  it("names the listed cases the folder lacks as removed, and its new cases as added", () => {
    const change = evalPushChange(head(["a", "b", "c"]), suite("a", "d"));
    expect(change).toEqual({ exists: true, held: 3, holds: 2, removed: ["b", "c"], removedUnlisted: 0, added: ["d"] });
    expect(removesCases(change)).toBe(true);
  });

  it("reads a folder of the same cases as changing none", () => {
    const change = evalPushChange(head(["a"]), suite("a"));
    expect(change).toMatchObject({ removed: [], removedUnlisted: 0, added: [] });
    expect(removesCases(change)).toBe(false);
  });

  it("past the listed names counts only a sure removal, and calls no unlisted case added", () => {
    const listed = Array.from({ length: 200 }, (_, i) => `case-${i}`);
    const short = evalPushChange(head(listed, 250), suite(...listed.slice(1), "extra"));
    expect(short).toMatchObject({ removed: ["case-0"], removedUnlisted: 49, added: [] });
    expect(removesCases(short)).toBe(true);
    const whole = evalPushChange(head(listed, 250), suite(...listed, ...Array.from({ length: 50 }, (_, i) => `more-${i}`)));
    expect(whole).toMatchObject({ removed: [], removedUnlisted: 0, added: [] });
    expect(removesCases(whole)).toBe(false);
  });
});
