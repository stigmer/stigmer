"use client";

/**
 * An agent's Where it runs: everywhere it runs, and which version each
 * place gets. It answers the question a person has before saving a change:
 * who gets it, and when? Five rooms (the kit's `DetailRooms`, one group):
 * Everywhere, every place grouped by the version it gets; In your app, the
 * setup that puts its chat in the builder's own product
 * ({@link InAppTab}); Channels, its chat links, Slack and WhatsApp
 * ({@link ChannelsPanel}); Routines, the routines that run it; and Other
 * agents, the agents that hand work to it. Each room's count is a muted
 * tally from the page's one read of the places (`useAgentPlaces`), the
 * same the tab's badge and the Versions tab read; a room that couldn't be
 * read carries a warning while the others stay usable.
 *
 * The open room, and the place a row under Everywhere opened, are the
 * caller's when it passes `place` with `onPlaceChange`, as Quality's are.
 *
 * Pinned by `__tests__/AgentDetailView.where.test.tsx`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { useEffect, useState } from "react";
import { Bot, Clock, Code, MapPin, MessageSquare } from "lucide-react";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { Channel } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import type { RenderLink } from "../button/LinkButton.js";
import { InAppTab, type InAppLinks } from "../app-handover/InAppTab.js";
import { ChannelsPanel } from "../channel/ChannelsPanel.js";
import type { UseChannelListReturn } from "../channel/useChannelList.js";
import { DetailRooms, type DetailRoom, type DetailRoomMark } from "../resource-detail/DetailRooms.js";
import { WHERE_ROOMS, isWhereRoom, type WhereRoom } from "./agent-tabs.js";
import { RoomHead } from "./quality/RoomHead.js";
import { EverywhereRoom } from "./where/EverywhereRoom.js";
import { OtherAgentsRoom } from "./where/OtherAgentsRoom.js";
import { RoutinesRoom } from "./where/RoutinesRoom.js";
import type { AgentPlaces, PlaceRead } from "./where/useAgentPlaces.js";
import { WhereCard } from "./where/WhereParts.js";
import { WHERE_ROOM_LABELS, plural } from "./where/where-words.js";

/** Where Where it runs is open: a room, and the place in it a row under Everywhere opened. */
export interface WherePlaceOpen {
  readonly room: WhereRoom;
  /** The id of the channel, routine or agent drawn marked. */
  readonly focus?: string;
}

/** Props for {@link AgentWhereTab}. */
export interface AgentWhereTabProps {
  readonly agent: Agent;
  /** The page's one read of the places ({@link useAgentPlaces}). */
  readonly places: AgentPlaces;
  /** The page's one read of the agent's channels, the one `places` was read from. */
  readonly channelList: UseChannelListReturn;
  /** The viewer may edit the agent. */
  readonly editable: boolean;
  /** Where the tab is open; controlled when given with {@link onPlaceChange}. */
  readonly place?: WherePlaceOpen;
  readonly onPlaceChange?: (place: WherePlaceOpen) => void;
  /** In your app's settings links; the room is drawn without them, saying what it is for. */
  readonly inApp?: InAppLinks;
  /** Opens the agent's delete, given only to someone the server lets delete it; Everywhere's "Delete…" is offered only with it. */
  readonly onDelete?: () => void;
  /** Opens a listing agent's page. */
  readonly onAgentClick?: (ref: { org: string; slug: string }) => void;
  /** A routine's address, for the New routine form's "Open it". */
  readonly routineHref?: (org: string, slug: string) => string;
  readonly renderLink?: RenderLink;
  readonly buildChatLinkUrl?: (channelId: string) => string;
  readonly channelAppsHref?: string;
  readonly sessionHref?: (sessionId: string) => string;
  readonly onConnectExternal?: (channel: Channel | null) => void;
}

/** The docs page on putting an agent's chat in your own app, for a host that hands over no setup of its own. */
const EMBED_DOCS_URL = "https://stigmer.ai/docs/getting-started/embed-agent";

const ROOM_ICON: Readonly<Record<WhereRoom, typeof MapPin>> = {
  everywhere: MapPin,
  "in-app": Code,
  channels: MessageSquare,
  routines: Clock,
  agents: Bot,
};

const ROOM_NOUN: Readonly<Record<"channels" | "routines" | "agents", string>> = {
  channels: "channel",
  routines: "routine",
  agents: "agent",
};

/** A room's mark: its tally, or a warning when its read failed. */
function markOf(room: "channels" | "routines" | "agents", read: PlaceRead): DetailRoomMark | undefined {
  if (read.error !== null && !read.unsupported) return { kind: "warning", say: "couldn\u2019t be read" };
  const count = read.places?.length ?? 0;
  if (read.notTheirs || count === 0) return undefined;
  return { kind: "tally", text: String(count), say: plural(count, ROOM_NOUN[room]) };
}

/** Scrolls the place a row under Everywhere opened into view, once its room is drawn. */
function useRevealPlace(room: WhereRoom, focus: string | undefined) {
  useEffect(() => {
    if (focus === undefined) return;
    document.getElementById(`where-place-${focus}`)?.scrollIntoView?.({ block: "nearest" });
  }, [room, focus]);
}

/** Where it runs (the module header). */
export function AgentWhereTab({
  agent,
  places,
  channelList,
  editable,
  place,
  onPlaceChange,
  inApp,
  onDelete,
  onAgentClick,
  routineHref,
  renderLink,
  buildChatLinkUrl,
  channelAppsHref,
  sessionHref,
  onConnectExternal,
}: AgentWhereTabProps) {
  const controlled = place !== undefined && onPlaceChange !== undefined;
  const [own, setOwn] = useState<WherePlaceOpen>({ room: "everywhere" });
  const open = controlled ? place : own;
  const move = (next: WherePlaceOpen) => (controlled ? onPlaceChange(next) : setOwn(next));
  useRevealPlace(open.room, open.focus);

  const rooms: DetailRoom[] = WHERE_ROOMS.map((room) => {
    const Icon = ROOM_ICON[room];
    const mark = room === "channels" || room === "routines" || room === "agents" ? markOf(room, places[room]) : undefined;
    return { id: room, label: WHERE_ROOM_LABELS[room], icon: <Icon />, ...(mark !== undefined ? { mark } : {}) };
  });
  const { viewer } = places;

  return (
    <DetailRooms
      label="Where it runs"
      groups={[{ rooms }]}
      room={open.room}
      onRoomChange={(room) => move({ room: isWhereRoom(room) ? room : "everywhere" })}
    >
      {(room) => {
        switch (room) {
          case "in-app":
            return inApp !== undefined ? (
              <InAppTab agent={agent} links={inApp} versions={places.versions} onOpenChannels={() => move({ room: "channels" })} />
            ) : (
              <>
                <RoomHead title="In your app" line="What puts this agent's chat in your own product." />
                <WhereCard>
                  <p className="stg:m-0 stg:px-4 stg:py-3 stg:text-sm stg:text-muted-foreground">
                    Your app&apos;s backend signs each of your users in and hands them this agent&apos;s chat, which names it as{" "}
                    <span className="stg:font-mono">{agent.metadata?.slug}</span>.{" "}
                    <a href={EMBED_DOCS_URL} target="_blank" rel="noreferrer" className="stg:text-foreground stg:underline stg:underline-offset-2">
                      Put the agent in your app
                    </a>{" "}
                    walks through it.
                  </p>
                </WhereCard>
              </>
            );
          case "channels":
            return viewer.guest ? (
              <>
                <RoomHead title="Channels" line="Each new conversation in a channel starts on the version the channel names." />
                <WhereCard>
                  <p className="stg:m-0 stg:px-4 stg:py-3 stg:text-sm stg:text-muted-foreground">
                    A channel runs an agent of its own organization, so {viewer.owner ?? "the agent\u2019s organization"}&apos;s channels
                    aren&apos;t shown in {viewer.here ?? "your organization"}.
                  </p>
                </WhereCard>
              </>
            ) : (
              <ChannelsPanel
                agent={agent}
                buildChatLinkUrl={buildChatLinkUrl}
                channelAppsHref={channelAppsHref}
                sessionHref={sessionHref}
                onConnectExternal={onConnectExternal}
                channelList={channelList}
                versions={places.versions}
                {...(open.focus !== undefined ? { focus: open.focus } : {})}
              />
            );
          case "routines":
            return (
              <RoutinesRoom
                agent={agent}
                places={places}
                editable={editable}
                focus={open.focus}
                routineHref={routineHref}
                renderLink={renderLink}
              />
            );
          case "agents":
            return <OtherAgentsRoom agent={agent} places={places} focus={open.focus} onAgentClick={onAgentClick} />;
          default:
            return (
              <EverywhereRoom
                places={places}
                onOpenRoom={(next, focus) => move({ room: next, ...(focus !== undefined ? { focus } : {}) })}
                {...(onDelete !== undefined ? { onDelete } : {})}
              />
            );
        }
      }}
    </DetailRooms>
  );
}
