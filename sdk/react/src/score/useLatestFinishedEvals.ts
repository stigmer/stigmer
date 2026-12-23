"use client";

/**
 * The latest finished eval run of each agent version a view shows, read
 * for the quality report's version table.
 *
 * The agent's eval runs list pages newest first, and the eval run that
 * answers a version may sit on any page, so the hook walks the pages,
 * keeping each version's first that measures it (quality-view.ts
 * `measuresVersion`), and stops as soon as every version asked about has
 * one, or the list ends. A version with none is simply absent.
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
import { latestFinishedEvalByVersion, measuresVersion } from "./quality-view.js";

const NONE: ReadonlyMap<string, EvalRun> = new Map();

/** {@link useLatestFinishedEvalsRead}'s answer, with the read's state. */
export interface LatestFinishedEvalsRead {
  /** Each version's latest finished eval run; a version with none is absent. */
  readonly latest: ReadonlyMap<string, EvalRun>;
  /** The first read hasn't answered. */
  readonly isLoading: boolean;
  /** The read failed. */
  readonly error: Error | null;
}

/**
 * @param agentId  The agent; empty asks nothing.
 * @param versions The version hashes the view shows.
 */
export function useLatestFinishedEvals(
  agentId: string,
  versions: readonly string[],
): ReadonlyMap<string, EvalRun> {
  return useLatestFinishedEvalsRead(agentId, versions).latest;
}

/** {@link useLatestFinishedEvals}, saying too whether the read is out or failed. */
export function useLatestFinishedEvalsRead(
  agentId: string,
  versions: readonly string[],
): LatestFinishedEvalsRead {
  const stigmer = useStigmer();
  const wanted = versions.join("\n");
  const { data, isLoading, error } = useFetch(
    agentId !== "" && versions.length > 0
      ? async () => {
          const missing = new Set(versions);
          const read: EvalRun[] = [];
          for await (const evalRun of everyEntry((pageToken) =>
            stigmer.evalrun.listByAgent(
              create(ListEvalRunsByAgentRequestSchema, { agentId, pageSize: LIST_PAGE_MAX, pageToken }),
            ),
          )) {
            read.push(evalRun);
            if (measuresVersion(evalRun)) missing.delete(evalRunVersionOf(evalRun));
            if (missing.size === 0) break;
          }
          return latestFinishedEvalByVersion(read);
        }
      : null,
    [agentId, wanted, stigmer],
    NONE,
  );
  return { latest: data, isLoading, error };
}
