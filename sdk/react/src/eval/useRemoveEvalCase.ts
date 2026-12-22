"use client";

/**
 * Behaviour hook that removes one case from an agent's evals, through
 * `eval.removeCase`: a new version without the case, the history kept, so
 * an older version still holds it. The server asks whether the caller may
 * edit the agent; a case the evals do not hold is NotFound. The caller
 * refetches what it shows (`useAgentEvals`, `useAgentEvalVersions`).
 * Pinned by `__tests__/hooks.test.tsx`.
 */

import { useCallback, useState } from "react";
import { create } from "@bufbuild/protobuf";
import type { Eval } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { RemoveEvalCaseRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { useStigmer } from "@stigmer/react-core";
import { toError } from "@stigmer/react-core/internal";
import { agentRefOf } from "./agent-evals.js";

/** Return value of {@link useRemoveEvalCase}. */
export interface UseRemoveEvalCaseReturn {
  /**
   * Remove `caseName`; resolves with the evals at their new version.
   * `message` is the version's message; omitted, the server writes
   * "remove case <name>".
   */
  readonly remove: (caseName: string, message?: string) => Promise<Eval>;
  /** `true` while a removal is in flight. */
  readonly isRemoving: boolean;
  /** Error from the last failed removal, or `null`. */
  readonly error: Error | null;
  /** Reset `error` to `null`. */
  readonly clearError: () => void;
}

/**
 * Behaviour hook that removes a case from an agent's evals as a new
 * version.
 *
 * @example
 * ```tsx
 * const { refetch } = useAgentEvals("agt_01jabc");
 * const { remove, isRemoving } = useRemoveEvalCase("agt_01jabc");
 * await remove("refund-within-policy");
 * refetch();
 * ```
 */
export function useRemoveEvalCase(agentId: string): UseRemoveEvalCaseReturn {
  const stigmer = useStigmer();
  const [isRemoving, setIsRemoving] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const clearError = useCallback(() => setError(null), []);

  const remove = useCallback(
    async (caseName: string, message = ""): Promise<Eval> => {
      setIsRemoving(true);
      setError(null);
      try {
        return await stigmer.eval.removeCase(
          create(RemoveEvalCaseRequestSchema, { agent: agentRefOf(agentId), caseName, message }),
        );
      } catch (err) {
        setError(toError(err));
        throw err;
      } finally {
        setIsRemoving(false);
      }
    },
    [stigmer, agentId],
  );

  return { remove, isRemoving, error, clearError };
}
