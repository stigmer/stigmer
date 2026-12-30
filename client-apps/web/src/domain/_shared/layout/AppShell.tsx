"use client";

import { useCallback } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@stigmer/design-tokens";
import {
  CONSOLE_AREAS,
  ConsoleAreaTabs,
  RunResolveView,
  activeConsoleArea,
  type SidebarLinkRenderProps,
} from "@stigmer/react-sdk/console";
import { renderJourneyLink } from "@/domain/journey/journey-links";
import { useSessionNavigation } from "@/domain/session/session-navigation";
import { useRunNavigation } from "@/domain/runs/run-navigation";
import { useAppNavigation } from "@/domain/_shared/navigation/app-navigation";
import { AttentionNotifier } from "@/domain/session/AttentionNotifier";
import { ConversationsArea } from "@/domain/conversations/ConversationsArea";
import { isConversationsAreaPath } from "@/domain/conversations/conversations-area-path";
import { ShellDesktopBanner } from "./DesktopAppBanner";
import { TopBar } from "./TopBar";
import { WorkspaceActivityProvider } from "./workspace-activity";

/**
 * The signed-in console's frame: the top bar, the desktop app's banner, the
 * area's tab row where the area has one (the Library's sections), then the
 * page. The page region holds the run zone, the Conversations area (a new
 * session, your sessions and your customers' conversations) and every
 * routed page. Conversations and Settings keep a column beside a page of
 * their own, so they own their scroll; every other page scrolls in the
 * region. Public routes (a sign-in, an invitation, a chat link) get no
 * frame: they hold no session, and the bar reads one.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { isSessionZone } = useSessionNavigation();
  const { activeRunId, isExecutionZone } = useRunNavigation();
  const { currentPath } = useAppNavigation();

  const isPublicZone =
    pathname.startsWith("/invite/") ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/chat/") ||
    pathname.startsWith("/desktop/") ||
    pathname.startsWith("/connect/") ||
    pathname.startsWith("/auth/oauth/callback");

  const renderTabLink = useCallback(
    ({ id, href, className, children: label, "aria-current": ariaCurrent }: SidebarLinkRenderProps) => (
      <Link key={id} href={href} aria-current={ariaCurrent} className={className}>
        {label}
      </Link>
    ),
    [],
  );

  if (isPublicZone) {
    return (
      <div className="bg-background text-foreground min-h-screen">
        <main>{children}</main>
      </div>
    );
  }

  const area = CONSOLE_AREAS.find((each) => each.id === activeConsoleArea(currentPath));
  const inConversations = !(isExecutionZone && activeRunId) && isConversationsAreaPath(currentPath, isSessionZone);
  const ownsScroll = inConversations || area?.id === "settings";

  // The fetch cache lives in Providers.tsx (above OrgProvider) so an org
  // switch clears it — see the provider composition doc there.
  return (
    <WorkspaceActivityProvider>
      <AttentionNotifier />
      <div className="bg-background text-foreground flex h-screen flex-col">
        <TopBar />
        {/* Signed-in only: the banner reads the organization's journey,
            and a public route must never seed its first-seen key. */}
        <ShellDesktopBanner />
        {area?.tabs !== undefined && (
          <ConsoleAreaTabs
            tabs={area.tabs}
            pathname={currentPath}
            ariaLabel={`${area.label} sections`}
            renderLink={renderTabLink}
          />
        )}
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* Positioned, so a positioned descendant (every screen-reader-only
              span) is clipped by this region and counted in its scroll, never
              in the document's: the document never scrolls (stigmer#3765). */}
          <div className={cn("relative min-h-0 min-w-0 flex-1", ownsScroll ? "overflow-hidden" : "overflow-y-auto")}>
            {isExecutionZone && activeRunId ? (
              <RunZoneContent runId={activeRunId} key={activeRunId} />
            ) : inConversations ? (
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
