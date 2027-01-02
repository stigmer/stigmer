"use client";

import { useMemo, type ReactNode } from "react";
import { ArrowRight, Cpu, Download } from "lucide-react";
import { useStigmer } from "@stigmer/react-core";
import { Select } from "../internal/form/controls.js";
import { Button } from "../button/Button.js";
import { downloadBinaryFile } from "../internal/download.js";
import { PackageCompare, type CompareSummary } from "../internal/package-compare/PackageCompare.js";
import type { FileChange } from "../internal/package-compare/compare-files.js";
import { fetchArtifactBytes } from "./internal/fetchAndUnpackArtifact.js";
import { useSkillCompare } from "./useSkillCompare.js";
import { computerWords, isScript, MANIFEST, NOTE_ICON, SKILL_FOLDERS } from "./SkillPackageViewer.js";
import type { SkillUser } from "./skill-users.js";

/** A version the comparison can pick. */
export interface SkillCompareVersion {
  /** The version's hash. */
  readonly hash: string;
  /** Its name: "Version 3". */
  readonly label: string;
  /** What changed in it, as its uploader said. */
  readonly message?: string;
  /** Its archive, for downloading it whole when the comparison is too large. */
  readonly artifactStorageKey?: string;
}

/** The two versions compared, by hash. */
export interface SkillComparePair {
  readonly from: string;
  readonly to: string;
}

/** Props for {@link SkillCompareView}. */
export interface SkillCompareViewProps {
  /** The skill's id. */
  readonly skillId: string;
  /** The skill's name: `chart-of-accounts`. */
  readonly name: string;
  /** The versions the pickers offer, newest first. */
  readonly versions: readonly SkillCompareVersion[];
  /** The two versions compared. */
  readonly pair: SkillComparePair;
  /** Called with the pair a picker chose; the pickers are fixed without it. */
  readonly onPairChange?: (pair: SkillComparePair) => void;
  /** The agents that use the skill, so a script's note says which have a computer. */
  readonly users?: readonly SkillUser[] | null;
  /** The open file, when the host keeps it in its address. */
  readonly openFile?: string;
  /** Called as the open file changes, for the host's address. */
  readonly onOpenFileChange?: (path: string) => void;
  /** A link to a file's changes, for Copy link; no link act without it. */
  readonly fileHref?: (path: string) => string;
  /** Additional CSS classes for the root. */
  readonly className?: string;
}

function megabytes(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
}

/**
 * Two versions of a skill compared, a file at a time: the files that changed
 * as a tree, each file's changes drawn by its kind (one column or side by
 * side with the changed words marked, a CSV by rows, Markdown rendered), and
 * the counts across them. Reads each version's file list and then only the
 * files whose bytes differ, through `skill.listFiles` and `skill.readFile`,
 * which ask whether the reader may view the skill.
 *
 * @example
 * ```tsx
 * function Changes({ skillId, from, to }: { skillId: string; from: string; to: string }) {
 *   return (
 *     <SkillCompareView
 *       skillId={skillId}
 *       name="chart-of-accounts"
 *       versions={[{ hash: to, label: "Version 3" }, { hash: from, label: "Version 2" }]}
 *       pair={{ from, to }}
 *     />
 *   );
 * }
 * ```
 */
export function SkillCompareView({
  skillId,
  name,
  versions,
  pair,
  onPairChange,
  users,
  openFile,
  onOpenFileChange,
  fileHref,
  className,
}: SkillCompareViewProps) {
  const stigmer = useStigmer();
  const { files, isLoading, error, refetch, read } = useSkillCompare(skillId, pair.from, pair.to);
  const from = versions.find((version) => version.hash === pair.from);
  const to = versions.find((version) => version.hash === pair.to);
  const fromLabel = from?.label ?? "the first version";
  const toLabel = to?.label ?? "the second version";

  const fileNote = useMemo(() => scriptNote(users), [users]);

  const rowNote = skillRowNote;

  const download = (version: SkillCompareVersion | undefined) =>
    version?.artifactStorageKey === undefined || version.artifactStorageKey === ""
      ? null
      : async () => {
          downloadBinaryFile(await fetchArtifactBytes(stigmer, version.artifactStorageKey!), `${name}-${version.label}.zip`, "application/zip");
        };
  const zips = [from, to].map((version) => ({ version, act: download(version) })).filter((one) => one.act !== null);

  const picker = (side: keyof SkillComparePair, words: string) => (
    <Select
      size="xs"
      aria-label={words}
      value={pair[side]}
      disabled={onPairChange === undefined}
      onChange={(event) => onPairChange?.({ ...pair, [side]: event.target.value })}
      className="stg:w-auto"
    >
      {versions.map((version) => (
        <option key={version.hash} value={version.hash}>
          {version.label}
        </option>
      ))}
    </Select>
  );

  const bar = (summary: CompareSummary) => (
    <>
      <span className="stg:inline-flex stg:items-center stg:gap-2">
        {picker("from", "Compare from")}
        <ArrowRight className="stg:size-3.5 stg:text-muted-foreground" aria-hidden="true" />
        {picker("to", "Compare to")}
      </span>
      <span className="stg:text-xs stg:text-muted-foreground">
        {summary.changed} of {summary.total} {summary.total === 1 ? "file" : "files"} changed
        {summary.counts !== null && (
          <>
            {" · "}
            <span className="stg:text-diff-added-fg">+{summary.counts.added}</span>{" "}
            <span className="stg:text-diff-removed-fg">−{summary.counts.removed}</span>
          </>
        )}
      </span>
      {to?.message !== undefined && to.message !== "" && (
        <span className="stg:min-w-0 stg:text-xs stg:text-muted-foreground stg:md:ml-auto stg:md:truncate">{to.message}</span>
      )}
    </>
  );

  return (
    <PackageCompare
      label={`${name}: ${fromLabel} and ${toLabel} compared`}
      bar={bar}
      files={files}
      isLoading={isLoading}
      error={error}
      retry={refetch}
      failedTitle={`Couldn\u2019t compare ${name}\u2019s versions`}
      read={read}
      fromLabel={fromLabel}
      folders={SKILL_FOLDERS}
      first={MANIFEST}
      rowNote={rowNote}
      fileNote={fileNote}
      open={openFile}
      onOpenChange={onOpenFileChange}
      linkTo={fileHref}
      tooLarge={(bytes) => (
        <div className="stg:flex stg:flex-col stg:gap-1 stg:p-6 stg:text-sm">
          <span className="stg:font-medium stg:text-foreground">These two versions are too large to compare here</span>
          <span className="stg:max-w-prose stg:text-muted-foreground">
            Their changed files come to {megabytes(bytes)} together; the console compares up to 10 MB at once in your browser. Download both and compare them on your
            computer, or compare one file at a time from the list.
          </span>
          {zips.length > 0 && (
            <span className="stg:mt-2 stg:flex stg:flex-wrap stg:gap-2">
              {zips.map(({ version, act }) => (
                <Button key={version!.hash} variant="outline" size="xs" icon={<Download className="stg:size-3.5" aria-hidden="true" />} onClick={() => void act!()}>
                  {version!.label} .zip
                </Button>
              ))}
            </span>
          )}
        </div>
      )}
      className={className}
    />
  );
}

/** SKILL.md's note in a comparison's tree: what it is for. */
export function skillRowNote(path: string): { readonly text: string } | undefined {
  return path === MANIFEST ? { text: "what it teaches; read when a task matches" } : undefined;
}

/** The note over a script's diff: it runs only for an agent with a computer, and which of `users` have one. */
export function scriptNote(users: readonly SkillUser[] | null | undefined): (path: string, change: FileChange) => ReactNode {
  return (path, change) => {
    if (!isScript(path) || change === "removed") return null;
    const who = users !== undefined && users !== null ? computerWords(users) : "";
    return (
      <>
        <Cpu className={NOTE_ICON} aria-hidden="true" />
        <span>
          <span className="stg:font-medium stg:text-foreground">Runs only for an agent with a computer.</span> Without one, the agent reads it as text and can&rsquo;t run it.
          {who !== "" && ` ${who}`}
        </span>
      </>
    );
  };
}
