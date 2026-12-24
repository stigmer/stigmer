"use client";

import { useCallback, useMemo, useState, type ReactNode } from "react";
import { ChevronDown, MessagesSquare, Plus } from "lucide-react";
import { cn } from "@stigmer/design-tokens";
import { chatPath } from "@stigmer/client";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { Channel } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import { ChannelInstallState } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/status_pb";
import { toast } from "../feedback/toast.js";
import { Button } from "../button/Button.js";
import { EmptyState } from "../empty-state/EmptyState.js";
import { ErrorMessage } from "../error/ErrorMessage.js";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../internal/menu.js";
import { useChannelAppList } from "../channel-app/useChannelAppList.js";
import { ConfirmDialog } from "../resource-detail/ConfirmDialog.js";
import { useConfirmAction } from "../resource-detail/useConfirmAction.js";
import { EditResourceYamlDialog } from "../manifest/EditResourceYamlDialog.js";
import { useDeploymentMode } from "@stigmer/react-core";
import { CloudFeatureNotice } from "../internal/CloudFeatureNotice.js";
import { ChatLinkDialog } from "../chat-link/ChatLinkDialog.js";
import { ChannelConversationsDialog } from "./ChannelConversationsDialog.js";
import { ChannelCredentialsDialog } from "./ChannelCredentialsDialog.js";
import { ChannelRunConfigDialog } from "./ChannelRunConfigDialog.js";
import { ChannelTemplatesDialog } from "./ChannelTemplatesDialog.js";
import { ChatLinkCard } from "./ChatLinkCard.js";
import { ConnectSlackDialog } from "./ConnectSlackDialog.js";
import { ConnectWhatsAppDialog } from "./ConnectWhatsAppDialog.js";
import { CHANNEL_TYPES } from "./channelTypes.js";
import {
  CHANNEL_PROVIDERS,
  channelInstallsAvailable,
  channelProviderOf,
  publicChatLinksAvailable,
  type ChannelProviderDescriptor,
} from "./providers.js";
import { RoomHead } from "../agent/quality/RoomHead.js";
import { ChangeVersionDialog } from "../agent/where/ChangeVersionDialog.js";
import { channelPlace, namedRefsOf } from "../agent/where/places.js";
import { useNamedVersions, type NamedVersions } from "../agent/where/useNamedVersions.js";
import {
  channelPresentationOf,
  DEFAULT_CHANNEL_PRESENTATION,
} from "./providerPresentation.js";
import {
  ADD_CHANNEL_NEEDS_CLOUD,
  useAddChannelOptions,
  type AddChannelOption,
} from "./useAddChannelOptions.js";
import { useChannelList, type UseChannelListReturn } from "./useChannelList.js";
import { useDeleteChannel } from "./useDeleteChannel.js";
import { installStateOf, VendorChannelCard } from "./VendorChannelCard.js";

/** Props for {@link ChannelsPanel}. */
export interface ChannelsPanelProps {
  /** The agent whose channels are managed. */
  readonly agent: Agent;
  /**
   * Builds the absolute public chat URL for a chat link from its channel
   * id (`metadata.id`, the one identity a link carries). The host owns
   * URL construction: its configured public origin may differ from the
   * rendering origin (e.g. the desktop app). When omitted, links fall back
   * to the relative `/chat/<channel id>`.
   */
  readonly buildChatLinkUrl?: (channelId: string) => string;
  /**
   * When provided, connect actions for redirect-style providers (Slack)
   * delegate to the host instead of running the in-app popup flow. For
   * hosts whose webview cannot open popups (the desktop app): the
   * delegate typically opens the web console in the system browser.
   * Called with the channel being (re)connected, or `null` for a
   * brand-new connection. Direct-install providers (WhatsApp) always
   * connect in-app — their flow is a plain API call with nothing for a
   * popup to do — so they never invoke the delegate.
   */
  readonly onConnectExternal?: (channel: Channel | null) => void;
  /**
   * Where the host manages Channel Apps (the console passes
   * `/settings/channel-apps`). Threaded to the connect dialog's
   * "Register a channel app" affordance; absent, the affordance
   * degrades to plain guidance text.
   */
  readonly channelAppsHref?: string;
  /**
   * Maps a session id to the host's session route (the console passes
   * `` (id) => `/sessions/${id}` ``). Threaded to each vendor card's
   * Sessions dialog so rows link to the read-only transcript; absent, the
   * rows render without links (the SDK never assumes a routing scheme).
   */
  readonly sessionHref?: (sessionId: string) => string;
  /**
   * The agent's channels as the host already reads them
   * (`useChannelList(agent id, agent org)`), so the panel and the rest of
   * the host's page show one list: every add, edit and delete made here
   * refetches it. Absent, the panel reads its own.
   */
  readonly channelList?: UseChannelListReturn;
  /**
   * The agent's versions, named, as the host already reads them (Where it
   * runs passes its one read). Absent, the panel reads its own. Each card
   * says which version it runs from them.
   */
  readonly versions?: NamedVersions;
  /** The id of the channel to draw marked, as a row under Everywhere opened it. */
  readonly focus?: string;
  /** Additional CSS class names. */
  readonly className?: string;
}

/**
 * Every channel of an agent in one list — its chat links, Slack
 * workspaces and WhatsApp numbers — rendered as the agent detail view's
 * Where it runs → Channels.
 *
 * One card per channel, in the frame every type shares: the type's mark
 * and label, the channel's name, its state, its on/off switch where it can
 * serve, and its menu. A chat link ({@link ChatLinkCard}) shows its link,
 * audience and Active/Paused; a Slack or WhatsApp channel
 * ({@link VendorChannelCard}) shows its install state and serving app, and
 * serves only when installed and on. Every card says which version of the
 * agent each new conversation starts on, and offers Change version to
 * someone the server lets edit that channel.
 *
 * Adding runs through one affordance for every type
 * ({@link useAddChannelOptions}): with channels listed, one "Add channel"
 * menu; on an empty tab, one visible button per type, where a newcomer
 * chooses. A chat link opens the chat-link dialog ({@link ChatLinkDialog});
 * Slack and WhatsApp open their connect dialogs. Vendor installs need
 * Stigmer Cloud ({@link channelInstallsAvailable}), and so do public chat
 * links ({@link publicChatLinksAvailable}); elsewhere one notice says what
 * this server can do instead. Channels always live in the agent's own
 * org, so no org selector is needed.
 *
 * Self-contained: owns its dialogs, its confirmation prompts, and its
 * refetch-after-mutation — hosts render it with the agent plus their
 * routing seams.
 *
 * This is an SDK component — embeddable by platform builders.
 */
export function ChannelsPanel({
  agent,
  buildChatLinkUrl,
  onConnectExternal,
  channelAppsHref,
  sessionHref,
  channelList,
  versions,
  focus,
  className,
}: ChannelsPanelProps) {
  const agentId = agent.metadata?.id ?? "";
  // Channels are same-org by invariant; scope the list to the agent's org.
  // A host that passes its own read is the one read (an empty id skips this one).
  const ownList = useChannelList(channelList ? "" : agentId, agent.metadata?.org ?? "");
  const { channels, isLoading, error, refetch } = channelList ?? ownList;

  // One fetch for all vendor cards: a channel's spec.app_ref carries only
  // the slug, but the app's name is the bot name members @mention — the
  // label worth showing.
  const { channelApps } = useChannelAppList(agent.metadata?.org || null);

  // The add bar, per type: the server's create bar, the edition, and the
  // host's hand-off for redirect-style installs.
  const { canAdd, options: addOptions } = useAddChannelOptions(agent, {
    onConnectExternal,
  });
  const mode = useDeploymentMode();
  const installsAvailable = channelInstallsAvailable(mode);
  const publicLinks = publicChatLinksAvailable(mode);

  // Which version each channel runs: the host's read of the versions, or
  // the panel's own, naming the tags and versions its channels name.
  const named = useMemo(() => namedRefsOf(channels.map(channelPlace)), [channels]);
  const ownVersions = useNamedVersions(
    versions ? null : agent.metadata?.org || null,
    versions ? null : agent.metadata?.slug || null,
    agent.status?.versionHash ?? "",
    named,
  );
  const namedVersions = versions ?? ownVersions;
  const [changingVersion, setChangingVersion] = useState<Channel | null>(null);

  const { deleteChannel } = useDeleteChannel();
  const { confirmState, confirm, handleConfirm, handleCancel } =
    useConfirmAction();

  // One chat-link dialog mount serves both flows: creating a new link, or
  // editing the chosen one.
  const [chatLinkEditor, setChatLinkEditor] = useState<
    | { readonly mode: "create" }
    | { readonly mode: "edit"; readonly channel: Channel }
    | null
  >(null);

  // One connect dialog mount serves both vendor flows: connecting the
  // chosen channel, or creating a new one and connecting it in the same
  // session. The provider picks which dialog renders.
  const [connecting, setConnecting] = useState<
    | { readonly mode: "create"; readonly provider: ChannelProviderDescriptor }
    | { readonly mode: "reconnect"; readonly channel: Channel }
    | null
  >(null);

  // The channel whose tool-credential bindings are being edited.
  const [editingCredentials, setEditingCredentials] =
    useState<Channel | null>(null);

  // The channel whose conversations are being viewed (read-only
  // channel-session observability for the channel's viewers).
  const [viewingConversations, setViewingConversations] =
    useState<Channel | null>(null);

  // The channel whose provider message templates are being viewed (the
  // business-messaging diagnosis surface).
  const [viewingTemplates, setViewingTemplates] =
    useState<Channel | null>(null);

  // The channel being edited as YAML (the kind-agnostic manifest flow).
  const [editingYaml, setEditingYaml] = useState<Channel | null>(null);
  const [editingRunConfig, setEditingRunConfig] = useState<Channel | null>(null);

  const handleConnect = useCallback(
    (channel: Channel | null, provider: ChannelProviderDescriptor) => {
      // Only redirect-style installs need the host hand-off (they open a
      // popup the desktop webview cannot); direct installs are a plain
      // API call and run in-app everywhere.
      if (provider.installStyle === "redirect" && onConnectExternal) {
        onConnectExternal(channel);
        return;
      }
      setConnecting(
        channel ? { mode: "reconnect", channel } : { mode: "create", provider },
      );
    },
    [onConnectExternal],
  );

  const handleAdd = useCallback(
    (option: AddChannelOption) => {
      const provider = option.type.provider;
      if (provider === null) {
        setChatLinkEditor({ mode: "create" });
        return;
      }
      handleConnect(null, provider);
    },
    [handleConnect],
  );

  const handleDelete = useCallback(
    async (channel: Channel) => {
      const name = channel.metadata?.name || channel.metadata?.slug || "this channel";
      const isChatLink = channel.spec?.type?.case === "web";
      const id = channel.metadata?.id ?? "";
      // The dialog deletes or disconnects: it waits while the server
      // answers and says a failure in place.
      const act = {
        action: async () => {
          await deleteChannel(id);
        },
        failureTitle: isChatLink ? "Couldn't delete the chat link." : `Couldn't disconnect ${name}.`,
      };
      const done = await confirm(
        isChatLink
          ? {
              ...act,
              title: "Delete chat link?",
              description:
                `The link ${chatPath(channel.metadata?.id ?? "")} stops working ` +
                "immediately — including for visitors mid-conversation — and its " +
                "configuration (origins, messages, credential bindings) is gone. " +
                "To stop serving while keeping the configuration, turn it off instead.",
              confirmLabel: "Delete",
              variant: "destructive",
            }
          : {
              ...act,
              title: "Disconnect channel?",
              description: (
                channelPresentationOf(channel.spec?.type?.case) ??
                DEFAULT_CHANNEL_PRESENTATION
              ).disconnectDescription(name),
              confirmLabel: "Disconnect",
              variant: "destructive",
            },
      );
      if (!done) return;
      toast.success(isChatLink ? "Chat link deleted" : "Channel disconnected");
      refetch();
    },
    [confirm, deleteChannel, refetch],
  );

  // Whether a vendor card's Connect/Reconnect is actionable here: installs
  // need the hosted runtime, but redirect-style providers can still hand
  // off to the host (the desktop → system-browser path).
  const connectAvailableFor = useCallback(
    (provider: ChannelProviderDescriptor) =>
      installsAvailable ||
      (provider.installStyle === "redirect" && !!onConnectExternal),
    [installsAvailable, onConnectExternal],
  );

  // Off Stigmer Cloud one notice says what this server can do instead, to
  // someone who may add a channel, or when the list holds a vendor channel
  // this edition can't connect; a reader of a tab of chat links reads no
  // reasons about what they can't add.
  const showOffCloudNotice =
    !publicLinks &&
    (canAdd ||
      channels.some((c) => {
        const typeCase = c.spec?.type?.case;
        if (typeCase === "web") return false;
        const provider = channelProviderOf(typeCase) ?? CHANNEL_PROVIDERS[0];
        return installStateOf(c) !== ChannelInstallState.installed && !connectAvailableFor(provider);
      }));

  // The types this edition can't add, named in the notice's first sentence.
  const needCloud = addOptions.filter((o) => o.reason === ADD_CHANNEL_NEEDS_CLOUD).map((o) => o.type.label);

  const head = (
    <RoomHead
      title={!isLoading && !error && channels.length > 0 ? `${channels.length} ${channels.length === 1 ? "channel" : "channels"}` : "Channels"}
      line="Each new conversation in a channel starts on the version the channel names. Conversations under way keep theirs."
      {...(!isLoading && !error && channels.length > 0 && canAdd ? { aside: <AddChannelMenu options={addOptions} onAddClick={handleAdd} /> } : {})}
    />
  );

  if (isLoading) {
    return (
      <div className={cn("stg:flex stg:flex-col stg:gap-3", className)}>
        {head}
        <LoadingSkeleton />
      </div>
    );
  }

  if (error) {
    return (
      <div className={cn("stg:flex stg:flex-col stg:gap-3", className)}>
        {head}
        <ErrorMessage error={error} title="Couldn't load the channels." retry={refetch} />
      </div>
    );
  }

  // The provider of the in-flight connect flow: chosen by the user in
  // create mode, the channel's own on a reconnect. Unknown cases (a
  // newer server) fall back to the default provider, matching the card.
  const connectingProvider =
    connecting === null
      ? null
      : connecting.mode === "create"
        ? connecting.provider
        : channelProviderOf(connecting.channel.spec?.type?.case) ??
          CHANNEL_PROVIDERS[0];

  return (
    <div className={cn("stg:flex stg:flex-col stg:gap-3", className)}>
      {head}
      {showOffCloudNotice && (
        // One string, so the notice heads it with what needs the cloud and
        // says below what this server does instead.
        <CloudFeatureNotice>
          {`${needCloud.length > 0 ? `${needCloud.join(" and ")} ${needCloud.length === 1 ? "needs" : "need"} Stigmer Cloud. ` : ""}This server can make chat links. A chat link here is for ${mode === "local" ? "people signed in to this server" : "the organization\u2019s members"}; it can\u2019t be opened by anyone with the link, so it offers no embed line.`}
        </CloudFeatureNotice>
      )}

      {channels.length === 0 ? (
        <ChannelEmptyState
          options={canAdd ? addOptions : []}
          onAddClick={handleAdd}
          cloudSaid={showOffCloudNotice}
        />
      ) : (
        <>
          <div className="stg:flex stg:flex-col stg:gap-2">
            {channels.map((channel) => {
              const id = channel.metadata?.id ?? "";
              const placed = (card: ReactNode) => (
                <div key={id} id={`where-place-${id}`} className={cn("stg:rounded-xl", focus === id && "stg:ring-2 stg:ring-ring")}>
                  {card}
                </div>
              );
              if (channel.spec?.type?.case === "web") {
                return placed(
                  <ChatLinkCard
                    channel={channel}
                    buildChatLinkUrl={buildChatLinkUrl}
                    onEditClick={() => setChatLinkEditor({ mode: "edit", channel })}
                    onDeleteClick={() => void handleDelete(channel)}
                    refetch={refetch}
                    versions={namedVersions}
                    onChangeVersion={() => setChangingVersion(channel)}
                  />,
                );
              }
              // A type this UI does not know yet (a newer server) renders
              // on the default provider's card rather than not at all.
              const cardProvider =
                channelProviderOf(channel.spec?.type?.case) ??
                CHANNEL_PROVIDERS[0];
              return placed(
                <VendorChannelCard
                  agent={agent}
                  channel={channel}
                  channelApps={channelApps}
                  connectAvailable={connectAvailableFor(cardProvider)}
                  onConnectClick={() => handleConnect(channel, cardProvider)}
                  onDeleteClick={() => void handleDelete(channel)}
                  onEditCredentials={() => setEditingCredentials(channel)}
                  onViewConversations={() => setViewingConversations(channel)}
                  onViewTemplates={() => setViewingTemplates(channel)}
                  onEditYaml={() => setEditingYaml(channel)}
                  onEditRunConfig={() => setEditingRunConfig(channel)}
                  refetch={refetch}
                  versions={namedVersions}
                  onChangeVersion={() => setChangingVersion(channel)}
                />,
              );
            })}
          </div>
        </>
      )}

      {chatLinkEditor && (
        <ChatLinkDialog
          open
          onOpenChange={(open) => {
            if (!open) setChatLinkEditor(null);
          }}
          agent={agent}
          channel={chatLinkEditor.mode === "edit" ? chatLinkEditor.channel : undefined}
          buildChatLinkUrl={buildChatLinkUrl}
          onChannelsChanged={refetch}
        />
      )}

      {connecting && connectingProvider?.id === "whatsapp" ? (
        <ConnectWhatsAppDialog
          open
          onOpenChange={(open) => {
            if (!open) setConnecting(null);
          }}
          agent={agent}
          channel={connecting.mode === "reconnect" ? connecting.channel : undefined}
          onChannelsChanged={refetch}
          channelAppsHref={channelAppsHref}
        />
      ) : connecting ? (
        <ConnectSlackDialog
          open
          onOpenChange={(open) => {
            if (!open) setConnecting(null);
          }}
          agent={agent}
          channel={connecting.mode === "reconnect" ? connecting.channel : undefined}
          onChannelsChanged={refetch}
          channelAppsHref={channelAppsHref}
        />
      ) : null}

      {editingCredentials && (
        <ChannelCredentialsDialog
          open
          onOpenChange={(open) => {
            if (!open) setEditingCredentials(null);
          }}
          agent={agent}
          channel={editingCredentials}
          onSaved={refetch}
        />
      )}

      {viewingConversations && (
        <ChannelConversationsDialog
          open
          onOpenChange={(open) => {
            if (!open) setViewingConversations(null);
          }}
          channel={viewingConversations}
          sessionHref={sessionHref}
        />
      )}

      {viewingTemplates && (
        <ChannelTemplatesDialog
          open
          onOpenChange={(open) => {
            if (!open) setViewingTemplates(null);
          }}
          channel={viewingTemplates}
          // The dialog's not-proactive teaching state routes to the
          // panel's own YAML editor — the one place the grant can be
          // set today.
          onEditYaml={() => {
            const channel = viewingTemplates;
            setViewingTemplates(null);
            setEditingYaml(channel);
          }}
        />
      )}

      {editingYaml && (
        <EditResourceYamlDialog
          open
          onOpenChange={(open) => {
            if (!open) setEditingYaml(null);
          }}
          resource={editingYaml}
          onApplied={refetch}
        />
      )}

      {editingRunConfig && (
        <ChannelRunConfigDialog
          open
          onOpenChange={(open) => {
            if (!open) setEditingRunConfig(null);
          }}
          channel={editingRunConfig}
          onSaved={refetch}
        />
      )}

      {changingVersion && (
        <ChangeVersionDialog
          agent={agent}
          place={channelPlace(changingVersion)}
          named={namedVersions}
          onClose={() => setChangingVersion(null)}
          onSaved={() => {
            setChangingVersion(null);
            refetch();
          }}
        />
      )}

      <ConfirmDialog
        state={confirmState}
        onConfirm={handleConfirm}
        onCancel={handleCancel}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Adding a channel
// ---------------------------------------------------------------------------

/**
 * The heading's "Add channel" menu: one item per type, each with the
 * stable cursor target its empty-state button carries. A type this viewer
 * cannot add here stays listed, disabled, with the reason beneath it, so
 * the menu says what exists and why it is out of reach.
 */
function AddChannelMenu({
  options,
  onAddClick,
}: {
  readonly options: readonly AddChannelOption[];
  readonly onAddClick: (option: AddChannelOption) => void;
}) {
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="outline"
            size="xs"
            icon={<Plus className="stg:size-3" />}
            data-cursor-target="add-channel"
          />
        }
      >
        Add channel
        <ChevronDown className="stg:size-3" aria-hidden="true" />
      </MenuTrigger>
      <MenuContent align="end" className="stg:w-auto stg:min-w-56">
        {options.map((option) => (
          <MenuItem
            key={option.type.id}
            disabled={!option.available}
            onClick={() => onAddClick(option)}
            data-cursor-target={option.type.addCursorTarget}
            className="stg:items-start"
          >
            <option.type.Icon className="stg:mt-0.5 stg:size-4" />
            <span className="stg:flex stg:flex-col">
              <span>{option.type.label}</span>
              {option.reason && (
                <span className="stg:text-xs stg:text-muted-foreground">
                  {option.reason}
                </span>
              )}
            </span>
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

// ---------------------------------------------------------------------------
// Empty + loading states
// ---------------------------------------------------------------------------

function ChannelEmptyState({
  options,
  onAddClick,
  cloudSaid,
}: {
  /** Every type with its availability; empty when the viewer may add none. */
  readonly options: readonly AddChannelOption[];
  readonly onAddClick: (option: AddChannelOption) => void;
  /** The panel's notice already says what needs Stigmer Cloud: not said twice. */
  readonly cloudSaid: boolean;
}) {
  const available = options.filter((o) => o.available);
  // Unavailable types are named in one sentence per reason, never as
  // disabled buttons: a newcomer reads what exists and what it needs.
  const unavailableNotes = [
    ...new Set(
      options
        .filter((o) => !o.available && !(cloudSaid && o.reason === ADD_CHANNEL_NEEDS_CLOUD))
        .map((o) => o.reason),
    ),
  ].map((reason) => {
    const labels = options
      .filter((o) => !o.available && o.reason === reason)
      .map((o) => o.type.label);
    // "Needs Stigmer Cloud" reads as "Slack and WhatsApp need Stigmer Cloud."
    const verb = labels.length > 1 ? "need " : "needs ";
    return `${labels.join(" and ")} ${(reason ?? "").replace(/^Needs /, verb)}.`;
  });
  return (
    <EmptyState
      variant="first-use"
      icon={<MessagesSquare />}
      title="No channels yet."
      description="A channel lets people chat with it where they already are: a chat link to send or embed, Slack, or WhatsApp. Each one names the version it runs."
    >
      {/* Rendered via the children slot (not `action`) so each button can
          carry its docs-demo cursor target, which EmptyState's action
          config does not thread through. One visible button per type: an
          empty tab is where a newcomer chooses. */}
      {available.length > 0 && (
        <span className="stg:flex stg:flex-wrap stg:items-center stg:justify-center stg:gap-2">
          {available.map((o) => (
            <Button
              key={o.type.id}
              variant="primary"
              icon={<o.type.Icon className="stg:size-3" />}
              onClick={() => onAddClick(o)}
              data-cursor-target={o.type.addCursorTarget}
            >
              {o.type.addLabel}
            </Button>
          ))}
        </span>
      )}
      {unavailableNotes.length > 0 && available.length > 0 && (
        <span className="stg:mt-2 stg:block stg:text-xs stg:text-muted-foreground">
          {unavailableNotes.join(" ")}
        </span>
      )}
    </EmptyState>
  );
}

function LoadingSkeleton() {
  return (
    <div className="stg:flex stg:flex-col stg:gap-2 stg:py-4">
      {[1, 2].map((i) => (
        <div key={i} className="stg:h-20 stg:animate-pulse stg:rounded-lg stg:bg-muted-faint" />
      ))}
    </div>
  );
}
