"use client";

// The words Compare and a version's changes use for what a version names
// by reference: a subagent's pin ("its version 3", "always its newest")
// and a model as the registry names it. Versions and Quality's Compare
// both read them here, so the two say a version's parts the same way.
// Pinned by `__tests__/AgentVersionsTab.test.tsx`.

import { useMemo } from "react";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { AgentSpec } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import type { ApiResourceReference } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import type { VersionEntry } from "@stigmer/react-core";
import { useModelRegistry } from "../../models/useModelRegistry.js";
import type { CompareWords } from "../agent-spec-diff.js";
import { agentHarnessOf } from "../run-defaults.js";
import { usePinWords } from "./useSubagentReads.js";

/** Compare's words for `agent`'s loaded versions. */
export function useCompareWords(
  agent: Agent,
  versions: readonly VersionEntry[],
  getSpec: (hash: string) => AgentSpec | null,
): CompareWords {
  const subagentRefs = useMemo(() => {
    const refs: ApiResourceReference[] = [...(agent.spec?.subagents ?? [])];
    for (const entry of versions) refs.push(...(getSpec(entry.id)?.subagents ?? []));
    return refs;
  }, [agent.spec, versions, getSpec]);
  const pinWords = usePinWords(subagentRefs);
  // A model reads as the registry names it, as the header's facts and Run defaults do.
  const { getModel } = useModelRegistry({ harness: agentHarnessOf(agent.spec) });
  return useMemo(
    () => ({ pin: pinWords, model: (name: string) => getModel(name)?.displayName ?? name }),
    [pinWords, getModel],
  );
}
