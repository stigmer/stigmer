"use client";

/**
 * Each agent version's latest graded result per case, read for Quality's
 * picture and Compare, and for Versions' "how it did".
 *
 * A single case run again leaves the version's other cases on earlier
 * eval runs, so the hook walks the agent's eval runs newest first, folding
 * each into `VersionEvals` (quality-view.ts) for the versions shown, and
 * stops once each of them has been run whole (every source, no case
 * filter), when older runs can change nothing, or the list ends. A version
 * with none is simply absent.
 *
 * The list carries each case's counts but not its tries, so a failed
 * case's reason ("Failed 2 of 3: put it in April") comes from reading its
 * eval run whole: one `get` per run holding a failed case, at most one per
 * version shown in the usual case. A run that can't be read leaves its
 * failed cases without a reason.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */
import { create } from "@bufbuild/protobuf";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { ListEvalRunsByAgentRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/io_pb";
import { everyEntry } from "@stigmer/client";
import { evalRunVersionOf } from "../eval-run/eval-view.js";
import { useStigmer } from "@stigmer/react-core";
import { LIST_PAGE_MAX } from "@stigmer/react-core/internal";
import { useFetch } from "@stigmer/react-core/internal";
import { failedRunIdsOf, VersionEvals, withReasonsFrom, type VersionEval } from "./quality-view.js";

const NONE: ReadonlyMap<string, VersionEval> = new Map();

/** {@link useLatestFinishedEvalsRead}'s answer, with the read's state. */
export interface LatestFinishedEvalsRead {
  /** Each version's latest graded result per case; a version with none is absent. */
  readonly latest: ReadonlyMap<string, VersionEval>;
  /** The first read hasn't answered. */
  readonly isLoading: boolean;
  /** The read failed. */
  readonly error: Error | null;
  /** Reads it again, the held results kept meanwhile. */
  readonly refetch: () => void;
}

/**
 * @param agentId  The agent; empty asks nothing.
 * @param versions The version hashes the view shows.
 */
export function useLatestFinishedEvals(
  agentId: string,
  versions: readonly string[],
): ReadonlyMap<string, VersionEval> {
  return useLatestFinishedEvalsRead(agentId, versions).latest;
}

/** {@link useLatestFinishedEvals}, saying too whether the read is out or failed. */
export function useLatestFinishedEvalsRead(
  agentId: string,
  versions: readonly string[],
): LatestFinishedEvalsRead {
  const stigmer = useStigmer();
  const wanted = versions.join("\n");
  const { data, isLoading, error, refetch } = useFetch(
    agentId !== "" && versions.length > 0
      ? async () => {
          const displayed = new Set(versions);
          const scores = new VersionEvals();
          for await (const evalRun of everyEntry((pageToken) =>
            stigmer.evalrun.listByAgent(
              create(ListEvalRunsByAgentRequestSchema, { agentId, pageSize: LIST_PAGE_MAX, pageToken }),
            ),
          )) {
            if (displayed.has(evalRunVersionOf(evalRun))) scores.add(evalRun);
            if (scores.complete(displayed)) break;
          }
          const results = scores.results();
          const whole = new Map<string, EvalRun>();
          await Promise.all(
            failedRunIdsOf(results).map(async (id) => {
              try {
                whole.set(id, await stigmer.evalrun.get(id));
              } catch {
                // Its failed cases keep their counts, without a reason.
              }
            }),
          );
          return withReasonsFrom(results, whole);
        }
      : null,
    [agentId, wanted, stigmer],
    NONE,
  );
  return { latest: data, isLoading, error, refetch };
}
