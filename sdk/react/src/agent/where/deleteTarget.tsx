"use client";

/**
 * What the agent page's delete shows, from the page's one read of the
 * places: what goes with the agent (its channels and routines by name; the
 * delete cascades both, `agent/controller.ts` on the server, routines the
 * viewer can't see included), and, when an agent the viewer can see lists
 * it as a subagent, the refusal the server would give, so the dialog opens
 * refused rather than offer Delete only to refuse it. The server's guard
 * (`guard-unlisted.ts`) keeps to the agent's own organization, as the read
 * of listers does for someone in it.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { makerName } from "../../internal/maker-name.js";
import type { AgentDeleteTarget } from "../useAgentDelete.js";
import type { WherePlace } from "./places.js";
import type { AgentPlaces } from "./useAgentPlaces.js";

/** A place as "Goes with it" names its kind: "Slack channel", "chat link", "routine". */
function goesKind(place: WherePlace): string {
  if (place.room === "routines") return "routine";
  if (place.room === "channels") return place.kind === "chat" ? "chat link" : place.kind === "slack" ? "Slack channel" : "WhatsApp channel";
  return "agent";
}

function GoesWithIt({ places }: { readonly places: readonly WherePlace[] }) {
  return (
    <div className="stg:flex stg:flex-col stg:gap-2">
      <div className="stg:flex stg:flex-col stg:gap-1 stg:rounded-md stg:bg-muted stg:px-3 stg:py-2.5">
        <p className="stg:m-0 stg:text-xs stg:font-medium stg:text-muted-foreground">Goes with it</p>
        {places.length === 0 ? (
          <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">Nothing else.</p>
        ) : (
          places.map((place) => (
            <p key={place.id} className="stg:m-0 stg:text-sm">
              {place.name} <span className="stg:text-muted-foreground">· {goesKind(place)}</span>
            </p>
          ))
        )}
      </div>
      <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">Routines you can&apos;t see go with it too.</p>
    </div>
  );
}

/** The page's delete target for `agent`, with what goes and, when a visible agent lists it, opened refused. */
export function deleteTargetOf(agent: Agent, places: AgentPlaces): AgentDeleteTarget {
  const name = agent.metadata?.name || agent.metadata?.slug || "this agent";
  const goes = [...(places.channels.places ?? []), ...(places.routines.places ?? [])];
  const content = <GoesWithIt places={goes} />;
  const listers = places.agents.places ?? [];
  if (listers.length === 0) return { id: agent.metadata?.id ?? "", name, content };
  const maker = makerName(listers[0].agent.status?.audit?.specAudit?.createdBy);
  const names = listers.map((place) => place.name).join(", ");
  return {
    id: agent.metadata?.id ?? "",
    name,
    content,
    refused: {
      title: `Delete ${name}?`,
      description: `Can\u2019t delete it yet: ${names} ${listers.length === 1 ? "lists" : "list"} it as a subagent. Remove it there first${
        maker !== "" ? `, or ask ${maker}` : ""
      }.`,
      content,
    },
  };
}
