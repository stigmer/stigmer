"use client";

/**
 * The tools one MCP server an agent writes itself (`spec.mcp_servers`) lists
 * right now, asked on demand ("Check tools") and never stored: the agent's
 * twin of `usePluginTools`.
 *
 * `listServerTools` reaches the server as the caller, through the
 * organization's runner, with the keys and the login My vault holds for it,
 * and answers what the server listed: nothing is recorded on the agent, so
 * the answer is as fresh as the click, and a server the caller has not
 * signed in to yet answers with its own refusal, which is the message
 * shown. Nothing is fetched until `check` is called.
 */

import { useMemo } from "react";
import { create } from "@bufbuild/protobuf";
import { ListAgentServerToolsInputSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/io_pb";
import { useStigmer } from "@stigmer/react-core";
import type { PluginTool } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/io_pb";
import { useToolsCheck } from "../plugin/useToolsCheck.js";

/** Return value of {@link useAgentServerTools}. */
export interface UseAgentServerToolsReturn {
  /** The tools the last check listed, or `null` before the first one lands. */
  readonly tools: readonly PluginTool[] | null;
  /** `true` while a check is in flight. */
  readonly isChecking: boolean;
  /** The last check's failure, or `null`. */
  readonly error: Error | null;
  /** Ask the server for its tools now. */
  readonly check: () => Promise<void>;
}

/**
 * Behaviour hook for listing the tools of one of an agent's own MCP servers.
 *
 * @param agentId - The agent's id; `null` holds the hook idle.
 * @param server - The server's name in the agent.
 * @param org - The organization whose runner reaches the server.
 *
 * @example
 * ```tsx
 * function CheckAppTools({ agentId }: { agentId: string }) {
 *   const tools = useAgentServerTools(agentId, "app-tools", "acme");
 *   return (
 *     <>
 *       <button disabled={tools.isChecking} onClick={() => void tools.check()}>Check tools</button>
 *       {tools.tools && <p>{tools.tools.length} tools</p>}
 *     </>
 *   );
 * }
 * ```
 */
export function useAgentServerTools(agentId: string | null, server: string, org: string): UseAgentServerToolsReturn {
  const stigmer = useStigmer();
  const list = useMemo(
    () =>
      agentId === null || agentId === ""
        ? null
        : async () =>
            (await stigmer.agent.listServerTools(create(ListAgentServerToolsInputSchema, { agentId, server, org }))).tools,
    [stigmer, agentId, server, org],
  );
  return useToolsCheck(list);
}
