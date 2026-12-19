"use client";

/**
 * Data hook for the tests made from a conversation's answers: one
 * `eval.listCasesBySession()` per thread, beside its scores
 * (useSessionScores.ts), so each answer can say which test came from it
 * and how that test last ran, across a reload and on another device.
 *
 * A server older than the read answers UNIMPLEMENTED, which reads as "no
 * tests" (internal/isUnimplemented.ts): a newer kit on an older server
 * shows an answer as it did before, with Make a test case and no line.
 * Any other failure also shows no line, and is kept in `error` for a host
 * that wants it; an answer is never blocked on it.
 *
 * Pinned by `__tests__/MakeTestCasePanel.test.tsx` ("the answer remembers its test").
 */

import { useMemo } from "react";
import { create } from "@bufbuild/protobuf";
import type { SessionEvalCase } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { ListEvalCasesBySessionRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { useStigmer } from "@stigmer/react-core";
import { useFetch } from "@stigmer/react-core/internal";
import { isUnimplemented } from "../internal/isUnimplemented.js";

/** Return value of {@link useSessionTestCases}. */
export interface UseSessionTestCasesReturn {
  /** The tests made from the conversation's answers, newest first. */
  readonly cases: readonly SessionEvalCase[];
  /** Error from the last failed read (never UNIMPLEMENTED, which is "no tests"), or `null`. */
  readonly error: Error | null;
  /** Reads again: after a test is saved, or a run of one is started. */
  readonly refetch: () => void;
}

const NO_CASES: readonly SessionEvalCase[] = [];

/**
 * Reads the tests made from the answers in session `sessionId`. Pass `null`
 * to stay idle.
 *
 * @example
 * ```tsx
 * const { cases } = useSessionTestCases("ses_01jabc");
 * ```
 */
export function useSessionTestCases(sessionId: string | null): UseSessionTestCasesReturn {
  const stigmer = useStigmer();
  const { data, error, refetch } = useFetch(
    sessionId
      ? async (): Promise<readonly SessionEvalCase[]> => {
          try {
            const list = await stigmer.eval.listCasesBySession(create(ListEvalCasesBySessionRequestSchema, { sessionId }));
            return list.entries;
          } catch (caught) {
            if (isUnimplemented(caught)) return NO_CASES;
            throw caught;
          }
        }
      : null,
    [sessionId, stigmer],
    NO_CASES,
  );
  return useMemo(() => ({ cases: data, error, refetch }), [data, error, refetch]);
}

/** The newest test made from run `runId`'s answer, among `cases` (newest first). */
export function testOfRun(cases: readonly SessionEvalCase[], runId: string): SessionEvalCase | undefined {
  return cases.find((entry) => entry.runId === runId);
}
