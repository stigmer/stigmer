/**
 * The places that start an agent, and which version each one gets: the
 * pure half of Where it runs. A place is a channel (a chat link, Slack,
 * WhatsApp), a routine, or another agent that lists this one as a
 * subagent. How each picks its version is the server's rule, once:
 *
 *   - a channel or routine resolves the version its reference names each
 *     time a conversation or run starts: empty or `latest` is the agent's
 *     current version, a tag is the version holding the tag then (none
 *     when no version holds it, and every start is refused), and a content
 *     hash is that version (`resolveAgentPin`, the server's
 *     `domain/session/resolve-session-agent.ts`);
 *   - a listing agent keeps the hash its subagent reference was pinned to
 *     when it was saved, until someone presses Update on it
 *     (`../../internal/kept-reference.ts`).
 *
 * Grouping by version puts a tag no version holds first, then the newest
 * version first. Nothing here reads the server: the reads are
 * `useAgentPlaces` and `useNamedVersions`.
 *
 * Pinned by `__tests__/places.test.ts`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { Channel } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/api_pb";
import type { Routine } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/api_pb";

/** How a place picks its version. */
export type VersionPick =
  /** Empty or `latest`: the agent's current version, moving with every save. */
  | { readonly how: "current" }
  /** A tag: the version holding it when each conversation starts. */
  | { readonly how: "tag"; readonly tag: string }
  /** A content hash a channel or routine names: that version, whatever is saved. */
  | { readonly how: "hold"; readonly hash: string }
  /** A listing agent's pin: the version it was saved with, until Update. */
  | { readonly how: "pin"; readonly hash: string };

/** A version reference is a content hash when it is 64 hex characters. */
const CONTENT_HASH = /^[a-f0-9]{64}$/;

/** How a channel's or routine's stored reference picks its version. */
export function pickOf(version: string | undefined): VersionPick {
  const text = (version ?? "").trim();
  if (text === "" || text === "latest") return { how: "current" };
  if (CONTENT_HASH.test(text)) return { how: "hold", hash: text };
  return { how: "tag", tag: text };
}

/** The kind of a channel, as its card names it. */
export type ChannelKind = "chat" | "slack" | "whatsapp";

/** A channel that starts the agent. */
export interface ChannelPlace {
  readonly room: "channels";
  readonly id: string;
  readonly name: string;
  readonly kind: ChannelKind;
  readonly pick: VersionPick;
  readonly channel: Channel;
}

/** A routine that starts the agent. */
export interface RoutinePlace {
  readonly room: "routines";
  readonly id: string;
  readonly name: string;
  readonly pick: VersionPick;
  readonly routine: Routine;
}

/** An agent that lists the agent as a subagent. */
export interface ListerPlace {
  readonly room: "agents";
  readonly id: string;
  readonly name: string;
  readonly pick: VersionPick;
  readonly agent: Agent;
}

/** One place that starts the agent. */
export type WherePlace = ChannelPlace | RoutinePlace | ListerPlace;

/** A place whose version is changed in place: a channel or a routine. */
export type VersionedPlace = ChannelPlace | RoutinePlace;

/** The room a place lives in on Where it runs. */
export type PlaceRoom = WherePlace["room"];

function channelKindOf(channel: Channel): ChannelKind {
  const kind = channel.spec?.type.case;
  return kind === "slack" ? "slack" : kind === "whatsapp" ? "whatsapp" : "chat";
}

/** A channel as a place. */
export function channelPlace(channel: Channel): ChannelPlace {
  return {
    room: "channels",
    id: channel.metadata?.id ?? "",
    name: channel.metadata?.name || channel.metadata?.slug || "",
    kind: channelKindOf(channel),
    pick: pickOf(channel.spec?.agentRef?.version),
    channel,
  };
}

/** A routine as a place. */
export function routinePlace(routine: Routine): RoutinePlace {
  return {
    room: "routines",
    id: routine.metadata?.id ?? "",
    name: routine.metadata?.name || routine.metadata?.slug || "",
    pick: pickOf(routine.spec?.agent?.agentRef?.version),
    routine,
  };
}

/** The pin `lister` holds on the agent `agentId`; empty when it lists it with none. */
export function pinOf(lister: Agent, agentId: string): string {
  const ref = lister.spec?.subagents.find((subagent) => subagent.id === agentId);
  return ref?.version ?? "";
}

/** An agent listing `agentId` as a place. */
export function listerPlace(lister: Agent, agentId: string): ListerPlace {
  return {
    room: "agents",
    id: lister.metadata?.id ?? "",
    name: lister.metadata?.name || lister.metadata?.slug || "",
    pick: { how: "pin", hash: pinOf(lister, agentId) },
    agent: lister,
  };
}

/** The tags and hashes the places name: what the version history must hold to name them all. */
export interface NamedRefs {
  readonly tags: readonly string[];
  readonly hashes: readonly string[];
}

/** The tags and hashes `places` name, each once. */
export function namedRefsOf(places: readonly WherePlace[]): NamedRefs {
  const tags = new Set<string>();
  const hashes = new Set<string>();
  for (const place of places) {
    if (place.pick.how === "tag") tags.add(place.pick.tag);
    else if (place.pick.how !== "current" && place.pick.hash !== "") hashes.add(place.pick.hash);
  }
  return { tags: [...tags], hashes: [...hashes] };
}

/**
 * What the version history says, as far as it is read: the agent's current
 * version, and the version holding a tag (`null` once the whole history is
 * read and none holds it, `undefined` while it may still be on a page not
 * yet read).
 */
export interface VersionFacts {
  readonly current: string;
  readonly holderOf: (tag: string) => string | null | undefined;
}

/** The version a place gets today. */
export type PlaceVersion =
  /** A version, by its hash. */
  | { readonly kind: "version"; readonly hash: string }
  /** A tag no version holds: every conversation it starts is refused. */
  | { readonly kind: "none" }
  /** Not known yet: the history is still being read. */
  | { readonly kind: "unknown" };

/** The version `place` gets today, by the server's rule (see the module header). */
export function versionOfPlace(place: WherePlace, facts: VersionFacts): PlaceVersion {
  const pick = place.pick;
  switch (pick.how) {
    case "current":
      return facts.current === "" ? { kind: "unknown" } : { kind: "version", hash: facts.current };
    case "tag": {
      const holder = facts.holderOf(pick.tag);
      if (holder === undefined) return { kind: "unknown" };
      return holder === null ? { kind: "none" } : { kind: "version", hash: holder };
    }
    case "hold":
    case "pin":
      return pick.hash === "" ? { kind: "unknown" } : { kind: "version", hash: pick.hash };
  }
}

/** The places that get one version (or none, or one not known yet). */
export interface VersionGroup {
  /** The version's hash; `"none"` for a tag no version holds, `"unknown"` while it is read. */
  readonly key: string;
  readonly version: PlaceVersion;
  readonly places: readonly WherePlace[];
}

/**
 * The places grouped by the version each gets: a tag no version holds
 * first, then the newest version first (by `numberOf`, a version the
 * history can't number after those it can), then those not known yet.
 * Within a group, places keep their order.
 */
export function groupByVersion(
  places: readonly WherePlace[],
  facts: VersionFacts,
  numberOf: (hash: string) => number | undefined,
): VersionGroup[] {
  const groups = new Map<string, { version: PlaceVersion; places: WherePlace[] }>();
  for (const place of places) {
    const version = versionOfPlace(place, facts);
    const key = version.kind === "version" ? version.hash : version.kind;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { version, places: [place] });
    else group.places.push(place);
  }
  const rank = (key: string, version: PlaceVersion): number => {
    if (version.kind === "none") return Number.POSITIVE_INFINITY;
    if (version.kind === "unknown") return Number.NEGATIVE_INFINITY;
    return numberOf(key) ?? 0;
  };
  return [...groups.entries()]
    .map(([key, group]) => ({ key, version: group.version, places: group.places }))
    .sort((a, b) => rank(b.key, b.version) - rank(a.key, a.version));
}

/** How many places of each room the list holds. */
export function countByRoom(places: readonly WherePlace[]): Readonly<Record<PlaceRoom, number>> {
  const counts: Record<PlaceRoom, number> = { channels: 0, routines: 0, agents: 0 };
  for (const place of places) counts[place.room] += 1;
  return counts;
}
