"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { PanelLeft } from "lucide-react";
import { cn } from "@stigmer/design-tokens";
import { IconButton } from "@stigmer/react-sdk";
import { RunResolveView } from "@stigmer/react-sdk/console";
import { renderJourneyLink } from "@/domain/journey/journey-links";
import { useSessionNavigation } from "@/domain/session/session-navigation";
import { useRunNavigation } from "@/domain/runs/run-navigation";
import { useAppNavigation } from "@/domain/_shared/navigation/app-navigation";
import { AttentionNotifier } from "@/domain/session/AttentionNotifier";
import { ConversationsArea } from "@/domain/conversations/ConversationsArea";
import { isConversationsAreaPath } from "@/domain/conversations/conversations-area-path";
import { ShellDesktopBanner } from "./DesktopAppBanner";
import { ManagementSidebar } from "./ManagementSidebar";
import { Sidebar } from "./Sidebar";
import { LG_BREAKPOINT, useSidebarOpen } from "./use-layout-state";
import { WorkspaceActivityProvider } from "./workspace-activity";

export function AppShell({ children }: { children: React.ReactNode }) {
  const sidebar = useSidebarOpen();
  const pathname = usePathname();
  const { isSessionZone } = useSessionNavigation();
  const { activeRunId, isExecutionZone } = useRunNavigation();
  const { currentPath } = useAppNavigation();

  const isManagementZone = pathname.startsWith("/settings");
  // The public routes render no sidebar: they hold no session (a Connect
  // link's customer, a sign-in's popup returning) and the sidebar reads one.
  const isPublicZone =
    pathname.startsWith("/invite/") ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/chat/") ||
    pathname.startsWith("/desktop/") ||
    pathname.startsWith("/connect/") ||
    pathname.startsWith("/auth/oauth/callback");

  // Close the sidebar overlay when the route changes on mobile viewports.
  // Desktop keeps the sidebar open across navigations.
  useEffect(() => {
    if (sidebar.isOpen && window.innerWidth < LG_BREAKPOINT) {
      sidebar.close();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally keyed on pathname only; including sidebar would re-fire on every open/close
  }, [pathname]);

  const sidebarOpen = sidebar.isOpen;
  const closeSidebar = sidebar.close;
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && sidebarOpen && window.innerWidth < LG_BREAKPOINT) {
        closeSidebar();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sidebarOpen, closeSidebar]);

  if (isPublicZone) {
    return (
      // eslint-disable-next-line stigmer/no-main-tokens-in-sidebar -- app shell wraps both sidebar and main content
      <div className="bg-background text-foreground min-h-screen">
        <main>{children}</main>
      </div>
    );
  }

  // The fetch cache lives in Providers.tsx (above OrgProvider) so an org
  // switch clears it — see the provider composition doc there.
  return (
    <WorkspaceActivityProvider>
      <AttentionNotifier />
      {/* eslint-disable-next-line stigmer/no-main-tokens-in-sidebar -- app shell wraps both sidebar and main content */}
      <div className="bg-background text-foreground flex h-screen">
        {/* Mobile backdrop */}
        {sidebar.isOpen && (
          <div
            className="bg-backdrop fixed inset-0 z-40 backdrop-blur-sm lg:hidden"
            onClick={sidebar.close}
            aria-hidden="true"
          />
        )}

        {/* Reopen button — visible on all screen sizes when sidebar is collapsed */}
        <IconButton
          label="Open sidebar"
          size="xs"
          icon={<PanelLeft className="size-4" />}
          onClick={sidebar.open}
          className={cn(
            "fixed top-2 left-2 z-30",
            sidebar.isOpen && "hidden",
          )}
        />

        {/* Sidebar — collapsible on all screen sizes */}
        <div
          className={cn(
            "shrink-0 overflow-hidden",
            "border-sidebar-border border-r",
            "transition-[width] duration-200 ease-in-out motion-reduce:transition-none",
            sidebar.isOpen ? "w-60" : "w-0",
            "max-lg:fixed max-lg:inset-y-0 max-lg:left-0 max-lg:z-50 max-lg:shadow-lg",
          )}
        >
          <div className="h-full w-60">
            <div
              key={isManagementZone ? "management" : "session"}
              className="h-full animate-in fade-in duration-150"
            >
              {isManagementZone ? <ManagementSidebar /> : <Sidebar />}
            </div>
          </div>
        </div>

        {/* Main content */}
        <main className="min-w-0 flex-1 flex flex-col overflow-hidden">
          {/* Signed-in only: the banner reads the organization's journey,
              and a public route must never seed its first-seen key. */}
          <ShellDesktopBanner />
          {/* Positioned, so a positioned descendant (every screen-reader-only
              span) is clipped by this region and counted in its scroll, never
              in the document's: the document never scrolls (stigmer#3765). */}
          <div className="relative min-w-0 flex-1 overflow-y-auto">
            {isManagementZone ? (
              children
            ) : isExecutionZone && activeRunId ? (
              <RunZoneContent runId={activeRunId} key={activeRunId} />
            ) : isConversationsAreaPath(currentPath, isSessionZone) ? (
              // Conversations: a new session, your sessions and your
              // customers' conversations, drawn by the area itself.
              <ConversationsArea />
            ) : (
              children
            )}
          </div>
        </main>
      </div>
    </WorkspaceActivityProvider>
  );
}

/**
 * Renders the run zone for a `/runs/<id>` path.
 *
 * `/runs/<id>` is the address of a run; a run is viewed in its session.
 * The zone resolves the run's session and hands off to the session zone
 * via `navigateToSession`, rendering nothing meanwhile. When no run
 * resolves (an unknown id, a run the caller cannot see, or a run without a
 * session), it says the run was not found; when reading the run failed for
 * another reason, it says so and offers a retry.
 *
 * The `/runs/[id]` route is a no-op placeholder (like `/sessions/[id]`)
 * that only exists so static export emits an nginx fallback for deep links and
 * hard reloads; this zone owns all run rendering, so switching
 * runs via in-app navigation never reloads the page.
 */
function RunZoneContent({ runId }: { runId: string }) {
  const { navigateToSession } = useSessionNavigation();
  return (
    <RunResolveView
      runId={runId}
      onResolved={navigateToSession}
      conversationsHref="/conversations"
      renderLink={renderJourneyLink}
    />
  );
}
