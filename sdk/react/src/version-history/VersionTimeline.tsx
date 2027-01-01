"use client";

import { useCallback, useState } from "react";
import { cn } from "@stigmer/design-tokens";
import { Button } from "../button/Button.js";
import { EmptyState } from "../empty-state/EmptyState.js";
import type { VersionTimelineProps } from "./types.js";
import { VersionTimelineEntry } from "./VersionTimelineEntry.js";
import { LoadingRegion } from "../internal/LoadingRegion.js";
import { cardClasses } from "../internal/surface/Card.js";

/**
 * Accessible list of a resource's versions, newest first.
 *
 * Renders one row per version in a card (`VersionTimelineEntry`): its
 * number or short code, Current and its tag, when and by whom it was saved,
 * its note, and the lines a page adds (`entryLines`), with selection state,
 * a footer for Load more, and optional compare mode. Designed
 * as a generic SDK primitive usable for any versioned resource (skills,
 * plugins, agents).
 *
 * Supports two interaction modes:
 * - **Select mode** (default): single-click selects an entry, fires `onEntrySelect`
 * - **Compare mode** (when `onCompare` is provided): selecting two entries fires
 *   `onCompare(fromId, toId)` — designed for a diff viewer integration
 *
 * All visual properties flow through `--stgm-*` design tokens.
 * Zero Console dependencies — safe for platform builder embedding.
 *
 * @example
 * ```tsx
 * function SkillHistory({ slug }: { slug: string }) {
 *   const { versions } = useSkillVersions("acme", slug);
 *   const [selectedId, setSelectedId] = useState<string>();
 *   return <VersionTimeline entries={versions} selectedId={selectedId} onEntrySelect={setSelectedId} />;
 * }
 * ```
 */
export function VersionTimeline({
  entries,
  onEntrySelect,
  onCompare,
  selectedId,
  isLoading,
  emptyMessage = "No version history available",
  className,
  entryLines,
  showNotes = true,
  currentLabel,
  footer,
}: VersionTimelineProps) {
  const [compareSelection, setCompareSelection] = useState<string | null>(null);

  const handleSelect = useCallback(
    (id: string) => {
      if (onCompare) {
        if (compareSelection === null) {
          setCompareSelection(id);
        } else if (compareSelection === id) {
          setCompareSelection(null);
        } else {
          onCompare(compareSelection, id);
          setCompareSelection(null);
        }
      }

      onEntrySelect?.(id);
    },
    [onCompare, onEntrySelect, compareSelection],
  );

  const cancelCompare = useCallback(() => {
    setCompareSelection(null);
  }, []);

  if (isLoading) {
    return <TimelineSkeleton className={className} />;
  }

  if (entries.length === 0) {
    return (
      <EmptyState
        variant="first-use"
        icon={<HistoryIcon />}
        title={emptyMessage}
        description=""
        className={className}
      />
    );
  }

  const compareEntry = compareSelection ? entries.find((e) => e.id === compareSelection) : undefined;
  const compareLabel = compareSelection
    ? compareEntry?.number !== undefined
      ? `Version ${compareEntry.number}`
      : compareEntry?.label ?? compareSelection.slice(0, 12)
    : null;

  return (
    <div className={cn("stg:flex stg:flex-col stg:pt-2", className)}>
      {compareSelection && (
        <CompareInfoBar
          selectedLabel={compareLabel!}
          mono={compareEntry?.number === undefined}
          onCancel={cancelCompare}
        />
      )}

      <div className={cardClasses({ flush: true })}>
        <div role="list" aria-label="Version history">
          {entries.map((entry) => (
            <VersionTimelineEntry
              key={entry.id}
              entry={entry}
              isSelected={entry.id === selectedId}
              isCompareSource={entry.id === compareSelection}
              onSelect={() => handleSelect(entry.id)}
              lines={entryLines?.(entry) ?? []}
              showNote={showNotes}
              {...(currentLabel !== undefined ? { currentLabel } : {})}
            />
          ))}
        </div>
        {footer}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Compare-mode info bar
// ---------------------------------------------------------------------------

function CompareInfoBar({
  selectedLabel,
  mono,
  onCancel,
}: {
  readonly selectedLabel: string;
  /** A short code reads as code; a version's name ("Version 2") as words. */
  readonly mono: boolean;
  readonly onCancel: () => void;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="stg:mb-3 stg:flex stg:items-center stg:gap-2 stg:rounded-md stg:border stg:border-dashed stg:border-primary stg:bg-primary-subtle stg:px-3 stg:py-2 stg:text-xs"
    >
      <CompareIcon className="stg:size-3.5 stg:shrink-0 stg:text-primary" />
      <span className="stg:flex-1 stg:text-foreground">
        Select another version to compare with{" "}
        {mono ? (
          <code className="stg:rounded stg:bg-muted stg:px-1 stg:py-0.5 stg:font-mono stg:text-2xs stg:font-medium">
            {selectedLabel}
          </code>
        ) : (
          <span className="stg:font-medium">{selectedLabel}</span>
        )}
      </span>
      <Button variant="ghost" size="xs" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

function CompareIcon({ className }: { readonly className?: string }) {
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
      <path d="M5 12V4M5 4l-3 3M11 4v8M11 12l3-3" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Non-happy states
// ---------------------------------------------------------------------------

function TimelineSkeleton({ className }: { readonly className?: string }) {
  return (
    <LoadingRegion className={cn("stg:pt-2", className)} label="Loading version history">
      <div className={cardClasses({ flush: true })}>
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="stg:flex stg:flex-col stg:gap-2 stg:border-b stg:border-border stg:px-4 stg:py-3 stg:last:border-b-0"
          >
            <div className="stg:h-4 stg:w-[30%] stg:animate-pulse stg:rounded stg:bg-muted" />
            <div className="stg:h-3 stg:w-[80%] stg:animate-pulse stg:rounded stg:bg-muted" />
            <div className="stg:h-3 stg:w-[50%] stg:animate-pulse stg:rounded stg:bg-muted" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}

// ---------------------------------------------------------------------------
// Icons
// ---------------------------------------------------------------------------

function HistoryIcon({ className }: { readonly className?: string }) {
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
      <path d="M8 4v4l2.5 1.5" />
      <circle cx="8" cy="8" r="6" />
      <path d="M2 8a6 6 0 0 1 6-6" />
    </svg>
  );
}
