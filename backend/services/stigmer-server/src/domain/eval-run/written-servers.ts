/**
 * A try's tool lists also govern the subagents the evaluated agent pinned.
 * Read those versions once for both the servers they write and the plugins
 * they alone bring. Their plugins can be named in allow_tools but supply
 * neither cases nor mocks. An attached or compared plugin keeps the eval's
 * stamped version and its own mocks wherever a subagent names it too.
 *
 * A subagent whose pinned version is gone contributes nothing here: the
 * try's own run is refused naming it when it is planned
 * (domain/run/run-subagents.ts), so an eval never runs one.
 *
 * Proven by __tests__/written-servers.test.ts.
 */
import { Code, ConnectError } from "@connectrpc/connect";

import type { AgentSpec } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import type { Plugin } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";

import type { Store } from "../../store/interface.js";
import { loadPluginByReference } from "../plugin/versions.js";
import { runPluginReferences } from "../run/run-plugins.js";
import { runSubagents } from "../run/run-subagents.js";
import type { RunSubagent } from "../run/run-subagents.js";

/** The agent's written server names and the plugins only its subagents list, each once. */
export async function evalAgentServers(
  store: Store,
  spec: AgentSpec | undefined,
  org: string,
  listed: readonly Plugin[],
): Promise<{ written: string[]; subagentPlugins: Plugin[] }> {
  let subagents: RunSubagent[] = [];
  try {
    subagents = await runSubagents(store, spec, org);
  } catch (error) {
    if (!(error instanceof ConnectError && error.code === Code.FailedPrecondition)) throw error;
  }
  const names = [...(spec?.mcpServers ?? []), ...subagents.flatMap((subagent) => subagent.spec.mcpServers)].map(
    (server) => server.name,
  );
  const seen = new Set(listed.map((plugin) => plugin.metadata?.id));
  const subagentPlugins: Plugin[] = [];
  for (const ref of runPluginReferences(undefined, undefined, org, subagents)) {
    let plugin: Plugin;
    try {
      plugin = await loadPluginByReference(store, ref, org);
    } catch (error) {
      // As in loadRunPlugins, a turn refuses a missing plugin when it resolves it.
      if (error instanceof ConnectError && error.code === Code.NotFound) continue;
      throw error;
    }
    const id = plugin.metadata?.id;
    if (seen.has(id)) continue;
    seen.add(id);
    subagentPlugins.push(plugin);
  }
  return { written: [...new Set(names)], subagentPlugins };
}
