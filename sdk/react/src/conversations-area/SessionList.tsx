"use client";

// Your sessions, newest first, grouped by day: Conversations' "Yours", one
// list both the web console and the desktop app draw, so they never drift.

import { memo, useMemo, type ReactNode } from "react";
import { MessageSquare } from "lucide-react";
import { cn } from "@stigmer/design-tokens";
import type { RecentActivityEntry, RecentActivityGroup } from "../activity/types.js";
import { groupRecentActivityByTime } from "../activity/group-activity.js";
import { formatRelativeTime } from "../activity/format-relative-time.js";
import { UNSTYLED_LIST } from "../internal/element-resets.js";
import { LoadingRegion } from "../internal/LoadingRegion.js";
import { EmptyState } from "../empty-state/EmptyState.js";
import { ErrorMessage } from "../error/ErrorMessage.js";
import type { RenderNavLink } from "../console-frame/types.js";

/**
 * The sessions a {@link SessionList} draws, and the state of reading them:
 * the return shape of `useRecentActivity`, narrowed to what the list draws.
 * Deterministic hosts (the gallery, documentation tours) pass frozen
 * entries instead.
 */
export interface SessionListActivity {
  readonly entries: readonly RecentActivityEntry[];
  /** True during the first read; draws the loading rows. */
  readonly isLoading?: boolean;
  /** The failed read, when it failed; draws the failure with Try again. */
  readonly error?: Error | null;
  /**
   * The page size, when the server stopped there (`useRecentActivity`'s
   * `limit`): the list ends with a line saying only the newest are listed.
   * `null` or omitted when the list is whole.
   */
  readonly limit?: number | null;
  /** Read again; offered as Try again after a failure. */
  readonly refetch?: () => void;
}

/** Props for {@link SessionList}. */
export interface SessionListProps {
  /** The sessions, and the state of reading them. */
  readonly activity: SessionListActivity;
  /**
   * Renders each row as the host's link. Each row carries its `entry`
   * and `href` (`/sessions/<id>`), so a host opens the session through its
   * own navigation. See {@link RenderNavLink}.
   */
  readonly renderLink: RenderNavLink;
  /** The open session, lit in the list. */
  readonly activeSessionId?: string | null;
  /**
   * Optional trailing mark per row, e.g. the desktop app's "running in
   * background" dot.
   */
  readonly renderEntryAccessory?: (entry: RecentActivityEntry) => ReactNode;
  /**
   * Reference instant for the day groups ("Today", "Yesterday") and the
   * relative stamps ("2h"). Defaults to the live clock; deterministic hosts
   * pass a frozen instant.
   */
  readonly now?: Date;
  readonly className?: string;
}

/** What the list says when you have no sessions: what a session is, and the two ways to start one. */
const EMPTY_TITLE = "No sessions yet";
const EMPTY_LINE =
  "A session is you working with an agent: start one with New session, or press Start session on an agent's page.";

/**
 * Your sessions, newest first, in day groups ("Today", "Previous 7 days"),
 * each row a link to the session. It draws its own loading rows, its
 * failure with Try again, its empty state (what a session is and how to
 * start one), and, when the server listed only the newest, a closing line
 * that says so.
 *
 * Data comes in as props (`useRecentActivity`'s return); routing comes in
 * through `renderLink`, so the web console, the desktop app and the gallery
 * each draw the same list.
 *
 * @example
 * ```tsx
 * import { useRecentActivity } from "@stigmer/react-sdk";
 * import { SessionList } from "@stigmer/react-sdk/console";
 *
 * function Yours({ open }: { open: string | null }) {
 *   const activity = useRecentActivity();
 *   return (
 *     <SessionList
 *       activity={activity}
 *       activeSessionId={open}
 *       renderLink={({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a>}
 *     />
 *   );
 * }
 * ```
 */
export function SessionList({
  activity,
  renderLink,
  activeSessionId = null,
  renderEntryAccessory,
  now,
  className,
}: SessionListProps) {
  const { entries, isLoading = false, error = null, limit = null, refetch } = activity;
  const groups = useMemo(() => groupRecentActivityByTime(entries, now), [entries, now]);

  if (isLoading) {
    return (
      <LoadingRegion className={cn("stg:flex stg:flex-col stg:gap-2 stg:p-2", className)} label="Loading sessions">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="stg:bg-muted-faint stg:h-11 stg:animate-pulse stg:rounded-md" />
        ))}
      </LoadingRegion>
    );
  }

  if (error) {
    return (
      <div className={cn("stg:p-2", className)}>
        <ErrorMessage error={error} title="Couldn't load your sessions." retry={refetch} />
      </div>
    );
  }

  if (groups.length === 0) {
    return (
      <div className={cn("stg:p-2", className)}>
        <EmptyState
          variant="first-use"
          icon={<MessageSquare className="stg:size-8" />}
          title={EMPTY_TITLE}
          description={EMPTY_LINE}
        />
      </div>
    );
  }

  return (
    <div className={cn("stg:flex stg:flex-col stg:gap-3 stg:p-2", className)}>
      {groups.map((group) => (
        <SessionGroup
          key={group.label}
          group={group}
          activeSessionId={activeSessionId}
          renderLink={renderLink}
          renderEntryAccessory={renderEntryAccessory}
          now={now}
        />
      ))}
      {limit !== null && (
        <p className="stg:text-muted-foreground stg:px-2.5 stg:pb-2 stg:text-xs">
          Your {limit} newest sessions are listed; older ones are not shown.
        </p>
      )}
    </div>
  );
}

function SessionGroup({
  group,
  activeSessionId,
  renderLink,
  renderEntryAccessory,
  now,
}: {
  readonly group: RecentActivityGroup;
  readonly activeSessionId: string | null;
  readonly renderLink: RenderNavLink;
  readonly renderEntryAccessory?: (entry: RecentActivityEntry) => ReactNode;
  readonly now?: Date;
}) {
  return (
    <div>
      <p className="stg:text-muted-foreground stg:mb-1 stg:px-2.5 stg:text-2xs stg:font-medium stg:tracking-wide stg:uppercase">
        {group.label}
      </p>
      <ul className={cn(UNSTYLED_LIST, "stg:flex stg:flex-col stg:gap-0.5")} role="list">
        {group.entries.map((entry) => (
          <SessionRow
            key={entry.id}
            entry={entry}
            active={entry.id === activeSessionId}
            renderLink={renderLink}
            renderEntryAccessory={renderEntryAccessory}
            now={now}
          />
        ))}
      </ul>
    </div>
  );
}

const SessionRow = memo(function SessionRow({
  entry,
  active,
  renderLink,
  renderEntryAccessory,
  now,
}: {
  readonly entry: RecentActivityEntry;
  readonly active: boolean;
  readonly renderLink: RenderNavLink;
  readonly renderEntryAccessory?: (entry: RecentActivityEntry) => ReactNode;
  readonly now?: Date;
}) {
  const when = formatRelativeTime(entry.updatedAt, now);

  // The sibling of a channel conversation's row in the same column: the
  // same geometry, a title and when it last moved.
  return (
    <li>
      {renderLink({
        id: entry.id,
        href: `/sessions/${entry.id}`,
        active,
        "aria-current": active ? "page" : undefined,
        entry,
        className: cn(
          "stg:flex stg:w-full stg:items-start stg:gap-2.5 stg:rounded-md stg:px-2.5 stg:py-2 stg:text-left stg:no-underline",
          "stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring",
          active ? "stg:bg-primary-subtle" : "stg:hover:bg-accent",
        ),
        children: (
          <>
            <span className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col">
              <span className="stg:line-clamp-2 stg:text-sm stg:font-medium stg:text-foreground">{entry.subject}</span>
              <span className="stg:mt-0.5 stg:text-xs stg:text-muted-foreground stg:tabular-nums">{when}</span>
            </span>
            {renderEntryAccessory?.(entry)}
          </>
        ),
      })}
    </li>
  );
});
