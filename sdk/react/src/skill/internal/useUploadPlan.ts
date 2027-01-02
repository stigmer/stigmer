"use client";

/**
 * What uploading a package will do, worked out before anything is uploaded:
 * a new skill, a new version (numbered as the server will number it), an
 * earlier version made current again, or nothing at all; which of the
 * skill's agents get it; and which of its files change from the current
 * version.
 *
 * The server keeps one row per content: a push whose archive it has kept
 * before points the skill back at that version and adds none (its push's
 * "repoint, never duplicate" rule). So the archive's SHA-256 is matched
 * against the current version, then against the history, read on page by
 * page until it is found or the history ends, before the uploader may say
 * "Version 4".
 *
 * Files are compared by SHA-256, the listed file's against the one the
 * browser computes from the .zip, so only the changed files are read.
 */

import { useEffect, useMemo, useState } from "react";
import type { Skill } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import { useStigmer } from "@stigmer/react-core";
import type { VersionEntry } from "../../version-history/types.js";
import { compareFiles, type ListedFile, type PackageCompareFile } from "../../internal/package-compare/compare-files.js";
import type { SkillUploadPreview } from "../useSkillUpload.js";
import { useSkill } from "../useSkill.js";
import { useSkillVersions } from "../useSkillVersions.js";
import { useSkillUsers } from "../useSkillUsers.js";
import type { SkillUser } from "../skill-users.js";
import { skillSlugOf } from "../skill-name.js";
import { computeArtifactHash } from "./computeArtifactHash.js";

/**
 * The skill's agents: listed; `null` while read; `"unsupported"` on a server
 * without the read; an `Error` when it failed.
 */
export type UploadUsers = readonly SkillUser[] | null | "unsupported" | Error;

/** What the upload will do. */
export type UploadPlan =
  /** The name, the history or the agents are still being read. */
  | { readonly kind: "checking" }
  /** The server couldn't say whether the skill exists. */
  | { readonly kind: "check-failed"; readonly error: Error; readonly retry: () => void }
  /** No skill of the organization has this name. */
  | { readonly kind: "new"; readonly slug: string }
  /** The package is the current version, file for file. */
  | { readonly kind: "same"; readonly skill: Skill; readonly current: VersionEntry | undefined }
  /** The package is an earlier version's: uploading makes it current again. */
  | {
      readonly kind: "earlier";
      readonly skill: Skill;
      readonly version: VersionEntry;
      readonly current: VersionEntry | undefined;
      readonly versions: readonly VersionEntry[];
      readonly users: UploadUsers;
    }
  /** A new version. */
  | {
      readonly kind: "version";
      readonly skill: Skill;
      /** The number the server will give it; `undefined` while the history has no numbers. */
      readonly number: number | undefined;
      readonly current: VersionEntry | undefined;
      readonly versions: readonly VersionEntry[];
      readonly users: UploadUsers;
      /** Each file against the current version's; `null` while the list is read, `"failed"` when it couldn't be. */
      readonly files: readonly PackageCompareFile[] | null | "failed";
    };

/**
 * @param org     The organization the skill is uploaded to.
 * @param preview  The package as read on the person's computer; nothing is read while `null`.
 * @param artifact The package's bytes, hashed to find the version they are.
 */
export function useUploadPlan(org: string, preview: SkillUploadPreview | null, artifact: Uint8Array | null): UploadPlan {
  const slug = preview === null ? null : skillSlugOf(preview.name);
  const found = useSkill(preview === null ? null : org, slug);
  const skill = found.skill;
  const exists = skill !== null && skill !== undefined;
  const history = useSkillVersions(exists ? org : null, exists ? slug : null);
  const skillId = exists ? (skill.metadata?.id ?? "") : "";
  const read = useSkillUsers(skillId, exists ? (skill.metadata?.org ?? "") : "");
  const users: UploadUsers = read.unsupported ? "unsupported" : read.error !== null ? read.error : read.users;

  const [hash, setHash] = useState<{ readonly of: Uint8Array; readonly value: string } | null>(null);
  useEffect(() => {
    if (artifact === null) return;
    let live = true;
    void computeArtifactHash(artifact).then((value) => {
      if (live) setHash({ of: artifact, value });
    });
    return () => {
      live = false;
    };
  }, [artifact]);
  const archiveHash = hash !== null && hash.of === artifact ? hash.value : null;

  const currentHash = exists ? (skill.status?.versionHash ?? "") : "";
  const versions = history.versions;
  const earlier = archiveHash === null ? undefined : versions.find((entry) => entry.id === archiveHash);
  // Read the history on until the archive's version is found or the history ends.
  const { hasMore, loadMore, isLoadingMore, loadMoreError } = history;
  // The current version's row, too, may be past the first page (a version made current again).
  const currentKnown = !hasMore || versions.some((entry) => entry.isCurrent);
  const readingOn = exists && archiveHash !== null && ((archiveHash !== currentHash && earlier === undefined) || !currentKnown) && hasMore;
  useEffect(() => {
    if (readingOn && !isLoadingMore && loadMoreError === null) loadMore();
  }, [readingOn, isLoadingMore, loadMoreError, loadMore]);

  const changed = useChangedFiles(
    exists && archiveHash !== null && archiveHash !== currentHash && earlier === undefined && currentHash !== "" ? skillId : "",
    currentHash,
    archiveHash ?? "",
    preview,
  );
  // A skill holding no current archive has no files to set beside the package's.
  const files = currentHash === "" ? "failed" : changed;

  return useMemo((): UploadPlan => {
    if (preview === null || found.isLoading || archiveHash === null) return { kind: "checking" };
    if (found.error !== null) return { kind: "check-failed", error: found.error, retry: found.refetch };
    if (!exists) return { kind: "new", slug: slug ?? "" };
    if (history.error !== null) return { kind: "check-failed", error: history.error, retry: history.refetch };
    if (history.isLoading) return { kind: "checking" };
    if (!currentKnown) return loadMoreError !== null ? { kind: "check-failed", error: loadMoreError, retry: loadMore } : { kind: "checking" };
    const current = versions.find((entry) => entry.isCurrent) ?? versions[0];
    if (archiveHash === currentHash) return { kind: "same", skill, current };
    if (earlier !== undefined) {
      return { kind: "earlier", skill, version: earlier, current, versions, users };
    }
    if (loadMoreError !== null) return { kind: "check-failed", error: loadMoreError, retry: loadMore };
    if (hasMore) return { kind: "checking" };
    const newest = versions[0]?.number;
    return {
      kind: "version",
      skill,
      number: newest === undefined ? undefined : newest + 1,
      current,
      versions,
      users,
      files,
    };
  }, [preview, found, archiveHash, exists, slug, skill, history, versions, currentHash, earlier, users, loadMoreError, loadMore, hasMore, files, currentKnown]);
}

/** The package's files against the skill's version `versionHash`, by SHA-256; `null` while read, `"failed"` when the list couldn't be. */
function useChangedFiles(
  skillId: string,
  versionHash: string,
  archiveHash: string,
  preview: SkillUploadPreview | null,
): readonly PackageCompareFile[] | null | "failed" {
  const stigmer = useStigmer();
  const [result, setResult] = useState<{ readonly key: string; readonly files: readonly PackageCompareFile[] | "failed" } | null>(null);
  // Keyed by the package's own hash: another .zip of the same name and size is another package.
  const key = `${skillId}\n${versionHash}\n${archiveHash}`;
  useEffect(() => {
    if (skillId === "" || preview === null) return;
    let live = true;
    const listed = stigmer.skill.listFiles({ skillId, versionHash }).then((answer) =>
      answer.files.map(
        (file): ListedFile => ({ path: file.path, sizeBytes: Number(file.sizeBytes), executable: file.executable, sha256: file.sha256 }),
      ),
    );
    const zipped = Promise.all(
      [...preview.contents].map(
        async ([path, bytes]): Promise<ListedFile> => ({
          path,
          sizeBytes: bytes.length,
          executable: false,
          sha256: await computeArtifactHash(bytes),
        }),
      ),
    );
    Promise.all([listed, zipped]).then(
      ([before, after]) => {
        if (live) setResult({ key, files: compareFiles(before, after) });
      },
      () => {
        if (live) setResult({ key, files: "failed" });
      },
    );
    return () => {
      live = false;
    };
  }, [stigmer, skillId, versionHash, preview, key]);
  return result !== null && result.key === key ? result.files : null;
}
