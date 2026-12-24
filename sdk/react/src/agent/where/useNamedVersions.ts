"use client";

/**
 * Names every version the places point at. A version's tag lives only on
 * its history entry, and the history comes a page at a time, newest first
 * (`useAgentVersions`), so a place held on an old version, or following a
 * tag an old version holds, can't be named from the first page. This reads
 * older pages only while a tag or hash the places name is still unfound and
 * the history has more: the usual agent, whose tags and pins are among its
 * newest versions, costs one page. A tag no version holds reads the history
 * to its end, and is then known to be held by none.
 *
 * The history is read again when the agent's current version moves (a
 * save here or elsewhere), as Versions reads its own; a tag moved on
 * Versions changes no current version, so Versions asks for the read
 * itself (`refetch`).
 *
 * A version is named as Quality and Versions name it ("Version 8", else its
 * tag, else the day it was applied: `versionNameOf`), so no two screens
 * call one version two names.
 *
 * Pinned by `__tests__/useNamedVersions.test.tsx`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { useCallback, useEffect, useMemo, useRef } from "react";
import type { AgentSpec } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import { useAgentVersions, type VersionEntry } from "@stigmer/react-core";
import { versionNameOf } from "../../score/quality-view.js";
import type { NamedRefs, VersionFacts } from "./places.js";

/** Return value of {@link useNamedVersions}. */
export interface NamedVersions extends VersionFacts {
  /** The history read so far, newest first. */
  readonly versions: readonly VersionEntry[];
  /** "Version 8", as every tab names a version. */
  readonly nameOf: (hash: string) => string;
  /** A version's number, when the history read so far numbers it. */
  readonly numberOf: (hash: string) => number | undefined;
  /** The tag a version holds, when it holds one. */
  readonly tagOf: (hash: string) => string | undefined;
  /** The spec a version stored, when the history read so far holds it. */
  readonly getSpec: (hash: string) => AgentSpec | null;
  /** Every tag the history read so far holds, newest version first, with its version. */
  readonly tags: readonly { readonly tag: string; readonly hash: string }[];
  /** `true` until the first page answers. */
  readonly isLoading: boolean;
  /** Error from the last failed read, or `null`. */
  readonly error: Error | null;
  /** `true` while older versions are not read yet. */
  readonly hasMore: boolean;
  /** Reads the next older page (a picker that lists every version asks for them). */
  readonly loadMore: () => void;
  /** Reads the history again, after a save or a tag. */
  readonly refetch: () => void;
}

/**
 * @param agentOrg  The agent's organization; `null` reads nothing.
 * @param agentSlug The agent's slug; `null` reads nothing.
 * @param current   The agent's current version hash (`status.versionHash`);
 *                  empty to take it from the history (the version marked current).
 * @param named     The tags and hashes the places name.
 */
export function useNamedVersions(
  agentOrg: string | null,
  agentSlug: string | null,
  current: string,
  named: NamedRefs,
): NamedVersions {
  const history = useAgentVersions(agentOrg, agentSlug);
  const { versions, hasMore, loadMore, isLoadingMore, loadMoreError, isLoading, error, refetch, getSpec } = history;

  // A save moves the current version: read the history again so the
  // numbers, tags and Update's newer version follow. The first version
  // known (the agent read) is no move: the first read already holds it.
  const seenCurrent = useRef(current);
  useEffect(() => {
    const before = seenCurrent.current;
    if (before === current) return;
    seenCurrent.current = current;
    if (before !== "") refetch();
  }, [current, refetch]);

  const byHash = useMemo(() => new Map(versions.map((version) => [version.id, version])), [versions]);
  const byTag = useMemo(() => {
    const map = new Map<string, string>();
    for (const version of versions) if (version.tag !== undefined) map.set(version.tag, version.id);
    return map;
  }, [versions]);

  // Older pages, only while something the places name is still unfound.
  // Asked again after every page (`versions`): a page that answers before
  // its loading state is drawn changes no flag, only the history.
  const unfound =
    named.tags.some((tag) => !byTag.has(tag)) || named.hashes.some((hash) => !byHash.has(hash));
  useEffect(() => {
    if (unfound && hasMore && !isLoading && !isLoadingMore && loadMoreError === null) loadMore();
  }, [unfound, hasMore, isLoading, isLoadingMore, loadMoreError, loadMore, versions]);

  const holderOf = useCallback(
    (tag: string): string | null | undefined => {
      const holder = byTag.get(tag);
      if (holder !== undefined) return holder;
      // Held by none only once every page is read; until then, not known.
      return isLoading || hasMore || error !== null ? undefined : null;
    },
    [byTag, isLoading, hasMore, error],
  );
  const numberOf = useCallback((hash: string) => byHash.get(hash)?.number, [byHash]);
  const tagOf = useCallback((hash: string) => byHash.get(hash)?.tag, [byHash]);
  const nameOf = useCallback(
    (hash: string) => {
      const number = byHash.get(hash)?.number;
      return number !== undefined ? `Version ${number}` : versionNameOf(versions, hash);
    },
    [byHash, versions],
  );
  const tags = useMemo(() => [...byTag.entries()].map(([tag, hash]) => ({ tag, hash })), [byTag]);

  return {
    current: current !== "" ? current : (versions.find((version) => version.isCurrent === true)?.id ?? ""),
    holderOf,
    versions,
    nameOf,
    numberOf,
    tagOf,
    getSpec,
    tags,
    isLoading,
    error: error ?? loadMoreError,
    hasMore,
    loadMore,
    refetch,
  };
}
