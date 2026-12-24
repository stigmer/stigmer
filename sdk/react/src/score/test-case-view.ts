/**
 * Pure view logic for "Make a test case": the name a case gets and what it
 * is called, whether a conversation's test may join its agent's cases, a
 * refusal said as who may do the act, and an eval run's one case read as
 * tries, a mark per try while it runs, and a verdict with its first reason;
 * and what a conversation holds up to one of its turns (the files sent so
 * far and the turns before it), which a test made from that turn carries,
 * read by the one rule both ways in use: under the answer, and from
 * Quality's Needs a look.
 *
 * The case name is the server's suggestion, from the one rule every
 * surface names a case by (`@stigmer/plugin-package`, `suggestCaseName`,
 * with the run's builder's fallback), so the panel names the case it sends
 * and can run exactly that case afterwards; the server checks the name
 * again.
 *
 * Pinned by `__tests__/test-case-view.test.ts`.
 */

import { isPermissionDenied, resolvedSubject, StigmerError } from "@stigmer/client";
import { suggestCaseName as suggestCaseNameFrom } from "@stigmer/plugin-package";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import {
  EvalRunPhase,
  EvalRunTryState,
  type EvalRunTry,
} from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import type { Run } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { failureReasonOf } from "../eval-run/eval-view.js";

/** The longest slug a resource holds (`commons/apiresource/metadata.proto`). */
const MAX_SLUG = 63;
/** The name of a case from a run whose request has no letters or digits, as the server's builder names it. */
const DEFAULT_CASE_NAME = "case-from-run";

/** The cost limit of a "Run it now", in US dollars. */
export const RUN_IT_NOW_MAX_COST_USD = 2;

/** A case name from a request, as the server's builder suggests one. */
export function suggestCaseName(request: string): string {
  return suggestCaseNameFrom(request, DEFAULT_CASE_NAME);
}

/**
 * The name a case gets, as the server names one it is given no name for
 * (`backend/services/stigmer-server/src/domain/eval/case-from-run.ts`,
 * `defaultCaseName`): from the conversation's title, the name the builder
 * knows it by (stigmer/stigmer#3741); else, when there is no title, only
 * the placeholder a new conversation carries until its title is written,
 * or a title with no letters or digits, from the request.
 */
export function defaultCaseNameOf(title: string, request: string): string {
  const titled = resolvedSubject(title.trim()) ?? "";
  const fromTitle = titled === "" ? DEFAULT_CASE_NAME : suggestCaseName(titled);
  return fromTitle !== DEFAULT_CASE_NAME ? fromTitle : suggestCaseName(request);
}

/**
 * What a test is called in words: the conversation's title when the case is
 * the title's own (named from it), the title with the case's name when the
 * case is another (a "-2" beside a first test, or one named from the
 * request before the title was written), so two tests of one conversation
 * read apart and the case the Evals tab shows is named; else the case name.
 */
export function testNameOf(title: string, caseName: string): string {
  const titled = resolvedSubject(title.trim()) ?? "";
  if (titled === "") return caseName;
  return suggestCaseName(titled) === caseName ? titled : `${titled} (${caseName})`;
}

/** The case name to try after `attempt` names were taken: the name, then "-2", "-3"... */
export function caseNameAttempt(base: string, attempt: number): string {
  if (attempt === 0) return base;
  const suffix = `-${attempt + 1}`;
  return `${base.slice(0, MAX_SLUG - suffix.length).replace(/[-.]+$/, "")}${suffix}`;
}

/**
 * Why a conversation's test can only be downloaded, never saved to its
 * agent's cases, in words; `null` when it may be saved. A test joins the
 * cases of the agent the conversation ran, and only from a conversation in
 * that agent's own organization: a conversation that ran no agent has none
 * to join, and a customer organization's conversation with a parent's
 * shared agent never joins the parent's cases. `agentOrg` is empty while
 * the agent is read, or when it could not be.
 */
export function downloadOnlyReason(
  agentId: string,
  runOrg: string,
  agentOrg: string,
): string | null {
  if (agentId === "")
    return "This conversation ran no agent, so the test has no agent's cases to join. Download it as a folder to keep it.";
  if (agentOrg !== "" && runOrg !== "" && agentOrg !== runOrg)
    return "This conversation ran in another organization than the agent's, so the test cannot join the agent's cases. Download it as a folder to keep it.";
  return null;
}

/** What a save was refused for, in words that say who may do it. */
export function saveRefusalText(error: Error, agentSlug: string): string {
  if (isPermissionDenied(error))
    return `Only editors of ${agentSlug} can add tests to it.`;
  if (error instanceof StigmerError && error.code === "already-exists")
    return "This agent's cases already hold one of that name.";
  return `The test could not be saved: ${error.message}`;
}

/** What a "Run it now" was refused for, in words. */
export function runRefusalText(error: Error, agentSlug: string): string {
  if (isPermissionDenied(error))
    return `Only editors of ${agentSlug} can run its tests.`;
  return `The test could not be started: ${error.message}`;
}

/** One try of the case, as the panel lists it. */
export interface TryView {
  readonly index: number;
  readonly verdict:
    | "passed"
    | "failed"
    | "not graded"
    | "error"
    | "running"
    | "waiting";
  /** Why: the failure, the not-graded reason or the error; empty for a pass or a try not finished. */
  readonly why: string;
  readonly runId: string;
}

/** The case's progress, or its verdict once the eval run has ended. */
export type CaseRunView =
  | {
      readonly kind: "running";
      readonly finished: number;
      readonly total: number;
      readonly tries: readonly TryView[];
    }
  | {
      readonly kind: "ended";
      readonly passed: boolean;
      readonly passedTries: number;
      readonly total: number;
      readonly tries: readonly TryView[];
    }
  | { readonly kind: "not-run"; readonly reason: string };

/** Reads the one case `caseName` of an eval run started for it. */
export function caseRunViewOf(evalRun: EvalRun, caseName: string): CaseRunView {
  const status = evalRun.status;
  const active =
    status?.phase === EvalRunPhase.pending ||
    status?.phase === EvalRunPhase.running ||
    status?.phase === undefined ||
    status.phase === EvalRunPhase.unspecified;
  const entry = (status?.evals ?? [])
    .flatMap((source) => source.cases)
    .find((c) => c.caseName === caseName);
  const target = entry?.targets[0];
  const tries = (target?.withPlugin?.tries ?? []).map(tryViewOf);
  const total = Math.max(tries.length, status?.triesTotal ?? 0);
  if (active) {
    const finished = tries.filter(
      (t) => t.verdict !== "running" && t.verdict !== "waiting",
    ).length;
    return { kind: "running", finished, total, tries };
  }
  const reason =
    entry?.notRunReason || target?.notRunReason || status?.error || "";
  if (
    entry === undefined ||
    target === undefined ||
    (tries.length === 0 && reason !== "")
  ) {
    return {
      kind: "not-run",
      reason:
        reason !== "" ? reason : "The eval run ended without running the case.",
    };
  }
  return {
    kind: "ended",
    passed: target.passed,
    passedTries: tries.filter((t) => t.verdict === "passed").length,
    total: tries.length,
    tries,
  };
}

function tryViewOf(entry: EvalRunTry): TryView {
  const base = { index: entry.index, runId: entry.runId };
  if (entry.error !== "")
    return { ...base, verdict: "error", why: entry.error };
  switch (entry.state) {
    case EvalRunTryState.graded:
      return entry.failure === ""
        ? { ...base, verdict: "passed", why: "" }
        : // The failing check's name stays, except the answer's rubric; a judge's vote count is lifted out (eval-view.ts).
          { ...base, verdict: "failed", why: failureReasonOf(entry.failure) };
    case EvalRunTryState.not_graded:
      return { ...base, verdict: "not graded", why: entry.notGradedReason };
    case EvalRunTryState.running:
      return { ...base, verdict: "running", why: "" };
    default:
      return { ...base, verdict: "waiting", why: "" };
  }
}

/** What went wrong with an answer, to prefill the case's FAIL sentence, and whose words they are. */
export interface WentWrong {
  readonly text: string;
  readonly from: "note" | "judge";
}

/** The viewer's own thumbs-down note first, else the AI judge's first failing reason; `null` when neither says. */
export function wentWrongOf(
  ownNote: { readonly thumbsDown: boolean; readonly comment: string } | null,
  judgeCriteria: readonly {
    readonly failed: boolean;
    readonly reason: string;
  }[],
): WentWrong | null {
  const note = ownNote?.thumbsDown === true ? ownNote.comment.trim() : "";
  if (note !== "") return { text: oneLine(note), from: "note" };
  const reason =
    judgeCriteria.find(
      (criterion) => criterion.failed && criterion.reason.trim() !== "",
    )?.reason ?? "";
  return reason !== "" ? { text: oneLine(reason), from: "judge" } : null;
}

/** The longest sentence the server takes for a PASS or FAIL line. */
export const MAX_SENTENCE = 500;

/** A sentence on one line, cut to what the server takes. */
export function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, MAX_SENTENCE);
}

/** One try's mark while a test runs: done, running, or not started. */
export type TryMark = "done" | "running" | "waiting";

/** One mark per try, `total` of them, filled as each try finishes. */
export function tryMarksOf(tries: readonly TryView[], total: number): TryMark[] {
  return Array.from({ length: Math.max(total, tries.length) }, (_, at) => {
    const verdict = tries[at]?.verdict;
    if (verdict === undefined || verdict === "waiting") return "waiting";
    return verdict === "running" ? "running" : "done";
  });
}

/** The marks read out as words, as in "Try 1 done, try 2 done, try 3 running". */
export function tryMarksLabel(marks: readonly TryMark[]): string {
  return marks.map((mark, at) => `${at === 0 ? "Try" : "try"} ${at + 1} ${mark}`).join(", ");
}

/**
 * A finished test's first reason: its first failed, errored or ungraded
 * try's, the failing check's name kept (the answer's own rubric's dropped)
 * and a judge's vote count lifted out (eval-view.ts `failureReasonOf`);
 * empty when every try passed.
 */
export function firstReasonOf(tries: readonly TryView[]): string {
  return failureReasonOf(tries.find((entry) => entry.verdict !== "passed" && entry.why !== "")?.why ?? "");
}

/** What the conversation holds up to one run: the files sent so far and the turns before it. */
export interface ConversationSoFar {
  readonly fileIds: readonly string[];
  readonly earlierTurns: number;
}

/** For each run, in the thread's order, the files sent in it and before it (each once) and its earlier turns. */
export function conversationUpTo(
  runs: readonly Run[],
): ReadonlyMap<string, ConversationSoFar> {
  const map = new Map<string, ConversationSoFar>();
  const sent: string[] = [];
  const seen = new Set<string>();
  runs.forEach((run, index) => {
    for (const fileId of run.spec?.fileIds ?? []) {
      if (!seen.has(fileId)) {
        seen.add(fileId);
        sent.push(fileId);
      }
    }
    const id = run.metadata?.id ?? "";
    if (id !== "") map.set(id, { fileIds: [...sent], earlierTurns: index });
  });
  return map;
}
