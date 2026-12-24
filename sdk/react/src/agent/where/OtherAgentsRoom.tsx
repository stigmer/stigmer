"use client";

/**
 * Other agents: the agents of the viewer's organization that list this one
 * as a subagent (`agent.listBySubagent`), each with the version it was
 * saved with. A listing agent keeps that version until someone presses
 * Update on it; a tag never moves it. Update is offered to someone the
 * server lets edit that agent; anyone else is told who can. Agents of an
 * organization the agent is shared with are never named. The server keeps
 * no date for when a pin was taken, so a row names the version only.
 *
 * Pinned by `../__tests__/AgentDetailView.where.test.tsx`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { useState } from "react";
import { Bot } from "lucide-react";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { cn } from "@stigmer/design-tokens";
import { Button } from "../../button/Button.js";
import { useCheckPermission } from "../../grant/useCheckPermission.js";
import { makerName } from "../../internal/maker-name.js";
import { useOrg } from "../../organization/OrgProvider.js";
import { useOrgSlugForId } from "../../organization/useOrgRefs.js";
import { RoomHead } from "../quality/RoomHead.js";
import type { ListerPlace } from "./places.js";
import type { AgentPlaces } from "./useAgentPlaces.js";
import type { NamedVersions } from "./useNamedVersions.js";
import { UpdateListingAgentDialog } from "./UpdateListingAgentDialog.js";
import { LoadingRows, RoomUnread, WhereCard, versionPhrase } from "./WhereParts.js";
import { LISTERS_UNSUPPORTED, plural } from "./where-words.js";

/** Props for {@link OtherAgentsRoom}. */
export interface OtherAgentsRoomProps {
  readonly agent: Agent;
  readonly places: AgentPlaces;
  /** The place a row under Everywhere opened: drawn marked. */
  readonly focus?: string;
  /** Opens a listing agent's own page; names are plain text without it. */
  readonly onAgentClick?: (ref: { org: string; slug: string }) => void;
}

function ListerRow({
  place,
  named,
  focused,
  onUpdate,
  onAgentClick,
}: {
  readonly place: ListerPlace;
  readonly named: NamedVersions;
  readonly focused: boolean;
  readonly onUpdate: (place: ListerPlace) => void;
  readonly onAgentClick?: OtherAgentsRoomProps["onAgentClick"];
}) {
  const lister = place.agent;
  const slugOf = useOrgSlugForId();
  const id = lister.metadata?.id ?? "";
  const edit = useCheckPermission(id !== "" ? { kind: "agent", id } : null, "can_edit", { fail: "closed" });
  const pin = place.pick.how === "pin" ? place.pick.hash : "";
  const current = named.current;
  const pinNumber = named.numberOf(pin);
  const currentNumber = named.numberOf(current);
  const newer = pin !== current && current !== "" && (pinNumber === undefined || currentNumber === undefined || pinNumber < currentNumber);
  const maker = makerName(lister.status?.audit?.specAudit?.createdBy);
  const org = slugOf(lister.metadata?.org ?? "");
  const slug = lister.metadata?.slug ?? "";
  const description = lister.spec?.description ?? "";
  const act = !newer ? undefined : edit.allowed ? (
    <Button variant="outline" size="xs" onClick={() => onUpdate(place)}>
      Update to {versionPhrase(named, current)}
    </Button>
  ) : edit.isLoading ? undefined : (
    <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
      Ask {maker || "its maker"}, who can edit {place.name}.
    </p>
  );
  return (
    <div
      id={`where-place-${place.id}`}
      className={cn("stg:flex stg:flex-col stg:gap-2 stg:border-b stg:border-border stg:px-4 stg:py-3 stg:last:border-b-0", focused && "stg:bg-accent")}
    >
      <div className="stg:flex stg:items-start stg:gap-3">
        <Bot aria-hidden className="stg:mt-0.5 stg:size-4 stg:shrink-0 stg:text-muted-foreground" />
        <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col stg:gap-0.5">
          <p className="stg:m-0 stg:text-sm stg:font-medium">
            {onAgentClick !== undefined ? (
              <button
                type="button"
                onClick={() => onAgentClick({ org: lister.metadata?.org ?? "", slug })}
                className="stg:cursor-pointer stg:font-medium stg:underline-offset-2 stg:hover:underline"
              >
                {place.name}
              </button>
            ) : (
              place.name
            )}{" "}
            <span className="stg:font-mono stg:text-xs stg:font-normal stg:text-muted-foreground">
              {org}/{slug}
            </span>
          </p>
          {(description !== "" || maker !== "") && (
            <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
              {description}
              {description !== "" && maker !== "" ? " " : ""}
              {maker !== "" ? `Made by ${maker}.` : ""}
            </p>
          )}
        </div>
      </div>
      <div className="stg:flex stg:flex-wrap stg:items-center stg:justify-between stg:gap-2">
        <p className="stg:m-0 stg:text-sm">
          <span className="stg:font-medium">{pin !== "" ? `Saved with ${versionPhrase(named, pin)}.` : "Reading its version…"}</span>{" "}
          <span className="stg:text-muted-foreground">
            {newer ? `A newer version exists: ${versionPhrase(named, current)}.` : "It\u2019s the current version."}
          </span>
        </p>
        {act}
      </div>
    </div>
  );
}

/** The Other agents room (the module header). */
export function OtherAgentsRoom({ agent, places, focus, onAgentClick }: OtherAgentsRoomProps) {
  const read = places.agents;
  const { viewer, versions } = places;
  const { orgs } = useOrg();
  const [updating, setUpdating] = useState<ListerPlace | null>(null);
  const listers = read.places ?? [];
  const count = listers.length;
  const agentOrg = orgs.find((org) => org.metadata?.id === agent.metadata?.org);
  const orgName = viewer.guest
    ? (viewer.here ?? "your organization")
    : agentOrg?.metadata?.name || agentOrg?.metadata?.slug || "this organization";

  const head = (
    <RoomHead
      title={read.places !== null && count > 0 ? plural(count, "agent") : "Other agents"}
      line={`Agents of ${orgName} that hand work to this one. Each keeps the version it was saved with; a tag never moves it.`}
    />
  );
  const foot = (
    <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
      {viewer.guest
        ? `Only ${viewer.here ?? "your organization"}\u2019s own agents are named here.`
        : "Agents in organizations this one is shared with are never named here."}
    </p>
  );

  if (read.isLoading) {
    return (
      <>
        {head}
        <LoadingRows rows={1} label="Loading the agents that hand work to this one" />
      </>
    );
  }
  if (read.places === null) {
    return (
      <>
        {head}
        <RoomUnread
          what="the agents that hand work to this one"
          others="Its channels and routines are still in their rooms."
          onRetry={read.refetch}
          {...(read.unsupported ? { unsupported: LISTERS_UNSUPPORTED } : {})}
        />
      </>
    );
  }
  if (count === 0) {
    return (
      <>
        {head}
        <WhereCard>
          <div className="stg:flex stg:flex-col stg:gap-1 stg:px-4 stg:py-3 stg:text-sm">
            <p className="stg:m-0">No other agent hands work to it.</p>
            <p className="stg:m-0 stg:text-muted-foreground">
              An agent lists another as a subagent on its own page, under What it can use, and keeps the version it was saved with.
            </p>
          </div>
        </WhereCard>
        {foot}
      </>
    );
  }
  return (
    <>
      {head}
      <WhereCard>
        {listers.map((place) => (
          <ListerRow
            key={place.id}
            place={place}
            named={versions}
            focused={focus === place.id}
            onUpdate={setUpdating}
            onAgentClick={onAgentClick}
          />
        ))}
      </WhereCard>
      {foot}
      {updating !== null && updating.pick.how === "pin" && (
        <UpdateListingAgentDialog
          agent={agent}
          lister={updating.agent}
          pinned={updating.pick.hash}
          named={versions}
          onClose={() => setUpdating(null)}
          onSaved={() => {
            setUpdating(null);
            read.refetch();
          }}
        />
      )}
    </>
  );
}
