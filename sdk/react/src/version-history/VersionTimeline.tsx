"use client";

import { useCallback, useState, type MouseEvent } from "react";
import { versionAuthorName } from "@stigmer/react-core";
import { cn } from "@stigmer/design-tokens";
import { Button } from "../button/Button.js";
import { EmptyState } from "../empty-state/EmptyState.js";
import type { VersionEntry, VersionTimelineProps } from "./types.js";
import { versionSavedWhen } from "./VersionTimelineEntry.js";
import { LoadingRegion } from "../internal/LoadingRegion.js";
import { cardClasses } from "../internal/surface/Card.js";
import { Checkbox } from "../internal/form/controls.js";
import { Tag } from "../internal/surface/Tag.js";
import { Tooltip, TooltipContent, TooltipTrigger } from "../internal/tooltip.js";
import { formatDateTime } from "../internal/format-date.js";

/**
 * Accessible table of a resource's versions, newest first: one short row
 * per version, in columns.
 *
 * Its columns: a tick box to compare (when `onCompare` is given); Version,
 * with Current (or the page's word for it) and its tag; What changed (its
 * note, then the lines a page adds, `entryLines`; a long one wraps, never
 * cut); the page's own columns (`columns`, such as a skill's "Agents on
 * it"); From, the branch and commit it was pushed from, when any version
 * carries one; and when it was saved and by whom (`whenHeader`). The page's
 * columns and From give way when the list is narrower than 40rem.
 *
 * Pressing a row opens that version (`onEntrySelect`). With `onCompare`,
 * a person ticks two versions and presses Compare, which hands both ids
 * over, in the order they were ticked.
 *
 * Designed as a generic SDK primitive usable for any versioned resource
 * (skills, plugins, agents). All visual properties flow through `--stgm-*`
 * design tokens. Zero Console dependencies — safe for platform builder
 * embedding.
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
  currentLabel = "Current",
  footer,
  columns = [],
  whenHeader = "Saved",
  intro,
}: VersionTimelineProps) {
  const [ticked, setTicked] = useState<readonly string[]>([]);

  const tick = useCallback((id: string, on: boolean) => {
    setTicked((was) => (on ? [...was.filter((one) => one !== id), id].slice(-2) : was.filter((one) => one !== id)));
  }, []);

  // Compare is pressable only with two ticked.
  const compare = useCallback(() => {
    onCompare?.(ticked[0]!, ticked[1]!);
    setTicked([]);
  }, [onCompare, ticked]);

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

  const comparing = onCompare !== undefined;
  const fromShown = entries.some((entry) => entry.gitProvenance !== undefined);
  const changedShown = showNotes || entryLines !== undefined;
  const tickedNames = ticked.flatMap((id) => entries.filter((entry) => entry.id === id).map(versionName));

  return (
    <div className={cn("stg:@container/versions stg:flex stg:flex-col stg:gap-3 stg:pt-2", className)}>
      {(comparing || intro !== undefined) && (
        <div className="stg:flex stg:flex-wrap stg:items-center stg:justify-between stg:gap-2">
          <p className="stg:m-0 stg:min-w-0 stg:text-xs stg:text-muted-foreground" role={comparing ? "status" : undefined} aria-live={comparing ? "polite" : undefined}>
            {ticked.length === 0
              ? intro
              : ticked.length === 1
                ? `${tickedNames[0]} ticked. Tick one more to compare.`
                : `${tickedNames[0]} and ${tickedNames[1]} ticked.`}
          </p>
          {comparing && (
            <Button variant="outline" size="xs" disabled={ticked.length !== 2} onClick={compare}>
              Compare
            </Button>
          )}
        </div>
      )}

      <div className={cardClasses({ flush: true })}>
        <table className="stg:w-full stg:border-separate stg:border-spacing-0 stg:text-left">
          <caption className="stg:sr-only">Version history</caption>
          <thead>
            <tr className="stg:text-2xs stg:font-medium stg:text-muted-foreground">
              {comparing && (
                <th scope="col" className="stg:w-9 stg:border-b stg:border-border stg:py-2 stg:pl-3.5">
                  <span className="stg:sr-only">Compare</span>
                </th>
              )}
              <th scope="col" className={cn(HEAD_CELL, !comparing && EDGE_LEFT)}>Version</th>
              {changedShown && <th scope="col" className={HEAD_CELL}>What changed</th>}
              {columns.map((column) => (
                <th key={column.header} scope="col" className={cn(HEAD_CELL, GIVES_WAY)}>
                  {column.header}
                </th>
              ))}
              {fromShown && <th scope="col" className={cn(HEAD_CELL, GIVES_WAY)}>From</th>}
              <th scope="col" className={cn(HEAD_CELL, EDGE_RIGHT)}>{whenHeader}</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => {
              const isSelected = entry.id === selectedId;
              const isTicked = ticked.includes(entry.id);
              const name = versionName(entry);
              const lines = entryLines?.(entry) ?? [];
              const who = versionAuthorName(entry);
              const open = (event: MouseEvent) => {
                // A tick box or a link in the row is its own act.
                if ((event.target as HTMLElement).closest("input, a, button") !== null) return;
                onEntrySelect?.(entry.id);
              };
              return (
                <tr
                  key={entry.id}
                  aria-current={entry.isCurrent ? "true" : undefined}
                  onClick={open}
                  className={cn(
                    "stg:group stg:cursor-pointer stg:transition-colors",
                    isTicked ? "stg:bg-primary-subtle" : isSelected ? "stg:bg-accent-hover" : "stg:hover:bg-accent-hover",
                  )}
                >
                  {comparing && (
                    <td className={cn(BODY_CELL, EDGE_LEFT, "stg:pr-0 stg:@max-[40rem]/versions:pr-0")}>
                      <Checkbox
                        checked={isTicked}
                        onChange={(event) => tick(entry.id, event.target.checked)}
                        aria-label={`Tick ${name} to compare`}
                        className="stg:mt-0.5"
                      />
                    </td>
                  )}
                  <th scope="row" className={cn(BODY_CELL, "stg:whitespace-nowrap stg:font-medium", NARROW_WRAPS, !comparing && EDGE_LEFT)}>
                    {/* The name and its marks read as one label, on one line; in a narrow list the marks go under the name. */}
                    <span className={cn("stg:flex stg:items-center stg:gap-1.5", NARROW_FLEX_WRAPS)}>
                      <button
                        type="button"
                        onClick={() => onEntrySelect?.(entry.id)}
                        aria-pressed={onEntrySelect !== undefined ? isSelected : undefined}
                        className={cn(
                          "stg:whitespace-nowrap stg:rounded-sm stg:text-left stg:text-sm stg:font-medium stg:text-foreground",
                          "stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring",
                          entry.number === undefined && "stg:font-mono",
                        )}
                      >
                        {entry.number === undefined ? (
                          <Tooltip>
                            <TooltipTrigger render={<span />}>{name}</TooltipTrigger>
                            <TooltipContent side="top" className="stg:break-all">
                              {entry.id}
                            </TooltipContent>
                          </Tooltip>
                        ) : (
                          name
                        )}
                      </button>
                      {entry.isCurrent && <Tag>{currentLabel}</Tag>}
                      {entry.tag && <Tag mono>{entry.tag}</Tag>}
                    </span>
                  </th>
                  {changedShown && (
                    <td className={cn(BODY_CELL, "stg:text-sm stg:text-foreground")}>
                      <span className="stg:flex stg:flex-col stg:gap-0.5">
                        {showNotes &&
                          (entry.sublabel !== undefined ? (
                            <span>{entry.sublabel}</span>
                          ) : lines.length === 0 ? (
                            <span className="stg:text-muted-foreground">Nothing said</span>
                          ) : null)}
                        {lines.map((line, index) => (
                          <span key={index} className="stg:min-w-0">
                            {line}
                          </span>
                        ))}
                      </span>
                    </td>
                  )}
                  {columns.map((column) => (
                    <td key={column.header} className={cn(BODY_CELL, GIVES_WAY, "stg:text-xs stg:text-muted-foreground")}>
                      {column.cell(entry)}
                    </td>
                  ))}
                  {fromShown && (
                    <td className={cn(BODY_CELL, GIVES_WAY, "stg:text-xs stg:text-muted-foreground")}>
                      <FromCell entry={entry} />
                    </td>
                  )}
                  <td className={cn(BODY_CELL, "stg:whitespace-nowrap stg:text-xs stg:text-muted-foreground", EDGE_RIGHT)}>
                    <Tooltip>
                      <TooltipTrigger render={<time dateTime={entry.timestamp.toISOString()} />}>
                        {versionSavedWhen(entry.timestamp)}
                        {/* In a narrow list who goes under when, so every column stays in the box. */}
                        {who !== undefined && (
                          <>
                            <span className={NARROW_HIDDEN}> · </span>
                            <span className={NARROW_BLOCK}>{shortWho(who)}</span>
                          </>
                        )}
                      </TooltipTrigger>
                      <TooltipContent side="top">
                        {formatDateTime(entry.timestamp)}
                        {who !== undefined && ` by ${who}`}
                      </TooltipContent>
                    </Tooltip>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {footer}
      </div>
    </div>
  );
}

/** A heading cell: small, quiet, on the table's top rule. */
const HEAD_CELL = "stg:whitespace-nowrap stg:border-b stg:border-border stg:px-3 stg:py-2 stg:font-medium stg:@max-[40rem]/versions:px-2";
/** A row's cell: the row's rule under it, the last row's none; tighter in a narrow list. */
const BODY_CELL = "stg:border-b stg:border-border stg:px-3 stg:py-3 stg:align-top stg:group-last:border-b-0 stg:@max-[40rem]/versions:px-2";
/** A page's column, and From: gone below 40rem, where the row keeps its name, what changed and when. */
const GIVES_WAY = "stg:@max-[40rem]/versions:hidden";
/** Below 40rem: a cell's words may wrap, a separator goes, a second part takes its own line. */
const NARROW_WRAPS = "stg:@max-[40rem]/versions:whitespace-normal";
const NARROW_HIDDEN = "stg:@max-[40rem]/versions:hidden";
const NARROW_BLOCK = "stg:@max-[40rem]/versions:block";
/** The box's first and last cells keep 14px from its sides at every width. */
const EDGE_LEFT = "stg:pl-3.5 stg:@max-[40rem]/versions:pl-3.5";
const EDGE_RIGHT = "stg:pr-3.5 stg:@max-[40rem]/versions:pr-3.5";
const NARROW_FLEX_WRAPS = "stg:@max-[40rem]/versions:flex-wrap";

/** A version's name: "Version 3", else its short code. */
function versionName(entry: VersionEntry): string {
  return entry.number !== undefined ? `Version ${entry.number}` : entry.label;
}

/** Who saved it, as a row says it: a person's first name, the part of an email before the @. */
export function shortWho(who: string): string {
  const at = who.indexOf("@");
  if (at > 0) return who.slice(0, at);
  return who.split(/\s+/)[0] ?? who;
}

// ---------------------------------------------------------------------------
// From: the branch and commit a version was pushed from
// ---------------------------------------------------------------------------

function FromCell({ entry }: { readonly entry: VersionEntry }) {
  const provenance = entry.gitProvenance;
  if (provenance === undefined) return <>Upload</>;
  const repoUrl = normalizeGitUrl(provenance.remoteUrl);
  const commit = provenance.commit.slice(0, 7);
  const words = `${provenance.ref ? `${provenance.ref} · ` : ""}${commit}`;
  return repoUrl !== null ? (
    <a
      href={`${repoUrl}/commit/${provenance.commit}`}
      target="_blank"
      rel="noopener noreferrer"
      className="stg:whitespace-nowrap stg:font-mono stg:text-muted-foreground stg:underline-offset-2 stg:hover:text-foreground stg:hover:underline"
    >
      {words}
    </a>
  ) : (
    <code className="stg:whitespace-nowrap stg:font-mono">{words}</code>
  );
}

/** A remote's web address: https as given, an ssh remote turned into https; none for anything else. */
export function normalizeGitUrl(url: string): string | null {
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
// Non-happy states
// ---------------------------------------------------------------------------

function TimelineSkeleton({ className }: { readonly className?: string }) {
  return (
    <LoadingRegion className={cn("stg:pt-2", className)} label="Loading version history">
      <div className={cardClasses({ flush: true })}>
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="stg:flex stg:items-center stg:gap-6 stg:border-b stg:border-border stg:px-3.5 stg:py-3.5 stg:last:border-b-0"
          >
            <div className="stg:h-3.5 stg:w-[14%] stg:animate-pulse stg:rounded stg:bg-muted" />
            <div className="stg:h-3.5 stg:w-[40%] stg:animate-pulse stg:rounded stg:bg-muted" />
            <div className="stg:h-3.5 stg:w-[16%] stg:animate-pulse stg:rounded stg:bg-muted" />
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
