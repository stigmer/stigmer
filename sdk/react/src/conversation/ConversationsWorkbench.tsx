"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, MessagesSquare } from "lucide-react";
import { cn } from "@stigmer/design-tokens";
import type { Channel } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import {
  ChannelConversationListFilter,
  type ChannelConversation,
} from "@stigmer/apis/ai/stigmer/agentic/channel/v1/conversation_io_pb";
import { ChannelSendOutcome } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/message_io_pb";
import { channelProviderOf } from "../channel/providers.js";
import { useOrgChannelList } from "../channel/useOrgChannelList.js";
import { EmptyState } from "../empty-state/EmptyState.js";
import { Button } from "../button/Button.js";
import { useIsNarrowerThan } from "../internal/useIsNarrowerThan.js";
import { ConversationAttentionBanner } from "./ConversationAttentionBanner.js";
import { ConversationComposer } from "./ConversationComposer.js";
import { ConversationControlBanner } from "./ConversationControlBanner.js";
import { ConversationListPane, type ConversationIdentity } from "./ConversationListPane.js";
import { ConversationTemplatePickerDialog } from "./ConversationTemplatePickerDialog.js";
import { ConversationTimelineView } from "./ConversationTimelineView.js";
import {
  conversationContactOf,
  conversationLabelOf,
  outboundItemIdOf,
  serviceWindowOf,
} from "./conversationPresentation.js";
import { useConversation } from "./useConversation.js";
import { useConversationList } from "./useConversationList.js";
import {
  useConversationParticipation,
  type ConversationReplyPayload,
} from "./useConversationParticipation.js";
import { useConversationTimeline } from "./useConversationTimeline.js";

/**
 * Context handed to a function-form
 * {@link ConversationsWorkbenchProps.headerAccessory}.
 */
export interface ConversationHeaderContext {
  /**
   * The open conversation's channel, once the org's channel list
   * answers — `null` while it loads. Carries the channel's name (for
   * scope-explicit accessories like the "Channel access" trigger) and
   * `spec.agent_ref` (for navigation), so hosts never re-fetch what the
   * workbench already holds.
   */
  readonly channel: Channel | null;
}

/** Narrower than this (40rem) of its own width, the workbench shows one pane at a time. */
const ONE_PANE_BELOW_PX = 640;

/** Props for {@link ConversationsWorkbench}. */
export interface ConversationsWorkbenchProps {
  /** Organization whose conversations to show. */
  readonly org: string;
  /**
   * The open conversation. Controlled by the host so selection can live
   * in the URL (deep links, reloads, back button).
   */
  readonly selected: ConversationIdentity | null;
  /** Called when the user opens or leaves a conversation. */
  readonly onSelectionChange: (selection: ConversationIdentity | null) => void;
  /**
   * The signed-in staff member's identity account id, when the host
   * knows it — used only for "You have this conversation" copy.
   */
  readonly currentIdentityAccountId?: string;
  /**
   * Rendered in the open conversation's header (the host's seam for
   * page-level actions — e.g. the channel access panel trigger). The
   * function form receives {@link ConversationHeaderContext} so the
   * accessory can name the channel it acts on.
   */
  readonly headerAccessory?:
    | React.ReactNode
    | ((context: ConversationHeaderContext) => React.ReactNode);
  /**
   * Drawn above the conversation list, inside the list's column (the
   * host's seam for what heads the column, e.g. the console's
   * `ConversationsColumnHead`). The column stays one column: the header
   * scrolls with nothing and the list scrolls under it.
   */
  readonly listHeader?: React.ReactNode;
  /**
   * Maps the open conversation's channel to the host's channel surface
   * — the owning agent's Where it runs → Channels (channels have no standalone
   * page). When provided, the header's channel name renders as a link;
   * `null` for a specific channel keeps it plain text. The SDK never
   * assumes a routing scheme.
   */
  readonly channelHref?: (channel: Channel) => string | null;
  /** Frozen instant for deterministic hosts (tests, documentation tours). */
  readonly now?: Date;
  /**
   * Scroll to the reader's own reply when they send one from a scrolled-up
   * position: an accepted send pins the timeline to the latest content and
   * re-engages follow mode, so the reply stays in view when the refetch
   * delivers its real ledger item. Refused sends never pin — the composer
   * restores the draft and there is nothing to show. Default `true` on all
   * three SDK thread surfaces at once (a deliberate exception to opt-in
   * defaults — cross-surface consistency is the point); set `false` to keep
   * today's leave-the-reader-alone behavior.
   *
   * @default true
   */
  readonly scrollOnSend?: boolean;
  /** Additional classes for the workbench container. */
  readonly className?: string;
}

/**
 * The Conversations console surface, fully
 * composed: the org-wide inbox on the left; the open conversation's
 * timeline, participation banners, and staff composer on the right. With
 * none open, the right side asks for a choice only while the list holds one
 * to make; an empty list's own empty state does the explaining.
 *
 * Everything under it is independently importable — hosts that need a
 * different layout compose `ConversationListPane`,
 * `ConversationTimelineView`, the banners, and the hooks directly.
 *
 * Narrower than 640px of its own width it shows one pane at a time: the
 * list, then the chosen conversation with a way back to the list.
 */
export function ConversationsWorkbench({
  org,
  selected,
  onSelectionChange,
  currentIdentityAccountId,
  headerAccessory,
  listHeader,
  channelHref,
  now,
  scrollOnSend = true,
  className,
}: ConversationsWorkbenchProps) {
  const [channelFilter, setChannelFilter] = useState("");
  const [listFilter, setListFilter] = useState(
    ChannelConversationListFilter.channel_conversation_list_filter_unspecified,
  );

  // A chat link's guests are not inbox conversations: the inbox and its
  // filter list the Slack and WhatsApp channels only.
  const { channels: orgChannels } = useOrgChannelList(org || null);
  const channels = useMemo(
    () => orgChannels.filter((c) => c.spec?.type?.case !== "web"),
    [orgChannels],
  );
  const list = useConversationList({
    org: org || null,
    channelId: channelFilter,
    filter: listFilter,
  });
  // A read list with no rows: its own empty state explains, and the detail
  // side asks for no choice there is nothing to make.
  const nothingToChoose = !list.isLoading && list.error === null && list.conversations.length === 0;

  const detail = useConversation(
    selected?.channelId ?? "",
    selected?.conversationKey ?? "",
  );
  const timeline = useConversationTimeline(
    selected?.channelId ?? "",
    selected?.conversationKey ?? "",
  );
  // A command answer is fresher than any in-flight poll on
  // BOTH surfaces rendering this conversation — fan it out to the detail
  // seam (banners, composer state) and the list seam (the inbox row), so
  // your own takeover never lags the inbox.
  const detailApply = detail.applyServerState;
  const listApply = list.applyServerState;
  const adoptConversation = useCallback(
    (fresh: ChannelConversation) => {
      detailApply(fresh);
      listApply(fresh);
    },
    [detailApply, listApply],
  );
  const participation = useConversationParticipation({
    channelId: selected?.channelId ?? "",
    conversationKey: selected?.conversationKey ?? "",
    onConversation: adoptConversation,
  });

  const selectedChannel = useMemo(
    () =>
      selected
        ? channels.find((c) => c.metadata?.id === selected.channelId) ?? null
        : null,
    [channels, selected],
  );
  const descriptor = channelProviderOf(selectedChannel?.spec?.type?.case);

  // The handback guard arms on the row's server-derived
  // awaiting_reply fact — bounce-aware (a staff reply the
  // provider later failed does NOT count as an answer), and platform
  // acknowledgments never stamp it. Never re-derive this from timeline
  // authorship: that derivation read a bounced staff reply as "answered"
  // and went silent in exactly the scenario the guard exists for;
  // the server does not re-derive it either. No loading gap: the Hand back button renders from this
  // same row, so the guard and the control it protects appear together.
  const unansweredCustomer = detail.conversation?.awaitingReply ?? false;

  const composerDisabledReason =
    descriptor && !descriptor.supportsStaffReplies
      ? `Staff replies aren't available on ${descriptor.label} channels yet — the agent keeps serving this conversation.`
      : detail.awaitingCustomer
        ? "The customer hasn't written yet — staff replies unlock with their first message."
        : null;

  // The closed-window forecast, computed fresh on EVERY
  // render — deliberately NOT memoized on [detail.conversation]: the
  // row's reference is intentionally stable across identical polls
  // while the window is wall-clock-anchored, so a memo keyed on
  // the row would freeze this warning forever on a quiet conversation.
  // The 5s detail poll's re-render is the refresh cadence; the workbench
  // test "the 5s detail poll alone carries the advisory over the
  // boundary" is the guard. The advisory names the rule (its one
  // home); the failed tick relays the provider's verdict.
  const serviceWindow = detail.conversation
    ? serviceWindowOf(detail.conversation, descriptor?.id ?? null, now ?? new Date())
    : null;
  // Templates are the lane that SUCCEEDS on a closed window,
  // offered from the persistent affordance beside Send — the advisory
  // points at it in copy only (it is the input's description with zero
  // tab stops; a control inside it would be unreachable context).
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const templatesAvailable =
    (descriptor?.supportsMessageTemplates ?? false) && selectedChannel !== null;
  const composerAdvisory =
    serviceWindow === "closed" && descriptor
      ? `${descriptor.label} closes free-form replies 24 hours after the customer's last message — a reply sent now will probably fail. The window reopens when the customer writes again.${
          templatesAvailable
            ? " Approved templates still deliver — use the template button beside Send."
            : ""
        }`
      : null;

  const handleSelect = useCallback(
    (conversation: ChannelConversation) =>
      onSelectionChange({
        channelId: conversation.channelId,
        conversationKey: conversation.conversationKey,
      }),
    [onSelectionChange],
  );

  // An accepted reply's ledger item is only visible once the next
  // timeline read answers, so the composer's busy state must span
  // click-to-visible, not end at the RPC. The settling record names the
  // item the reply output promised (`ob:<outbound_message_id>`) and the
  // selection it belongs to — carrying the selection makes stale state
  // from a previously open conversation structurally inert (the derived
  // id is null there) instead of needing a reset effect.
  const [replySettling, setReplySettling] = useState<{
    readonly selectionKey: string;
    readonly itemId: string;
  } | null>(null);
  const selectionKey = selected
    ? `${selected.channelId}:${selected.conversationKey}`
    : "";
  const settlingItemId =
    replySettling !== null && replySettling.selectionKey === selectionKey
      ? replySettling.itemId
      : null;
  useEffect(() => {
    if (settlingItemId === null) return;
    if (timeline.items.some((item) => item.itemId === settlingItemId)) {
      setReplySettling(null);
    }
  }, [timeline.items, settlingItemId]);

  // Scroll-on-send: a monotonic counter the timeline
  // view pins on. Lives outside the conversation-keyed column, which is
  // safe by the signal contract: the view initializes to the current value
  // on (re)mount and pins only on increments it observes.
  const [sendPinSignal, setSendPinSignal] = useState(0);

  const handleSend = useCallback(
    async (payload: ConversationReplyPayload) => {
      const output = await participation.reply(payload);
      // The ledger row is committed before reply answers, so one head
      // refresh renders the REAL item (with its true status) — the SDK
      // never fabricates an optimistic item that might misstate what
      // the provider did. Until that item lands, the composer stays
      // busy; even if this refetch fails, the head poll delivers the
      // item and clears the hold. A refusal never settles: it restores
      // the draft for editing, and holding the composer busy would
      // fight the correction its notice asks for.
      if (
        output.outcome !== ChannelSendOutcome.refused &&
        output.outboundMessageId !== ""
      ) {
        setReplySettling({
          selectionKey,
          itemId: outboundItemIdOf(output.outboundMessageId),
        });
        // The reply produced a ledger item to show — pin the timeline so
        // it lands in view (a refusal pins nothing: the draft came back
        // and the reader's position should not move for it).
        setSendPinSignal((n) => n + 1);
      }
      timeline.refetch();
      return output;
    },
    [participation.reply, timeline.refetch, selectionKey],
  );

  // The workbench's own width decides the layout, not the window's: docked
  // in a narrow panel on a wide screen, it is narrow.
  const rootRef = useRef<HTMLDivElement>(null);
  const narrow = useIsNarrowerThan(rootRef, ONE_PANE_BELOW_PX);

  const detailLabel = detail.conversation
    ? conversationLabelOf(detail.conversation, descriptor?.id ?? null)
    : selected?.conversationKey ?? "";
  // The customer's reachable address (e.g. the WhatsApp number a display
  // name hides) — the call-back path belongs beside the channel name.
  const detailContact = detail.conversation
    ? conversationContactOf(detail.conversation, descriptor?.id ?? null)
    : null;
  const channelName = selectedChannel
    ? selectedChannel.metadata?.name || selectedChannel.metadata?.slug
    : null;
  const selectedChannelHref =
    selectedChannel && channelHref ? channelHref(selectedChannel) : null;
  const headerAccessoryNode =
    typeof headerAccessory === "function"
      ? headerAccessory({ channel: selectedChannel })
      : headerAccessory;

  return (
    <div
      ref={rootRef}
      aria-label="Conversations workbench"
      className={cn("stg:flex stg:min-h-0 stg:flex-1", className)}
    >
      {/* Narrower than 640px of its own width, one pane at a time: the
          list until a conversation is chosen, then the conversation with
          the way back. Wider, the two side by side. */}
      {(!narrow || selected === null) && (
      <div
        className={cn(
          "stg:flex stg:min-h-0 stg:min-w-0 stg:flex-col",
          narrow ? "stg:flex-1" : "stg:w-80 stg:shrink-0 stg:border-r stg:border-border",
        )}
      >
      {listHeader}
      <ConversationListPane
        className="stg:min-h-0 stg:flex-1"
        conversations={list.conversations}
        isLoading={list.isLoading}
        error={list.error}
        onRetry={list.refetch}
        hasMore={list.hasMore}
        loadMore={list.loadMore}
        isLoadingMore={list.isLoadingMore}
        channels={channels}
        channelFilter={channelFilter}
        onChannelFilterChange={setChannelFilter}
        filter={listFilter}
        onFilterChange={setListFilter}
        selected={selected}
        onSelect={handleSelect}
        now={now}
      />
      </div>
      )}

      {selected === null ? (
        narrow || nothingToChoose ? null : (
        <div className="stg:flex stg:min-w-0 stg:flex-1 stg:items-center stg:justify-center stg:p-6">
          <EmptyState
            variant="first-use"
            icon={<MessagesSquare className="stg:size-8" />}
            title="Choose a conversation"
            description="Pick one on the left to read it and step in."
          />
        </div>
        )
      ) : (
        // Keyed by conversation identity (`key` remounts are the
        // clean-reset pattern): every open starts a fresh detail column, so
        // auto-scroll opens following at the newest message and the
        // composer's draft and notice can never travel from one customer's
        // conversation into another's. The data hooks live above
        // this column, so the remount refetches nothing; the inbox pane
        // stays outside it so its scroll position and filter survive.
        // Channel ids never contain ":", so the joined key is unambiguous.
        <div
          key={`${selected.channelId}:${selected.conversationKey}`}
          className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col"
        >
          {narrow && (
            <div className="stg:px-2 stg:pt-2">
              <Button variant="ghost" size="xs" icon={<ArrowLeft className="stg:size-3.5" aria-hidden="true" />} onClick={() => onSelectionChange(null)}>
                Conversations
              </Button>
            </div>
          )}
          <div className="stg:flex stg:items-center stg:justify-between stg:gap-2 stg:border-b stg:border-border stg:px-4 stg:py-2.5">
            <div className="stg:min-w-0">
              <h2 className="stg:truncate stg:text-sm stg:font-semibold stg:text-foreground">
                {detailLabel}
              </h2>
              {(detailContact !== null || channelName) && (
                <p className="stg:truncate stg:text-xs stg:text-muted-foreground">
                  {detailContact}
                  {detailContact !== null && channelName && " · "}
                  {channelName &&
                    // The path from a conversation to its channel:
                    // the channel name links to the host's channel surface
                    // when a route exists.
                    (selectedChannelHref ? (
                      <a
                        href={selectedChannelHref}
                        className="stg:hover:text-foreground stg:hover:underline"
                      >
                        {channelName}
                      </a>
                    ) : (
                      channelName
                    ))}
                </p>
              )}
            </div>
            {headerAccessoryNode}
          </div>

          {detail.conversation && (
            <ConversationAttentionBanner
              conversation={detail.conversation}
              participation={participation}
              supportsStaffReplies={descriptor?.supportsStaffReplies ?? true}
            />
          )}
          {detail.conversation && (
            <ConversationControlBanner
              conversation={detail.conversation}
              participation={participation}
              unansweredCustomer={unansweredCustomer}
              supportsStaffReplies={descriptor?.supportsStaffReplies ?? true}
              currentIdentityAccountId={currentIdentityAccountId}
            />
          )}

          <ConversationTimelineView
            items={timeline.items}
            channelId={selected.channelId}
            conversationKey={selected.conversationKey}
            isLoading={timeline.isLoading}
            error={timeline.error}
            hasOlder={timeline.hasOlder}
            loadOlder={timeline.loadOlder}
            isLoadingOlder={timeline.isLoadingOlder}
            provider={descriptor?.id ?? null}
            now={now}
            pinToLatestSignal={scrollOnSend ? sendPinSignal : undefined}
          />

          <ConversationComposer
            onSend={handleSend}
            isSending={
              participation.pendingCommands.has("reply") || settlingItemId !== null
            }
            onOpenTemplatePicker={
              templatesAvailable && composerDisabledReason === null
                ? () => setTemplatePickerOpen(true)
                : undefined
            }
            disabledReason={composerDisabledReason}
            advisory={composerAdvisory}
          />

          {/* Inside the keyed column on purpose: switching conversations
              remounts and closes it, so a half-filled template can never
              travel into another customer's conversation. */}
          {templatesAvailable && (
            <ConversationTemplatePickerDialog
              open={templatePickerOpen}
              onOpenChange={setTemplatePickerOpen}
              channelSlug={selectedChannel?.metadata?.slug ?? ""}
              org={selectedChannel?.metadata?.org ?? ""}
              onSend={handleSend}
              isSending={
                participation.pendingCommands.has("reply") || settlingItemId !== null
              }
            />
          )}
        </div>
      )}
    </div>
  );
}
