"use client";

import { useCallback, useEffect, useState } from "react";
import { useStigmer } from "@stigmer/react-core";
import { toError } from "@stigmer/react-core/internal";
import { compareFiles, type CompareSide, type PackageCompareFile } from "../internal/package-compare/compare-files.js";

export type { CompareSide };

/** Return value of {@link useSkillCompare}. */
export interface UseSkillCompareReturn {
  /** Every file in either version, in path order, with what became of it; `null` until both lists are read. */
  readonly files: readonly PackageCompareFile[] | null;
  /** Whether the two file lists are being read. */
  readonly isLoading: boolean;
  /** Why a file list couldn't be read; `null` while it loads or once read. */
  readonly error: Error | null;
  /** Reads the two file lists again, as after a failure. */
  readonly refetch: () => void;
  /** Reads one file's text from one version, through the authorized per-file read. */
  readonly read: (side: CompareSide, path: string) => Promise<string>;
}

const DECODER = new TextDecoder();

/**
 * Two versions of a skill compared the way the page needs it: both versions'
 * file lists through `skill.listFiles`, set side by side by each file's
 * SHA-256, and one file at a time through `skill.readFile`, so a comparison
 * reads only the files that differ and asks, for each, whether the reader may
 * view the skill. No archive is downloaded.
 *
 * @param skillId  The skill's id; `""` reads nothing.
 * @param fromHash The first version's hash.
 * @param toHash   The second version's hash.
 *
 * @example
 * ```tsx
 * function Changed({ skillId, fromHash, toHash }: { skillId: string; fromHash: string; toHash: string }) {
 *   const { files } = useSkillCompare(skillId, fromHash, toHash);
 *   const changed = files?.filter((file) => file.change !== "unchanged").length ?? 0;
 *   return <p>{changed} files changed</p>;
 * }
 * ```
 */
export function useSkillCompare(skillId: string, fromHash: string, toHash: string): UseSkillCompareReturn {
  const stigmer = useStigmer();
  // The list with the versions it answers for: a list of other versions is
  // never handed out, so nothing reads the last versions' files against these.
  const [listed, setListed] = useState<{ readonly key: string; readonly files: readonly PackageCompareFile[] } | null>(null);
  const key = `${skillId}\n${fromHash}\n${toHash}`;
  const files = listed !== null && listed.key === key ? listed.files : null;
  const [isLoading, setIsLoading] = useState(skillId !== "");
  const [error, setError] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (skillId === "") {
      setListed(null);
      setIsLoading(false);
      return;
    }
    let live = true;
    setIsLoading(true);
    setError(null);
    const list = (versionHash: string) =>
      stigmer.skill.listFiles({ skillId, versionHash }).then((answer) =>
        answer.files.map((file) => ({
          path: file.path,
          sizeBytes: Number(file.sizeBytes),
          executable: file.executable,
          sha256: file.sha256,
        })),
      );
    Promise.all([list(fromHash), list(toHash)])
      .then(
        ([before, after]) => {
          if (live) setListed({ key: `${skillId}\n${fromHash}\n${toHash}`, files: compareFiles(before, after) });
        },
        (reason: unknown) => {
          if (!live) return;
          setListed(null);
          setError(toError(reason));
        },
      )
      .finally(() => {
        if (live) setIsLoading(false);
      });
    return () => {
      live = false;
    };
  }, [stigmer, skillId, fromHash, toHash, attempt]);

  const read = useCallback(
    async (side: CompareSide, path: string) =>
      DECODER.decode(
        (await stigmer.skill.readFile({ skillId, versionHash: side === "before" ? fromHash : toHash, path })).content,
      ),
    [stigmer, skillId, fromHash, toHash],
  );

  return { files, isLoading: isLoading || (skillId !== "" && files === null && error === null), error, refetch: () => setAttempt((n) => n + 1), read };
}
