/**
 * Pins the AI judge's questions in words: each standard rubric's label, in
 * the order the judge asks them, and a rubric of the builder's own keeping
 * its name.
 */
import { describe, expect, it } from "vitest";
import { RUBRIC_LABELS, rubricLabelOf } from "../rubric-labels";

describe("rubric labels", () => {
  it("names the four standard questions as a person reads them", () => {
    expect(Object.values(RUBRIC_LABELS)).toEqual([
      "Did the task",
      "Made nothing up",
      "Did only what was asked",
      "Asked when unclear",
    ]);
    expect(rubricLabelOf("did-the-task")).toBe("Did the task");
    expect(rubricLabelOf("acted-only-as-asked")).toBe("Did only what was asked");
  });

  it("keeps a rubric the builder wrote by its own name", () => {
    expect(rubricLabelOf("cites-the-ledger")).toBe("cites-the-ledger");
  });
});
