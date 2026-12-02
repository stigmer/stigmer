/**
 * AgentCommandController.listServerTools: lists the tools one of an agent's
 * own MCP servers (an entry of its spec.mcp_servers) offers now, as the
 * caller, and stores nothing. It is how a person checks a server from the
 * agent's page (Check tools) and from `stigmer connect agent`: sign in first
 * when the server asks one, then see what it offers and which tools its
 * maker marks destructive.
 *
 * This entry loads the agent, checks the RPC's annotation (can_view on the
 * agent), admits the organization and finds the server, read as a run of
 * the agent at its head reads it (run/run-servers.ts `agentServerNamed`: its
 * login from the sign-in answers recorded at its save, its keys from the
 * agent's own declarations). The listing itself is the lane every holder of
 * a server shares (server-tools/list.ts).
 *
 * Proven by __tests__/list-server-tools.test.ts and
 * agent-server-tools.conformance.test.ts (CONFORMANCE_TARGET=local-execution).
 */
import { create } from "@bufbuild/protobuf";

import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentCommandController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/command_pb";
import { ListAgentServerToolsOutputSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/io_pb";
import type {
  ListAgentServerToolsInput,
  ListAgentServerToolsOutput,
} from "@stigmer/apis/ai/stigmer/agentic/agent/v1/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import type { CallerIdentity } from "../../extensions/identity.js";
import { internalError, invalidArgumentError, notFoundError } from "../../pipeline/errors.js";
import { authorizeDirect } from "../../pipeline/steps/authorize.js";
import { ResourceNotFoundError } from "../../store/interface.js";
import { agentServerNamed } from "../run/run-servers.js";
import { admitListingOrganization, listServerTools } from "../server-tools/list.js";
import type { ServerToolsDeps } from "../server-tools/list.js";

export async function listAgentServerTools(
  deps: ServerToolsDeps,
  input: ListAgentServerToolsInput,
  identity: CallerIdentity,
): Promise<ListAgentServerToolsOutput> {
  if (input.agentId === "" || input.server === "") {
    throw invalidArgumentError("agent_id and server are required");
  }
  if (input.org === "") {
    throw invalidArgumentError("org is required to list a server's tools");
  }

  let agent: Agent;
  try {
    agent = await deps.store.getResource(ApiResourceKind.agent, input.agentId, AgentSchema);
  } catch (error) {
    if (error instanceof ResourceNotFoundError) {
      throw notFoundError("agent", input.agentId);
    }
    throw internalError(error, "failed to load agent");
  }
  // The annotation's can_view after the load and before anything else: a
  // caller who may not see the agent learns nothing about its servers or
  // whether the engine is up.
  await authorizeDirect(AgentCommandController.method.listServerTools, deps.authorizer, identity, input);
  await admitListingOrganization(deps, identity, input.org);

  const server = agentServerNamed(agent, input.server);
  if (server === undefined) {
    throw notFoundError(`MCP server of agent '${agent.metadata?.slug ?? ""}'`, input.server);
  }
  return create(ListAgentServerToolsOutputSchema, {
    tools: await listServerTools(deps, identity, input.org, server),
  });
}
