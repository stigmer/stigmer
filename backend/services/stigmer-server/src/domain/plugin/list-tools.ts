/**
 * PluginCommandController.listTools: lists the tools one of a plugin's MCP
 * servers offers now, as the caller, and stores nothing. It is how a person
 * checks a server from its plugin's page (and `stigmer connect plugin`):
 * sign in first when the server needs it, then see what it offers and which
 * tools its maker marks destructive.
 *
 * This entry loads the plugin, checks the RPC's annotation (can_view on the
 * plugin), admits the organization and finds the server; the listing itself
 * is the lane every holder of a server shares (server-tools/list.ts).
 *
 * Proven by __tests__/list-tools.test.ts, __tests__/list-tools-authorization.test.ts
 * and plugin-tools.conformance.test.ts (CONFORMANCE_TARGET=local-execution).
 */
import { create } from "@bufbuild/protobuf";

import { PluginSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import type { Plugin } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { PluginCommandController } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/command_pb";
import { ListPluginToolsOutputSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/io_pb";
import type {
  ListPluginToolsInput,
  ListPluginToolsOutput,
} from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import type { CallerIdentity } from "../../extensions/identity.js";
import { internalError, invalidArgumentError, notFoundError } from "../../pipeline/errors.js";
import { authorizeDirect } from "../../pipeline/steps/authorize.js";
import { ResourceNotFoundError } from "../../store/interface.js";
import type { RunServer } from "../run/run-servers.js";
import { admitListingOrganization, listServerTools } from "../server-tools/list.js";
import type { ServerToolsDeps } from "../server-tools/list.js";

export async function listTools(
  deps: ServerToolsDeps,
  input: ListPluginToolsInput,
  identity: CallerIdentity,
): Promise<ListPluginToolsOutput> {
  if (input.pluginId === "" || input.server === "") {
    throw invalidArgumentError("plugin_id and server are required");
  }
  if (input.org === "") {
    throw invalidArgumentError("org is required to list a server's tools");
  }

  let plugin: Plugin;
  try {
    plugin = await deps.store.getResource(ApiResourceKind.plugin, input.pluginId, PluginSchema);
  } catch (error) {
    if (error instanceof ResourceNotFoundError) {
      throw notFoundError("plugin", input.pluginId);
    }
    throw internalError(error, "failed to load plugin");
  }
  // The annotation's can_view after the load and before anything else: a
  // caller who may not see the plugin learns nothing about its servers or
  // whether the engine is up.
  await authorizeDirect(PluginCommandController.method.listTools, deps.authorizer, identity, input);
  await admitListingOrganization(deps, identity, input.org);

  const entry = plugin.status?.mcpServers.find((server) => server.name === input.server);
  if (entry === undefined) {
    throw notFoundError(`MCP server of plugin '${plugin.metadata?.slug ?? ""}'`, input.server);
  }
  const server: RunServer = {
    home: {
      kind: "plugin",
      pluginId: input.pluginId,
      pluginName: plugin.metadata?.name ?? "",
      pluginDigest: plugin.status?.digest ?? "",
    },
    entry,
    env: plugin.status?.env ?? {},
  };
  return create(ListPluginToolsOutputSchema, {
    tools: await listServerTools(deps, identity, input.org, server),
  });
}
