"use client";

/**
 * Everywhere: every place the viewer can see that starts the agent, grouped
 * by the version each one gets today, so the person about to save a change
 * sees who gets it and when. A tag no version holds is its own group, first.
 * Below the groups: the line for code that names the agent (the server
 * keeps no record of that code, so it is said, not listed), what a save
 * does, and what a delete takes with it. A guest sees their own
 * organization's places only, and is told whose the rest are.
 *
 * Pinned by `../__tests__/AgentDetailView.where.test.tsx`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import type { ReactNode } from "react";
import { Bot, ChevronRight, Clock, Code, Link2, MessageSquare } from "lucide-react";
import { makerName } from "../../internal/maker-name.js";
import { Button } from "../../button/Button.js";
import { RoomHead } from "../quality/RoomHead.js";
import type { WhereRoom } from "../agent-tabs.js";
import { groupByVersion, type PlaceRoom, type WherePlace } from "./places.js";
import type { AgentPlaces, PlaceRead } from "./useAgentPlaces.js";
import { HowWords, LoadingRows, VersionLabel, WhereCard, WhereNotice } from "./WhereParts.js";
import {
  LISTERS_UNSUPPORTED,
  ROOM_OF_PLACE,
  SAVE_MOVES,
  kindWordOf,
  plural,
  routineIsOn,
  scheduleWords,
  seenWords,
} from "./where-words.js";

/** How many places a group shows before "And N more", when the agent runs in many. */
const GROUP_CAP_MANY = 4;
/** From how many places a group is capped. */
const MANY_PLACES = 12;

/** Props for {@link EverywhereRoom}. */
export interface EverywhereRoomProps {
  readonly places: AgentPlaces;
  /** Opens another room, at a place when one is given. */
  readonly onOpenRoom: (room: WhereRoom, placeId?: string) => void;
  /** Opens the agent's delete; the line's "Delete…" is offered only with it. */
  readonly onDelete?: () => void;
}

/** A link-styled button inside a sentence. */
function InlineLink({ onClick, children }: { readonly onClick: () => void; readonly children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="stg:cursor-pointer stg:text-foreground stg:underline stg:underline-offset-2 stg:hover:text-muted-foreground"
    >
      {children}
    </button>
  );
}

function PlaceIcon({ place }: { readonly place: WherePlace }) {
  const icon = "stg:mt-0.5 stg:size-4 stg:shrink-0 stg:text-muted-foreground";
  if (place.room === "routines") return <Clock aria-hidden className={icon} />;
  if (place.room === "agents") return <Bot aria-hidden className={icon} />;
  return place.kind === "chat" ? <Link2 aria-hidden className={icon} /> : <MessageSquare aria-hidden className={icon} />;
}

/** The second line of a row: its kind, a routine's schedule, a listing agent's maker. */
function rowDetail(place: WherePlace): string {
  const kind = kindWordOf(place);
  if (place.room === "routines") {
    return `${kind} · ${scheduleWords(place.routine)}${routineIsOn(place.routine) ? "" : " · off"}`;
  }
  if (place.room === "agents") {
    const maker = makerName(place.agent.status?.audit?.specAudit?.createdBy);
    return maker !== "" ? `${kind} · made by ${maker}` : kind;
  }
  return kind;
}

function PlaceRow({
  place,
  places,
  onOpenRoom,
}: {
  readonly place: WherePlace;
  readonly places: AgentPlaces;
  readonly onOpenRoom: EverywhereRoomProps["onOpenRoom"];
}) {
  return (
    <button
      type="button"
      onClick={() => onOpenRoom(ROOM_OF_PLACE[place.room], place.id)}
      className="stg:grid stg:w-full stg:cursor-pointer stg:grid-cols-[1rem_minmax(0,1fr)_1rem] stg:items-start stg:gap-x-3 stg:gap-y-1 stg:border-t stg:border-border stg:px-4 stg:py-2.5 stg:text-left stg:hover:bg-accent stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-inset stg:focus-visible:ring-ring stg:@min-[37rem]/detail:grid-cols-[1rem_minmax(0,1fr)_auto_1rem]"
    >
      <PlaceIcon place={place} />
      <span className="stg:flex stg:min-w-0 stg:flex-col">
        <span className="stg:truncate stg:text-sm stg:font-medium stg:text-foreground">{place.name}</span>
        <span className="stg:truncate stg:text-xs stg:text-muted-foreground">{rowDetail(place)}</span>
      </span>
      {/* How it picks its version: under the name on a phone, to the right from sm up. */}
      <span className="stg:col-start-2 stg:row-start-2 stg:text-sm stg:text-foreground stg:@min-[37rem]/detail:col-start-3 stg:@min-[37rem]/detail:row-start-1 stg:@min-[37rem]/detail:max-w-xs stg:@min-[37rem]/detail:text-right">
        <HowWords place={place} named={places.versions} short />
      </span>
      <ChevronRight aria-hidden className="stg:col-start-3 stg:row-start-1 stg:mt-0.5 stg:size-4 stg:text-muted-foreground stg:@min-[37rem]/detail:col-start-4" />
    </button>
  );
}

const ROOM_NOUN: Readonly<Record<PlaceRoom, string>> = { channels: "channel", routines: "routine", agents: "agent" };
const ROOM_LINK: Readonly<Record<PlaceRoom, string>> = { channels: "channels", routines: "routines", agents: "other agents" };
const FAILED_NOUN: Readonly<Record<PlaceRoom, string>> = { channels: "channels", routines: "routines", agents: "other agents" };

/** The first room whose read failed, with its read. */
function failedRoom(places: AgentPlaces): { room: PlaceRoom; read: PlaceRead } | undefined {
  const rooms: PlaceRoom[] = ["channels", "routines", "agents"];
  for (const room of rooms) {
    const read = places[room];
    if (read.error !== null) return { room, read };
  }
  return undefined;
}

/** The Everywhere room (the module header). */
export function EverywhereRoom({ places, onOpenRoom, onDelete }: EverywhereRoomProps) {
  const head = (
    <RoomHead
      title="Everywhere it runs"
      line="Every place you can see that starts this agent, grouped by the version each one gets today."
    />
  );
  const loading = places.channels.isLoading || places.routines.isLoading || places.agents.isLoading;
  if (loading && places.count === 0) {
    return (
      <>
        {head}
        <LoadingRows rows={3} label="Loading the places that start this agent" />
      </>
    );
  }

  const { viewer, versions } = places;
  const failed = failedRoom(places);
  const counted = {
    channels: places.channels.places === null || viewer.guest ? null : places.channels.places.length,
    routines: places.routines.places === null || viewer.guest ? null : places.routines.places.length,
    agents: places.agents.places === null ? null : places.agents.places.length,
  };
  const seen = viewer.guest
    ? `Places in ${viewer.here ?? "your organization"} you can see: ${seenWords(counted) || "none"}. ${viewer.owner ?? "The agent\u2019s organization"}\u2019s own channels and routines belong to ${viewer.owner ?? "it"} and aren\u2019t shown here.`
    : `Places you can see: ${seenWords(counted)}. Routines you can\u2019t see aren\u2019t counted.`;

  const groups = groupByVersion(places.all, versions, versions.numberOf);
  const cap = places.count >= MANY_PLACES ? GROUP_CAP_MANY : Number.POSITIVE_INFINITY;
  const noVersion = versions.versions.length === 0 && !versions.isLoading;

  const goes = (() => {
    if (viewer.guest || places.channels.places === null || places.routines.places === null) return null;
    const ch = places.channels.places.length;
    const rt = places.routines.places.length;
    const listers = places.agents.places ?? [];
    if (ch === 0 && rt === 0 && listers.length === 0) return null;
    const takes = [ch > 0 ? plural(ch, "channel") : null, rt > 0 ? plural(rt, "routine") : null].filter(Boolean).join(" and ");
    return (
      <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
        {takes !== "" && `Deleting this agent deletes ${takes} with it.`}
        {listers.length > 0 &&
          ` It\u2019s refused while ${listers.length === 1 ? listers[0]!.name : `${listers.length} other agents`} ${listers.length === 1 ? "lists" : "list"} it.`}
        {onDelete !== undefined && (
          <>
            {" "}
            <InlineLink onClick={onDelete}>Delete…</InlineLink>
          </>
        )}
      </p>
    );
  })();

  return (
    <>
      {head}
      {failed !== undefined && (
        <WhereNotice
          tone={failed.read.unsupported ? "plain" : "fail"}
          acts={
            failed.read.unsupported ? undefined : (
              <Button variant="outline" size="xs" onClick={failed.read.refetch}>
                Try again
              </Button>
            )
          }
        >
          {failed.read.unsupported ? (
            <p className="stg:m-0">
              <span className="stg:font-medium">{LISTERS_UNSUPPORTED}</span>{" "}
              <span className="stg:text-muted-foreground">The agents that use it aren&apos;t counted; everything else is below.</span>
            </p>
          ) : (
            <>
              <p className="stg:m-0">
                <span className="stg:font-medium">Couldn&apos;t read this agent&apos;s {FAILED_NOUN[failed.room]}.</span>{" "}
                <span>Stigmer didn&apos;t answer.</span>
              </p>
              <p className="stg:m-0 stg:text-muted-foreground">The rest is below and works. Nothing was lost: only this read failed.</p>
            </>
          )}
        </WhereNotice>
      )}
      {(places.count > 0 || viewer.guest || failed !== undefined) && <p className="stg:m-0 stg:text-sm">{seen}</p>}
      {groups.map((group) => {
        const shown = group.places.slice(0, cap);
        const more = group.places.length - shown.length;
        const rooms = (["channels", "routines", "agents"] as const)
          .map((room) => [room, group.places.filter((place) => place.room === room).length] as const)
          .filter(([, count]) => count > 0);
        return (
          <WhereCard key={group.key} label={group.version.kind === "none" ? "No such version" : undefined}>
            <div className="stg:flex stg:flex-wrap stg:items-baseline stg:justify-between stg:gap-2 stg:bg-muted stg:px-4 stg:py-2 stg:text-sm">
              <VersionLabel version={group.version} named={versions} />
              <span className="stg:text-xs stg:text-muted-foreground">
                {group.version.kind === "none"
                  ? "every conversation it starts is refused"
                  : rooms.map(([room, count]) => plural(count, ROOM_NOUN[room])).join(", ")}
              </span>
            </div>
            {shown.map((place) => (
              <PlaceRow key={`${place.room}:${place.id}`} place={place} places={places} onOpenRoom={onOpenRoom} />
            ))}
            {more > 0 && (
              <p className="stg:m-0 stg:border-t stg:border-border stg:px-4 stg:py-2 stg:text-sm stg:text-muted-foreground">
                And {more} more:{" "}
                {rooms.map(([room], index) => (
                  <span key={room}>
                    {index > 0 && ", "}
                    <InlineLink onClick={() => onOpenRoom(ROOM_OF_PLACE[room])}>{ROOM_LINK[room]}</InlineLink>
                  </span>
                ))}
                .
              </p>
            )}
          </WhereCard>
        );
      })}
      {groups.length === 0 && failed === undefined && (
        <WhereCard>
          <div className="stg:flex stg:flex-col stg:gap-1 stg:px-4 stg:py-3 stg:text-sm">
            <p className="stg:m-0">{viewer.guest ? `Nothing in ${viewer.here ?? "your organization"} runs it yet.` : "Nothing runs it yet."}</p>
            <p className="stg:m-0 stg:text-muted-foreground">
              Conversations started from its page, the command line or the API run it. To have it answer somewhere on its own, give it a{" "}
              <InlineLink onClick={() => onOpenRoom("channels")}>channel</InlineLink>, a{" "}
              <InlineLink onClick={() => onOpenRoom("routines")}>routine</InlineLink>, or{" "}
              <InlineLink onClick={() => onOpenRoom("in-app")}>put it in your app</InlineLink>.
            </p>
          </div>
        </WhereCard>
      )}
      <WhereCard>
        <div className="stg:flex stg:gap-3 stg:px-4 stg:py-3 stg:text-sm">
          <Code aria-hidden className="stg:mt-0.5 stg:size-4 stg:shrink-0 stg:text-muted-foreground" />
          <p className="stg:m-0">
            <span className="stg:font-medium">Code that names this agent</span>{" "}
            <span className="stg:text-muted-foreground">
              (your app, the API, the command line) gets the version it asks for. The code{" "}
              <InlineLink onClick={() => onOpenRoom("in-app")}>In your app</InlineLink> hands you asks for the current one.
            </span>
          </p>
        </div>
      </WhereCard>
      {!noVersion && <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">{SAVE_MOVES}</p>}
      {goes}
    </>
  );
}
