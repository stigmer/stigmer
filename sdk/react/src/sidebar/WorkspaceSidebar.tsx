"use client";

import { CountBadge } from "../internal/surface/CountBadge.js";
import type { ReactNode } from "react";
import {
  Plus,
  LayoutDashboard,
  Library,
  MessagesSquare,
  Store,
  Cpu,
  type LucideIcon,
} from "lucide-react";
import type { Organization } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import type { RecentActivityEntry } from "../activity/types.js";
import { SessionList, type SessionListActivity } from "../conversations-area/SessionList.js";
import { ScrollArea } from "../internal/scroll-area.js";
import {
  SidebarChrome,
  SidebarSeparator,
  navRowClassName,
  sectionLabelClassName,
} from "./chrome.js";
import type { RenderSidebarLink } from "./types.js";

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Primary navigation destinations in the workspace sidebar. */
export type WorkspaceNavId =
  | "new-session"
  | "dashboard"
  | "conversations"
  | "library"
  | "marketplace"
  | "models";

/**
 * Recent-activity data for the sidebar's Recents section: the
 * {@link SessionList}'s own, since Recents draws that list.
 */
export type WorkspaceSidebarActivity = SessionListActivity;

/** Props for {@link WorkspaceSidebar}. */
export interface WorkspaceSidebarProps {
  /**
   * Which primary nav row is the current location, or `null`/omitted
   * when none is (e.g. inside a session). The sidebar renders state
   * only — the host decides what "active" means for its routes.
   */
  readonly activeNav?: WorkspaceNavId | null;
  /** Renders each interactive row. See {@link RenderSidebarLink}. */
  readonly renderLink: RenderSidebarLink;
  /** Recent activity entries plus fetch state. */
  readonly recentActivity: WorkspaceSidebarActivity;
  /** Session id highlighted in Recents, if a session is open. */
  readonly activeSessionId?: string | null;
  /**
   * Optional trailing accessory per recents row — e.g. the desktop
   * app's "running in background" pulse dot. Rendered after the
   * timestamp column, inside the row.
   */
  readonly renderEntryAccessory?: (entry: RecentActivityEntry) => ReactNode;
  /**
   * Count for the Conversations row's badge: how many conversations
   * want a human right now (`useConversationsWantsHumanCount`). Data as
   * props per the chrome contract — hosts fetch, deterministic hosts
   * (tours) pass a fixture or omit. Hidden at `0`/omitted; the display
   * caps at "99+" while the accessible name keeps the real number.
   */
  readonly conversationsBadgeCount?: number;
  /** Footer content — typically the host app's `UserMenu` wrapper. */
  readonly footer: ReactNode;
  /** Reflected as `aria-expanded` on the collapse toggle. @default true */
  readonly isOpen?: boolean;
  /** Called when the collapse toggle is pressed. */
  readonly onCollapse?: () => void;
  /** Passed through to the embedded `OrgSwitcher`. */
  readonly onOrgChanged?: (org: Organization) => void;
  /**
   * Reference instant for time bucketing ("Today"/"Yesterday") and
   * relative stamps ("2h"). Defaults to the live clock. **Deterministic
   * hosts (documentation embeds, video export) must pass a frozen
   * instant** — otherwise the depicted times drift with every replay.
   */
  readonly now?: Date;
}

/**
 * The console's workspace-zone sidebar: org switcher, primary navigation
 * (New Session / Dashboard / Conversations / Library / Marketplace), time-bucketed
 * recent activity, and a user footer.
 *
 * This is the same component the Stigmer web console and desktop app
 * render — hosts differ only in what they return from `renderLink`
 * (their router's link), what they pass as `recentActivity` (live hook
 * data or frozen fixtures), and the `footer` slot. Documentation tours
 * render it too, which is the point: the depicted chrome cannot drift
 * from the product because it *is* the product (stigmer/stigmer#317).
 *
 * Its top row ends with Stigmer's "Beta" mark, linking the docs page that
 * says what Beta means. The mark is the product's statement, the same in
 * every edition, so no prop or server setting hides it.
 *
 * Layout note: the sidebar fills its container's height and defines no
 * width — the console's app shell owns the `w-60` (240px) column.
 *
 * @example
 * ```tsx
 * import { useRecentActivity } from "@stigmer/react-sdk";
 *
 * function AppSidebar({ onSignOut }: { onSignOut: () => void }) {
 *   const recentActivity = useRecentActivity();
 *   return (
 *     <WorkspaceSidebar
 *       activeNav="library"
 *       renderLink={({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a>}
 *       recentActivity={recentActivity}
 *       footer={<UserMenu user={{ name: "Jane" }} onSignOut={onSignOut} />}
 *     />
 *   );
 * }
 * ```
 */
export function WorkspaceSidebar({
  activeNav = null,
  renderLink,
  recentActivity,
  activeSessionId = null,
  renderEntryAccessory,
  conversationsBadgeCount,
  footer,
  isOpen = true,
  onCollapse,
  onOrgChanged,
  now,
}: WorkspaceSidebarProps) {
  return (
    <SidebarChrome
      ariaLabel="Main navigation"
      isOpen={isOpen}
      onCollapse={onCollapse}
      onOrgChanged={onOrgChanged}
      footer={footer}
    >
      {/* Primary nav — one group container with the same row rhythm as
          the settings groups (gap-0.5), so the two zones share one beat. */}
      <div className="stg:flex stg:flex-none stg:flex-col stg:gap-0.5 stg:px-3 stg:py-1">
        <PrimaryNavRow
          id="new-session"
          href="/"
          label="New Session"
          icon={Plus}
          active={activeNav === "new-session"}
          renderLink={renderLink}
        />
        <PrimaryNavRow
          id="dashboard"
          href="/dashboard"
          label="Dashboard"
          icon={LayoutDashboard}
          active={activeNav === "dashboard"}
          renderLink={renderLink}
        />
        {/* MessagesSquare, deliberately not MessageSquare — the singular
            mark is the session glyph in Recents, and the two areas must
            not read as one. */}
        <PrimaryNavRow
          id="conversations"
          href="/conversations"
          label="Conversations"
          icon={MessagesSquare}
          active={activeNav === "conversations"}
          renderLink={renderLink}
          accessory={
            conversationsBadgeCount !== undefined && conversationsBadgeCount > 0 ? (
              <WantsHumanBadge count={conversationsBadgeCount} />
            ) : null
          }
        />
        <PrimaryNavRow
          id="library"
          href="/library"
          label="Library"
          icon={Library}
          active={activeNav === "library"}
          renderLink={renderLink}
        />
        {/* What you can get, beside what you have: the Marketplace is where
            plugins are found and installed; the Library is what is installed. */}
        <PrimaryNavRow
          id="marketplace"
          href="/marketplace"
          label="Marketplace"
          icon={Store}
          active={activeNav === "marketplace"}
          renderLink={renderLink}
        />
        {/* Which models the organization's agents can run, and the
            providers behind them: a new person's way to a first answer. */}
        <PrimaryNavRow
          id="models"
          href="/models"
          label="Models & providers"
          icon={Cpu}
          active={activeNav === "models"}
          renderLink={renderLink}
        />
      </div>

      <SidebarSeparator />

      {/* Scrollable recents */}
      <ScrollArea className="stg:flex-1">
        <div className="stg:p-3">
          <p className={`${sectionLabelClassName()} stg:mb-2`}>Recents</p>
          {/* The same list Conversations' "Yours" draws, in the sidebar's
              compact density: one list in two places, never a copy. */}
          <SessionList
            activity={recentActivity}
            density="compact"
            activeSessionId={activeSessionId}
            renderLink={renderLink}
            renderEntryAccessory={renderEntryAccessory}
            now={now}
          />
        </div>
      </ScrollArea>
    </SidebarChrome>
  );
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

function PrimaryNavRow({
  id,
  href,
  label,
  icon: Icon,
  active,
  renderLink,
  accessory = null,
}: {
  readonly id: WorkspaceNavId;
  readonly href: string;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly active: boolean;
  readonly renderLink: RenderSidebarLink;
  /** Trailing row content (e.g. the Conversations count pill). */
  readonly accessory?: ReactNode;
}) {
  return renderLink({
    id,
    href,
    active,
    className: navRowClassName(active),
    "aria-current": active ? "page" : undefined,
    children: (
      <>
        <Icon className="stg:size-4 stg:shrink-0" />
        {label}
        {accessory}
      </>
    ),
  });
}

/**
 * The Conversations row's count pill: how many conversations want a
 * human right now (`needs_attention` OR awaiting-reply
 * while human-held). The visible number caps at "99+"; the accessible
 * name states the meaning with the real number, because a bare "104"
 * read aloud after "Conversations" says nothing.
 */
function WantsHumanBadge({ count }: { readonly count: number }) {
  return (
    <span className="stg:ml-auto stg:flex stg:shrink-0 stg:items-center">
      <CountBadge aria-hidden="true" tone="sidebar" className="stg:px-1.5">
        {count > 99 ? "99+" : count}
      </CountBadge>
      <span className="stg:sr-only">
        {count === 1
          ? "1 conversation needs a human"
          : `${count} conversations need a human`}
      </span>
    </span>
  );
}
