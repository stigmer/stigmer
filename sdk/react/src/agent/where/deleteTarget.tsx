"use client";

/**
 * What the agent page's delete shows, from the page's one read of the
 * places: what goes with the agent (its channels and routines by name; the
 * delete cascades both, `agent/controller.ts` on the server, routines the
 * viewer can't see included), and, when an agent the viewer can see lists
 * it as a subagent, the refusal the server would give, so the dialog keeps
 * its question, says why it can't go yet under it and holds Delete, rather
 * than offer Delete only to refuse it. The server's guard
 * (`guard-unlisted.ts`) keeps to the agent's own organization, so only that
 * organization's listers refuse it: a guest's read lists their own
 * organization's agents, which the guard never asks about. The places are
 * named only once both reads have answered; while one is still reading, or
 * failed, or is the agent's organization's (a guest's), the line says the
 * channels and routines go with it without naming them.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { makerName } from "../../internal/maker-name.js";
import type { AgentDeleteTarget } from "../useAgentDelete.js";
import type { VersionedPlace } from "./places.js";
import type { AgentPlaces, PlaceRead } from "./useAgentPlaces.js";

/** A place as "Goes with it" names its kind: "Slack channel", "chat link", "routine". */
function goesKind(place: VersionedPlace): string {
  if (place.room === "routines") return "routine";
  return place.kind === "chat" ? "chat link" : place.kind === "slack" ? "Slack channel" : "WhatsApp channel";
}

/** What "Goes with it" can say: the places by name, or why it can't name them. */
type Goes =
  | { readonly named: readonly VersionedPlace[] }
  | { readonly unnamed: string };

/** The channels and routines by name once both reads answered; otherwise why they aren't named. */
function goesOf(places: AgentPlaces): Goes {
  const reads: readonly PlaceRead<VersionedPlace>[] = [places.channels, places.routines];
  if (reads.some((read) => read.notTheirs)) {
    const owner = places.viewer.owner ?? "its organization";
    return { unnamed: `Its channels and routines in ${owner} go with it.` };
  }
  if (reads.some((read) => read.error !== null)) {
    return { unnamed: "Its channels and routines go with it. This page couldn\u2019t read which." };
  }
  if (reads.some((read) => read.places === null)) {
    return { unnamed: "Its channels and routines go with it. This page is still reading which." };
  }
  return { named: reads.flatMap((read) => read.places ?? []) };
}

function GoesWithIt({ goes }: { readonly goes: Goes }) {
  return (
    <div className="stg:flex stg:flex-col stg:gap-2">
      <div className="stg:flex stg:flex-col stg:gap-1 stg:rounded-md stg:bg-muted stg:px-3 stg:py-2.5">
        <p className="stg:m-0 stg:text-xs stg:font-medium stg:text-muted-foreground">Goes with it</p>
        {"unnamed" in goes ? (
          <p className="stg:m-0 stg:text-sm">{goes.unnamed}</p>
        ) : goes.named.length === 0 ? (
          <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">Nothing else.</p>
        ) : (
          goes.named.map((place) => (
            <p key={place.id} className="stg:m-0 stg:text-sm">
              {place.name} <span className="stg:text-muted-foreground">· {goesKind(place)}</span>
            </p>
          ))
        )}
      </div>
      {"named" in goes && (
        <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">Routines you can&apos;t see go with it too.</p>
      )}
    </div>
  );
}

/** The page's delete target for `agent`, with what goes and, when a visible agent lists it, opened refused. */
export function deleteTargetOf(agent: Agent, places: AgentPlaces): AgentDeleteTarget {
  const name = agent.metadata?.name || agent.metadata?.slug || "this agent";
  const content = <GoesWithIt goes={goesOf(places)} />;
  // Only the agent's own organization's listers refuse it (the server's guard).
  const listers = places.viewer.guest ? [] : (places.agents.places ?? []);
  if (listers.length === 0) return { id: agent.metadata?.id ?? "", name, content };
  const maker = makerName(listers[0].agent.status?.audit?.specAudit?.createdBy);
  const names = listers.map((place) => place.name).join(", ");
  return {
    id: agent.metadata?.id ?? "",
    name,
    content,
    // Under the question, which keeps its sentence and what goes with it.
    refused: {
      title: `Can\u2019t delete it yet: ${names} ${listers.length === 1 ? "lists" : "list"} it as a subagent.`,
      description: `Remove it there first${maker !== "" ? `, or ask ${maker}` : ""}.`,
    },
  };
}
