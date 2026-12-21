import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { Timestamp } from "@bufbuild/protobuf/wkt";
import type { RecentActivityEntry } from "@stigmer/apis/ai/stigmer/activity/v1/io_pb";
import { useStigmer } from "@stigmer/react-core";
import { type PickerItem, ResourcePicker } from "./ResourcePicker.js";

/** Props for {@link SessionPicker}. */
export interface SessionPickerProps {
  /** Seeds the filter box (e.g. text the user already typed). */
  readonly initialQuery?: string;
  /** Maximum sessions to fetch. Defaults to 50. */
  readonly pageSize?: number;
  /** Called with the chosen entry on selection. */
  readonly onSelect: (entry: RecentActivityEntry) => void;
  /** Called when the user cancels (Esc / Ctrl+C). */
  readonly onCancel: () => void;
}

/**
 * Interactive picker for re-opening an existing session.
 *
 * Calls `stigmer.activity.listRecentActivity({ pageSize, org: "" })` — the
 * same server-filtered list of personal sessions across all organizations that
 * the console's Recents sidebar shows, ordered most recently active first —
 * and filters client-side by title and id. The selected
 * {@link RecentActivityEntry} is returned via `onSelect`; use `entry.id` to
 * resume it.
 *
 * @example
 * ```tsx
 * import { render } from "ink";
 *
 * render(
 *   <InkStigmerProvider client={client}>
 *     <SessionPicker onSelect={(entry) => console.log(entry.id)} onCancel={() => process.exit(0)} />
 *   </InkStigmerProvider>,
 * );
 * ```
 */
export function SessionPicker({ initialQuery, pageSize = 50, onSelect, onCancel }: SessionPickerProps) {
  const stigmer = useStigmer();
  const [entries, setEntries] = useState<RecentActivityEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [query, setQuery] = useState(initialQuery ?? "");

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);
    stigmer.activity
      .listRecentActivity({ pageSize, org: "" })
      .then((resp) => {
        if (!cancelled) {
          setEntries(resp.entries);
          setIsLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err : new Error(String(err)));
          setIsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [stigmer, pageSize]);

  const filtered = useMemo(() => filterEntries(entries, query), [entries, query]);
  const items = useMemo<PickerItem[]>(() => filtered.map(toSessionItem), [filtered]);

  const handleSelect = useCallback(
    (item: PickerItem) => {
      const found = entries.find((e) => e.id === item.id);
      if (found !== undefined) onSelect(found);
    },
    [entries, onSelect],
  );

  return (
    <ResourcePicker
      prompt="Select a session"
      items={items}
      query={query}
      onQueryChange={setQuery}
      isLoading={isLoading}
      error={error}
      onSelect={handleSelect}
      onCancel={onCancel}
      emptyLabel="no sessions found"
    />
  );
}

/** Case-insensitive filter over an entry's subject and id. */
function filterEntries(entries: readonly RecentActivityEntry[], query: string): readonly RecentActivityEntry[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return entries;
  return entries.filter((e) => entryHaystack(e).includes(needle));
}

function entryHaystack(entry: RecentActivityEntry): string {
  return [entry.subject, entry.id].join(" ").toLowerCase();
}

/** Map a recent-activity entry to a picker row: subject title, last-active meta. */
function toSessionItem(entry: RecentActivityEntry): PickerItem {
  return {
    id: entry.id,
    title: entry.subject,
    meta: relativeTime(entry.updatedAt),
  };
}

// Coarse "N units ago" label from a protobuf Timestamp. Empty when unknown.
function relativeTime(ts: Timestamp | undefined): string {
  if (ts === undefined) return "";
  const then = Number(ts.seconds) * 1000;
  if (!Number.isFinite(then) || then <= 0) return "";
  const seconds = Math.max(0, Math.floor((Date.now() - then) / 1000));
  const units: ReadonlyArray<readonly [number, string]> = [
    [86400, "day"],
    [3600, "hour"],
    [60, "minute"],
  ];
  for (const [size, label] of units) {
    const value = Math.floor(seconds / size);
    if (value >= 1) return `${value} ${label}${value === 1 ? "" : "s"} ago`;
  }
  return "just now";
}
