/**
 * The bounded summary of a plugin's suite or an agent's pushed evals.
 * Each listed case records whether a grader checks a file the agent makes
 * (`checksFiles`) and whether it runs a scaffold script (`runsScaffold`).
 * Quality uses these flags to explain why a case needs a computer before
 * the first run.
 *
 * An archive may hold up to its entry limit of files with long names, and
 * every case and finding would otherwise ride on the plugin's status. So
 * the summary keeps the first {@link EVAL_SUMMARY_MAX_CASES} cases and the
 * first {@link EVAL_SUMMARY_MAX_FINDINGS} findings, in the reader's order,
 * the first {@link EVAL_SUMMARY_MAX_CASE_TAGS} tags of each case, and cuts
 * every text it copies from the suite (a case's name, directory and tags,
 * a finding's path) to {@link EVAL_SUMMARY_MAX_TEXT} characters and an
 * ellipsis. A finding's path is cut in its message too, where the message
 * starts with it, and the message is then cut to
 * {@link EVAL_SUMMARY_MAX_MESSAGE}: longer than the other texts, since it
 * holds the cut path and then the problem, which quotes up to
 * {@link EVAL_SUMMARY_MAX_TEXT} characters of a value itself. The
 * suite's tags are the listed cases' kept tags, cut, once each, sorted,
 * and the first {@link EVAL_SUMMARY_MAX_SUITE_TAGS} of those. `caseCount`
 * still counts every case, and the suite's directory is copied whole: the
 * runner leaves it out of every mount, and the reader bounds it. The eval
 * itself reads the archive again, so nothing a run needs is cut.
 *
 * Pinned by `__tests__/eval-summary.test.ts`.
 */

import { cutText, excerpt, QUOTED_TEXT_LIMIT } from "./fields.js";
import type { EvalCase, EvalSuite, EvalSuiteFinding } from "./types.js";

/** The most cases a stored summary lists. */
export const EVAL_SUMMARY_MAX_CASES = 200;

/** The most findings a stored summary keeps. */
export const EVAL_SUMMARY_MAX_FINDINGS = 50;

/** The most characters of any text a stored summary copies, then an ellipsis. */
export const EVAL_SUMMARY_MAX_TEXT = QUOTED_TEXT_LIMIT;

/** The most characters of a finding's path a stored summary keeps, then an ellipsis. */
export const EVAL_SUMMARY_MAX_PATH = EVAL_SUMMARY_MAX_TEXT;

/** The most characters of a finding's message a stored summary keeps, then an ellipsis. */
export const EVAL_SUMMARY_MAX_MESSAGE = 1000;

/** The most tags a stored summary lists for one case. */
export const EVAL_SUMMARY_MAX_CASE_TAGS = 32;

/** The most tags a stored summary lists for the suite. */
export const EVAL_SUMMARY_MAX_SUITE_TAGS = 200;

/** One case as the summary lists it. */
export interface EvalSuiteSummaryCase {
  readonly name: string;
  readonly dir: string;
  readonly tags: readonly string[];
  /** Whether a grader needs the paths or contents of files the agent creates. */
  readonly checksFiles: boolean;
  /** Whether the case runs a scaffold script before each try. */
  readonly runsScaffold: boolean;
  /** The feature Stigmer does not run yet; absent when the case runs. */
  readonly unsupported?: string;
}

/** The suite as a plugin stores it. */
export interface EvalSuiteSummary {
  readonly dir: string;
  /** Every case the suite holds, listed or not. */
  readonly caseCount: number;
  /** The listed cases' tags, once each, sorted, the first EVAL_SUMMARY_MAX_SUITE_TAGS of them. */
  readonly caseTags: readonly string[];
  readonly cases: readonly EvalSuiteSummaryCase[];
  readonly findings: readonly EvalSuiteFinding[];
}

/** Push and run planning must agree on which cases need a workspace for grading. */
export function evalCaseChecksFiles(evalCase: EvalCase): boolean {
  return evalCase.graders.some(({ check }) => {
    if (check.type === "file_exists") return true;
    const focus = check.type === "regex" ? check.target : check.type === "llm" ? check.focus : undefined;
    return focus?.kind === "file" || focus?.kind === "files";
  });
}

/** Push and run planning must agree on which cases need a workspace for their scaffold. */
export function evalCaseRunsScaffold(evalCase: EvalCase): boolean {
  return evalCase.context.scaffoldScript !== undefined;
}

/** The suite, bounded for storage on the plugin. */
export function summariseEvalSuite(suite: EvalSuite): EvalSuiteSummary {
  const listed = suite.cases.slice(0, EVAL_SUMMARY_MAX_CASES);
  return {
    dir: suite.dir,
    caseCount: suite.cases.length,
    caseTags: [...new Set(listed.flatMap(keptTags))].sort().slice(0, EVAL_SUMMARY_MAX_SUITE_TAGS),
    cases: listed.map((c) => ({
      name: excerpt(c.name),
      dir: excerpt(c.dir),
      tags: keptTags(c),
      checksFiles: evalCaseChecksFiles(c),
      runsScaffold: evalCaseRunsScaffold(c),
      ...(c.unsupported !== undefined && { unsupported: c.unsupported }),
    })),
    findings: suite.findings.slice(0, EVAL_SUMMARY_MAX_FINDINGS).map(cutFinding),
  };
}

/** A case's tags as the summary keeps them: the first few, each cut. */
function keptTags(evalCase: EvalSuite["cases"][number]): readonly string[] {
  return evalCase.tags.slice(0, EVAL_SUMMARY_MAX_CASE_TAGS).map(excerpt);
}

/** A finding with its path cut, in the field and at the start of its message, then its message cut. */
function cutFinding(finding: EvalSuiteFinding): EvalSuiteFinding {
  const path = excerpt(finding.path);
  const prefix = `${finding.path}: `;
  const named = path !== finding.path && finding.message.startsWith(prefix) ? `${path}: ${finding.message.slice(prefix.length)}` : finding.message;
  const message = cutText(named, EVAL_SUMMARY_MAX_MESSAGE);
  return path === finding.path && message === finding.message ? finding : { ...finding, path, message };
}
