"use client";

import { useCallback, useState } from "react";
import type { AgentInput } from "@stigmer/client";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { useStigmer } from "@stigmer/react-core";
import { toError } from "@stigmer/react-core/internal";

/** Return value of {@link useCreateAgent}. */
export interface UseCreateAgentReturn {
  /**
   * Create an agent from an {@link AgentInput}. Resolves with the stored
   * `Agent` (its id and slug set); rejects with the server's refusal. A name
   * the organization already has is refused with the code `already-exists`,
   * and the agent that has it is left as it was.
   */
  readonly create: (input: AgentInput) => Promise<Agent>;
  /** `true` while the create request is in flight. */
  readonly isCreating: boolean;
  /** Error from the last failed create, or `null` when healthy. */
  readonly error: Error | null;
  /** Reset `error` to `null`. */
  readonly clearError: () => void;
}

/**
 * Behavior hook that wraps `agent.create()` with loading and error state.
 * Create, not apply: a form names a new agent, and a name already taken is
 * refused rather than overwriting the agent that has it. To update the agent
 * of that name when there is one, as `stigmer apply` does, call
 * `stigmer.agent.apply()`.
 *
 * Follows the established SDK mutation hook pattern: `isCreating` flag,
 * `error` state, `clearError` reset, result returned from the promise
 * (not stored in hook state).
 *
 * @example
 * ```tsx
 * const { create, isCreating, error, clearError } = useCreateAgent();
 *
 * const agent = await create({
 *   name: "variance-reporter",
 *   org: "acme",
 *   instructions: "Report how each account did against its budget...",
 *   plugins: [{ org: "acme", slug: "ledger" }],
 * });
 * // agent.metadata?.slug → "variance-reporter"
 * ```
 */
export function useCreateAgent(): UseCreateAgentReturn {
  const stigmer = useStigmer();
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const clearError = useCallback(() => setError(null), []);

  const create = useCallback(
    async (input: AgentInput): Promise<Agent> => {
      setIsCreating(true);
      setError(null);

      try {
        return await stigmer.agent.create(input);
      } catch (err) {
        setError(toError(err));
        throw err;
      } finally {
        setIsCreating(false);
      }
    },
    [stigmer],
  );

  return { create, isCreating, error, clearError };
}
