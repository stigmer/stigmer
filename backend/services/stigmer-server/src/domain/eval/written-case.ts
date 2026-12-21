/**
 * An eval case written from fields, as a person types one: what someone
 * asks, what a good answer does and, optionally, what it must not do
 * (`addCase`, controller.ts). It is the smallest case the format runs,
 * under `<case>/`:
 *
 *   - `prompt.md`: the question behind an empty frontmatter block
 *     (case-files.ts `promptFile`), so the case lists no tools. A try then
 *     grants it none of its own (../eval-run/try-run.ts: a case with no
 *     `allowed_tools` runs with nothing granted beyond the eval run's own
 *     `--allow-tools`), and every MCP server is off unless the evals' own
 *     stand-ins answer it or the eval run turns real servers on;
 *   - `graders/criteria.md` (case-files.ts `criteriaFile`): an `llm` rubric
 *     of the PASS line and, when given, the FAIL line, both the person's.
 *
 * Nothing else: no history, files or stand-ins, which come from a
 * conversation, so a case that needs them is made from one instead. The
 * case is named from the question when no name is given, by the rule
 * every surface names a case by (`@stigmer/plugin-package`
 * `suggestCaseName`), with {@link WRITTEN_CASE_NAME} for a question of no
 * letters or digits.
 *
 * Proven by __tests__/written-case.test.ts.
 */

import { suggestCaseName } from "@stigmer/plugin-package";

import type { ArchiveFile } from "../../archive/write.js";
import { CASE_RUBRIC_GRADER, criteriaFile, oneLine, promptFile } from "./case-files.js";

/** The name a written case gets when its question has no letters or digits. */
export const WRITTEN_CASE_NAME = "written-case";

/** The lead of a written case's FAIL line: the person's own sentence of what a good answer must not do. */
const WRITTEN_FAIL_LEAD = "FAIL if the response does this:";

/** What a written case is made of: the fields a person typed. */
export interface WrittenCaseInput {
  /** The case's directory name; "" names it from the prompt. */
  readonly caseName: string;
  /** What someone asks. */
  readonly prompt: string;
  /** What a good answer does: the PASS line. */
  readonly passWhen: string;
  /** What a good answer must not do: the FAIL line; "" writes none. */
  readonly failWhen: string;
}

/** A written case: its name and its two files under `<case>/`. */
export interface WrittenCase {
  readonly caseName: string;
  readonly files: ReadonlyArray<ArchiveFile>;
}

const encoder = new TextEncoder();

/** The case `input` writes (the module header). */
export function writeCase(input: WrittenCaseInput): WrittenCase {
  const caseName = input.caseName !== "" ? input.caseName : suggestCaseName(input.prompt, WRITTEN_CASE_NAME);
  return {
    caseName,
    files: [
      { path: `${caseName}/prompt.md`, bytes: encoder.encode(promptFile(input.prompt, [])) },
      {
        path: `${caseName}/graders/${CASE_RUBRIC_GRADER}.md`,
        bytes: encoder.encode(criteriaFile(oneLine(input.passWhen), { lead: WRITTEN_FAIL_LEAD, text: oneLine(input.failWhen) })),
      },
    ],
  };
}
