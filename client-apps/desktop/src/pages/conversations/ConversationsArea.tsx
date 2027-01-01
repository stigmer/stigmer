// The desktop app's Conversations area, the twin of the web console's: your
// sessions ("Yours") beside your customers' conversations ("From
// channels"), under one column head. It is the layout route around the
// addresses that already exist: `/` (a new session) and `/sessions/:id`
// light Yours, `/conversations/:channelId/:key` lights From channels, and a
// plain `/conversations` takes `?list=` or chooses.

import { useCallback, type ReactNode } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, MessageSquare } from "lucide-react";
import { cn } from "@stigmer/design-tokens";
import { Button, EmptyState } from "@stigmer/react-sdk";
import {
  ConversationsColumnHead,
  SessionList,
  conversationsListForAddress,
  useConversationsListChoice,
  type ConversationsList,
  type NavLinkRenderProps,
} from "@stigmer/react-sdk/console";
import { useWorkspaceActivity, sessionIdOfPath } from "../../shell/workspace-activity";
import { useBackgroundRunAccessory } from "../../shell/background-run";

/**
 * What the area hands its From channels child route: the column head, for
 * the workbench's list column.
 */
export interface ConversationsOutletContext {
  readonly listHeader: ReactNode;
}

/**
 * Conversations: the column head over the list the address names (or the
 * one chosen for a plain address), then that list's open item.
 *
 * From channels is the child route on a `/conversations` address (the kit's
 * workbench, loaded on demand), handed the head for its list column.
 * Yours is drawn here: the head and your sessions on the left (each running
 * session marked), and on the right the child route (the open session, the
 * launcher at `/`) or a prompt to choose. An open item takes the whole area
 * below 1088px of room (the session's 768px beside the column's 320px), and
 * the list alone fills it below 640px; an open item then carries a way back
 * to the list.
 */
export function ConversationsArea() {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { sessions, wantsHuman } = useWorkspaceActivity();
  const activeSessionId = sessionIdOfPath(pathname);
  const renderEntryAccessory = useBackgroundRunAccessory(activeSessionId);

  const list = useConversationsListChoice(conversationsListForAddress(pathname, search), wantsHuman);
  const handleListChange = useCallback((next: ConversationsList) => navigate(`/conversations?list=${next}`), [navigate]);

  // Rows and New session navigate imperatively (buttons): the desktop shell
  // has no meaning for "open in a new tab". Each keeps the kit's classes as
  // given: a row spans the column by its own, New session is a button.
  const renderLink = useCallback(
    ({ href, className, children, entry, "aria-current": ariaCurrent }: NavLinkRenderProps) => (
      <button
        type="button"
        onClick={() => navigate(entry ? `/sessions/${entry.id}` : href)}
        aria-current={ariaCurrent}
        className={className}
      >
        {children}
      </button>
    ),
    [navigate],
  );

  // With no session yet, the list says what a session is, and the right
  // side asks for no choice it cannot offer.
  const nothingToChoose = !sessions.isLoading && sessions.error === null && sessions.entries.length === 0;
  const open = pathname === "/" || activeSessionId !== null;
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

  if (list === "channels") return <Outlet context={{ listHeader: head } satisfies ConversationsOutletContext} />;

  return (
    <div className="@container flex h-full min-h-0">
      <div
        className={cn(
          "flex min-h-0 w-80 shrink-0 flex-col border-r border-border",
          // An open item needs the session viewer's own room beside the
          // column: 48rem keeps its panel beside the conversation
          // (ResizableSplit), plus the column's 20rem. Under 68rem the open
          // item takes the area and the back link returns to the list;
          // with nothing open, the list alone fills the area under 40rem.
          open ? "@max-[68rem]:hidden" : "@max-[40rem]:w-full @max-[40rem]:border-r-0",
        )}
      >
        {head}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {/* Until the area has chosen a list, the column says nothing it cannot know. */}
          {list === "yours" && (
            <SessionList
              activity={sessions}
              renderLink={renderLink}
              activeSessionId={activeSessionId}
              renderEntryAccessory={renderEntryAccessory}
            />
          )}
        </div>
      </div>
      <div className={cn("relative flex min-w-0 flex-1 flex-col", !open && "@max-[40rem]:hidden")}>
        {open && (
          <div className="px-2 pt-2 @min-[68rem]:hidden">
            <Button
              variant="ghost"
              size="xs"
              icon={<ArrowLeft className="size-3.5" aria-hidden="true" />}
              onClick={() => navigate("/conversations?list=yours")}
            >
              Conversations
            </Button>
          </div>
        )}
        <div className="relative min-h-0 flex-1 overflow-y-auto">
          {open ? (
            // The launcher at `/`, or the open session.
            <Outlet />
          ) : (
            list === "yours" &&
            !nothingToChoose && (
              <div className="flex h-full items-center justify-center p-6">
                <EmptyState
                  variant="first-use"
                  icon={<MessageSquare className="size-8" />}
                  title="Choose a session"
                  description="Pick one on the left to read it and carry on."
                />
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
