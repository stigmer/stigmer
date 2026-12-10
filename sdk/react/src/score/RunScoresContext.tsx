"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import type { Run } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import type { SessionEvalCase } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import type { Score } from "@stigmer/apis/ai/stigmer/agentic/score/v1/api_pb";
import type { Session } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { resolvedSubject } from "@stigmer/client";
import { useStigmer, useWhoAmI } from "@stigmer/react-core";
import { useFetch } from "@stigmer/react-core/internal";
import {
  judgeScoreOf,
  runHealthScoreOf,
  scoresByRun,
  type ViewerIdentity,
} from "./score-view.js";
import { useSessionScores } from "./useSessionScores.js";
import { testOfRun, useSessionTestCases } from "./useSessionTestCases.js";

/**
 * The thread's scores, shared by every {@link RunScores} it renders:
 * the session's scores read once, grouped by run, the organization each
 * run belongs to (a rating is filed there, a test case's evals are its),
 * each run's request (a run with none has no test case to make), the agent
 * each run ran (a test case joins its eval and runs on it), the files sent
 * in the conversation up to each run and how many turns came before it
 * (what goes with a test case), the viewer's identity, and a refetch for
 * after a rating. Beside the scores, the conversation's title (a test made
 * from an answer is named after it) and the tests made from its answers,
 * read once per thread (useSessionTestCases.ts) with a refetch for after a
 * save or a run's start, so each answer can say which test came from it
 * across a reload; and the host's ways to open an eval run and a run, when
 * it has routes for them.
 *
 * Two contexts on purpose. `RunScoresEnabledContext` is a constant the
 * thread's row renderer reads to decide whether to render the control at
 * all; `RunScoresDataContext` changes with every fetch and is read only by
 * the controls, so a refetch re-renders the few rating rows, never the
 * whole thread.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */
export interface RunScoresData {
  readonly scoresOf: (runId: string) => readonly Score[];
  readonly orgOf: (runId: string) => string;
  /** What the person typed for the run; empty when the thread lacks it. */
  readonly requestOf: (runId: string) => string;
  /** The agent the run ran; empty for the default assistant or before the run records it. */
  readonly agentIdOf: (runId: string) => string;
  /** The files sent in the run and the thread's turns before it, each once, in the order sent. */
  readonly fileIdsOf: (runId: string) => readonly string[];
  /** How many of the thread's turns came before the run. */
  readonly earlierTurnsOf: (runId: string) => number;
  readonly viewer: ViewerIdentity | null;
  readonly refetch: () => void;
  /**
   * The conversation's title; empty before it has one, and while it holds
   * only the placeholder a new conversation carries until its title is
   * written (`PENDING_SUBJECT`).
   */
  readonly title: string;
  /** Reads the title again while it is empty: before a test is named after it. */
  readonly refreshTitle: () => void;
  /** The newest test made from the run's answer, or `undefined`. */
  readonly testOf: (runId: string) => SessionEvalCase | undefined;
  /** Reads the conversation's tests again: after a save, or a run's start. */
  readonly refetchTests: () => void;
  /** Opens an eval run in the host; absent where the host has no route for one. */
  readonly onOpenEvalRun?: (agentId: string, evalRunId: string) => void;
  /** Opens a run (a try's conversation) in the host; absent where the host has no route for one. */
  readonly onNavigateToRun?: (runId: string) => void;
}

const RunScoresDataContext = createContext<RunScoresData | null>(null);
const RunScoresEnabledContext = createContext(false);

/** Whether the surrounding thread shows run scores. @internal */
export function useRunScoresEnabled(): boolean {
  return useContext(RunScoresEnabledContext);
}

/** The thread's score data; `null` outside a {@link RunScoresProvider}. @internal */
export function useRunScoresData(): RunScoresData | null {
  return useContext(RunScoresDataContext);
}

/**
 * The refetch schedule after a run completes: grading starts when the run
 * completes and writes its scores a moment later, so the view asks again a
 * bounded number of times (about five seconds in all). It stops early only
 * once both the health score and a judge score are read: the judge's
 * pending score is written just after run health, and a run whose agent
 * has no AI grading never gets one, so such a run takes all three reads.
 * A pending judge grade is then followed by useSessionScores' own poll.
 */
export const GRADING_REFETCH_DELAYS_MS: readonly number[] = [750, 1_500, 3_000];

const NO_SCORES: readonly Score[] = [];
const NO_FILES: readonly string[] = [];

/** What the conversation holds up to one run: the files sent so far and the turns before it. */
interface ConversationSoFar {
  readonly fileIds: readonly string[];
  readonly earlierTurns: number;
}

/** For each run, in the thread's order, the files sent in it and before it (each once) and its earlier turns. */
function conversationUpTo(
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

/** Props for {@link RunScoresProvider}. @internal */
export interface RunScoresProviderProps {
  /** Every run the thread renders, completed and streaming. */
  readonly runs: readonly Run[];
  readonly children: ReactNode;
  /** Opens an eval run in the host (`MessageThread`'s `onOpenEvalRun`). */
  readonly onOpenEvalRun?: (agentId: string, evalRunId: string) => void;
  /** Opens a run in the host (`MessageThread`'s `onNavigateToRun`). */
  readonly onNavigateToRun?: (runId: string) => void;
}

/**
 * Reads a thread's scores and hands them to its rating controls. Mounted
 * by `MessageThread` only when its host asked for run scores, so a view
 * that shows none makes no score request at all.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */
export function RunScoresProvider({ runs, children, onOpenEvalRun, onNavigateToRun }: RunScoresProviderProps) {
  const sessionId = sessionIdOfRuns(runs);
  const { scores, refetch } = useSessionScores(sessionId);
  const { cases, refetch: refetchTests } = useSessionTestCases(sessionId);
  const { title, refetch: refetchTitle } = useConversationTitleOf(sessionId);
  // The title a new conversation gets is written once its first turn
  // starts, after the thread first reads it: until it is, a completed run
  // and an opened test panel read it again (refreshTitle).
  const untitled = title === "";
  const refreshTitle = useCallback(() => {
    if (untitled) refetchTitle();
  }, [untitled, refetchTitle]);
  const { account } = useWhoAmI();

  const byRun = useMemo(() => scoresByRun(scores), [scores]);
  const orgByRun = useMemo(() => {
    const map = new Map<string, string>();
    for (const run of runs) {
      const id = run.metadata?.id ?? "";
      if (id !== "") map.set(id, run.metadata?.org ?? "");
    }
    return map;
  }, [runs]);
  const requestByRun = useMemo(() => {
    const map = new Map<string, string>();
    for (const run of runs) {
      const id = run.metadata?.id ?? "";
      if (id !== "") map.set(id, run.spec?.message ?? "");
    }
    return map;
  }, [runs]);

  const agentByRun = useMemo(() => {
    const map = new Map<string, string>();
    for (const run of runs) {
      const id = run.metadata?.id ?? "";
      if (id !== "") map.set(id, run.status?.agentId ?? "");
    }
    return map;
  }, [runs]);
  const sentByRun = useMemo(() => conversationUpTo(runs), [runs]);

  const viewer = useMemo<ViewerIdentity | null>(
    () =>
      account === null
        ? null
        : {
            accountId: account.metadata?.id ?? "",
            subject: account.spec?.idpId ?? "",
          },
    [account],
  );

  useRefetchOnCompletion(runs, byRun, refetch, refreshTitle);

  const data = useMemo<RunScoresData>(
    () => ({
      scoresOf: (runId) => byRun.get(runId) ?? NO_SCORES,
      orgOf: (runId) => orgByRun.get(runId) ?? "",
      requestOf: (runId) => requestByRun.get(runId) ?? "",
      agentIdOf: (runId) => agentByRun.get(runId) ?? "",
      fileIdsOf: (runId) => sentByRun.get(runId)?.fileIds ?? NO_FILES,
      earlierTurnsOf: (runId) => sentByRun.get(runId)?.earlierTurns ?? 0,
      viewer,
      refetch,
      title,
      refreshTitle,
      testOf: (runId) => testOfRun(cases, runId),
      refetchTests,
      onOpenEvalRun,
      onNavigateToRun,
    }),
    [byRun, orgByRun, requestByRun, agentByRun, sentByRun, viewer, refetch, title, refreshTitle, cases, refetchTests, onOpenEvalRun, onNavigateToRun],
  );

  return (
    <RunScoresEnabledContext.Provider value={true}>
      <RunScoresDataContext.Provider value={data}>
        {children}
      </RunScoresDataContext.Provider>
    </RunScoresEnabledContext.Provider>
  );
}

/**
 * The conversation's title (its session's subject), read under the cache
 * key `useSession` and the Quality tab's rows read it under
 * (`session:<id>`), so the session is fetched once for all of them; empty
 * before it has one, while it is read, and while it holds the placeholder
 * (`resolvedSubject`).
 */
function useConversationTitleOf(sessionId: string | null): { readonly title: string; readonly refetch: () => void } {
  const stigmer = useStigmer();
  const { data, refetch } = useFetch(
    sessionId ? async (): Promise<Session | null> => stigmer.session.get(sessionId) : null,
    [sessionId, stigmer],
    null,
    { cacheKey: sessionId ? `session:${sessionId}` : undefined },
  );
  return { title: resolvedSubject(data?.spec?.subject) ?? "", refetch };
}

/** The session the thread's runs belong to, or `null` before the first run. */
function sessionIdOfRuns(runs: readonly Run[]): string | null {
  for (const run of runs) {
    const target = run.spec?.target;
    if (target?.case === "sessionId" && target.value !== "") {
      return target.value;
    }
  }
  return null;
}

/**
 * Refetches on the {@link GRADING_REFETCH_DELAYS_MS} schedule when a run
 * the view already knew moves to COMPLETED, until its health score is
 * read with a judge score. Runs already completed when the view mounted are
 * covered by the first fetch.
 */
function useRefetchOnCompletion(
  runs: readonly Run[],
  byRun: ReadonlyMap<string, readonly Score[]>,
  refetch: () => void,
  onCompleted: () => void,
): void {
  const seenPhase = useRef(new Map<string, RunPhase>());
  const waiting = useRef(new Set<string>());
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const byRunRef = useRef(byRun);
  useEffect(() => {
    byRunRef.current = byRun;
  }, [byRun]);

  useEffect(() => {
    for (const run of runs) {
      const id = run.metadata?.id ?? "";
      if (id === "") continue;
      const phase = run.status?.phase ?? RunPhase.RUN_PHASE_UNSPECIFIED;
      const before = seenPhase.current.get(id);
      seenPhase.current.set(id, phase);
      if (
        before !== undefined &&
        before !== RunPhase.RUN_COMPLETED &&
        phase === RunPhase.RUN_COMPLETED
      ) {
        waiting.current.add(id);
        onCompleted();
        for (const delay of GRADING_REFETCH_DELAYS_MS) {
          timers.current.push(
            setTimeout(() => {
              const scores = byRunRef.current.get(id) ?? NO_SCORES;
              if (
                runHealthScoreOf(scores) !== undefined &&
                judgeScoreOf(scores) !== undefined
              ) {
                waiting.current.delete(id);
                return;
              }
              if (waiting.current.has(id)) refetch();
            }, delay),
          );
        }
      }
    }
  }, [runs, refetch, onCompleted]);

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending) clearTimeout(timer);
    };
  }, []);
}
