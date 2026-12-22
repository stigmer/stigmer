/**
 * The two files every case the server writes holds, written once for both
 * ways a case is made: from a run's turn (case-from-run.ts) and from the
 * fields a person typed (written-case.ts).
 *
 *   - `prompt.md`: the request behind the case's own frontmatter block,
 *     which lists the case's `allowed_tools` (an empty block when there are
 *     none, so a try grants the case no tool of its own). The format reads
 *     a leading `---` block as the case's settings, so a request that opens
 *     with one of its own (a sender's `allowed_tools`, a lone rule) would
 *     otherwise choose the case's tools or fail it; behind the case's
 *     block, the body is read whole as the prompt. Every listed name is a
 *     built-in tool's, so the YAML list needs no quoting.
 *   - `graders/criteria.md` ({@link CASE_RUBRIC_GRADER}): an `llm` rubric
 *     whose PASS line says what a good answer does (a line to fill in when
 *     none was given) and whose FAIL line, when there is one, says what a
 *     good answer must not do, led by the maker's own words for where that
 *     came from. With no FAIL line the PASS line alone is the rubric: the
 *     judge is handed it as text.
 *
 * Proven through the builders' suites: __tests__/case-from-run.test.ts and
 * __tests__/written-case.test.ts, every case they write loading through
 * the library's `readEvalFolder` with no finding.
 */

/**
 * The grader name of the rubric every case the server writes carries
 * (`graders/criteria.md`). The React kit mirrors it (sdk/react
 * `CASE_RUBRIC_GRADER`, in src/eval-run/eval-view.ts) to leave it off a
 * try's failing reason, the one grader such a case always has.
 */
export const CASE_RUBRIC_GRADER = "criteria";

/** The prompt file: `request` behind the case's own frontmatter block, which lists `tools` (the module header). */
export function promptFile(request: string, tools: ReadonlyArray<string>): string {
  const settings = tools.length === 0 ? "" : `allowed_tools: [${tools.join(", ")}]\n`;
  return `---\n${settings}---\n${request.trim()}\n`;
}

/** The FAIL line of a rubric: what a good answer must not do, after the maker's lead ("FAIL if the response …:"). */
export interface FailLine {
  /** The sentence's opening, up to its colon, as the maker says where the failure came from. */
  readonly lead: string;
  /** What a good answer must not do, one line; "" writes no FAIL line. */
  readonly text: string;
}

/** The rubric: the PASS sentence, else a line to fill in; the FAIL line when it says something (the module header). */
export function criteriaFile(passWhen: string, fail: FailLine): string {
  const pass = passWhen === "" ? "PASS if <what a correct response contains>." : `PASS if the response does this: ${withStop(passWhen)}`;
  const failLine = fail.text === "" ? "" : `${fail.lead} ${withStop(fail.text)}\n`;
  return `---\ntype: llm\n---\n\n${pass}\n${failLine}`;
}

/** Text on one line: control characters and runs of whitespace as one space, trimmed. */
export function oneLine(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim();
}

/** The sentence with a closing stop, unless it already ends in one. */
function withStop(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}
