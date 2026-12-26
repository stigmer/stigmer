"use client";

import { useCallback, useId } from "react";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { MessageSquare, User } from "lucide-react";
import { cn } from "@stigmer/design-tokens";
import { DialogBody, DialogHeader, DialogShell } from "../internal/DialogShell.js";
import { UNSTYLED_LIST } from "../internal/element-resets.js";
import type { Channel } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import type { Session } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { formatRelativeTime } from "../activity/format-relative-time.js";
import { Button } from "../button/Button.js";
import { EmptyState } from "../empty-state/EmptyState.js";
import { ErrorMessage } from "../error/ErrorMessage.js";
import { TruncatedText } from "../internal/truncated-text.js";
import { channelSessionExternalUserKey } from "../session/channelOrigin.js";
import { useChannelSessions } from "./useChannelSessions.js";
import { LoadMoreFooter } from "../internal/LoadMoreFooter.js";

/** Props for {@link ChannelConversationsDialog}. */
export interface ChannelConversationsDialogProps {
  /** Whether the dialog is open. */
  readonly open: boolean;
  /** Called when the dialog requests an open-state change. */
  readonly onOpenChange: (open: boolean) => void;
  /** The channel whose conversations are listed. */
  readonly channel: Channel;
  /**
   * Maps a session id to the host's session route (the console passes
   * `` (id) => `/sessions/${id}` ``). When absent, rows render without
   * links — the SDK never assumes a routing scheme.
   */
  readonly sessionHref?: (sessionId: string) => string;
  /**
   * Names a version of the channel's agent by its hash ("Version 7"):
   * given, each row says the version its conversation ran ("on version
   * 7"). `ChannelsPanel` passes the agent's named versions. When absent,
   * rows say no version.
   */
  readonly versionName?: (versionHash: string) => string;
  /**
   * When `false`, renders as an in-flow open dialog instead of a
   * top-layer modal — for embedding in constrained surfaces
   * (documentation demos, visual tests). Interactive hosts keep the
   * default.
   * @default true
   */
  readonly modal?: boolean;
}

/**
 * Lists the conversations a channel served, newest first: each a session
 * its visitors (a chat link's) or its Slack or WhatsApp runtime started
 * (`session.listByChannel`), as the server lets the reader see them (the
 * channel's owner and the organization's admins).
 *
 * Each row shows the conversation's subject, the external platform user it
 * belongs to (an opaque provider id in v1), the version of the agent it
 * ran when the host names versions (`versionName`), and the last activity
 * time.
 * Rows link to the host's session route, where `SessionViewer` renders the
 * transcript read-only (the observer audience — channel viewers hold
 * `can_view` only, never `can_create_run_in`, which a session grants only
 * its owners and participants).
 *
 * Built on the native `<dialog>` element, matching the SDK's modal
 * convention. Most hosts mount it via {@link ChannelsPanel}'s
 * channel card action.
 */
export function ChannelConversationsDialog({
  open,
  onOpenChange,
  channel,
  sessionHref,
  versionName,
  modal = true,
}: ChannelConversationsDialogProps) {
  const titleId = useId();

  const handleClose = useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      modal={modal}
      width="lg"
      aria-labelledby={titleId}
    >
      {/* Body mounts only while open so each opening fetches fresh. */}
      {open && (
        <ChannelConversationsDialogBody
          titleId={titleId}
          channel={channel}
          sessionHref={sessionHref}
          versionName={versionName}
          onClose={handleClose}
        />
      )}
    </DialogShell>
  );
}

function ChannelConversationsDialogBody({
  titleId,
  channel,
  sessionHref,
  versionName,
  onClose,
}: {
  readonly titleId: string;
  readonly channel: Channel;
  readonly sessionHref?: (sessionId: string) => string;
  readonly versionName?: (versionHash: string) => string;
  readonly onClose: () => void;
}) {
  const channelName =
    channel.metadata?.name || channel.metadata?.slug || "this channel";
  const { sessions, isLoading, error, refetch, hasMore, loadMore, isLoadingMore, loadMoreError } =
    useChannelSessions(channel.metadata?.id ?? "");

  return (
    <div className="stg:flex stg:max-h-[70vh] stg:flex-col">
      <DialogHeader
        id={titleId}
        title="Conversations"
        description={
          <>
            The conversations in {channelName}, newest first
            {versionName !== undefined ? ", each on the version it ran" : ""}. Only the
            ones you may read are listed.
          </>
        }
        closeLabel="Close conversations"
        onClose={onClose}
      />

      <DialogBody className="stg:min-h-0 stg:flex-1 stg:overflow-y-auto stg:pb-5">
        {isLoading ? (
          <ConversationsSkeleton />
        ) : error ? (
          <ErrorMessage error={error} title="Couldn't load the conversations." retry={refetch} />
        ) : sessions.length === 0 ? (
          <EmptyState
            variant="first-use"
            icon={<MessageSquare className="stg:size-8" />}
            title="No conversations yet"
            description="When someone messages this channel, their conversations appear here."
          />
        ) : (
          <ul className={cn(UNSTYLED_LIST, "stg:flex stg:flex-col stg:gap-1")}>
            {sessions.map((session) => (
              <ConversationRow
                key={session.metadata?.id}
                session={session}
                versionName={versionName}
                href={
                  sessionHref && session.metadata?.id
                    ? sessionHref(session.metadata.id)
                    : undefined
                }
              />
            ))}
          </ul>
        )}
        <LoadMoreFooter
          hasMore={hasMore}
          loadMore={loadMore}
          isLoadingMore={isLoadingMore}
          loadMoreError={loadMoreError}
        />
      </DialogBody>
    </div>
  );
}

function ConversationRow({
  session,
  versionName,
  href,
}: {
  readonly session: Session;
  readonly versionName?: (versionHash: string) => string;
  readonly href?: string;
}) {
  const subject = session.spec?.subject || "Untitled conversation";
  const externalUser = channelSessionExternalUserKey(session);
  const lastActivity = lastActivityDate(session);
  // "on version 7", lower case mid-line; a conversation that recorded no
  // version (its agent had none when it started) says none.
  const hash = session.status?.agentVersionHash ?? "";
  const named = versionName !== undefined && hash !== "" ? versionName(hash) : "";
  const version = named !== "" ? `on ${named.charAt(0).toLowerCase()}${named.slice(1)}` : "";

  const content = (
    <>
      <div className="stg:min-w-0 stg:flex-1">
        <TruncatedText
          text={subject}
          className="stg:block stg:text-sm stg:text-foreground"
        />
        {(externalUser || version !== "") && (
          <p className="stg:mt-0.5 stg:flex stg:items-center stg:gap-1 stg:text-xs stg:text-muted-foreground">
            {externalUser && <User aria-hidden="true" className="stg:size-3" />}
            {[externalUser, version].filter(Boolean).join(" \u00b7 ")}
          </p>
        )}
      </div>
      {lastActivity && (
        <span className="stg:shrink-0 stg:text-xs stg:text-muted-foreground">
          {formatRelativeTime(lastActivity)}
        </span>
      )}
    </>
  );

  const rowClass =
    "stg:flex stg:items-center stg:gap-3 stg:rounded-md stg:px-2 stg:py-2 stg:text-left";

  return (
    <li>
      {href ? (
        <a
          href={href}
          className={cn(
            rowClass,
            "stg:hover:bg-accent stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring",
          )}
        >
          {content}
        </a>
      ) : (
        <div className={rowClass}>{content}</div>
      )}
    </li>
  );
}

function ConversationsSkeleton() {
  return (
    <div className="stg:flex stg:flex-col stg:gap-1 stg:p-1">
      {[1, 2, 3].map((i) => (
        <div key={i} className="stg:h-12 stg:animate-pulse stg:rounded-md stg:bg-muted-faint" />
      ))}
    </div>
  );
}

/**
 * The session's last activity: `statusAudit.updatedAt` (bumped on every
 * meaningful status change), falling back to `specAudit.createdAt` —
 * the recent-activity sort key, so the dialog agrees with the server's
 * ordering.
 */
function lastActivityDate(session: Session): Date | null {
  const ts =
    session.status?.audit?.statusAudit?.updatedAt ??
    session.status?.audit?.specAudit?.createdAt;
  return ts ? timestampDate(ts) : null;
}
