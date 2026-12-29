"use client";

// An agent's page opens on who the agent is: its face, its name and what it
// does (said once, under the name), and one line of who made it and when it
// was last updated. What it is made of is the page's index, under this
// header (`overview/AnatomyIndex.tsx`). Whoever may edit the agent changes
// what it does in place: a pencil beside it opens the same text editor
// there. The day it was last updated reads as its UTC day ("Updated
// 2026-12-09"), the form every date on the tabs below it takes.
// `useAgentFacts` keeps the facts line an embedder may still draw.

import { Fragment, useState, type ReactNode } from "react";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { Bot, Cpu, History, MessageSquare, Pencil, Puzzle, Server, Zap } from "lucide-react";
import { cn } from "@stigmer/design-tokens";
import { useModelRegistry } from "../models/useModelRegistry.js";
import { useKnownOrgSlug } from "../organization/useOrgRefs.js";
import { IconButton } from "../button/IconButton.js";
import { InlineEditTextarea } from "../inline-edit/InlineEditTextarea.js";
import { makerName } from "../internal/maker-name.js";
import { utcDayOf } from "../score/quality-view.js";
import { agentHarnessOf } from "./run-defaults.js";

/** Props for {@link AgentProfileHeader}. */
export interface AgentProfileHeaderProps {
  readonly agent: Agent;
  /** The agent's face: its image, or the editable image control where the person may edit. */
  readonly icon: ReactNode;
  /** The visibility chip, which opens Manage access where the person may. */
  readonly visibilityControl?: ReactNode;
  /**
   * How many versions the agent has, once read.
   * @deprecated No longer drawn: the Versions tab's badge carries it. Pass it to `useAgentFacts` instead.
   */
  readonly versionCount?: number;
  /**
   * How many channels reach the agent, once read.
   * @deprecated No longer drawn: its tab carries it. Pass it to `useAgentFacts` instead.
   */
  readonly channelCount?: number;
  /**
   * Saves what the agent does (`spec.description`); given only to whoever may
   * edit it, it draws the pencil beside the description.
   */
  readonly onSaveDescription?: (description: string) => Promise<boolean>;
  /** `true` while the page saves. */
  readonly isSaving?: boolean;
  /** The last failed save of the description. */
  readonly descriptionError?: string;
  /**
   * The level of the page's title: 1 where the header is the page's main
   * content (the console's and the desktop app's detail pages), 2 (the
   * default) where it sits under a heading of the host's.
   */
  readonly headingLevel?: 1 | 2;
  readonly className?: string;
}

/** The agent's identity: face, name, purpose, maker and what it is made of. */
export function AgentProfileHeader({ agent, icon, visibilityControl, onSaveDescription, isSaving, descriptionError, headingLevel = 2, className }: AgentProfileHeaderProps) {
  const Heading = headingLevel === 1 ? "h1" : "h2";
  const meta = agent.metadata;
  const spec = agent.spec;
  const audit = agent.status?.audit?.specAudit;
  // An organization the person can't name (a public share from an unrelated
  // one) leaves the agent's slug alone: never an organization's id.
  const orgSlug = useKnownOrgSlug()(meta?.org ?? "");
  const maker = makerName(audit?.createdBy);
  const updated = audit?.updatedAt ? timestampDate(audit.updatedAt) : null;
  // The address only where the person can name its organization: someone with
  // no tie to it reads the agent's name alone, never an organization's id.
  const line: readonly { readonly key: string; readonly node: ReactNode }[] = [
    ...(orgSlug !== undefined && meta?.slug ? [{ key: "slug", node: <span className="stg:font-mono">{`${orgSlug}/${meta.slug}`}</span> }] : []),
    ...(maker !== "" ? [{ key: "maker", node: <span>Made by {maker}</span> }] : []),
    ...(updated ? [{ key: "updated", node: <span>Updated {utcDayOf(updated)}</span> }] : []),
  ];
  const [editing, setEditing] = useState(false);
  const description = spec?.description ?? "";

  return (
    <div className={cn("stg:flex stg:min-w-0 stg:items-start stg:gap-4", className)}>
      <span className="stg:flex stg:size-10 stg:shrink-0 stg:items-center stg:justify-center stg:overflow-hidden stg:rounded-lg stg:border stg:border-border stg:bg-card">
        {icon}
      </span>
      <div className="stg:min-w-0 stg:flex-1">
        <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-2">
          <Heading className="stg:m-0 stg:truncate stg:text-xl stg:font-semibold stg:tracking-tight stg:text-foreground">{meta?.name || meta?.slug}</Heading>
          {visibilityControl}
        </div>
        {editing && onSaveDescription ? (
          <div className="stg:mt-1 stg:max-w-2xl">
            <InlineEditTextarea
              value={description}
              onSave={onSaveDescription}
              isSaving={isSaving}
              error={descriptionError}
              placeholder="Say in a sentence what it does"
              minRows={2}
              startOpen
              onClose={() => setEditing(false)}
            />
          </div>
        ) : (
          (description !== "" || onSaveDescription) && (
            <div className="stg:mt-1 stg:flex stg:max-w-2xl stg:items-start stg:gap-1">
              <p className={cn("stg:m-0 stg:text-sm stg:text-muted-foreground", description === "" && "stg:italic")}>{description !== "" ? description : "No description yet."}</p>
              {onSaveDescription && (
                <IconButton label="Edit description" size="xs" icon={<Pencil className="stg:size-3.5" />} onClick={() => setEditing(true)} className="stg:-mt-0.5 stg:shrink-0" />
              )}
            </div>
          )
        )}
        {line.length > 0 && (
          <p className="stg:m-0 stg:mt-1.5 stg:flex stg:flex-wrap stg:gap-x-1.5 stg:text-xs stg:text-muted-foreground">
            {line.map((part, at) => (
              <Fragment key={part.key}>
                {at > 0 && <span aria-hidden="true">·</span>}
                {part.node}
              </Fragment>
            ))}
          </p>
        )}
      </div>
    </div>
  );
}

/** One fact about what an agent is made of: its icon and its words. */
export interface AgentFact {
  readonly icon: ReactNode;
  readonly label: string;
}

/** What an agent is made of, as facts: its model, then counts of its skills, plugins, MCP servers, sub-agents, channels and versions. */
export function useAgentFacts(
  agent: Agent,
  counts: { readonly versionCount?: number; readonly channelCount?: number },
): readonly AgentFact[] {
  const spec = agent.spec;
  const { getModel } = useModelRegistry({ harness: agentHarnessOf(spec) });
  const modelName = spec?.runConfig?.modelName ?? "";
  const model = modelName === "" ? undefined : (getModel(modelName)?.displayName ?? modelName);
  const { versionCount, channelCount } = counts;
  // What it has, not what it lacks: a part it has none of is left out.
  const parts: readonly (readonly [ReactNode, number | undefined, string])[] = [
    [<Zap key="skill" />, spec?.skillRefs.length, "skill"],
    [<Puzzle key="plugin" />, spec?.plugins.length, "plugin"],
    [<Server key="server" />, spec?.mcpServers.length, "MCP server"],
    [<Bot key="agent" />, spec?.subagents.length, "sub-agent"],
    [<MessageSquare key="channel" />, channelCount, "channel"],
    [<History key="version" />, versionCount, "version"],
  ];
  return [
    { icon: <Cpu />, label: model ?? "The conversation's model" },
    ...parts.filter(([, n]) => n !== undefined && n > 0).map(([icon, n, noun]) => ({ icon, label: count(n ?? 0, noun) })),
  ];
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}
