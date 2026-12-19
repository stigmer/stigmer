"use client";

/**
 * Data hook for an agent's evals: the one set of test cases every agent
 * keeps, made by its first case (an answer's Make a test case, or
 * `stigmer push eval --agent`), read through `eval.getByAgent` at their
 * current version.
 *
 * An agent with no evals yet answers NotFound, which reads as `null`, never
 * as an error. The server answers its viewers in its own organization; a
 * refusal is the hook's error. An empty agent id asks nothing.
 * Pinned by `__tests__/hooks.test.tsx`.
 */

import { create } from "@bufbuild/protobuf";
import type { Eval } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { AgentEvalsRefSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { isNotFound } from "@stigmer/client";
import { useStigmer } from "@stigmer/react-core";
import { useFetch } from "@stigmer/react-core/internal";

/** Return value of {@link useAgentEvals}. */
export interface UseAgentEvalsReturn {
  /**
   * The agent's evals at their current version, or `null` when it has none
   * yet, while loading, or when the read failed.
   */
  readonly evals: Eval | null;
  /** How many cases the agent's evals hold: 0 when it has none. */
  readonly caseCount: number;
  /** `true` while the initial fetch is in flight. */
  readonly isLoading: boolean;
  /** Error from the last failed request, or `null` when healthy. */
  readonly error: Error | null;
  /** Re-fetch the evals (after a case is saved or a folder pushed). */
  readonly refetch: () => void;
}

/**
 * Data hook that loads an agent's {@link Eval}s through
 * `eval.getByAgent()`, at their current version. An agent with no evals
 * yet answers `null`.
 *
 * Pass an empty `agentId` to skip fetching, while the agent is loading or
 * where no agent applies.
 *
 * @example
 * ```tsx
 * const { evals, caseCount } = useAgentEvals("agt_01jabc");
 * ```
 */
export function useAgentEvals(agentId: string): UseAgentEvalsReturn {
  const stigmer = useStigmer();

  const { data, isLoading, error, refetch } = useFetch(
    agentId !== ""
      ? async (): Promise<Eval | null> => {
          try {
            return await stigmer.eval.getByAgent(
              create(AgentEvalsRefSchema, { agent: { kind: ApiResourceKind.agent, id: agentId } }),
            );
          } catch (err) {
            if (isNotFound(err)) return null;
            throw err;
          }
        }
      : null,
    [agentId, stigmer],
    null,
  );

  return { evals: data, caseCount: data?.status?.caseCount ?? 0, isLoading, error, refetch };
}
