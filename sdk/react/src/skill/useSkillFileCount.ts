"use client";

/**
 * How many files a skill version holds and in how many folders, for the
 * page's facts ("4 in 2 folders"), read through the authorized per-file
 * listing (`skill.listFiles`), which asks the same access question `get`
 * does and answers paths without bodies.
 *
 * Pinned by `__tests__/SkillDetailView.anatomy.test.tsx`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { useStigmer } from "@stigmer/react-core";
import { useFetch } from "@stigmer/react-core/internal";

/** Return value of {@link useSkillFileCount}. */
export interface SkillFileCount {
  /** Its files and top-level folders; `null` while read, or when the read failed. */
  readonly count: { readonly files: number; readonly folders: number } | null;
  readonly isLoading: boolean;
}

/** The files and distinct top-level folders among `paths`. */
export function countFiles(paths: readonly string[]): { files: number; folders: number } {
  const folders = new Set(paths.filter((path) => path.includes("/")).map((path) => path.slice(0, path.indexOf("/"))));
  return { files: paths.length, folders: folders.size };
}

/**
 * @param skillId     The skill's id; nothing is read while it is empty.
 * @param versionHash The version's hash; empty reads the current one.
 */
export function useSkillFileCount(skillId: string, versionHash: string): SkillFileCount {
  const stigmer = useStigmer();
  const read = useFetch(
    skillId !== "" ? async () => countFiles((await stigmer.skill.listFiles({ skillId, versionHash })).files.map((file) => file.path)) : null,
    [skillId, versionHash, stigmer],
    null as { files: number; folders: number } | null,
  );
  return { count: read.error !== null ? null : read.data, isLoading: read.isLoading };
}
