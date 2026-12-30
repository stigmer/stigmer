"use client";

// The agent page's index: one cell per group of its anatomy, under the
// header and over the tabs, each with the group's short name and one value
// counted from what the page holds ("12 skills", "Sonnet 4.6 · computer",
// "No hooks"), an empty one muted. Each cell takes the reader to its group
// on the Overview. When a part of "Can use" fails for someone (a plugin or
// a subagent out of their sight), its cell says how many, marked as a
// failure. Six across on a desktop, two on a phone.

import { cn } from "@stigmer/design-tokens";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { useModelRegistry } from "../../models/useModelRegistry.js";
import { agentHasComputer } from "../computer.js";
import { agentHarnessOf } from "../run-defaults.js";
import { agentHookRules } from "../AgentHooksSection.js";
import {
  ANATOMY_GROUPS,
  failingWords,
  indexValue,
  type AnatomyCounts,
  type AnatomyGroupId,
} from "./anatomy-words.js";
import { agentVariables, pluginHooksOf, skillCount } from "./AgentAnatomy.js";
import { readOf, standingOf, standingWarns } from "./part-rows.js";
import { countedReferences } from "./references.js";
import type { AgentParts } from "./useAgentParts.js";

/** Props for {@link AnatomyIndex}. */
export interface AnatomyIndexProps {
  readonly agent: Agent;
  readonly parts: AgentParts;
  /** Whether the viewer may edit the agent: the failure mark says "some people" to them, "you" to anyone else. */
  readonly editable: boolean;
  /** Takes the reader to a group on the Overview. */
  readonly onOpenGroup: (group: AnatomyGroupId) => void;
}

/** What the index counts, from the agent and its parts' reads. */
export function useAnatomyCounts(
  agent: Agent,
  parts: AgentParts,
): AnatomyCounts {
  const spec = agent.spec;
  const { getModel } = useModelRegistry({ harness: agentHarnessOf(spec) });
  const modelName = spec?.runConfig?.modelName ?? "";
  const variables = agentVariables(agent, parts);
  const secrets = variables.filter(
    (variable) => variable.declaration.isSecret,
  ).length;
  return {
    skills: skillCount(agent, parts),
    plugins: countedReferences(spec?.plugins ?? []),
    servers: spec?.mcpServers.length ?? 0,
    subagents: countedReferences(spec?.subagents ?? []),
    toolLimits:
      (spec?.tools.length ?? 0) + (spec?.disallowedTools.length ?? 0) > 0,
    model:
      modelName === ""
        ? undefined
        : (getModel(modelName)?.displayName ?? modelName),
    runDefaults:
      agentHarnessOf(spec) !== undefined || spec?.runConfig !== undefined,
    computer: agentHasComputer(spec),
    secrets,
    settings: variables.length - secrets,
    hooks:
      agentHookRules(spec?.hooks ?? []).length +
      pluginHooksOf(agent, parts).reduce((n, p) => n + p.count, 0),
  };
}

/** How many plugins and subagents fail for someone: hidden from the viewer, or seen by fewer people than the agent. */
export function failingParts(
  agent: Agent,
  parts: AgentParts,
  editable: boolean,
): number {
  const visibility = agent.metadata?.visibility;
  const plugins = (agent.spec?.plugins ?? []).filter((ref) =>
    standingWarns(standingOf(readOf(parts.plugins, ref), visibility, editable)),
  );
  const subagents = (agent.spec?.subagents ?? []).filter((ref) =>
    standingWarns(
      standingOf(readOf(parts.subagents, ref), visibility, editable),
    ),
  );
  return plugins.length + subagents.length;
}

/** The index of an agent's anatomy. */
export function AnatomyIndex({
  agent,
  parts,
  editable,
  onOpenGroup,
}: AnatomyIndexProps) {
  const counts = useAnatomyCounts(agent, parts);
  const failing = failingParts(agent, parts, editable);
  return (
    <nav
      aria-label="What it is made of"
      className="stg:grid stg:grid-cols-2 stg:overflow-hidden stg:rounded-xl stg:border stg:border-border stg:bg-card stg:@min-[37rem]/detail:grid-cols-6"
    >
      {ANATOMY_GROUPS.map((group, index) => {
        const { value, empty } = indexValue(group.id, counts);
        const alert = group.id === "uses" && failing > 0;
        return (
          <button
            key={group.id}
            type="button"
            onClick={() => onOpenGroup(group.id)}
            className={cn(
              "stg:flex stg:min-w-0 stg:flex-col stg:gap-0.5 stg:border-border stg:px-3 stg:py-2.5 stg:text-left stg:transition-colors stg:hover:bg-accent-hover",
              "stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-inset stg:focus-visible:ring-ring",
              // A rule between cells: under the first row on a phone, between columns everywhere but a row's start.
              index >= 2 && "stg:border-t stg:@min-[37rem]/detail:border-t-0",
              index % 2 === 1 && "stg:border-l",
              index > 0 && "stg:@min-[37rem]/detail:border-l",
              alert && "stg:shadow-[inset_0_-2px_0_var(--stgm-status-failed)]",
            )}
          >
            <span className="stg:text-xs stg:text-muted-foreground">
              {group.short}
            </span>
            <span
              className={cn(
                "stg:text-sm stg:font-medium",
                empty ? "stg:text-muted-foreground" : "stg:text-foreground",
              )}
            >
              {value}
            </span>
            {alert && (
              <span className="stg:text-xs stg:font-medium stg:text-status-failed">
                {failingWords(failing, editable)}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
