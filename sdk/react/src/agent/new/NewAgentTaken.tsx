"use client";

// Under New agent's name, when the create was refused because the
// organization already has an agent at that address and the person can see
// it: that agent by its name, who made it and when, that nothing about it
// changed, a way to open it, and the next free name. An agent the person
// can't see is never named; the page says only that the address is taken.

import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { Button } from "../../button/Button.js";
import { LinkButton, type RenderLink } from "../../button/LinkButton.js";
import { formatTimeAgo } from "../../internal/format-date.js";
import { makerName } from "../../internal/maker-name.js";

/** Props for {@link NewAgentTaken}. */
export interface NewAgentTakenProps {
  /** The organization's name, as the page says it ("Acme"). */
  readonly orgName: string;
  /** The agent that has the name. */
  readonly agent: Agent;
  /** Where that agent's page is; no Open it when absent. */
  readonly href?: string;
  readonly renderLink?: RenderLink;
  /** The next free name ("Ledger reviewer 2"). */
  readonly nextName: string;
  readonly onUseNext: () => void;
  /** The id of the panel, for the name field's description. */
  readonly id?: string;
  /** Today, for "3 days ago". */
  readonly now?: Date;
}

/** "Ada Lovelace made it 3 days ago.", "… made it on Jul 11.", or "It was made 3 days ago." with no maker. */
function madeSentence(agent: Agent, now: Date): string {
  const audit = agent.status?.audit?.specAudit;
  const maker = makerName(audit?.createdBy);
  const at = audit?.createdAt;
  if (at === undefined) return maker === "" ? "" : `${maker} made it.`;
  const ago = formatTimeAgo(timestampDate(at), now);
  const when = /ago$|^just now$/.test(ago) ? ago : `on ${ago}`;
  return maker === "" ? `It was made ${when}.` : `${maker} made it ${when}.`;
}

/**
 * The agent that already has the name a new agent asked for, and the ways
 * on from it.
 *
 * @internal
 */
export function NewAgentTaken({
  orgName,
  agent,
  href,
  renderLink,
  nextName,
  onUseNext,
  id,
  now = new Date(),
}: NewAgentTakenProps) {
  const name = agent.metadata?.name || agent.metadata?.slug || "";
  const made = madeSentence(agent, now);
  return (
    <div
      id={id}
      role="alert"
      className="stg:flex stg:flex-col stg:gap-2 stg:rounded-lg stg:bg-status-failed-subtle stg:p-3 stg:text-sm"
    >
      <p className="stg:m-0 stg:text-muted-foreground">
        <strong className="stg:font-semibold stg:text-foreground">
          {orgName} already has {name}.
        </strong>{" "}
        {made === "" ? "" : `${made} `}Nothing about it changed.
      </p>
      <div className="stg:flex stg:flex-wrap stg:gap-2">
        {href !== undefined && (
          <LinkButton
            href={href}
            renderLink={renderLink}
            variant="outline"
            size="xs"
          >
            Open it
          </LinkButton>
        )}
        <Button variant="outline" size="xs" onClick={onUseNext}>
          Use {nextName}
        </Button>
      </div>
    </div>
  );
}
