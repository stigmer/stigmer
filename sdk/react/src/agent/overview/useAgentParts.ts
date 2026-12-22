"use client";

// The reads an agent's overview makes beyond the agent itself: one per
// plugin it lists, for what each brings (its skills, MCP servers, agents,
// hooks and the variables it declares, all in the plugin's status); one per
// skill it lists, so a skill the viewer can't see is said as such; and one
// per subagent, for its line and whether it is pinned behind. Each
// reference keeps its own answer: read, with the resource; not found, which
// is also what the server answers for one the viewer may not see (it never
// says which); deleted since it was listed, which comes back with no slug
// and needs no read; or a read that failed, shown as the reference alone.
// One fetch for all of them, read again when the agent's references change.

import { useStigmer } from "@stigmer/react-core";
import { useFetch } from "@stigmer/react-core/internal";
import { isDeletedReference, isNotFound } from "@stigmer/client";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { Plugin } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import type { Skill } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import type { ApiResourceReference } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";

/** What reading one listed reference found. */
export type PartRead<T> =
  | {
      readonly state: "read";
      readonly ref: ApiResourceReference;
      readonly resource: T;
    }
  | {
      readonly state: "hidden" | "deleted" | "failed";
      readonly ref: ApiResourceReference;
    };

/** Every plugin and skill an agent lists, each with what its read found. */
export interface AgentParts {
  readonly plugins: readonly PartRead<Plugin>[];
  readonly skills: readonly PartRead<Skill>[];
  readonly subagents: readonly PartRead<Agent>[];
}

/** What {@link useAgentParts} returns. */
export interface UseAgentPartsResult extends AgentParts {
  /** True until the first answer; the overview draws each reference alone meanwhile. */
  readonly isLoading: boolean;
}

const NONE: AgentParts = { plugins: [], skills: [], subagents: [] };

async function readEach<T>(
  refs: readonly ApiResourceReference[],
  agentOrg: string,
  read: (ref: { org: string; slug: string }) => Promise<T>,
): Promise<PartRead<T>[]> {
  return Promise.all(
    refs.map(async (ref): Promise<PartRead<T>> => {
      if (isDeletedReference(ref)) return { state: "deleted", ref };
      try {
        return {
          state: "read",
          ref,
          resource: await read({ org: ref.org || agentOrg, slug: ref.slug }),
        };
      } catch (error) {
        return { state: isNotFound(error) ? "hidden" : "failed", ref };
      }
    }),
  );
}

/**
 * Reads each plugin and skill `agent` lists, once per change of its lists.
 * `null` reads nothing.
 */
export function useAgentParts(agent: Agent | null): UseAgentPartsResult {
  const stigmer = useStigmer();
  const agentOrg = agent?.metadata?.org ?? "";
  const plugins = agent?.spec?.plugins ?? [];
  const skills = agent?.spec?.skillRefs ?? [];
  const subagents = agent?.spec?.subagents ?? [];
  const any = plugins.length + skills.length + subagents.length > 0;
  // The lists' identity: a save that leaves them as they were reads nothing again.
  const key = JSON.stringify([
    agentOrg,
    ...[plugins, skills, subagents].map((refs) =>
      refs.map((ref) => [ref.org, ref.slug, ref.id, ref.version]),
    ),
  ]);
  const { data, isLoading } = useFetch<AgentParts>(
    agent === null || !any
      ? null
      : async () => {
          const [p, s, a] = await Promise.all([
            readEach(plugins, agentOrg, (ref) =>
              stigmer.plugin.getByReference(ref),
            ),
            readEach(skills, agentOrg, (ref) =>
              stigmer.skill.getByReference(ref),
            ),
            readEach(subagents, agentOrg, (ref) =>
              stigmer.agent.getByReference(ref),
            ),
          ]);
          return { plugins: p, skills: s, subagents: a };
        },
    [stigmer, key],
    NONE,
  );
  return { ...(any ? data : NONE), isLoading: isLoading && any };
}
