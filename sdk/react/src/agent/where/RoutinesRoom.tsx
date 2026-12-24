"use client";

/**
 * Routines: the routines the viewer can see that run the agent, each with
 * its schedule, its next run, its owner and the version it runs. Only a
 * routine's owner may change what it runs (the routine's command contract),
 * so Change version is its owner's, and anyone else who may edit the agent
 * is told who owns it. New routine opens the routines page's own form with
 * this agent already picked. A guest is told that routines live in the
 * agent's organization.
 *
 * Pinned by `../__tests__/AgentDetailView.where.test.tsx`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { useState } from "react";
import { Clock, Plus } from "lucide-react";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { Routine } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/api_pb";
import { useWhoAmI } from "@stigmer/react-core";
import { cn } from "@stigmer/design-tokens";
import { Button } from "../../button/Button.js";
import { makerName } from "../../internal/maker-name.js";
import type { RenderLink } from "../../button/LinkButton.js";
import { RoomHead } from "../quality/RoomHead.js";
import { ChangeVersionDialog } from "./ChangeVersionDialog.js";
import { NewRoutineDialog } from "./NewRoutineDialog.js";
import type { RoutinePlace } from "./places.js";
import type { AgentPlaces } from "./useAgentPlaces.js";
import { LoadingRows, RoomUnread, VersionLine, WhereCard } from "./WhereParts.js";
import { nextRunWords, plural, routineIsOn, scheduleWords } from "./where-words.js";

/** Props for {@link RoutinesRoom}. */
export interface RoutinesRoomProps {
  readonly agent: Agent;
  readonly places: AgentPlaces;
  /** The viewer may edit the agent: New routine is offered. */
  readonly editable: boolean;
  /** The place a row under Everywhere opened: drawn marked. */
  readonly focus?: string;
  /** Where a new routine's page is, for the form's done step. */
  readonly routineHref?: (org: string, slug: string) => string;
  readonly renderLink?: RenderLink;
  /** The clock the next run is counted from; the live one when omitted. */
  readonly now?: () => Date;
}

function ownerOf(routine: Routine) {
  const actor = routine.status?.audit?.specAudit?.createdBy;
  return { id: actor?.id ?? "", name: makerName(actor) || "its owner" };
}

/** The Routines room (the module header). */
export function RoutinesRoom({ agent, places, editable, focus, routineHref, renderLink, now = () => new Date() }: RoutinesRoomProps) {
  const read = places.routines;
  const { viewer, versions } = places;
  const { account } = useWhoAmI();
  const me = account?.metadata?.id ?? "";
  const [changing, setChanging] = useState<RoutinePlace | null>(null);
  const [creating, setCreating] = useState(false);
  const routines = read.places ?? [];
  const count = routines.length;
  const mayAdd = editable && !viewer.guest && read.places !== null;

  const head = (
    <RoomHead
      title={read.places !== null && count > 0 ? plural(count, "routine") : "Routines"}
      line="Routines you can see that start this agent. Each run starts on the version its routine names."
      aside={
        mayAdd ? (
          <Button variant="outline" size="sm" onClick={() => setCreating(true)}>
            <Plus aria-hidden className="stg:size-4" />
            New routine
          </Button>
        ) : undefined
      }
    />
  );

  const dialogs = (
    <>
      {changing !== null && (
        <ChangeVersionDialog
          agent={agent}
          place={changing}
          named={versions}
          onClose={() => setChanging(null)}
          onSaved={() => {
            setChanging(null);
            read.refetch();
          }}
        />
      )}
      {creating && (
        <NewRoutineDialog
          agent={agent}
          onClose={() => setCreating(false)}
          onCreated={() => read.refetch()}
          routineHref={routineHref}
          renderLink={renderLink}
        />
      )}
    </>
  );

  if (viewer.guest) {
    return (
      <>
        {head}
        <WhereCard>
          <p className="stg:m-0 stg:px-4 stg:py-3 stg:text-sm stg:text-muted-foreground">
            A routine runs an agent of its own organization, so {viewer.owner ?? "the agent\u2019s organization"}&apos;s routines
            aren&apos;t shown in {viewer.here ?? "your organization"}. Your own agents that hand work to it are under Other agents.
          </p>
        </WhereCard>
      </>
    );
  }
  if (read.isLoading) {
    return (
      <>
        {head}
        <LoadingRows rows={2} label="Loading the routines that run this agent" />
      </>
    );
  }
  if (read.places === null) {
    return (
      <>
        {head}
        <RoomUnread
          what={"this agent\u2019s routines"}
          others="Its channels and other agents are still in their rooms."
          onRetry={read.refetch}
        />
      </>
    );
  }
  if (count === 0) {
    return (
      <>
        {head}
        <WhereCard>
          <div className="stg:flex stg:flex-col stg:gap-1.5 stg:px-4 stg:py-3 stg:text-sm">
            <p className="stg:m-0">No routine runs it yet.</p>
            <p className="stg:m-0 stg:text-muted-foreground">
              A routine starts it on a schedule, or when another system calls, with the same message each time: a month-end check, a
              nightly sweep.
            </p>
            {mayAdd && (
              <div>
                <Button variant="outline" size="sm" onClick={() => setCreating(true)}>
                  <Plus aria-hidden className="stg:size-4" />
                  New routine
                </Button>
              </div>
            )}
          </div>
        </WhereCard>
        {dialogs}
      </>
    );
  }

  const clock = now();
  return (
    <>
      {head}
      {count >= 12 && <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">{count} routines, newest first.</p>}
      <WhereCard>
        {routines.map((place) => {
          const routine = place.routine;
          const owner = ownerOf(routine);
          const owns = me !== "" && owner.id === me;
          const on = routineIsOn(routine);
          const next = nextRunWords(routine, clock);
          const act = owns ? (
            <Button variant="outline" size="xs" onClick={() => setChanging(place)}>
              Change version
            </Button>
          ) : editable ? (
            <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">Only {owner.name}, who owns it, can change what it runs.</p>
          ) : undefined;
          return (
            <div
              key={place.id}
              id={`where-place-${place.id}`}
              className={cn(
                "stg:flex stg:flex-col stg:gap-2 stg:border-b stg:border-border stg:px-4 stg:py-3 stg:last:border-b-0",
                focus === place.id && "stg:bg-accent",
              )}
            >
              <div className="stg:flex stg:items-start stg:gap-3">
                <Clock aria-hidden className="stg:mt-0.5 stg:size-4 stg:shrink-0 stg:text-muted-foreground" />
                <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col stg:gap-0.5">
                  <p className="stg:m-0 stg:text-sm stg:font-medium">
                    {place.name}{" "}
                    <span className="stg:rounded-full stg:border stg:border-border stg:px-1.5 stg:text-xs stg:font-normal stg:text-muted-foreground">
                      {on ? "On" : "Off"}
                    </span>
                  </p>
                  <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
                    {scheduleWords(routine)}
                    {next !== undefined ? ` · next ${next}` : ""} · owned by {owner.name}
                  </p>
                </div>
              </div>
              <VersionLine place={place} named={versions} act={act} />
            </div>
          );
        })}
      </WhereCard>
      {!editable && (
        <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
          Routines you can&apos;t see aren&apos;t listed. A routine&apos;s owner changes what it runs.
        </p>
      )}
      {dialogs}
    </>
  );
}
