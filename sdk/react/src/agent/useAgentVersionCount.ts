"use client";

// How many versions an agent has, for the agent page's Versions tab badge
// and the next save's number ("Save as version 9"). It reads the history's
// first page: its first entry is the newest version, whose number is how
// many there are. A server from before versions were numbered answers 0,
// and the count falls back to the page's length, saying when more follow
// rather than guess. It stays in the kit beside the badge it serves; the
// history itself and how a version reads are `@stigmer/react-core`'s
// `useAgentVersions` and `agentVersionLabel`.
// Pinned by `__tests__/AgentVersionsTab.test.tsx` (the badge).

import { create } from "@bufbuild/protobuf";
import { ListAgentVersionsInputSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/version_pb";
import { useStigmer } from "@stigmer/react-core";
import { useFetch } from "@stigmer/react-core/internal";

/** How many versions an agent has, as far as a count of them reaches. */
export interface AgentVersionCount {
  /** How many versions the agent has; `0` while loading and before its first. */
  readonly count: number;
  /**
   * `true` only when the server doesn't number versions and more follow
   * the first page: a badge then reads "50+" rather than a number it
   * cannot know.
   */
  readonly isLowerBound: boolean;
  /**
   * The newest version's hash; empty while loading and before the first.
   * A caller compares it with a hash it holds: the agent's current version
   * (is the current one the newest?) or a save's answer (does the count
   * already hold that save?).
   */
  readonly newest: string;
}

const NO_VERSION_COUNT: AgentVersionCount = { count: 0, isLowerBound: false, newest: "" };

/**
 * How many versions an agent has, for a count (a tab badge): the newest
 * version's number, or, from a server that doesn't number versions, the
 * length of the history's first page and whether more follow. `0` while loading,
 * for an agent with no version yet, and when `org` or `slug` is `null`.
 * `currentVersion` (the agent's `status.versionHash`, as the caller holds
 * it) reads the count again when it changes, so a save that made a new
 * version shows in the count at once.
 */
export function useAgentVersionCount(
  org: string | null,
  slug: string | null,
  currentVersion?: string,
): AgentVersionCount {
  const stigmer = useStigmer();
  const { data } = useFetch(
    org && slug
      ? async (): Promise<AgentVersionCount> => {
          const response = await stigmer.agent.listVersions(
            create(ListAgentVersionsInputSchema, { org, slug }),
          );
          const first = response.entries[0];
          const newest = first?.versionHash ?? "";
          const number = first?.number ?? 0;
          return number > 0
            ? { count: number, isLowerBound: false, newest }
            : {
                count: response.entries.length,
                isLowerBound: response.nextPageToken !== "",
                newest,
              };
        }
      : null,
    [org, slug, stigmer, currentVersion],
    NO_VERSION_COUNT,
  );
  return data;
}
