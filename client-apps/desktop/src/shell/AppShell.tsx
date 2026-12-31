import { Outlet, useLocation } from "react-router-dom";
import { cn } from "@stigmer/design-tokens";
import { useActiveOrgId } from "@stigmer/react-sdk";
import {
  CONSOLE_AREAS,
  ConsoleAreaTabs,
  ConsoleSidePanel,
  ConsoleSidePanelProvider,
  activeConsoleArea,
  type ConsoleSidePanelAgent,
} from "@stigmer/react-sdk/console";
import { agentSessionUrl } from "../journey/journey-links";
import { OrgGate } from "../org/OrgGate";
import { useAppShortcuts } from "../hooks/useAppShortcuts";
import { useDesktopBillingReturn } from "../hooks/useDesktopBillingReturn";
import {
  useDesktopAttentionNotifications,
  useOpenNotifiedConversation,
} from "../hooks/useDesktopAttentionNotifications";
import { TopBar } from "./TopBar";
import { renderRouterLink } from "./router-link";
import { WorkspaceActivityProvider } from "./workspace-activity";

/**
 * The desktop app's frame, under the system title bar: the top bar, the
 * area's tab row where the area has one (the Library's sections), then the
 * page, with the side panel an agent is tried in docked at its right. The
 * same kit parts as the web console's frame, composed around
 * React Router, the organization gate and the embedded runner.
 * Conversations and Settings keep a column beside a page of their own, so
 * they own their scroll; every other page (a run's address included, which
 * hands off to its session) scrolls in the region.
 */
export function AppShell() {
  useAppShortcuts();
  useDesktopBillingReturn();
  useDesktopAttentionNotifications();
  useOpenNotifiedConversation();
  const { pathname } = useLocation();

  const area = CONSOLE_AREAS.find((each) => each.id === activeConsoleArea(pathname));
  const ownsScroll = (area?.id === "conversations" && !pathname.startsWith("/runs/")) || area?.id === "settings";

  return (
    <OrgGate>
      {/* One read of your sessions and the wants-a-person count, for the
          bar's badge and Conversations alike. */}
      <WorkspaceActivityProvider>
        <ConsoleSidePanelProvider>
          <div className="flex h-screen flex-col overflow-hidden bg-background text-foreground">
            <TopBar />
            {area?.tabs !== undefined && (
              <ConsoleAreaTabs
                tabs={area.tabs}
                pathname={pathname}
                ariaLabel={`${area.label} sections`}
                renderLink={renderRouterLink}
              />
            )}
            {/* Positioned, so the side panel covers the page below 1024px. */}
            <div className="relative flex min-h-0 flex-1">
              <main className="flex min-h-0 min-w-0 flex-1 flex-col">
                {/* Positioned, so a positioned descendant (every screen-reader-only
                    span) is clipped by this region and counted in its scroll, never
                    in the document's: the document never scrolls (stigmer#3765). */}
                <div className={cn("relative min-h-0 min-w-0 flex-1", ownsScroll ? "overflow-hidden" : "overflow-y-auto")}>
                  <Outlet />
                </div>
              </main>
              <ShellSidePanel pathname={pathname} />
            </div>
          </div>
        </ConsoleSidePanelProvider>
      </WorkspaceActivityProvider>
    </OrgGate>
  );
}

/**
 * The side panel Start session opens an agent in, beside the page: the
 * conversation lives in the active organization, and Open as a page goes to
 * the new-session screen or the conversation.
 */
function ShellSidePanel({ pathname }: { pathname: string }) {
  const org = useActiveOrgId();
  return (
    <ConsoleSidePanel
      pathname={pathname}
      org={org}
      sessionHref={sessionHref}
      newSessionHref={newSessionHref}
      renderLink={renderRouterLink}
    />
  );
}

const sessionHref = (sessionId: string) => `/sessions/${sessionId}`;
const newSessionHref = ({ org, slug }: ConsoleSidePanelAgent) => agentSessionUrl(org, slug);
