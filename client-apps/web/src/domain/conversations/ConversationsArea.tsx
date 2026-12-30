"use client";

// The web console's Conversations area: your sessions ("Yours") beside your
// customers' conversations ("From channels"), under one column head. The
// area draws around the addresses that already exist: `/` (a new session)
// and `/sessions/<id>` light Yours, `/conversations/<channel>/<key>` lights
// From channels, and a plain `/conversations` takes `?list=` or chooses.

import { type MouseEvent, useCallback } from "react";
import { ArrowLeft, MessageSquare } from "lucide-react";
import { cn } from "@stigmer/design-tokens";
import { EmptyState, LinkButton, type RenderLink } from "@stigmer/react-sdk";
import {
  ConversationsColumnHead,
  SessionList,
  conversationsListForAddress,
  useConversationsListChoice,
  type ConversationsList,
  type SidebarLinkRenderProps,
} from "@stigmer/react-sdk/console";
import { useAppNavigation } from "@/domain/_shared/navigation/app-navigation";
import { useWorkspaceActivity } from "@/domain/_shared/layout/workspace-activity";
import { useSessionNavigation } from "@/domain/session/session-navigation";
import { SessionLauncher } from "@/domain/session/SessionLauncher";
import { SessionPageInner } from "@/domain/session/SessionPage";
import { ChannelConversations } from "./ChannelConversations";

/** Allow modifier-clicks (Cmd/Ctrl, middle-click) to open in a new tab. */
function isPlainClick(e: MouseEvent): boolean {
  return !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0;
}

const YOURS = "/conversations?list=yours";

/**
 * Conversations: the column head over the list the address names (or the
 * one chosen for a plain address), then that list's open item.
 *
 * From channels is the kit's workbench with the head in its list column.
 * Yours is drawn here: the head and your sessions on the left; on the
 * right the open session, the launcher at `/`, or a prompt to choose. The
 * launcher stays mounted (hidden) under an open session, so a draft
 * survives the round trip. Below 640px of room the area shows one side at
 * a time, and an open item carries a way back to the list.
 */
export function ConversationsArea() {
  const { currentPath, currentSearch, navigate } = useAppNavigation();
  const { activeSessionId, isSessionZone, navigateToSession, navigateToHome } = useSessionNavigation();
  const { sessions, wantsHuman } = useWorkspaceActivity();

  const list = useConversationsListChoice(
    conversationsListForAddress(currentPath, currentSearch),
    wantsHuman,
  );

  const handleListChange = useCallback((next: ConversationsList) => navigate(`/conversations?list=${next}`), [navigate]);

  // Rows keep real hrefs so modifier-clicks open new tabs; plain clicks
  // route through the navigation providers (static export cannot
  // soft-navigate to un-prerendered dynamic routes).
  const renderLink = useCallback(
    ({ id, href, className, children, entry, "aria-current": ariaCurrent }: SidebarLinkRenderProps) => (
      <a
        href={href}
        onClick={(e: MouseEvent) => {
          if (!isPlainClick(e)) return;
          e.preventDefault();
          if (entry) navigateToSession(entry.id);
          else if (id === "new-session") navigateToHome();
          else navigate(href);
        }}
        aria-current={ariaCurrent}
        className={className}
      >
        {children}
      </a>
    ),
    [navigate, navigateToHome, navigateToSession],
  );

  // The narrow back link: a real link whose plain click moves in place.
  const renderBackLink = useCallback<RenderLink>(
    ({ href, className, children }) => (
      <a
        href={href}
        className={className}
        onClick={(e: MouseEvent) => {
          if (isPlainClick(e)) {
            e.preventDefault();
            navigate(href);
          }
        }}
      >
        {children}
      </a>
    ),
    [navigate],
  );

  // With no session yet, the list says what a session is, and the right
  // side asks for no choice it cannot offer.
  const nothingToChoose = !sessions.isLoading && sessions.error === null && sessions.entries.length === 0;
  const open = isSessionZone;
  const head = (
    <ConversationsColumnHead
      list={list}
      onListChange={handleListChange}
      renderLink={renderLink}
      channelsBadgeCount={wantsHuman.count}
      // An open item (a session, the launcher) carries the page's heading.
      headingLevel={list === "yours" && open ? 2 : 1}
    />
  );

  if (list === "channels") return <ChannelConversations listHeader={head} />;

  return (
    <div className="@container flex h-full min-h-0">
      <div
        className={cn(
          "border-border flex min-h-0 w-80 shrink-0 flex-col border-r",
          open ? "@max-[40rem]:hidden" : "@max-[40rem]:w-full @max-[40rem]:border-r-0",
        )}
      >
        {head}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {/* Until the area has chosen a list, the column says nothing it cannot know. */}
          {list === "yours" && (
            <SessionList activity={sessions} renderLink={renderLink} activeSessionId={activeSessionId} />
          )}
        </div>
      </div>
      <div className={cn("relative flex min-w-0 flex-1 flex-col", !open && "@max-[40rem]:hidden")}>
        {open && (
          <div className="px-2 pt-2 @min-[40rem]:hidden">
            <LinkButton
              href={YOURS}
              variant="ghost"
              size="xs"
              icon={<ArrowLeft className="size-3.5" aria-hidden="true" />}
              renderLink={renderBackLink}
            >
              Conversations
            </LinkButton>
          </div>
        )}
        <div className="relative min-h-0 flex-1 overflow-y-auto">
          {isSessionZone && (
            <div className={cn("h-full", activeSessionId != null && "hidden")} aria-hidden={activeSessionId != null}>
              <SessionLauncher />
            </div>
          )}
          {activeSessionId != null && <SessionPageInner id={activeSessionId} key={activeSessionId} />}
          {!open && list === "yours" && !nothingToChoose && (
            <div className="flex h-full items-center justify-center p-6">
              <EmptyState
                variant="first-use"
                icon={<MessageSquare className="size-8" />}
                title="Choose a session"
                description="Pick one on the left to read it and carry on."
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
