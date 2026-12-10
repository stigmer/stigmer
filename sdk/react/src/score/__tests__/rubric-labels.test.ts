/**
 * Pins the AI judge's questions in words: each standard rubric's label, in
 * the order the judge asks them, a rubric of the builder's own keeping its
 * name, and the line of what each checks held to the same four names.
 */
import { describe, expect, it } from "vitest";
import { RUBRIC_LABELS, RUBRIC_SUMMARIES, rubricLabelOf } from "../rubric-labels";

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

  it("says what the judge checks for the same four rubrics, in the same order", () => {
    expect(Object.keys(RUBRIC_SUMMARIES)).toEqual(Object.keys(RUBRIC_LABELS));
    for (const line of Object.values(RUBRIC_SUMMARIES)) expect(line).toMatch(/^[A-Z].+\.$/);
  });
});
