"use client";

/**
 * Behaviour hook that saves one version of an agent's evals as the zip it
 * was pushed as: the current version, or an older one by tag or digest.
 * The bytes come through the SDK's download (the link, else the inline
 * read; `download-archive.ts`), checked against the version's digest, and
 * are saved as a file. The hook reads nothing more to name the file: a
 * screen that knows the agent's slug passes the name it wants.
 * Pinned by `__tests__/hooks.test.tsx`.
 */

import { useCallback, useState } from "react";
import type { DownloadedEvalArchive } from "@stigmer/client";
import { useStigmer } from "@stigmer/react-core";
import { toError } from "@stigmer/react-core/internal";
import { downloadBinaryFile } from "../internal/download.js";
import { readAgentEvalsArchive } from "./download-archive.js";

/** What to download. */
export interface DownloadAgentEvalsInput {
  /** A tag or a digest; omitted or empty, the current version. */
  readonly version?: string;
  /** The saved file's name; omitted, `evals-<the digest's first 12 characters>.zip`. */
  readonly fileName?: string;
}

/** Return value of {@link useDownloadAgentEvals}. */
export interface UseDownloadAgentEvalsReturn {
  /** Read the version and save it; resolves with the bytes saved and their digest. */
  readonly download: (input?: DownloadAgentEvalsInput) => Promise<DownloadedEvalArchive>;
  /** `true` while a download is in flight. */
  readonly isDownloading: boolean;
  /** Error from the last failed download, or `null`. */
  readonly error: Error | null;
  /** Reset `error` to `null`. */
  readonly clearError: () => void;
}

/** The file name a downloaded version gets when the caller names none. */
export function evalsFileNameOf(digest: string): string {
  return `evals-${digest.slice(0, 12)}.zip`;
}

/**
 * Behaviour hook that downloads an agent's evals at a version and saves
 * them as a `.zip`, the archive as it was pushed: unzipped, it is the
 * evals/ folder `stigmer push eval --agent` takes.
 *
 * @example
 * ```tsx
 * const { download, isDownloading } = useDownloadAgentEvals(agent.metadata.id);
 * await download({ version: "stable", fileName: `${agent.metadata.slug}-evals.zip` });
 * ```
 */
export function useDownloadAgentEvals(agentId: string): UseDownloadAgentEvalsReturn {
  const stigmer = useStigmer();
  const [isDownloading, setIsDownloading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const clearError = useCallback(() => setError(null), []);

  const download = useCallback(
    async (input: DownloadAgentEvalsInput = {}): Promise<DownloadedEvalArchive> => {
      setIsDownloading(true);
      setError(null);
      try {
        const archive = await readAgentEvalsArchive(stigmer, agentId, input.version ?? "");
        downloadBinaryFile(archive.bytes, input.fileName ?? evalsFileNameOf(archive.digest), "application/zip");
        return archive;
      } catch (err) {
        setError(toError(err));
        throw err;
      } finally {
        setIsDownloading(false);
      }
    },
    [stigmer, agentId],
  );

  return { download, isDownloading, error, clearError };
}
