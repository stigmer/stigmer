"use client";

import { useCallback, useMemo } from "react";
import { Search } from "lucide-react";
import { Button } from "../button/Button.js";
import { PackageViewer, packageFacts, type PackageFile } from "../internal/package-viewer/index.js";
import { useSkillArtifact } from "./useSkillArtifact.js";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** Props for {@link SkillFileBrowser}. */
export interface SkillFileBrowserProps {
  /** Artifact storage key from `skill.status.artifactStorageKey`. */
  readonly artifactStorageKey: string | null;
  /** Additional CSS classes for the root container. */
  readonly className?: string;
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

/**
 * A skill package's files, read from its archive: the package viewer
 * {@link SkillPackageViewer} draws, with SKILL.md open first, each file drawn
 * by its kind, go to file, find and search all files.
 *
 * Kept for hosts that hold only a storage key. It downloads and unpacks the
 * whole archive; {@link SkillPackageViewer}, given the skill's id, reads one
 * file at a time through the authorized per-file read, says what each folder
 * is for and marks a script, and is what the skill's page draws.
 *
 * Zero Console dependencies — safe for platform builder embedding.
 * All visual properties flow through `--stgm-*` design tokens.
 *
 * @example
 * ```tsx
 * function SkillFiles() {
 *   const { skill } = useSkill("acme", "code-review");
 *   return <SkillFileBrowser artifactStorageKey={skill?.status?.artifactStorageKey ?? null} />;
 * }
 * ```
 */
export function SkillFileBrowser({ artifactStorageKey, className }: SkillFileBrowserProps) {
  const { files, isLoading, error, getFileContent, refetch } = useSkillArtifact(artifactStorageKey);

  const packageFiles = useMemo<readonly PackageFile[] | null>(
    () => (files ? files.filter((file) => !file.isDirectory).map((file) => ({ path: file.path, sizeBytes: file.size })) : null),
    [files],
  );
  const read = useCallback(async (path: string) => getFileContent(path) ?? "", [getFileContent]);
  const searchAll = useCallback(async () => {
    const all = new Map<string, string>();
    for (const file of packageFiles ?? []) all.set(file.path, getFileContent(file.path) ?? "");
    return all;
  }, [packageFiles, getFileContent]);

  if (!artifactStorageKey) return null;
  if (!isLoading && !error && (!packageFiles || packageFiles.length === 0)) return null;

  return (
    <PackageViewer
      label="The skill package's files"
      bar={({ openSearch }) => (
        <>
          <span className="stg:text-xs stg:text-muted-foreground">{packageFiles !== null ? packageFacts(packageFiles) : ""}</span>
          <span className="stg:flex-1" />
          {openSearch !== undefined && (
            <Button size="xs" variant="ghost" icon={<Search className="stg:size-3.5" />} onClick={openSearch}>
              Search all files
            </Button>
          )}
        </>
      )}
      files={packageFiles}
      isLoading={isLoading}
      error={error}
      retry={refetch}
      failedTitle="Couldn't load the skill package."
      read={read}
      first="SKILL.md"
      searchAll={searchAll}
      className={className}
    />
  );
}
