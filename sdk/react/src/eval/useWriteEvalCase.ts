"use client";

/**
 * Behaviour hook behind Write a case: a case typed as three fields (what
 * someone asks, what a good answer does, and optionally what it must not
 * do) added to an agent's evals through `eval.addCase`, a new version, or
 * the evals' first. The server writes the question as the case's prompt,
 * which lists no tools, and the two lines as its rubric; an agent with no
 * evals gets them.
 *
 * The case's name is the one a person typed, else one suggested from the
 * question by the rule every surface names a case by (`suggestCaseName`,
 * "written-case" for a question of no letters or digits), which the form
 * can show as the question is typed. A suggested name the evals already
 * hold is tried again as "-2", "-3", as a conversation's Make a test case
 * saves; a typed name is the person's choice, so a taken one is refused,
 * never renamed. The caller refetches what it shows.
 * Pinned by `__tests__/hooks.test.tsx`.
 */

import { useCallback, useState } from "react";
import { create } from "@bufbuild/protobuf";
import type { Eval } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { AddEvalCaseRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { StigmerError } from "@stigmer/client";
import { suggestCaseName } from "@stigmer/plugin-package";
import { useStigmer } from "@stigmer/react-core";
import { toError } from "@stigmer/react-core/internal";
import { caseNameAttempt } from "../score/test-case-view.js";
import { WRITTEN_CASE_NAME, agentRefOf } from "./agent-evals.js";

/** How many suggested names a write tries before the last refusal is its error. */
export const MAX_WRITTEN_NAME_ATTEMPTS = 5;

/** A case as a person writes it. */
export interface WriteEvalCaseInput {
  /** What someone asks the agent: the case's prompt. */
  readonly prompt: string;
  /** What a good answer does: the rubric's PASS line. */
  readonly passWhen: string;
  /** What an answer must not do: the rubric's FAIL line; omitted or empty, none. */
  readonly failWhen?: string;
  /** The case's name; omitted or empty, one is suggested from `prompt`. */
  readonly caseName?: string;
  /** The new version's message; omitted, the server writes "case <name> written". */
  readonly message?: string;
  /** A tag to move to the new version. */
  readonly tag?: string;
}

/** A written case once added. */
export interface WrittenEvalCase {
  /** The agent's evals at their new version. */
  readonly evals: Eval;
  /** The name the case was added under. */
  readonly caseName: string;
}

/** Return value of {@link useWriteEvalCase}. */
export interface UseWriteEvalCaseReturn {
  /** Add the case; resolves with the evals and the name it was added under. */
  readonly write: (input: WriteEvalCaseInput) => Promise<WrittenEvalCase>;
  /** The name a question gets when none is typed, as the server would suggest it. */
  readonly suggestedName: (prompt: string) => string;
  /** `true` while a write is in flight. */
  readonly isWriting: boolean;
  /** Error from the last failed write, or `null`. */
  readonly error: Error | null;
  /** Reset `error` to `null`. */
  readonly clearError: () => void;
}

/** The name a written case gets from its question when none is typed. */
export function suggestWrittenCaseName(prompt: string): string {
  return suggestCaseName(prompt, WRITTEN_CASE_NAME);
}

/**
 * Behaviour hook that writes a case into an agent's evals.
 *
 * @example
 * ```tsx
 * const { write, suggestedName, isWriting } = useWriteEvalCase(agent.metadata.id);
 * const { caseName } = await write({
 *   prompt: "Is account 4100 over budget this quarter?",
 *   passWhen: "names account 4100 as over budget",
 * });
 * ```
 */
export function useWriteEvalCase(agentId: string): UseWriteEvalCaseReturn {
  const stigmer = useStigmer();
  const [isWriting, setIsWriting] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const clearError = useCallback(() => setError(null), []);

  const write = useCallback(
    async (input: WriteEvalCaseInput): Promise<WrittenEvalCase> => {
      setIsWriting(true);
      setError(null);
      const typed = (input.caseName ?? "").trim();
      const base = typed !== "" ? typed : suggestWrittenCaseName(input.prompt);
      const attempts = typed !== "" ? 1 : MAX_WRITTEN_NAME_ATTEMPTS;
      try {
        for (let attempt = 0; ; attempt++) {
          const caseName = caseNameAttempt(base, attempt);
          try {
            const evals = await stigmer.eval.addCase(
              create(AddEvalCaseRequestSchema, {
                agent: agentRefOf(agentId),
                caseName,
                prompt: input.prompt,
                passWhen: input.passWhen,
                failWhen: input.failWhen ?? "",
                message: input.message ?? "",
                tag: input.tag ?? "",
              }),
            );
            return { evals, caseName };
          } catch (caught) {
            const taken = caught instanceof StigmerError && caught.code === "already-exists";
            if (!taken || attempt >= attempts - 1) throw caught;
          }
        }
      } catch (err) {
        setError(toError(err));
        throw err;
      } finally {
        setIsWriting(false);
      }
    },
    [stigmer, agentId],
  );

  return { write, suggestedName: suggestWrittenCaseName, isWriting, error, clearError };
}
