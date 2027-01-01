"use client";

import { versionAuthorName } from "@stigmer/react-core";
import { cn } from "@stigmer/design-tokens";
import { Tag } from "../internal/surface/Tag.js";
import { Tooltip, TooltipContent, TooltipTrigger } from "../internal/tooltip.js";
import type { VersionTimelineEntryProps } from "./types.js";
import { formatDateTime, formatDay } from "../internal/format-date.js";

/** A save under a minute old reads "Just now"; any other, its day. */
const JUST_NOW_MS = 60_000;

/** When a version was saved, as its row says it: "Just now", else the day ("Jul 18"). */
export function versionSavedWhen(timestamp: Date, now: Date = new Date()): string {
  return now.getTime() - timestamp.getTime() < JUST_NOW_MS
    ? "Just now"
    : formatDay(timestamp, { now });
}

/**
 * One version's row in a version list: its number ("Version 8"), or its
 * short code where a history isn't numbered; Current (or the page's word
 * for it, such as "Current again") and its tag; when it was saved and by
 * whom (name, else email, else id); its note; and any lines the page adds,
 * such as what it changed and how it did. Pressing it opens the version.
 *
 * All visual properties flow through `--stgm-*` design tokens.
 * Zero Console dependencies — safe for platform builder embedding.
 *
 * @example
 * ```tsx
 * function VersionList({ versions }: { versions: readonly VersionEntry[] }) {
 *   const [selectedId, setSelectedId] = useState<string>();
 *   return versions.map((version) => (
 *     <VersionTimelineEntry key={version.id} entry={version} isSelected={selectedId === version.id} onSelect={() => setSelectedId(version.id)} />
 *   ));
 * }
 * ```
 */
export function VersionTimelineEntry({
  entry,
  isSelected,
  isCompareSource,
  onSelect,
  trailing,
  lines = [],
  showNote = true,
  currentLabel = "Current",
}: VersionTimelineEntryProps) {
  const who = versionAuthorName(entry);
  const numbered = entry.number !== undefined;
  return (
    <div
      role="listitem"
      aria-current={entry.isCurrent ? "true" : undefined}
      // The row's fill is the list item's, not its button's, so the row
      // meets the hairline above it as the next part of the list.
      className={cn(
        "stg:border-b stg:border-border stg:transition-colors stg:last:border-b-0",
        isCompareSource
          ? "stg:bg-primary-subtle"
          : isSelected
            ? "stg:bg-accent-hover"
            : "stg:hover:bg-accent-hover",
      )}
    >
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={isSelected}
        className={cn(
          "stg:flex stg:w-full stg:min-w-0 stg:flex-col stg:gap-1 stg:px-4 stg:py-3 stg:text-left",
          "stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-inset stg:focus-visible:ring-ring",
        )}
      >
        <span className="stg:flex stg:min-w-0 stg:flex-wrap stg:items-center stg:gap-2">
          {numbered ? (
            // The name and its tags read as one label, as the drawing writes them.
            <span className="stg:min-w-0 stg:text-sm stg:font-semibold stg:text-foreground">
              {`Version ${entry.number}`}
              {isCompareSource && <Tag className="stg:ml-2">A</Tag>}
              {entry.isCurrent && <Tag className="stg:ml-2">{currentLabel}</Tag>}
              {entry.tag && (
                <Tag mono className="stg:ml-2">
                  {entry.tag}
                </Tag>
              )}
            </span>
          ) : (
            <Tooltip>
              <TooltipTrigger
                render={<code className="stg:shrink-0 stg:font-mono stg:text-sm stg:font-semibold stg:text-foreground" />}
              >
                {entry.label}
              </TooltipTrigger>
              <TooltipContent side="top" className="stg:break-all">
                {entry.id}
              </TooltipContent>
            </Tooltip>
          )}
          {!numbered && isCompareSource && <Tag>A</Tag>}
          {!numbered && entry.isCurrent && <Tag>{currentLabel}</Tag>}
          {!numbered && entry.tag && <Tag mono>{entry.tag}</Tag>}
          <span className="stg:grow" aria-hidden="true" />
          {trailing}
          <span className="stg:text-xs stg:text-muted-foreground">
            <Tooltip>
              <TooltipTrigger render={<time dateTime={entry.timestamp.toISOString()} />}>
                {versionSavedWhen(entry.timestamp)}
              </TooltipTrigger>
              <TooltipContent side="top">{formatDateTime(entry.timestamp)}</TooltipContent>
            </Tooltip>
            {who !== undefined && ` · ${who}`}
          </span>
        </span>

        {showNote && entry.sublabel && (
          <span className="stg:text-sm stg:text-foreground">{entry.sublabel}</span>
        )}

        {lines.map((line, index) => (
          <span key={index} className="stg:min-w-0">
            {line}
          </span>
        ))}
      </button>

      {/* Outside the row's button: its commit is a link of its own, and a
          control inside a control is announced as neither. */}
      {entry.gitProvenance && (
        <GitProvenanceRow provenance={entry.gitProvenance} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Git provenance inline display
// ---------------------------------------------------------------------------

function GitProvenanceRow({
  provenance,
}: {
  readonly provenance: NonNullable<VersionTimelineEntryProps["entry"]["gitProvenance"]>;
}) {
  const repoUrl = normalizeGitUrl(provenance.remoteUrl);
  const truncatedCommit = provenance.commit.slice(0, 7);
  const commitUrl = repoUrl
    ? `${repoUrl}/commit/${provenance.commit}`
    : null;

  return (
    <div className="stg:-mt-2 stg:flex stg:items-center stg:gap-1.5 stg:px-4 stg:pb-3 stg:text-2xs stg:text-muted-foreground">
      <GitIcon className="stg:size-3 stg:shrink-0" />
      {provenance.ref && (
        <span className="stg:font-medium">{provenance.ref}</span>
      )}
      {commitUrl ? (
        <a
          href={commitUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="stg:font-mono stg:text-primary stg:underline-offset-2 stg:hover:underline"
        >
          {truncatedCommit}
        </a>
      ) : (
        <code className="stg:font-mono">{truncatedCommit}</code>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

function normalizeGitUrl(url: string): string | null {
  if (!url) return null;
  const cleaned = url.replace(/\.git$/, "");
  if (cleaned.startsWith("https://") || cleaned.startsWith("http://")) {
    return cleaned;
  }
  const sshMatch = cleaned.match(/^(?:git@|ssh:\/\/)([^:/]+)[:/](.+)$/);
  if (sshMatch) {
    return `https://${sshMatch[1]}/${sshMatch[2]}`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Icons
// ---------------------------------------------------------------------------

function GitIcon({ className }: { readonly className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="8" cy="4" r="2" />
      <circle cx="8" cy="12" r="2" />
      <path d="M8 6v4" />
    </svg>
  );
}
