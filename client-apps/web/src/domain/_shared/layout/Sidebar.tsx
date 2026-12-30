"use client";

import { type MouseEvent, useCallback } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { HelpLink, WorkspaceSidebar } from "@stigmer/react-sdk/console";
import type { SidebarLinkRenderProps, WorkspaceNavId } from "@stigmer/react-sdk/console";
import { useSessionNavigation } from "@/domain/session/session-navigation";
import { useRunNavigation } from "@/domain/runs/run-navigation";
import { UserMenu } from "./UserMenu";
import { useWorkspaceActivity } from "./workspace-activity";
import { useSidebarOpen } from "./use-layout-state";

/** Allow modifier-clicks (Cmd/Ctrl, middle-click) to open in a new tab. */
function isPlainClick(e: MouseEvent): boolean {
  return !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0;
}

/**
 * Workspace-zone sidebar — a thin wrapper over the SDK's
 * {@link WorkspaceSidebar}: this file only bridges Next.js
 * routing and the app's navigation providers into the shared chrome.
 *
 * Rows keep real hrefs so modifier-clicks open new tabs, while plain
 * clicks route through the session navigation provider
 * (static export cannot soft-navigate to un-prerendered dynamic routes).
 */
export function Sidebar() {
  const sidebar = useSidebarOpen();
  const pathname = usePathname();
  const router = useRouter();
  // Recents and the Conversations badge read the shell's one read, which
  // Conversations shares. Data as props: the SDK sidebar never fetches.
  const {
    sessions: recentActivity,
    wantsHuman: { count: wantsHumanCount },
  } = useWorkspaceActivity();
  const { activeSessionId, isSessionZone, navigateToSession, navigateToHome } =
    useSessionNavigation();
  const { isExecutionZone } = useRunNavigation();

  const isDashboardActive =
    !isSessionZone && !isExecutionZone && pathname.startsWith("/dashboard");
  const isConversationsActive =
    !isSessionZone && !isExecutionZone && pathname.startsWith("/conversations");
  const isLibraryActive =
    !isSessionZone && !isExecutionZone && pathname.startsWith("/library");
  const isMarketplaceActive =
    !isSessionZone && !isExecutionZone && pathname.startsWith("/marketplace");
  const isModelsActive = !isSessionZone && !isExecutionZone && pathname.startsWith("/models");
  const activeNav: WorkspaceNavId | null = isDashboardActive
    ? "dashboard"
    : isConversationsActive
      ? "conversations"
      : isLibraryActive
        ? "library"
        : isMarketplaceActive
          ? "marketplace"
          : isModelsActive
            ? "models"
            : null;

  // Org switch is a full context change: whatever page is open belongs to
  // the previous org's view (detail pages are keyed on the URL org, not the
  // active org, so they would otherwise keep rendering stale content).
  // Dashboard is the org-neutral landing; the SDK's OrgProvider clears the
  // fetch cache. Mirrors desktop's handler.
  const handleOrgChanged = useCallback(() => {
    router.push("/dashboard");
  }, [router]);

  const renderLink = useCallback(
    ({
      id,
      href,
      className,
      children,
      entry,
      "aria-current": ariaCurrent,
    }: SidebarLinkRenderProps) => {
      // Recents rows: plain anchors whose plain clicks route through the
      // navigation providers (viewer swap without a page load).
      if (entry) {
        return (
          <a
            href={href}
            onClick={(e: MouseEvent) => {
              if (isPlainClick(e)) {
                e.preventDefault();
                navigateToSession(entry.id);
              }
            }}
            aria-current={ariaCurrent}
            className={className}
          >
            {children}
          </a>
        );
      }

      if (id === "new-session") {
        return (
          <Link
            href="/"
            onClick={(e: MouseEvent) => {
              if (isPlainClick(e)) {
                e.preventDefault();
                navigateToHome();
              }
            }}
            className={className}
          >
            {children}
          </Link>
        );
      }

      return (
        <Link href={href} aria-current={ariaCurrent} className={className}>
          {children}
        </Link>
      );
    },
    [navigateToSession, navigateToHome],
  );

  return (
    <WorkspaceSidebar
      activeNav={activeNav}
      renderLink={renderLink}
      recentActivity={recentActivity}
      activeSessionId={activeSessionId}
      conversationsBadgeCount={wantsHumanCount}
      footer={
        <>
          <HelpLink variant="row" />
          <UserMenu />
        </>
      }
      isOpen={sidebar.isOpen}
      onCollapse={sidebar.close}
      onOrgChanged={handleOrgChanged}
    />
  );
}
