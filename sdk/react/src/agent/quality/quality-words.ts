/**
 * Quality's words and its pure rules, kept apart from the rooms so both
 * are unit-testable without React: the rooms' names, what each room says
 * while its read is out, fails or finds nothing, and the rules the
 * picture draws by (how many answers a square stands for, which versions
 * are shown, the order the cases are listed in).
 *
 * A room that can't be read says which read failed and that nothing was
 * lost; a guest (someone in another organization the agent is shared
 * with) is told whose the cases are, never shown an empty room.
 * Pinned by `__tests__/quality-words.test.ts`.
 */

/** Quality's rooms, in menu order. */
export const QUALITY_ROOMS = ["overview", "needs-a-look", "checks", "cases", "runs"] as const;

/** One of Quality's rooms. */
export type QualityRoom = (typeof QUALITY_ROOMS)[number];

/** Whether a string names one of Quality's rooms. */
export function isQualityRoom(value: string): value is QualityRoom {
  return (QUALITY_ROOMS as readonly string[]).includes(value);
}

/**
 * Where Quality is open: a room, and what the room shows first. The
 * version narrows Needs a look; the eval run is the one Runs opens.
 */
export interface QualityPlace {
  readonly room: QualityRoom;
  /** Needs a look shows only this version's answers (a version hash). */
  readonly version?: string;
  /** Runs opens this eval run. */
  readonly evalRunId?: string;
  /** Cases opens this case of the agent's own. */
  readonly caseName?: string;
}

/** The rooms' names, as the menu says them. */
export const ROOM_LABELS: Readonly<Record<QualityRoom, string>> = {
  overview: "Overview",
  "needs-a-look": "Needs a look",
  checks: "Checks",
  cases: "Cases",
  runs: "Runs",
};

/** The menu's two group headings. */
export const REAL_ANSWERS_GROUP = "Real answers";
export const EVALS_GROUP = "Evals";

/** How many days the picture and the menu's marks count. */
export const PICTURE_DAYS = 90;

/** The most squares one version's column draws: past it, one square stands for more answers. */
export const MAX_SQUARES = 60;

/** The answers one square can stand for, smallest first. */
const SQUARE_UNITS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000] as const;

/**
 * How many answers one square stands for, the same in every column: the
 * smallest unit that draws the busiest version in at most
 * {@link MAX_SQUARES}.
 */
export function squareUnitOf(most: number): number {
  return SQUARE_UNITS.find((unit) => Math.ceil(most / unit) <= MAX_SQUARES) ?? 10_000;
}

/**
 * A column's squares: problem squares first, at least one when any answer
 * had a problem, then plain ones, together one per `unit` answers.
 */
export function squaresOf(
  answers: number,
  problems: number,
  unit: number,
): { readonly problem: number; readonly plain: number } {
  const problem = problems > 0 ? Math.max(1, Math.round(problems / unit)) : 0;
  const all = Math.ceil(answers / unit);
  return { problem, plain: Math.max(0, all - problem) };
}

/** How many versions the picture draws: the newest five, three on a narrow screen. */
export function shownVersionCount(narrow: boolean): number {
  return narrow ? 3 : 5;
}

/** "One square per answer." or "One square per 5 answers." */
export function squareKeyOf(unit: number): string {
  return unit === 1 ? "One square per answer." : `One square per ${unit.toLocaleString("en-US")} answers.`;
}

/** A case's result on one version, as the grid draws it. */
export type CaseMark = "passed" | "failed" | "not-run" | "not-graded" | "running";

/**
 * Where a case sits in the grid: failing on the newest version first, then
 * not run or not graded there, then passing there but failed on an older
 * one shown, then passing. `marks` are oldest first, the newest last.
 */
export function caseRankOf(marks: readonly CaseMark[]): number {
  const newest = marks.at(-1);
  if (newest === "failed") return 0;
  if (newest !== "passed") return 1;
  return marks.includes("failed") ? 2 : 3;
}

/** The grid lists every case up to this many; past it, the first {@link GRID_CUT}. */
export const GRID_ALL_UP_TO = 8;
export const GRID_CUT = 6;

/** The cases not shown, in words: "of the other 4, 3 pass, 1 not run". */
export function restWordsOf(rest: readonly CaseMark[]): string {
  const pass = rest.filter((mark) => mark === "passed").length;
  const fail = rest.filter((mark) => mark === "failed").length;
  const ungraded = rest.filter((mark) => mark === "not-graded").length;
  const other = rest.length - pass - fail - ungraded;
  const parts = [
    pass > 0 ? `${pass} pass` : "",
    fail > 0 ? `${fail} fail` : "",
    ungraded > 0 ? `${ungraded} not graded` : "",
    other > 0 ? `${other} not run` : "",
  ].filter((part) => part !== "");
  return `of the other ${rest.length}, ${parts.join(", ")}`;
}

/** "1 answer" or "3 answers". */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

/** "3 of 4": a count never travels without what it is of. */
export function ofWords(passed: number, total: number): string {
  return `${passed.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}`;
}

/** What a read that failed says: which read, and that nothing was lost. */
export function couldntRead(what: string): string {
  return `Couldn\u2019t read ${what}.`;
}

/** The second line under every failed read. */
export const NOTHING_LOST = "Nothing was lost: only this read failed.";

/**
 * A case that ran on a version and wasn't graded, with why when known:
 * "Not graded on version 8: the judge's answer couldn't be read". Never
 * "not run": it ran.
 */
export function notGradedWordsOf(version: string, why: string): string {
  const reason = why.trim().replace(/\.$/, "");
  return `Not graded on ${version.replace(/^Version /, "version ")}${reason === "" ? "" : `: ${reason}`}`;
}

/** What the picture says when the cases were read but their results weren't: never "not run". */
export const RESULTS_UNREAD = "The results couldn\u2019t be read just now.";

/** Why a guest sees no cases: "This agent's cases belong to Acme, so they aren't shown in Globex." */
export function guestCasesWords(owner: string | undefined, here: string | undefined): string {
  return `This agent\u2019s cases belong to ${owner ?? "the organization that owns it"}, so they aren\u2019t shown in ${here ?? "your organization"}.`;
}

/** Why a guest sees no eval runs. */
export function guestRunsWords(owner: string | undefined): string {
  return owner === undefined
    ? "Eval runs are shown only in the organization that owns the agent."
    : `Eval runs are shown only in ${owner}, which owns the agent.`;
}

/** The sentence "What isn't here" says first, about runs with no answer. */
export const NO_ANSWER_SENTENCE =
  "Runs that failed or hit a limit before answering aren\u2019t here: there was no answer to check.";

/** The count under {@link NO_ANSWER_SENTENCE}, for the runs it counts. */
export function noAnswerCountWords(failed: number, scope: "version" | "all"): string {
  if (scope === "version") {
    return failed === 0
      ? "None of this version\u2019s runs ended that way."
      : `${plural(failed, "run")} of this version ended that way.`;
  }
  return failed === 0 ? "None of its runs ended that way." : `${plural(failed, "run")} ended that way.`;
}

/** The menu's mark on Needs a look: the count, "20+" past twenty. */
export const LOOK_MARK_MAX = 20;

/** Needs a look's mark and its spoken words, or none when nothing needs a look. */
export function lookMarkOf(count: number, more: boolean): { readonly text: string; readonly say: string } | undefined {
  if (count === 0) return undefined;
  const many = more || count > LOOK_MARK_MAX;
  const text = many ? `${LOOK_MARK_MAX}+` : String(count);
  const say = many ? `more than ${LOOK_MARK_MAX} answers need a look` : `${count} ${count === 1 ? "answer needs" : "answers need"} a look`;
  return { text, say };
}

/** Cases' mark: "1 fail", for the own cases failing on the current version. */
export function failMarkOf(failing: number): { readonly text: string; readonly say: string } | undefined {
  if (failing === 0) return undefined;
  return {
    text: `${failing} fail`,
    say: `${failing === 1 ? "1 case fails" : `${failing} cases fail`} on the current version`,
  };
}
