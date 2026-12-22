"use client";

/**
 * Data hook for an agent's evals: the one set of test cases every agent
 * keeps, made by its first case (an answer's Make a test case, a written
 * case, or `stigmer push eval --agent`), read through `eval.getByAgent` at
 * their current version or at a tag or digest.
 *
 * An agent with no evals yet answers NotFound with the reason
 * `AGENT_HAS_NO_EVALS`, which reads as `null`, never as an error; an agent
 * that is gone answers NotFound without it, which is the hook's error. The
 * server answers its viewers in its own organization; a refusal is the
 * hook's error. An empty agent id asks nothing.
 * Pinned by `__tests__/hooks.test.tsx`.
 */

import type { Eval } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { useStigmer } from "@stigmer/react-core";
import { useFetch } from "@stigmer/react-core/internal";
import { agentEvalsAt, hasNoEvals } from "./agent-evals.js";

/** Options of {@link useAgentEvals}. */
export interface UseAgentEvalsOptions {
  /** The version to read: a tag or a digest. Omitted or empty, the current version. */
  readonly version?: string;
}

/** Return value of {@link useAgentEvals}. */
export interface UseAgentEvalsReturn {
  /**
   * The agent's evals at the version asked for, or `null` when it has none
   * yet, while loading, or when the read failed.
   */
  readonly evals: Eval | null;
  /** How many cases the agent's evals hold: 0 when it has none. */
  readonly caseCount: number;
  /** `true` while the initial fetch is in flight. */
  readonly isLoading: boolean;
  /** Error from the last failed request (an agent not there among them), or `null` when healthy. */
  readonly error: Error | null;
  /** Re-fetch the evals (after a case is saved, written or removed, or a folder pushed). */
  readonly refetch: () => void;
}

/**
 * Data hook that loads an agent's {@link Eval}s through
 * `eval.getByAgent()`, at their current version or the one `options`
 * names. An agent with no evals yet answers `null`; an agent that is gone
 * is an error.
 *
 * Pass an empty `agentId` to skip fetching, while the agent is loading or
 * where no agent applies.
 *
 * @example
 * ```tsx
 * const { evals, caseCount } = useAgentEvals("agt_01jabc");
 * const stable = useAgentEvals("agt_01jabc", { version: "stable" });
 * ```
 */
export function useAgentEvals(agentId: string, options: UseAgentEvalsOptions = {}): UseAgentEvalsReturn {
  const stigmer = useStigmer();
  const version = options.version ?? "";

  const { data, isLoading, error, refetch } = useFetch(
    agentId !== ""
      ? async (): Promise<Eval | null> => {
          try {
            return await stigmer.eval.getByAgent(agentEvalsAt(agentId, version));
          } catch (err) {
            if (hasNoEvals(err)) return null;
            throw err;
          }
        }
      : null,
    [agentId, version, stigmer],
    null,
  );

  return { evals: data, caseCount: data?.status?.caseCount ?? 0, isLoading, error, refetch };
}
