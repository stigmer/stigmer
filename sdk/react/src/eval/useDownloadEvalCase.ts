"use client";

/**
 * Behaviour hook that saves one case of an agent's evals: its folder as
 * stored, zipped with that folder at the archive's root, the shape a
 * conversation's Make a test case download has, so it unzips into an
 * evals/ folder beside the others. The evals' shared files (`mocks/` at
 * their root, any root file) are not in it; a case that relies on a shared
 * stand-in answers with it only inside its evals.
 *
 * The version's archive comes through the SDK's download
 * (`download-archive.ts`), checked against its digest, is read with the
 * format's own reader to find the case, and the case's files are archived
 * as every client archives (`archivePlugin`: their order, one fixed mtime).
 * Pinned by `__tests__/hooks.test.tsx`.
 */

import { useCallback, useState } from "react";
import { unzipSync } from "fflate";
import { inMemoryPluginFiles, readEvalFolder } from "@stigmer/plugin-package";
import { archivePlugin } from "@stigmer/plugin-package/client";
import { useStigmer } from "@stigmer/react-core";
import { toError } from "@stigmer/react-core/internal";
import { downloadBinaryFile } from "../internal/download.js";
import { readAgentEvalsArchive } from "./download-archive.js";

/** One case saved: its zip and the version it came from. */
export interface DownloadedEvalCase {
  /** The case's folder, zipped with the folder at its root. */
  readonly bytes: Uint8Array;
  /** The digest of the version the case was read from. */
  readonly digest: string;
}

/** Return value of {@link useDownloadEvalCase}. */
export interface UseDownloadEvalCaseReturn {
  /** Read the case at `version` (omitted or empty, the current version) and save it as `<case>.zip`. */
  readonly download: (caseName: string, version?: string) => Promise<DownloadedEvalCase>;
  /** `true` while a download is in flight. */
  readonly isDownloading: boolean;
  /** Error from the last failed download (a case the version does not hold among them), or `null`. */
  readonly error: Error | null;
  /** Reset `error` to `null`. */
  readonly clearError: () => void;
}

/**
 * The case `caseName` of an evals archive, zipped with its folder at the
 * root; throws when the archive holds no such case.
 */
export function caseArchiveOf(archive: Uint8Array, caseName: string): Uint8Array {
  const entries = new Map(Object.entries(unzipSync(archive)).filter(([path]) => !path.endsWith("/")));
  const files = inMemoryPluginFiles(entries);
  const found = readEvalFolder(files).cases.find((evalCase) => evalCase.name === caseName);
  if (found === undefined) throw new Error(`the agent's evals hold no case named '${caseName}'`);
  const prefix = `${found.dir}/`;
  const caseFiles = new Map(
    files.entries
      .filter((entry) => entry.path.startsWith(prefix))
      .map((entry) => [`${caseName}/${entry.path.slice(prefix.length)}`, entries.get(entry.path) ?? new Uint8Array(0)]),
  );
  return archivePlugin(inMemoryPluginFiles(caseFiles));
}

/**
 * Behaviour hook that downloads one case of an agent's evals, at their
 * current version or an older one, and saves it as `<case>.zip`.
 *
 * @example
 * ```tsx
 * const { download } = useDownloadEvalCase(agent.metadata.id);
 * await download("refund-within-policy");
 * ```
 */
export function useDownloadEvalCase(agentId: string): UseDownloadEvalCaseReturn {
  const stigmer = useStigmer();
  const [isDownloading, setIsDownloading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const clearError = useCallback(() => setError(null), []);

  const download = useCallback(
    async (caseName: string, version = ""): Promise<DownloadedEvalCase> => {
      setIsDownloading(true);
      setError(null);
      try {
        const archive = await readAgentEvalsArchive(stigmer, agentId, version);
        const bytes = caseArchiveOf(archive.bytes, caseName);
        downloadBinaryFile(bytes, `${caseName}.zip`, "application/zip");
        return { bytes, digest: archive.digest };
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
