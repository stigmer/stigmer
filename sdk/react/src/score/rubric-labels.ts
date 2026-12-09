/**
 * The AI judge's questions as a person reads them: "Did the task", not
 * `did-the-task`. One list for every face that names a rubric (the chip
 * under an answer, the Quality tab's cards, chart and version table, and
 * the judge's settings), so they never drift (stigmer/stigmer#3677). A
 * rubric the builder wrote keeps its own name.
 */

/** The standard rubrics, by their wire name, in the order the judge asks them. */
export const RUBRIC_LABELS: Readonly<Record<string, string>> = {
  "did-the-task": "Did the task",
  "made-nothing-up": "Made nothing up",
  "acted-only-as-asked": "Did only what was asked",
  "asked-when-unclear": "Asked when unclear",
};

/** A rubric's name as a person reads it; a rubric of the builder's own keeps its name. */
export function rubricLabelOf(name: string): string {
  return RUBRIC_LABELS[name] ?? name;
}
