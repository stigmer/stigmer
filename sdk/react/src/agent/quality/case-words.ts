/**
 * Quality's words for one case, from its files as the format reads them
 * (`EvalCase`): what it asks, what a good answer does, how each try is
 * checked, and what it may use, in a person's words rather than the
 * format's keys. The rubric a case made from an answer or written here
 * carries (`graders/criteria.md`: "PASS if the response does this: …",
 * an optional "FAIL if …: …") is split back into its two sentences; every
 * other check is said from its type ("It uses Bash.", "Its answer has the
 * text …"). A case's row says where it came from: a conversation on a day
 * (the evals' `case_sources`), files in git, or a plugin.
 * Pinned by `__tests__/case-words.test.ts`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import type { EvalCaseSource } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/status_pb";
import type { EvalCase, EvalFocus, EvalGrader } from "@stigmer/plugin-package";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { CASE_RUBRIC_GRADER } from "../../eval-run/eval-view.js";
import { utcDayOf } from "../../score/quality-view.js";

const PASS_LEAD = /^PASS if the response does this:\s*/;
const FAIL_LEAD = /^FAIL if [^:]*:\s*/;

/** The rubric's two sentences, when the case carries the rubric a case made here carries. */
export interface CaseRubric {
  /** What a good answer does; empty while the PASS line is still to be filled in. */
  readonly good: string;
  /** What a good answer must not do; empty when there is no FAIL line. */
  readonly bad: string;
}

/** The rubric's two sentences, from the criteria grader's text; `null` when the case has no such grader. */
export function rubricOf(evalCase: EvalCase): CaseRubric | null {
  const grader = evalCase.graders.find((each) => each.name === CASE_RUBRIC_GRADER && each.check.type === "llm");
  if (grader === undefined || grader.check.type !== "llm") return null;
  const lines = grader.check.criteria.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  const pass = lines.find((line) => PASS_LEAD.test(line));
  const fail = lines.find((line) => FAIL_LEAD.test(line));
  return {
    good: pass === undefined ? "" : pass.replace(PASS_LEAD, ""),
    bad: fail === undefined ? "" : fail.replace(FAIL_LEAD, ""),
  };
}

/** What a check looks at, for a check that reads something other than the final answer. */
function focusWords(focus: EvalFocus): string {
  switch (focus.kind) {
    case "last_message":
      return "Its final answer";
    case "trace":
      return "Its whole conversation";
    case "files":
      return "The files it leaves";
    case "file":
      return `The file ${focus.path}`;
    case "mock_calls":
      return "Its calls to the stand-ins";
    default: {
      const unknown: never = focus;
      return String(unknown);
    }
  }
}

/** One check of a case, in a sentence; the rubric's own check is said as its two sentences instead. */
export function checkWordsOf(grader: EvalGrader): string {
  const check = grader.check;
  switch (check.type) {
    case "regex": {
      const what = focusWords(check.target);
      const many = check.target.kind === "files" || check.target.kind === "mock_calls";
      const has = many ? "have" : "has";
      if (check.match.kind === "not_contains") return `${what} ${many ? "don\u2019t" : "doesn\u2019t"} have the text \u201c${check.pattern}\u201d.`;
      if (check.match.kind === "count") return `${what} ${has} the text \u201c${check.pattern}\u201d exactly ${check.match.count} ${check.match.count === 1 ? "time" : "times"}.`;
      return `${what} ${has} the text \u201c${check.pattern}\u201d.`;
    }
    case "tool_used":
      if (check.max === 0) return `It never uses ${check.tool}.`;
      if (check.min > 1) return `It uses ${check.tool} at least ${check.min} times.`;
      return `It uses ${check.tool}.`;
    case "tool_order":
      return `It uses ${check.before.tool} before ${check.after.tool}.`;
    case "file_exists":
      return check.exists ? `It leaves a file that matches ${check.path}.` : `It leaves no file that matches ${check.path}.`;
    case "llm":
      return `An AI judge reads ${focusWords(check.focus).toLowerCase()}. It passes if ${check.criteria.trim().replace(/^PASS if /, "")}`;
    case "baseline":
      return `An AI judge compares it with a past conversation (${check.baselineFile}). ${check.criteria.trim()}`;
    default: {
      const unknown: never = check;
      return String(unknown);
    }
  }
}

/** The checks a case's pop-up lists: the rubric's two sentences first, then every other check. */
export function checkLinesOf(evalCase: EvalCase): readonly string[] {
  const rubric = rubricOf(evalCase);
  const lines: string[] = [];
  if (rubric !== null) {
    lines.push(
      rubric.good === ""
        ? "An AI judge reads the final answer. What a good answer does is still to be written."
        : `An AI judge reads the final answer. It passes if the answer does this: ${rubric.good}`,
    );
    if (rubric.bad !== "") lines.push(`The same judge fails it if it does this: ${rubric.bad}`);
  }
  for (const grader of evalCase.graders) {
    if (rubric !== null && grader.name === CASE_RUBRIC_GRADER) continue;
    lines.push(checkWordsOf(grader));
  }
  return lines;
}

const TOOL_WORDS: Readonly<Record<string, string>> = {
  Read: "read files",
  Grep: "search inside files",
  Glob: "find files by name",
  Edit: "change files",
  Write: "write new files",
  Bash: "run commands",
  WebFetch: "open web pages",
  WebSearch: "search the web",
  Skill: "use its skills",
  Agent: "hand work to its subagents",
};

/** A tool a case may use, in words: "read files", "use github: create_issue", "use every github action". */
export function toolWordsOf(tool: string): string {
  const known = TOOL_WORDS[tool];
  if (known !== undefined) return known;
  const mcp = /^mcp__([^_]+(?:_[^_]+)*)__(.+)$/.exec(tool);
  if (mcp !== null) {
    const [, server, name] = mcp;
    return name === "*" ? `use every ${server} action` : `use ${server}: ${name}`;
  }
  return `use ${tool}`;
}

/** "It may read files, run commands and use github: create_issue." or, with none, "Its tools are off." */
export function toolsSentenceOf(tools: readonly string[]): string {
  if (tools.length === 0) return "Its tools are off.";
  const words = tools.map(toolWordsOf);
  const list = words.length === 1 ? words[0] : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
  return `It may ${list}.`;
}

/** Where one of the agent's own cases came from: a conversation on a day, else files in git. */
export function ownCaseFromWords(caseName: string, sources: readonly EvalCaseSource[]): string {
  const source = sources.filter((each) => each.caseName === caseName).at(-1);
  if (source === undefined) return "From files in git";
  return source.addedAt === undefined
    ? "From a conversation"
    : `From a conversation, ${utcDayOf(timestampDate(source.addedAt))}`;
}

/** Where one of a plugin's cases came from. */
export function pluginCaseFromWords(slug: string): string {
  return `Came with the plugin ${slug}`;
}
