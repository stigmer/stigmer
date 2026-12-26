"use client";

// The card of one chat link (a web channel) under an agent's Where it runs →
// Channels: Active or Paused, one line saying who can chat over it and who
// made it when, the on/off switch, the chat link's menu (Edit, Reset link
// on a public link, Delete), given the agent's versions which version it
// runs with Change version, then Conversations (on a public link this
// edition serves) and, when the host knows the link's address, Copy link.
// A public link on an edition that can't serve one (stigmer/stigmer#3071)
// says so.
// It renders in the frame every channel card shares (ChannelCardFrame); a
// chat link can always serve, so the switch is always there for an editor.

import { useCallback } from "react";
import { Copy, MoreHorizontal, Pencil, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "../button/Button.js";
import { appendLinkToken, chatPath, getUserMessage } from "@stigmer/client";
import type { Channel } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import { toast } from "../feedback/toast.js";
import { ActionMenu } from "../action-menu/index.js";
import { Switch } from "../switch/Switch.js";
import { useCheckPermission } from "../grant/useCheckPermission.js";
import { useCopyResource } from "../resource-detail/useCopyResource.js";
import { useRotateChannelLink } from "../chat-link/useRotateChannelLink.js";
import {
  chatLinkAudienceFromProto,
  webConfigOf,
  webLinkTokenOf,
} from "../chat-link/webChannelDraft.js";
import { useDeploymentMode } from "@stigmer/react-core";
import type { NamedVersions } from "../agent/where/useNamedVersions.js";
import { ChannelCardFrame, ChannelStatePill } from "./ChannelCardFrame.js";
import { ChannelVersionRow } from "./ChannelVersionRow.js";
import { useOptionalOrg } from "../organization/OrgProvider.js";
import { cardLine, chatLinkFor, madeWords } from "./cardLine.js";
import { publicChatLinksAvailable } from "./providers.js";
import { CHAT_LINK_TYPE } from "./channelTypes.js";
import { useSaveChannel } from "./useSaveChannel.js";

/** Props for {@link ChatLinkCard}. */
export interface ChatLinkCardProps {
  /** The chat link: a channel of the `web` type. */
  readonly channel: Channel;
  /**
   * Builds the absolute public chat URL from the channel's id; the host
   * owns its public origin. Absent, the copied link is the relative
   * `/chat/<channel id>`. `null` when the host knows no address the link
   * opens at: the card then offers no Copy link, and the dialog behind Edit
   * says where to copy it.
   */
  readonly buildChatLinkUrl?: ((channelId: string) => string) | null;
  /** Opens the chat-link dialog on this link. */
  readonly onEditClick: () => void;
  /** Asks to delete this link (the panel confirms). */
  readonly onDeleteClick: () => void;
  /** Refreshes the list after a change this card made. */
  readonly refetch: () => void;
  /**
   * The agent's versions, named: given, the card says which version each
   * new conversation starts on, under its row.
   */
  readonly versions?: NamedVersions;
  /** Opens Change version, offered to someone the server lets edit the channel. */
  readonly onChangeVersion?: () => void;
  /**
   * Opens the link's conversations. Offered on a public link this edition
   * serves: the server ties a guest's conversation to its link, and a
   * member's conversation over a members' link to no channel, so a
   * members' link would always list none. Without it the card offers no
   * Conversations.
   */
  readonly onViewConversations?: () => void;
}

/** One chat link's card. */
export function ChatLinkCard({
  channel,
  buildChatLinkUrl,
  onEditClick,
  onDeleteClick,
  refetch,
  versions,
  onChangeVersion,
  onViewConversations,
}: ChatLinkCardProps) {
  const meta = channel.metadata;
  const id = meta?.id ?? "";
  const name = meta?.name || meta?.slug || "—";
  const enabled = channel.spec?.enabled ?? false;
  const audience = chatLinkAudienceFromProto(webConfigOf(channel)?.audience);
  // A public link needs guest tokens, which only Stigmer Cloud mints: one
  // made elsewhere (through the API) says it can't serve its visitors.
  const mode = useDeploymentMode();
  const publicLinks = publicChatLinksAvailable(mode);
  // Only a guest's conversation carries its link (the guest token's
  // channel), so only a served public link has conversations to list
  // until a member's is tied to its link too (stigmer/stigmer#4161).
  const listsConversations = audience === "public" && publicLinks;
  // The organization a members' link is for, by name when the page holds it.
  const orgs = useOptionalOrg();
  const channelOrg = meta?.org ?? "";
  const orgName =
    [orgs?.activeOrg, ...(orgs?.orgs ?? [])].find(
      (org) => org != null && channelOrg !== "" && (org.metadata?.id === channelOrg || org.metadata?.slug === channelOrg),
    )?.metadata?.name ?? "";

  const { copy } = useCopyResource();
  const { update, isPending } = useSaveChannel();
  const { rotateLink, isPending: isRotating } = useRotateChannelLink(id);

  // Decided here (not via nested permission wrappers) so the menu is
  // hidden entirely when the viewer can do nothing to this link; an empty
  // menu is worse than none. Permissive in OSS, so local single-user sees
  // all.
  const { allowed: canEdit } = useCheckPermission(
    { kind: "channel", id },
    "can_edit",
  );
  const { allowed: canDelete } = useCheckPermission(
    { kind: "channel", id },
    "can_delete",
  );

  // The copied URL carries the link token on a public link (an org
  // audience is gated by membership, not the token): a secret, so the card
  // never shows it.
  const copyUrl = (() => {
    if (buildChatLinkUrl === null) return null;
    const base = (buildChatLinkUrl ?? chatPath)(id);
    return audience === "org" ? base : appendLinkToken(base, webLinkTokenOf(channel));
  })();

  // On/off names `spec.enabled` alone, so the switch can never wipe
  // origins, messages, credential bindings or an API-set run override.
  const handleToggleEnabled = useCallback(
    async (next: boolean) => {
      try {
        await update(channel, { enabled: next });
        toast.success(next ? "Chat link resumed" : "Chat link paused");
        refetch();
      } catch (err) {
        toast.error(getUserMessage(err));
      }
    },
    [update, channel, refetch],
  );

  const handleResetLink = useCallback(async () => {
    try {
      await rotateLink();
      toast.success("Link reset — the old link no longer works");
      refetch();
    } catch (err) {
      toast.error(getUserMessage(err));
    }
  }, [rotateLink, refetch]);

  return (
    <ChannelCardFrame
      Icon={CHAT_LINK_TYPE.Icon}
      typeLabel={CHAT_LINK_TYPE.label}
      name={name}
      state={
        enabled ? (
          <ChannelStatePill label="Active" tone="success" />
        ) : (
          <ChannelStatePill label="Paused" tone="muted" />
        )
      }
      line={cardLine(chatLinkFor(audience, mode, orgName), madeWords(channel))}
      details={
        audience === "public" && !publicLinks ? (
          <p className="stg:mt-0.5 stg:text-xs stg:text-muted-foreground">
            {"This server can\u2019t let its visitors in. Edit it to make it for people signed in."}
          </p>
        ) : undefined
      }
      acts={
        <>
          {onViewConversations !== undefined && listsConversations && (
            <Button
              variant="outline"
              size="xs"
              onClick={onViewConversations}
              aria-label={`Conversations in ${name}`}
              data-cursor-target="channel-conversations"
            >
              Conversations
            </Button>
          )}
          {copyUrl !== null && (
            <Button
              variant="outline"
              size="xs"
              icon={<Copy className="stg:size-3" aria-hidden="true" />}
              onClick={() => void copy(copyUrl, "Link")}
              aria-label={`Copy link for ${name}`}
            >
              Copy link
            </Button>
          )}
        </>
      }
      controls={
        <>
          {canEdit && (
            <Switch
              checked={enabled}
              onCheckedChange={(next) => void handleToggleEnabled(next)}
              disabled={isPending}
              aria-label={`Turn ${name} ${enabled ? "off" : "on"}`}
            />
          )}
          {(canEdit || canDelete) && (
            <ActionMenu>
              <ActionMenu.Trigger aria-label={`Actions for ${name}`}>
                <MoreHorizontal className="stg:size-4" />
              </ActionMenu.Trigger>
              <ActionMenu.Content>
                {canEdit && (
                  <ActionMenu.Item icon={<Pencil />} onSelect={onEditClick}>
                    Edit
                  </ActionMenu.Item>
                )}
                {/* The menu closes on select and a toast reports the
                    outcome; `disabled` guards a re-fire if the menu is
                    reopened mid-flight. */}
                {canEdit && audience === "public" && (
                  <ActionMenu.Item
                    icon={<RotateCcw />}
                    disabled={isRotating}
                    onSelect={() => void handleResetLink()}
                  >
                    Reset link
                  </ActionMenu.Item>
                )}
                {canEdit && canDelete && <ActionMenu.Separator />}
                {canDelete && (
                  <ActionMenu.Item
                    icon={<Trash2 />}
                    variant="destructive"
                    onSelect={onDeleteClick}
                  >
                    {CHAT_LINK_TYPE.deleteLabel}
                  </ActionMenu.Item>
                )}
              </ActionMenu.Content>
            </ActionMenu>
          )}
        </>
      }
    >
      {versions !== undefined && (
        <ChannelVersionRow channel={channel} versions={versions} canEdit={canEdit} onChangeVersion={onChangeVersion} />
      )}
    </ChannelCardFrame>
  );
}
