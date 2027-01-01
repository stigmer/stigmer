"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStigmer } from "@stigmer/react-core";
import { toError } from "@stigmer/react-core/internal";
import { downloadBinaryFile } from "../internal/download.js";
import { fetchAndUnpackArtifact, fetchArtifactBytes } from "./internal/fetchAndUnpackArtifact.js";

/** One file of a skill version, as its file list names it. */
export interface SkillPackageFile {
  /** Path inside the skill, forward slashes, no leading slash (`SKILL.md`, `scripts/run.sh`). */
  readonly path: string;
  /** Size in bytes. */
  readonly sizeBytes: number;
  /** Whether a command may run it directly. */
  readonly executable: boolean;
}

/** Return value of {@link useSkillPackage}. */
export interface UseSkillPackageReturn {
  /** The version's files in path order; `null` until listed. */
  readonly files: readonly SkillPackageFile[] | null;
  /** Whether the file list is being read. */
  readonly isLoading: boolean;
  /** Why the file list couldn't be read; `null` while it loads or once listed. */
  readonly error: Error | null;
  /** Reads the file list again, as after a failure. */
  readonly refetch: () => void;
  /** Reads one file's text through the authorized per-file read. */
  readonly read: (path: string) => Promise<string>;
  /**
   * Every file's text at once, for search all files: the version's archive,
   * read once and kept. `null` when the skill names no archive.
   */
  readonly readAll: (() => Promise<ReadonlyMap<string, string>>) | null;
  /** Downloads the version's archive as `<name>.zip`; `null` when the skill names no archive. */
  readonly downloadZip: ((name: string) => Promise<void>) | null;
}

const DECODER = new TextDecoder();

/**
 * One skill version's package, read the way the page needs it: the file list
 * and one file at a time through `skill.listFiles` and `skill.readFile`, which
 * ask whether the reader may view the skill. Only the acts that need every
 * file (search all files, Download .zip) read the whole archive, once.
 *
 * @param skillId      The skill's id; `""` reads nothing.
 * @param versionHash  The version's hash; `""` reads the current version.
 * @param artifactStorageKey The version's archive, for the whole-package acts.
 */
export function useSkillPackage(skillId: string, versionHash: string, artifactStorageKey: string | null): UseSkillPackageReturn {
  const stigmer = useStigmer();
  const [files, setFiles] = useState<readonly SkillPackageFile[] | null>(null);
  const [isLoading, setIsLoading] = useState(skillId !== "");
  const [error, setError] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (skillId === "") {
      setFiles(null);
      setIsLoading(false);
      return;
    }
    let live = true;
    setIsLoading(true);
    setError(null);
    stigmer.skill
      .listFiles({ skillId, versionHash })
      .then(
        (list) => {
          if (!live) return;
          setFiles(list.files.map((file) => ({ path: file.path, sizeBytes: Number(file.sizeBytes), executable: file.executable })));
        },
        (reason: unknown) => {
          if (!live) return;
          setFiles(null);
          setError(toError(reason));
        },
      )
      .finally(() => {
        if (live) setIsLoading(false);
      });
    return () => {
      live = false;
    };
  }, [stigmer, skillId, versionHash, attempt]);

  const read = useCallback(
    async (path: string) => DECODER.decode((await stigmer.skill.readFile({ skillId, versionHash, path })).content),
    [stigmer, skillId, versionHash],
  );

  // The archive is read once per version and kept for both acts; neither
  // act exists without an archive.
  const archive = useRef<{ key: string; all: Promise<ReadonlyMap<string, string>> } | null>(null);
  const key = artifactStorageKey === null || artifactStorageKey === "" ? null : artifactStorageKey;
  const acts = useMemo(() => {
    if (key === null) return { readAll: null, downloadZip: null };
    const readAll = () => {
      if (archive.current?.key !== key) {
        const all = fetchAndUnpackArtifact(stigmer, key).then((unpacked) => unpacked.contentMap);
        // A failed read is not kept: the next search reads again.
        all.catch(() => {
          if (archive.current?.all === all) archive.current = null;
        });
        archive.current = { key, all };
      }
      return archive.current.all;
    };
    const downloadZip = async (name: string) => {
      downloadBinaryFile(await fetchArtifactBytes(stigmer, key), `${name}.zip`, "application/zip");
    };
    return { readAll, downloadZip };
  }, [stigmer, key]);

  return {
    files,
    isLoading,
    error,
    refetch: () => setAttempt((n) => n + 1),
    read,
    readAll: acts.readAll,
    downloadZip: acts.downloadZip,
  };
}
