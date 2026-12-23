"use client";

// Tags one version of an agent: `agent.tagVersion` moves the tag onto the
// version named, clearing it from any other (a tag names one version at a
// time). There is no call that removes a tag, so the Versions tab offers
// set and move only. Pinned by `__tests__/AgentVersionsTab.test.tsx`.

import { useCallback, useState } from "react";
import { create } from "@bufbuild/protobuf";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { TagAgentVersionInputSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/version_pb";
import { useStigmer } from "@stigmer/react-core";

/** Return value of {@link useTagAgentVersion}. */
export interface UseTagAgentVersionReturn {
  /** Puts `tag` on the agent's version `versionHash`; resolves with the agent as tagged. */
  readonly tag: (
    agentId: string,
    versionHash: string,
    tag: string,
  ) => Promise<Agent>;
  /** `true` while the call is in flight. */
  readonly isTagging: boolean;
}

/** Mutation hook over `agent.tagVersion`. */
export function useTagAgentVersion(): UseTagAgentVersionReturn {
  const stigmer = useStigmer();
  const [isTagging, setIsTagging] = useState(false);
  const tag = useCallback(
    async (
      agentId: string,
      versionHash: string,
      name: string,
    ): Promise<Agent> => {
      setIsTagging(true);
      try {
        return await stigmer.agent.tagVersion(
          create(TagAgentVersionInputSchema, {
            agentId,
            versionHash,
            tag: name,
          }),
        );
      } finally {
        setIsTagging(false);
      }
    },
    [stigmer],
  );
  return { tag, isTagging };
}
