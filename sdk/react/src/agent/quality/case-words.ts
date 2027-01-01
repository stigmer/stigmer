/**
 * Quality's words for one case, from its files as the format reads them
 * (`EvalCase`): what it asks, what a good answer does, how each try is
 * checked, and what it may use, in a person's words rather than the
 * format's keys. The rubric a case made from an answer or written here
 * carries (`graders/criteria.md`: "PASS if the response does this: …",
 * an optional "FAIL if …: …") is split back into its two sentences; every
 * other check is said from its type ("It uses Bash.", "Its answer has the
 * text …"). A case's row says where it came from: a conversation on a day
 * (the evals' `case_sources`), files in git, or a plugin. A case is named
 * in words from its folder's name ({@link caseTitleOf}: `late-invoice`
 * reads "Late invoice"), everywhere Quality names one.
 * Pinned by `__tests__/case-words.test.ts`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import type { EvalCaseSource } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/status_pb";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunTryState } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import type { EvalCase, EvalFocus, EvalGrader } from "@stigmer/plugin-package";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { CASE_RUBRIC_GRADER, afterCount } from "../../eval-run/eval-view.js";
import { utcDayOf, type VersionCaseResult } from "../../score/quality-view.js";

const PASS_LEAD = /^PASS if the response does this:\s*/;
const FAIL_LEAD = /^FAIL if [^:]*:\s*/;

/**
 * A case's name in words, from its folder's name: dashes and underscores
 * read as spaces, the first letter capitalised. `late-invoice` reads
 * "Late invoice". The format has no title of its own; the folder's name
 * is the case's name in every surface, and this is how a person reads it.
 */
export function caseTitleOf(caseName: string): string {
  const words = caseName.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  return words === "" ? caseName : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/** Whether a case matches what someone typed to find it: by its name in words or its folder's name. */
export function caseMatches(caseName: string, needle: string): boolean {
  const typed = needle.trim().toLowerCase();
  return typed === "" || caseName.toLowerCase().includes(typed) || caseTitleOf(caseName).toLowerCase().includes(typed);
}

/** Words ending in "s" that start a clause without being its verb. */
const NOT_VERBS = new Set(["this", "its", "his", "hers", "ours", "yours", "theirs", "thus", "plus", "less", "unless", "as", "is", "was", "always"]);
/** Words that start a clause whose subject is left out. */
const SUBJECTLESS = new Set(["never", "always", "only", "does", "doesn\u2019t", "doesn't"]);

/**
 * What a good (or bad) answer does, as a person wrote it, as the end of
 * "It passes if …": its first letter lower-cased (unless its first word
 * is an acronym or a name with capitals inside it), "it" put first when
 * the sentence starts with its verb ("Names each trip once." reads "it
 * names each trip once."), and one full stop at its end. A sentence with
 * its own subject stays as written: "the invoice is put in March.".
 */
export function clauseOf(sentence: string): string {
  const text = trimEnd(sentence.trim(), isStopOrSpace);
  if (text === "") return "";
  const first = text.split(/\s/, 1)[0] ?? "";
  const lower = first.toLowerCase();
  const keep = /[A-Z]/.test(first.slice(1));
  const clause = keep ? text : `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
  const verbFirst = !keep && (SUBJECTLESS.has(lower) || (/^[a-z]{3,}s$/.test(lower) && !NOT_VERBS.has(lower)));
  return `${verbFirst ? "it " : ""}${clause}.`;
}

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
      // The final answer is "the" final answer, as the rubric's line says it.
      return `An AI judge reads ${check.focus.kind === "last_message" ? "the final answer" : focusWords(check.focus).toLowerCase()}. It passes if ${check.criteria.trim().replace(/^PASS if /, "")}`;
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
        : `An AI judge reads the final answer. It passes if ${clauseOf(rubric.good)}`,
    );
    if (rubric.bad !== "") lines.push(`The same judge fails it if ${clauseOf(rubric.bad)}`);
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

/**
 * How a case did in its tries: "Passed 3 of 3", or "Failed 2 of 3" (its
 * failed tries) and, with `why`, the first failure's reason ("Failed 2 of
 * 3: put it in April, the month it arrived"). A reason led by its check's
 * own name follows a full stop, not a second colon ("Failed 2 of 3.
 * Posted before approval: used post_adjustment at step 3, where it must
 * not be used").
 */
export function resultWordsOf(result: VersionCaseResult, options: { readonly why?: boolean } = {}): string {
  if (result.passed) return `Passed ${result.triesPassed} of ${result.tries}`;
  const failed = `Failed ${result.tries - result.triesPassed} of ${result.tries}`;
  return options.why === true && result.why !== "" ? `${failed}${afterCount(result.why)}` : failed;
}


/** One case of one eval run, as the run's status lists it. */
export type RunCase = NonNullable<EvalRun["status"]>["evals"][number]["cases"][number];

/**
 * Whether a case of a run got to a try: one of its tries is past pending
 * (running, graded or not graded). A run stopped or cancelled before it
 * reached a case leaves every try pending and no not-run reason: that case
 * didn't run.
 */
export function ranIn(test: RunCase): boolean {
  return test.targets.some((target) =>
    [target.withPlugin, target.withoutPlugin].some((arm) =>
      (arm?.tries ?? []).some(
        (attempt) => attempt.state !== EvalRunTryState.pending && attempt.state !== EvalRunTryState.unspecified,
      ),
    ),
  );
}

/**
 * Where a case stands in a run still going: "Running, 1 of 3 tries done"
 * once a try started, "Waiting its turn" while every try is pending, and
 * empty once every try is settled (graded or not graded) or the case
 * didn't run.
 */
export function tryProgressOf(test: RunCase | undefined): string {
  if (test === undefined || test.notRunReason !== "") return "";
  const tries = test.targets.flatMap((target) => [
    ...(target.withPlugin?.tries ?? []),
    ...(target.withoutPlugin?.tries ?? []),
  ]);
  if (tries.length === 0) return "Waiting its turn";
  const settled = tries.filter(
    (attempt) => attempt.state === EvalRunTryState.graded || attempt.state === EvalRunTryState.not_graded,
  ).length;
  if (settled === tries.length) return "";
  if (tries.every((attempt) => attempt.state === EvalRunTryState.pending)) return "Waiting its turn";
  return `Running, ${settled} of ${tries.length} ${tries.length === 1 ? "try" : "tries"} done`;
}

/**
 * `text` with every trailing character `drop` matches taken off. A loop
 * from the end, not an end-anchored pattern, which backtracks on a long run
 * of what it drops: these texts come from pushed files and the server.
 */
export function trimEnd(text: string, drop: (character: string) => boolean): string {
  let end = text.length;
  while (end > 0 && drop(text.charAt(end - 1))) end -= 1;
  return text.slice(0, end);
}

/** Whether a character ends a sentence's tail: a full stop or white space. */
function isStopOrSpace(character: string): boolean {
  return character === "." || character.trim() === "";
}

/** A sentence someone else wrote, as one of ours: its first letter capitalised, one full stop at its end. */
export function sentenceOf(text: string): string {
  const trimmed = trimEnd(text.trim(), isStopOrSpace);
  return trimmed === "" ? "" : `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}.`;
}

/** What a change to the cases did, as the console writes its version's message. */
export type CaseChange =
  | { readonly act: "added"; readonly caseName: string; readonly conversation: string }
  | { readonly act: "wrote" | "removed"; readonly caseName: string };

/** Joins an added case's words to the conversation it came from; History splits there. */
const FROM_CONVERSATION = ", from the conversation ";
/** How the message ends when the conversation had no title. */
const FROM_UNTITLED = ", from a conversation";

/**
 * The version message the console writes for a change to the cases:
 * "Added Never wrote the report, from the conversation June close",
 * "Wrote Late invoice", "Removed Late invoice". The server's own default
 * stays for every other caller.
 */
export function caseChangeMessageOf(change: CaseChange): string {
  const title = caseTitleOf(change.caseName);
  if (change.act !== "added") return `${change.act === "wrote" ? "Wrote" : "Removed"} ${title}`;
  const conversation = change.conversation.trim();
  return conversation === "" ? `Added ${title}${FROM_UNTITLED}` : `Added ${title}${FROM_CONVERSATION}${conversation}`;
}

/**
 * One History entry's words from its version's message: the change, sentence-cased,
 * and the conversation it came from when the console wrote one ("from the
 * conversation June close", or "from a conversation" when it had no title),
 * for the entry's second line. An entry with no message was pushed.
 */
export function historyWordsOf(message: string): { readonly title: string; readonly from: string } {
  const text = message.trim();
  if (text === "") return { title: "Pushed", from: "" };
  const at = text.indexOf(FROM_CONVERSATION);
  const untitled = at < 0 && text.endsWith(FROM_UNTITLED) ? text.length - FROM_UNTITLED.length : -1;
  const title = at >= 0 ? text.slice(0, at) : untitled >= 0 ? text.slice(0, untitled) : text;
  return {
    title: `${title.charAt(0).toUpperCase()}${title.slice(1)}`,
    from: at >= 0 ? `from the conversation ${text.slice(at + FROM_CONVERSATION.length)}` : untitled >= 0 ? "from a conversation" : "",
  };
}
