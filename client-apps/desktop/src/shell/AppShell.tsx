import { useEffect, useRef } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { PanelLeft } from "lucide-react";
import { cn } from "@stigmer/design-tokens";
import { IconButton } from "@stigmer/react-sdk";
import { OrgGate } from "../org/OrgGate";
import { ManagementSidebar } from "./ManagementSidebar";
import { Sidebar } from "./Sidebar";
import { useAppShortcuts } from "../hooks/useAppShortcuts";
import { useDesktopBillingReturn } from "../hooks/useDesktopBillingReturn";
import {
  useDesktopAttentionNotifications,
  useOpenNotifiedConversation,
} from "../hooks/useDesktopAttentionNotifications";
import { useSidebarOpen } from "./use-layout-state";
import { WorkspaceActivityProvider } from "./workspace-activity";

function isSessionZonePath(p: string): boolean {
  return p === "/" || p.startsWith("/sessions/");
}

export function AppShell() {
  useAppShortcuts();
  useDesktopBillingReturn();
  useDesktopAttentionNotifications();
  useOpenNotifiedConversation();
  const sidebar = useSidebarOpen();
  const { pathname } = useLocation();

  const isManagementZone = pathname.startsWith("/settings");

  const lastSessionZonePathRef = useRef<string | null>(null);
  const prevPathnameRef = useRef(pathname);

  useEffect(() => {
    const prev = prevPathnameRef.current;
    prevPathnameRef.current = pathname;

    if (isSessionZonePath(prev) && !isSessionZonePath(pathname)) {
      lastSessionZonePathRef.current = prev;
    }
  }, [pathname]);

  return (
    <OrgGate>
      {/* One read of your sessions and the wants-a-person count, for the
          sidebar and Conversations alike. */}
      <WorkspaceActivityProvider>
      <div className="flex h-screen overflow-hidden bg-background text-foreground">
        {/* Reopen button — visible when sidebar is collapsed */}
        <IconButton
          label="Open sidebar"
          size="xs"
          icon={<PanelLeft className="size-4" />}
          onClick={sidebar.open}
          className={cn("fixed left-2 top-2 z-30", sidebar.isOpen && "hidden")}
        />

        {/* Sidebar — collapsible */}
        <div
          className={cn(
            "shrink-0 overflow-hidden",
            "border-r border-sidebar-border",
            "transition-[width] duration-200 ease-in-out motion-reduce:transition-none",
            sidebar.isOpen ? "w-60" : "w-0",
          )}
        >
          <div className="h-full w-60">
            <div
              key={isManagementZone ? "management" : "session"}
              className="h-full animate-in fade-in duration-150"
            >
              {isManagementZone ? (
                <ManagementSidebar lastSessionZonePath={lastSessionZonePathRef.current} />
              ) : (
                <Sidebar />
              )}
            </div>
          </div>
        </div>

        {/* Main content */}
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Positioned, so a positioned descendant (every screen-reader-only
              span) is clipped by this region and counted in its scroll, never
              in the document's: the document never scrolls (stigmer#3765). */}
          <div className="relative min-w-0 flex-1 overflow-y-auto">
            <Outlet />
          </div>
        </main>
      </div>
      </WorkspaceActivityProvider>
    </OrgGate>
  );
}

