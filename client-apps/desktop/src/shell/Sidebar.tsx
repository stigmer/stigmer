import { useCallback } from "react";
import { NavLink, useNavigate, useParams, useLocation } from "react-router-dom";
import { cn } from "@stigmer/design-tokens";
import { HelpLink, WorkspaceSidebar } from "@stigmer/react-sdk/console";
import type {
  SidebarLinkRenderProps,
  WorkspaceNavId,
} from "@stigmer/react-sdk/console";
import { UserMenu } from "./UserMenu";
import { RunnerStatus } from "./RunnerStatus";
import { useSidebarOpen } from "./use-layout-state";
import { useWorkspaceActivity } from "./workspace-activity";
import { useBackgroundRunAccessory } from "./background-run";

/**
 * Workspace-zone sidebar — a thin wrapper over the SDK's
 * {@link WorkspaceSidebar}: this file only bridges React Router,
 * the embedded runner's background-run indicator and its status row
 * into the shared chrome; the sessions and the badge's count come from the
 * shell's one read.
 */
export function Sidebar() {
  const sidebar = useSidebarOpen();
  const navigate = useNavigate();
  const location = useLocation();
  const params = useParams<{ id: string }>();

  const activeSessionId = location.pathname.startsWith("/sessions/")
    ? params.id ?? null
    : null;

  const isSessionZone =
    location.pathname === "/" || location.pathname.startsWith("/sessions/");

  // Recents and the Conversations badge read the shell's one read, which
  // Conversations shares. Data as props: the SDK sidebar never fetches.
  const {
    sessions: recentActivity,
    wantsHuman: { count: wantsHumanCount },
  } = useWorkspaceActivity();
  // The pulse on each session running in the background.
  const renderEntryAccessory = useBackgroundRunAccessory(activeSessionId);

  const isDashboardActive =
    !isSessionZone && location.pathname.startsWith("/dashboard");
  const isConversationsActive =
    !isSessionZone && location.pathname.startsWith("/conversations");
  const isLibraryActive =
    !isSessionZone && location.pathname.startsWith("/library");
  const isMarketplaceActive =
    !isSessionZone && location.pathname.startsWith("/marketplace");
  const isModelsActive =
    !isSessionZone && location.pathname.startsWith("/models");
  const activeNav: WorkspaceNavId | null =
    location.pathname === "/"
      ? "new-session"
      : isDashboardActive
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

  const renderLink = useCallback(
    ({
      id,
      href,
      className,
      children,
      entry,
      "aria-current": ariaCurrent,
    }: SidebarLinkRenderProps) => {
      // Recents rows and New Session navigate imperatively (buttons):
      // the desktop shell has no meaning for "open in a new tab".
      if (entry || id === "new-session") {
        return (
          <button
            onClick={() => navigate(entry ? href : "/")}
            aria-current={ariaCurrent}
            className={cn("w-full text-left", className)}
          >
            {children}
          </button>
        );
      }

      return (
        <NavLink to={href} aria-current={ariaCurrent} className={className}>
          {children}
        </NavLink>
      );
    },
    [navigate],
  );

  // Org switch is a full context change: navigate to the org-neutral
  // Dashboard (matching web). The SDK's OrgProvider clears the fetch
  // cache. Landing on "/dashboard" (not "/") also overwrites the persisted
  // stigmer:lastRoute — the route persister skips "/" — so the previous
  // org's deep link can't be restored on next launch.
  const handleOrgChanged = useCallback(() => navigate("/dashboard"), [navigate]);

  return (
    <WorkspaceSidebar
      activeNav={activeNav}
      renderLink={renderLink}
      recentActivity={recentActivity}
      activeSessionId={activeSessionId}
      renderEntryAccessory={renderEntryAccessory}
      conversationsBadgeCount={wantsHumanCount}
      footer={
        <>
          <RunnerStatus />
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
