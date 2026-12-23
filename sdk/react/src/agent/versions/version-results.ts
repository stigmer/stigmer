// How each version of an agent did, in words, for its Versions row and its
// opened view: how many real answers it gave in the last 90 days and how
// many had any problem (the quality report's per-version counts), and how
// many of the agent's cases its latest eval run passed. Counts only, blank
// where a version wasn't used. While a read is out its part is blank; a
// read that failed says so in Quality's words, never "not used". A guest (someone looking from another
// organization the agent is shared with) sees their own organization's
// answers, and no cases, which are the agent's organization's.
//
// Pure, so the rows, the opened view and their tests read the same words.
// Pinned by `__tests__/version-words.test.ts`.

import { plural } from "../overview/anatomy-words.js";

/** The window "How it did" counts over. */
export const VERSION_RESULT_DAYS = 90;

/** How one version did. */
export interface VersionResult {
  /** Real answers it gave in the window. */
  readonly answers: number;
  /** Answers with any problem: a failed check, a failed judge verdict or a thumbs down. */
  readonly problems: number;
  /** Its latest eval run's cases: passed of ran; absent when no case ran on it. */
  readonly cases?: { readonly passed: number; readonly ran: number };
}

/** A read that hasn't answered: still out, or failed. */
export type ResultRead = "loading" | "failed";

/** What the words need beyond one version's counts. */
export interface ResultContext {
  /** The quality report's state; absent once it answered. */
  readonly answersRead?: ResultRead;
  /** The cases' and their eval runs' state; absent once both answered. */
  readonly casesRead?: ResultRead;
  /** How many versions the agent has: a lone version "Nobody has used it yet". */
  readonly versions: number;
  /** Whether the agent has any case. */
  readonly hasCases: boolean;
  /** The viewer's organization's name when they look from another one than the agent's. */
  readonly guestOrg?: string;
  /** The agent's organization's name, for a guest, when the viewer's organizations name it. */
  readonly ownerOrg?: string;
}

/** A version no answer and no eval names. */
export const NO_RESULT: VersionResult = { answers: 0, problems: 0 };

/** Quality's words for counts that couldn't be read. */
export const ANSWERS_UNREAD = "Couldn't be counted just now";

/** Quality's words for cases that couldn't be read. */
export const CASES_UNREAD = "The cases couldn't be read just now";

/** The answers' words: "12 answers, 3 with a problem", or why there are none. */
export function answersWords(
  result: VersionResult,
  context: ResultContext,
): string {
  if (context.answersRead === "loading") return "";
  if (context.answersRead === "failed") return ANSWERS_UNREAD;
  if (result.answers > 0) {
    return `${plural(result.answers, "answer")}, ${result.problems} with a problem`;
  }
  if (context.versions === 1) return "Nobody has used it yet";
  return `Not used${context.guestOrg !== undefined ? ` in ${context.guestOrg}` : ""} in the last ${VERSION_RESULT_DAYS} days`;
}

/**
 * The cases' words: "4 of 6 cases pass", "No case ran on it", "No cases
 * yet"; blank for a guest, and, in a row (`short`), for an agent with no
 * case at all.
 */
export function casesWords(
  result: VersionResult,
  context: ResultContext,
  short: boolean,
): string {
  if (context.guestOrg !== undefined) return "";
  if (context.casesRead === "loading") return "";
  if (context.casesRead === "failed") return CASES_UNREAD;
  if (!context.hasCases) return short ? "" : "No cases yet";
  if (result.cases !== undefined && result.cases.ran > 0) {
    return `${result.cases.passed} of ${result.cases.ran} cases pass`;
  }
  return "No case ran on it";
}

/** Why a guest sees no cases: "Its cases are Acme's, so they aren't shown in Globex." */
export function guestCasesWords(context: ResultContext): string {
  const owner =
    context.ownerOrg !== undefined
      ? `${context.ownerOrg}'s`
      : "its organization's";
  return `Its cases are ${owner}, so they aren't shown in ${context.guestOrg ?? "your organization"}.`;
}

/** A row's "How it did" line: the answers, then the cases, " · " between. */
export function resultWords(
  result: VersionResult,
  context: ResultContext,
  short: boolean,
): string {
  return [answersWords(result, context), casesWords(result, context, short)]
    .filter((words) => words !== "")
    .join(" · ");
}
