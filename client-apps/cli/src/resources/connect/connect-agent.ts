// `connect agent` orchestration: resolve the agent, pick one of the MCP
// servers it writes itself (`spec.mcp_servers`), and list that server's tools
// now, as the caller, storing nothing.
//
// The listing is the server's (`AgentCommandController.listServerTools`), on
// the same lane as a plugin's (connect.ts): a runner of the organization
// reaches the server with the caller's My vault values, so a key it lacks or
// a sign-in not yet made fails FAILED_PRECONDITION naming it. There is no
// --dry-run: an agent's server is an address, which the listing reaches
// from where the organization's turns run, and that is the reach worth
// checking.
//
// Choosing the server: `--server` names it; without it an agent with one
// server uses that one, and an agent with several is refused with their
// names.
//
// Signing in: a server that asked for a sign-in when the agent was saved
// (`status.server_sign_ins`, read where the server's address still is) and
// finds no login at its address in My vault runs the browser sign-in
// first, as a plugin's does (connect.ts `ensureSignedIn`): wherever a browser
// can open, a coding agent's shell included; in CI or over SSH it stops with
// the command to run where one can. A login saved at the address any
// other way (`stigmer vault set-connection <address> --mine`) serves it too.

import { create } from "@bufbuild/protobuf";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { ListAgentServerToolsInputSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/io_pb";
import type { AgentMcpServer } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import type { AgentServerSignIn } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/status_pb";
import type { PluginTool } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/io_pb";
import {
  McpServerEntrySchema,
  McpServerSignInSchema,
  type McpServerEntry,
} from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/status_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import type { Stigmer } from "@stigmer/client";
import { UsageError } from "../../errors/index.js";
import { idPrefixOf, parseReference } from "../reference.js";
import { ensureSignedIn, isLoginRefusal, loginRefusedError, type SignInOptions } from "./connect.js";

export interface ConnectAgentOptions extends SignInOptions {
  /** The agent, by id, org/slug or slug. */
  readonly reference: string;
  /** `--server`: the server's name in the agent; unset picks the only one. */
  readonly server?: string;
}

export interface ConnectAgentResult {
  readonly agent: Agent;
  /** The server as a listing reaches it: its address, and its sign-in when it asked for one. */
  readonly server: McpServerEntry;
  readonly tools: readonly PluginTool[];
}

/** List the tools of one MCP server an agent writes itself, through a runner. */
export async function connectAgent(client: Stigmer, opts: ConnectAgentOptions): Promise<ConnectAgentResult> {
  const agent = await resolveAgent(client, opts.reference, opts.org);
  const name = agent.metadata?.slug || opts.reference;
  const written = pickServer(agent, name, opts.server);
  const server = listedEntry(written, agent.status?.serverSignIns ?? []);

  const rerun = `stigmer connect agent ${name}${(agent.spec?.mcpServers.length ?? 1) > 1 ? ` --server ${server.name}` : ""}`;
  await ensureSignedIn(client, `agent '${name}'`, server, rerun, opts);
  try {
    const listed = await client.agent.listServerTools(
      create(ListAgentServerToolsInputSchema, {
        agentId: agent.metadata?.id ?? "",
        server: server.name,
        org: opts.org,
      }),
    );
    return { agent, server, tools: listed.tools };
  } catch (err) {
    if (server.signIn !== undefined && isLoginRefusal(err)) throw loginRefusedError(err, `${rerun} --sign-in-again`);
    throw err;
  }
}

/**
 * The server as the listing reaches it, read the way the run reads it: HTTP
 * at its address with its own headers, and a sign-in when the save recorded
 * one at this address (an answer recorded at another address is ignored,
 * as the run ignores it). Only the address and the sign-in are read here:
 * a recorded sign-in is always sign-in only, so no pasted key is offered.
 */
export function listedEntry(server: AgentMcpServer, answers: readonly AgentServerSignIn[]): McpServerEntry {
  const asked = answers.some(
    (answer) => answer.name === server.name && answer.url === server.url && answer.signIn !== undefined,
  );
  return create(McpServerEntrySchema, {
    name: server.name,
    transport: { case: "http", value: { url: server.url, headers: { ...server.headers } } },
    ...(asked ? { signIn: create(McpServerSignInSchema, { oauthOnly: true }) } : {}),
  });
}

// Resolve a reference (id, org/slug, or bare slug) to the agent.
async function resolveAgent(client: Stigmer, reference: string, org: string): Promise<Agent> {
  const parsed = parseReference(reference, org, idPrefixOf(ApiResourceKind.agent));
  if (parsed.kind === "id") return client.agent.get(parsed.id);
  return client.agent.getByReference({ org: parsed.org, slug: parsed.slug });
}

// The server `--server` names, or the agent's only one.
function pickServer(agent: Agent, name: string, wanted: string | undefined): AgentMcpServer {
  const servers = agent.spec?.mcpServers ?? [];
  const [only, ...more] = servers;
  if (only === undefined) {
    throw new UsageError(
      `agent '${name}' writes no MCP server of its own, so it has no tools to list here\n` +
        "A plugin's servers are listed with: stigmer connect plugin <plugin>",
    );
  }
  const names = servers.map((s) => s.name).join(", ");
  if (wanted !== undefined && wanted !== "") {
    const found = servers.find((s) => s.name === wanted);
    if (found === undefined) {
      throw new UsageError(`agent '${name}' has no MCP server '${wanted}'; its servers are: ${names}`);
    }
    return found;
  }
  if (more.length > 0) {
    throw new UsageError(
      `agent '${name}' writes ${servers.length} MCP servers: ${names}\n` +
        `Name one with --server: stigmer connect agent ${name} --server <name>`,
    );
  }
  return only;
}
