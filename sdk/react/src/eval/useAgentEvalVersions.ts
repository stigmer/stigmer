"use client";

/**
 * Data hook for the history of an agent's evals: every version, newest
 * first, as `eval.listVersions` pages it, each with its digest, tag,
 * message and who pushed it. Every act that changes the evals (a push, a
 * case saved from a conversation, a written case, a removal) is a version.
 *
 * An agent with no evals has an empty history, not an error; an agent that
 * is gone is the hook's error. An empty agent id asks nothing.
 * Pinned by `__tests__/hooks.test.tsx`.
 */

import { useMemo } from "react";
import { create } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import {
  ListEvalVersionsInputSchema,
  ListEvalVersionsResponseSchema,
  type EvalVersionEntry,
} from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { useStigmer } from "@stigmer/react-core";
import { useCursorPages } from "@stigmer/react-core/internal";
import type { VersionEntry } from "../version-history/types.js";
import { agentRefOf, hasNoEvals } from "./agent-evals.js";

/** Return value of {@link useAgentEvalVersions}. */
export interface UseAgentEvalVersionsReturn {
  /** The versions in the generic timeline format (newest first); `id` is the digest. */
  readonly versions: readonly VersionEntry[];
  /** The versions as the server lists them, in the same order: the digest a download names, the tag, the message. */
  readonly entries: readonly EvalVersionEntry[];
  /** `true` when the agent's evals have no version: it has none yet. */
  readonly isEmpty: boolean;
  /** `true` while the initial fetch is in flight. */
  readonly isLoading: boolean;
  /** Error from the last failed request, or `null`. */
  readonly error: Error | null;
  /** Discard cached data and re-fetch from the server. */
  readonly refetch: () => void;
  /** `true` while the server holds entries beyond those loaded. */
  readonly hasMore: boolean;
  /** Load the next page. No-op while one is loading or when nothing follows. */
  readonly loadMore: () => void;
  /** `true` while a `loadMore` read is in flight. */
  readonly isLoadingMore: boolean;
  /** Error from the last failed `loadMore`, or `null`. */
  readonly loadMoreError: Error | null;
}

/**
 * Data hook that pages the version history of an agent's evals through
 * `eval.listVersions()`, mapped to the generic {@link VersionEntry} the
 * `VersionTimeline` renders, with the raw entries beside them. An agent
 * with no evals reads as an empty history.
 *
 * Pass an empty `agentId` to skip fetching.
 *
 * @example
 * ```tsx
 * const { versions, entries, hasMore, loadMore } = useAgentEvalVersions("agt_01jabc");
 * ```
 */
export function useAgentEvalVersions(agentId: string): UseAgentEvalVersionsReturn {
  const stigmer = useStigmer();

  const pages = useCursorPages<EvalVersionEntry>(
    agentId !== ""
      ? async (pageToken) => {
          try {
            return await stigmer.eval.listVersions(
              create(ListEvalVersionsInputSchema, { agent: agentRefOf(agentId), pageToken }),
            );
          } catch (err) {
            if (hasNoEvals(err)) return create(ListEvalVersionsResponseSchema, {});
            throw err;
          }
        }
      : null,
    [agentId, stigmer],
    (entry) => entry.digest,
  );
  const entries = pages.items;
  const { hasMore, loadMore, isLoadingMore, loadMoreError, isLoading, error, refetch } = pages;

  const versions = useMemo(() => entries.map(toVersionEntry), [entries]);
  const isEmpty = versions.length === 0;

  return useMemo(
    () => ({ versions, entries, isEmpty, hasMore, loadMore, isLoadingMore, loadMoreError, isLoading, error, refetch }),
    [versions, entries, isEmpty, hasMore, loadMore, isLoadingMore, loadMoreError, isLoading, error, refetch],
  );
}

function toVersionEntry(proto: EvalVersionEntry): VersionEntry {
  return {
    id: proto.digest,
    timestamp: proto.pushedAt ? timestampDate(proto.pushedAt) : new Date(0),
    actor: proto.pushedBy
      ? { id: proto.pushedBy.id, avatar: proto.pushedBy.avatar || undefined, displayName: undefined }
      : undefined,
    label: proto.digest.slice(0, 12),
    sublabel: proto.message || undefined,
    isCurrent: proto.isCurrent,
    tag: proto.tag || undefined,
  };
}
