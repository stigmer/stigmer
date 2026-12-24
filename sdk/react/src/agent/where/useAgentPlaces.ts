"use client";

/**
 * Every place the viewer can see that starts an agent, read once for the
 * agent's page: its channels (the page's own channel read, shared with the
 * channel cards), the routines that run it, and the agents of the viewer's
 * organization that list it as a subagent (`agent.listBySubagent`). The
 * tab's badge, every room of Where it runs and the Versions tab's lines
 * read this one set, so their counts agree.
 *
 * Each read goes to its end, as the channel read does; past the SDK's cap
 * a read fails rather than hand a cut list on, and its room says it
 * couldn't be read while the others stay usable. A server older than the
 * listers' read answers it UNIMPLEMENTED: that room says the server needs
 * an update, and the rest works.
 *
 * Channels and routines live in the agent's own organization, so a guest
 * (someone whose active organization the agent is shared with) is shown
 * none: their rooms say whose they are. A guest's Other agents are their
 * own organization's.
 *
 * Pinned by `../__tests__/AgentDetailView.where.test.tsx`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { useCallback, useMemo } from "react";
import { create } from "@bufbuild/protobuf";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { ListAgentsBySubagentRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/io_pb";
import { ListRoutinesByAgentRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/io_pb";
import type { Routine } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/api_pb";
import { useStigmer } from "@stigmer/react-core";
import { LIST_PAGE_MAX, readEveryPage, useFetch } from "@stigmer/react-core/internal";
import type { UseChannelListReturn } from "../../channel/useChannelList.js";
import { isUnimplemented } from "../../internal/isUnimplemented.js";
import type { AgentViewer } from "../useAgentViewer.js";
import {
  channelPlace,
  countByRoom,
  listerPlace,
  namedRefsOf,
  routinePlace,
  type ChannelPlace,
  type ListerPlace,
  type PlaceRoom,
  type RoutinePlace,
  type WherePlace,
} from "./places.js";
import { useNamedVersions, type NamedVersions } from "./useNamedVersions.js";

/** One room's read, of its own kind of place. */
export interface PlaceRead<P extends WherePlace = WherePlace> {
  /** The room's places; `null` while the first read is in flight or after it failed. */
  readonly places: readonly P[] | null;
  readonly isLoading: boolean;
  /** Why the read failed; `null` while it hasn't. */
  readonly error: Error | null;
  /** The server doesn't have this read yet (an older Stigmer). */
  readonly unsupported: boolean;
  /** Not read for this viewer: a guest's channels and routines are the agent's organization's. */
  readonly notTheirs: boolean;
  readonly refetch: () => void;
}

/** Return value of {@link useAgentPlaces}. */
export interface AgentPlaces {
  readonly channels: PlaceRead<ChannelPlace>;
  readonly routines: PlaceRead<RoutinePlace>;
  readonly agents: PlaceRead<ListerPlace>;
  /** Every place read so far, channels, then routines, then agents. */
  readonly all: readonly WherePlace[];
  /** How many places of each room were read. */
  readonly counts: Readonly<Record<PlaceRoom, number>>;
  /** How many places were read in all. */
  readonly count: number;
  /** `true` while a room is still read or couldn't be: the count is then at least this many. */
  readonly isLowerBound: boolean;
  /** Names the versions the places get. */
  readonly versions: NamedVersions;
  /** Who is looking. */
  readonly viewer: AgentViewer;
  /** Reads every room and the history again. */
  readonly refetch: () => void;
}

const NO_ROUTINES: Routine[] = [];
const NO_AGENTS: Agent[] = [];

function roomRead<P extends WherePlace>(
  items: readonly P[],
  read: { isLoading: boolean; error: Error | null; refetch: () => void },
  notTheirs = false,
): PlaceRead<P> {
  const unsupported = read.error !== null && isUnimplemented(read.error);
  return {
    places: notTheirs ? [] : read.isLoading || read.error !== null ? null : items,
    isLoading: !notTheirs && read.isLoading,
    error: notTheirs ? null : read.error,
    unsupported,
    notTheirs,
    refetch: read.refetch,
  };
}

/**
 * @param agent       The agent whose places are read; nothing is read while it is `null`.
 * @param channelList The page's one read of the agent's channels.
 * @param viewer      Who is looking ({@link useAgentViewer}).
 */
export function useAgentPlaces(agent: Agent | null, channelList: UseChannelListReturn, viewer: AgentViewer): AgentPlaces {
  const stigmer = useStigmer();
  const agentId = agent?.metadata?.id ?? "";
  const agentOrg = agent?.metadata?.org ?? "";
  const guest = viewer.guest;

  const routinesRead = useFetch(
    agentId !== "" && !guest
      ? () =>
          readEveryPage((pageToken) =>
            stigmer.routine.listByAgent(
              create(ListRoutinesByAgentRequestSchema, { agentId, org: agentOrg, pageSize: LIST_PAGE_MAX, pageToken }),
            ),
          )
      : null,
    [agentId, agentOrg, guest, stigmer],
    NO_ROUTINES,
  );

  const listersOrg = viewer.orgId;
  const listersRead = useFetch(
    agentId !== "" && listersOrg !== ""
      ? () =>
          readEveryPage((pageToken) =>
            stigmer.agent.listBySubagent(
              create(ListAgentsBySubagentRequestSchema, { agentId, org: listersOrg, pageSize: LIST_PAGE_MAX, pageToken }),
            ),
          )
      : null,
    [agentId, listersOrg, stigmer],
    NO_AGENTS,
  );

  const channelPlaces = useMemo(() => channelList.channels.map(channelPlace), [channelList.channels]);
  const routinePlaces = useMemo(() => routinesRead.data.map(routinePlace), [routinesRead.data]);
  const listerPlaces = useMemo(
    () => listersRead.data.map((lister) => listerPlace(lister, agentId)),
    [listersRead.data, agentId],
  );

  const channels = roomRead(channelPlaces, channelList, guest);
  const routines = roomRead(routinePlaces, routinesRead, guest);
  const agents = roomRead(listerPlaces, listersRead);

  const all = useMemo(
    () => [...(channels.places ?? []), ...(routines.places ?? []), ...(agents.places ?? [])],
    [channels.places, routines.places, agents.places],
  );
  const counts = useMemo(() => countByRoom(all), [all]);
  const named = useMemo(() => namedRefsOf(all), [all]);
  const versions = useNamedVersions(
    agentOrg || null,
    agent?.metadata?.slug || null,
    agent?.status?.versionHash ?? "",
    named,
  );

  const refetchChannels = channelList.refetch;
  const refetchRoutines = routinesRead.refetch;
  const refetchListers = listersRead.refetch;
  const refetchVersions = versions.refetch;
  const refetch = useCallback(() => {
    refetchChannels();
    refetchRoutines();
    refetchListers();
    refetchVersions();
  }, [refetchChannels, refetchRoutines, refetchListers, refetchVersions]);

  return {
    channels,
    routines,
    agents,
    all,
    counts,
    count: all.length,
    isLowerBound: [channels, routines, agents].some((read) => read.places === null),
    versions,
    viewer,
    refetch,
  };
}
