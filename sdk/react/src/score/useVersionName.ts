"use client";

/**
 * How an agent version is named wherever the console shows one: the
 * Quality tab's version table, its flagged rows and chart markers, and the
 * Evals tab's eval runs. One hook reads the agent's applied versions
 * (`useAgentVersions`) and names a hash by its number, "Version 8", as the
 * Versions tab does, so two tabs cannot drift into naming one version two
 * ways. A history from a server that doesn't number versions names it
 * through `versionNameOf` (`quality-view.ts`): its tag, else "applied" and
 * the UTC day it was applied. A hash the loaded history does not hold
 * reads as its short hash, as `versionNameOf` says. `quality-view.ts`
 * stays pure; this module is the one that reads.
 *
 * Pinned by `__tests__/useVersionName.test.tsx`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */
import { useCallback } from "react";
import { useAgentVersions } from "@stigmer/react-core";
import { versionNameOf } from "./quality-view.js";

/** Names an agent version hash as the Quality tab does. */
export type VersionNamer = (hash: string) => string;

/**
 * @param org  The agent's organization; `null` (or empty) reads nothing, and every hash reads as its short hash.
 * @param slug The agent's slug; `null` (or empty) reads nothing.
 */
export function useVersionName(org: string | null, slug: string | null): VersionNamer {
  const { versions } = useAgentVersions(org || null, slug || null);
  return useCallback(
    (hash: string) => {
      const number = hash === "" ? undefined : versions.find((version) => version.id === hash)?.number;
      return number !== undefined ? `Version ${number}` : versionNameOf(versions, hash);
    },
    [versions],
  );
}
