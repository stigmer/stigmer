/**
 * The tools listing's activity: lists the tools one MCP server offers now,
 * as the person who asked: a plugin's server (the plugin page's "Check
 * tools", `stigmer connect plugin`) or one an agent writes itself (the agent
 * page's "Check tools", `stigmer connect agent`). Nothing is stored; the
 * server answers the list to its caller.
 *
 * The one step of the `stigmer/mcp-server/connect` workflow (its type name,
 * and this activity's, are pinned wire identifiers from before a server
 * lived inside a plugin). The activity reads the server's holder through the
 * control plane (the plugin, or the agent when the input names one), takes
 * the named server's entry as a turn would read it, fetches the listing's values from
 * their vaults (`VaultValueController.fetchValues`, the same fetch a turn
 * makes, answered only for the attempt's credential), and lists the
 * server's tools (shared/mcp-tool-listing.ts).
 *
 * A refused login fails the activity with one failure type,
 * `ListingLoginRefused` (shared/task-queues.ts), whatever refused it: the
 * server's endpoint (an OAuth challenge, or a plain 401 to the key it was
 * sent), or the vault, for a sign-in that expired and could not be renewed.
 * The server answers that type with the refusal reason LOGIN_REFUSED, which
 * is how a client tells a refused login from an unreachable server
 * (stigmer/stigmer#3571). Every other failure keeps its own type.
 *
 * Security: the workflow input carries only ids (the plugin, the server's
 * name, and the attempt) and the attempt's credential — no value ever
 * appears in workflow history. A listing has no conversation, so every
 * caller-identity key the server reads resolves to the anonymous sentinel:
 * a server reading them answers tools/list to anonymous callers by
 * contract.
 *
 * Where it runs: never on a session's task queue. The connect workflow
 * refuses a listing started there (workflows/list-plugin-tools.ts), but any
 * workflow can schedule this activity on any queue a worker serves, and the
 * listing starts the plugin's MCP server (a local program, for a stdio
 * entry) where it lands. So the activity refuses a session's queue itself,
 * before it reads the plugin or starts anything, and another person's
 * session sandbox never runs a program a stranger's plugin names.
 *
 * Activity contract:
 *   Name:   "DiscoverMcpServerCapabilities"
 *   Input:  ListPluginToolsInput
 *   Output: ListPluginToolsOutput
 */

import { Context } from "@temporalio/activity";
import { ApplicationFailure } from "@temporalio/common";
import { create } from "@bufbuild/protobuf";

import { activityStarted, activityFinished } from "../idle-watchdog.js";
import { StigmerClient } from "../client/stigmer-client.js";
import { declaredKeysOf, dialedUrlOf, entryToResolved, type McpServerHome } from "../shared/mcp-resolver.js";
import { agentServerEntry } from "../shared/agent-servers.js";
import { assertTransportAllowed, resolveMcpTransportPosture, type McpTransportPosture } from "../shared/mcp-transport-guard.js";
import {
  CALLER_IDENTITY_KIND_ENV_KEY,
  CALLER_IDENTITY_VALUE_ENV_KEY,
  injectAnonymousCallerIdentityForDiscovery,
  SESSION_ID_ENV_KEY,
} from "../shared/caller-identity.js";
import {
  fillPlatformServerAddress,
  platformServerAddress,
  SERVER_ADDRESS_ENV_KEY,
  type PlatformEndpoints,
} from "../shared/platform-server-address.js";
import { toolServerSegment } from "../shared/plugin-servers.js";
import { startHeartbeat } from "../shared/heartbeat.js";
import { listServerTools } from "../shared/mcp-tool-listing.js";
import { LoginRefusedError, OAuthRequiredError } from "../shared/mcp-oauth-detect.js";
import { filterEnvToDeclaredKeys } from "../shared/placeholder-resolver.js";
import {
  fetchRunValues,
  RunValuesRefusedError,
  SIGN_IN_NOT_RENEWED_REASON,
  toolValuesKey,
  type ToolValueGroup,
} from "../shared/run-values.js";
import {
  LISTING_LOGIN_REFUSED_FAILURE_TYPE,
  LISTING_ON_SESSION_QUEUE_FAILURE_TYPE,
  SESSION_QUEUE_PREFIX,
} from "../shared/task-queues.js";
import type { McpServerEntry } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/status_pb";
import { EnvVarDeclarationSchema, type EnvVarDeclaration } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/declaration_pb";
import type { Config } from "../config.js";

export interface ListPluginToolsInput {
  /** The plugin whose server is listed; "" when an agent holds it. */
  pluginId: string;
  /** The agent that writes the listed server itself; absent or null for a plugin's. */
  agentId?: string | null;
  /** The server's name in its holder. */
  server: string;
  /** The listing's attempt, whose values it fetches; absent when the server reads none. */
  executionContextId?: string | null;
  /**
   * The runner credential bound to the attempt, the fetch's authority,
   * carried with the work item: the listing has no execution of its own to
   * exchange for one. Absent on an edition whose ambient connect sandbox
   * credential is bound to the attempt.
   */
  executionContextToken?: string | null;
}

export interface ListedToolResult {
  name: string;
  description: string;
  /** The tool's MCP annotation `destructiveHint === true`, and nothing else. */
  destructiveHint: boolean;
}

export interface ListPluginToolsOutput {
  tools: ListedToolResult[];
}

/**
 * Raised when the values a server reads could not be delivered to the
 * listing — the fetch was refused or failed, or answered nothing for a
 * server that requires values (issue #239). It names the root cause, credential
 * delivery, instead of its downstream symptom (an unresolved placeholder,
 * or a dial with a missing login). The message is user-facing and
 * self-contained: it survives the Temporal boundary into the server's
 * failure text.
 */
export class CredentialResolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CredentialResolutionError";
  }
}

export interface ListPluginToolsDeps {
  stigmerClient: StigmerClient;
  /** Whether stdio servers may be started here; a cloud runner refuses one even to list its tools. */
  transportPosture: McpTransportPosture;
  /** The runner's endpoints a missing STIGMER_SERVER_ADDRESS is filled from. */
  platformEndpoints: PlatformEndpoints;
}

/**
 * The server a listing lists, read from its holder as a turn would read it:
 * its name to the MCP client, its home, the key of its values group, the
 * declarations of the keys it reads, and its entry as read with the values
 * that arrive (an agent's server takes its login header only when a login
 * arrived, shared/agent-servers.ts).
 */
interface ListedServer {
  readonly slug: string;
  readonly home: Exclude<McpServerHome, { kind: "platform" }>;
  readonly valuesKey: string;
  readonly declarations: Record<string, EnvVarDeclaration>;
  readonly entryWith: (values: Readonly<Record<string, string>> | undefined) => McpServerEntry;
}

/**
 * Keys the platform fills for an agent's own server, so a listing never owes
 * them: the caller's identity and conversation (the anonymous sentinel for a
 * listing) and the Stigmer server's address. Any other key an agent's
 * server reads without a declaration of the agent's is a required secret,
 * as the server plans it (domain/run/run-servers.ts).
 */
const AGENT_SERVER_PLATFORM_KEYS: ReadonlySet<string> = new Set([
  CALLER_IDENTITY_KIND_ENV_KEY,
  CALLER_IDENTITY_VALUE_ENV_KEY,
  SESSION_ID_ENV_KEY,
  SERVER_ADDRESS_ENV_KEY,
]);

async function pluginServer(client: StigmerClient, pluginId: string, server: string): Promise<ListedServer> {
  const plugin = await client.getPlugin(pluginId);
  const entry = plugin.status?.mcpServers.find((candidate) => candidate.name === server);
  if (entry === undefined) {
    throw new Error(`plugin '${plugin.metadata?.name ?? pluginId}' has no MCP server named '${server}'`);
  }
  const pluginName = plugin.metadata?.name ?? "";
  const declarations: Record<string, EnvVarDeclaration> = {};
  for (const key of entry.env) {
    const declaration = plugin.status?.env[key];
    if (declaration !== undefined) declarations[key] = declaration;
  }
  return {
    slug: toolServerSegment(pluginName, entry.name),
    home: { kind: "plugin", pluginId, plugin: pluginName, server: entry.name },
    valuesKey: toolValuesKey("plugin", pluginId, entry.name),
    declarations,
    entryWith: () => entry,
  };
}

async function agentServer(client: StigmerClient, agentId: string, server: string): Promise<ListedServer> {
  const agent = await client.getAgent(agentId);
  const written = agent.spec?.mcpServers.find((candidate) => candidate.name === server);
  if (written === undefined) {
    throw new Error(`agent '${agent.metadata?.name ?? agentId}' has no MCP server named '${server}'`);
  }
  const declarations: Record<string, EnvVarDeclaration> = {};
  for (const key of agentServerEntry(written, undefined).env) {
    const declared = agent.spec?.env[key];
    if (declared !== undefined) {
      declarations[key] = declared;
    } else if (!AGENT_SERVER_PLATFORM_KEYS.has(key)) {
      declarations[key] = create(EnvVarDeclarationSchema, { isSecret: true, optional: false });
    }
  }
  return {
    slug: written.name,
    home: { kind: "agent", agentId, subagent: null, server: written.name },
    valuesKey: toolValuesKey("agent", agentId, written.name),
    declarations,
    entryWith: (values) => agentServerEntry(written, values),
  };
}

export async function listPluginTools(
  input: ListPluginToolsInput,
  deps: ListPluginToolsDeps,
): Promise<ListPluginToolsOutput> {
  const agentId = input.agentId ?? "";
  const holder = agentId !== "" ? `agent=${agentId}` : `plugin=${input.pluginId}`;
  console.log(`[ListPluginTools] Listing started for ${holder} server=${input.server}`);

  const listed =
    agentId !== ""
      ? await agentServer(deps.stigmerClient, agentId, input.server)
      : await pluginServer(deps.stigmerClient, input.pluginId, input.server);
  const { slug } = listed;
  const unfilled = listed.entryWith(undefined);

  const declarations = { ...listed.declarations };
  // A key the platform fills for this transport is not a credential the
  // listing must deliver, so its absence from the fetch is never a failure.
  if (platformServerAddress(unfilled.transport.case, deps.platformEndpoints) !== null) {
    delete declarations[SERVER_ADDRESS_ENV_KEY];
  }
  const values = await valuesForListing(
    deps.stigmerClient,
    input.executionContextId ?? null,
    input.executionContextToken ?? null,
    listed.valuesKey,
    unfilled,
    slug,
    declarations,
  );
  const entry = listed.entryWith(values);
  const env = injectAnonymousCallerIdentityForDiscovery(
    new Set(entry.env),
    filterEnvToDeclaredKeys(
      declaredKeysOf(entry),
      fillPlatformServerAddress(entry, slug, values, deps.platformEndpoints),
      `MCP server '${slug}'`,
    ),
  );

  const resolved = entryToResolved(entry, slug, env, listed.home);
  if (!resolved) {
    throw new Error(`MCP server '${slug}' names neither a command nor a URL`);
  }
  assertTransportAllowed(resolved.slug, resolved.connectionType, deps.transportPosture);

  const tools = await listServerTools(resolved);
  console.log(`[ListPluginTools] Listed ${tools.length} tool(s) of '${slug}'`);
  return {
    tools: tools.map((tool) => ({ name: tool.name, description: tool.description, destructiveHint: tool.destructive })),
  };
}

/**
 * The listing's values, failing CLOSED when a server's required keys cannot
 * be delivered:
 * - the server refuses the fetch because a sign-in cannot be renewed →
 *   {@link LoginRefusedError} carrying the server's sentence: a refused
 *   login, which signing in again fixes;
 * - the server refuses the fetch for another reason the person fixes (a
 *   required key in no vault the listing reads) →
 *   {@link CredentialResolutionError} carrying the server's sentence;
 * - a required key is expected and the fetch fails otherwise, or answers
 *   nothing for this server → {@link CredentialResolutionError};
 * - no required key → the lenient path (warn and continue): a server that
 *   reads nothing, or only optional and platform-filled keys, lists without
 *   values.
 */
async function valuesForListing(
  client: StigmerClient,
  attemptId: string | null,
  token: string | null,
  valuesKey: string,
  entry: McpServerEntry,
  slug: string,
  declarations: Record<string, EnvVarDeclaration>,
): Promise<Record<string, string>> {
  const requiredKeys = Object.entries(declarations)
    .filter(([, declaration]) => !declaration.optional)
    .map(([key]) => key);
  const credentialsExpected = requiredKeys.length > 0;
  if (!attemptId) return {};

  let group: ToolValueGroup | undefined;
  try {
    const values = await fetchRunValues(client, attemptId, token ?? undefined);
    group = values.tools.get(valuesKey);
  } catch (err) {
    if (err instanceof RunValuesRefusedError) {
      if (err.reason === SIGN_IN_NOT_RENEWED_REASON) {
        throw new LoginRefusedError(`MCP server '${slug}': ${err.message}`);
      }
      throw new CredentialResolutionError(`MCP server '${slug}': ${err.message}`);
    }
    const cause = err instanceof Error ? err.message : String(err);
    if (credentialsExpected) {
      throw new CredentialResolutionError(
        `Could not resolve the credentials MCP server '${slug}' requires ` +
          `(${requiredKeys.join(", ")}): the listing's values could not be ` +
          `fetched (${cause}). This is a platform-side delivery failure, ` +
          `not a problem with your credentials — list the tools again, and if it ` +
          `persists, sign in or save the credentials again.`,
      );
    }
    console.warn(`[ListPluginTools] Failed to fetch the values of listing '${attemptId}': ${cause}`);
    return {};
  }

  if (group !== undefined && group.url !== dialedUrlOf(entry)) {
    throw new CredentialResolutionError(
      `MCP server '${slug}' changed its URL while its tools were being listed, so its values were not sent. List them again.`,
    );
  }
  if (group === undefined || Object.keys(group.values).length === 0) {
    if (credentialsExpected) {
      throw new CredentialResolutionError(
        `MCP server '${slug}' requires ${requiredKeys.join(", ")}, but the ` +
          `listing received no credentials. Sign in again (or save the ` +
          `credentials again) and list the tools again.`,
      );
    }
    return {};
  }
  return { ...group.values };
}

/**
 * A listing's failure as the activity throws it: a refused login becomes a
 * non-retryable failure of type `ListingLoginRefused` with its own sentence;
 * any other error passes through as it is.
 */
export function listingFailureOf(err: unknown): unknown {
  if (err instanceof OAuthRequiredError || err instanceof LoginRefusedError) {
    return ApplicationFailure.nonRetryable(err.message, LISTING_LOGIN_REFUSED_FAILURE_TYPE);
  }
  return err;
}

export function createListPluginToolsActivities(config: Config) {
  const stigmerClient = new StigmerClient({
    endpoint: config.stigmerBackendEndpoint,
    tokenRef: config.stigmerTokenRef,
    runnerTokenRef: config.stigmerRunnerTokenRef,
  });

  return {
    DiscoverMcpServerCapabilities: async (input: ListPluginToolsInput): Promise<ListPluginToolsOutput> => {
      const { taskQueue } = Context.current().info;
      if (taskQueue.startsWith(SESSION_QUEUE_PREFIX)) {
        throw ApplicationFailure.nonRetryable(
          `A tools listing does not run on a session's task queue (${taskQueue}); the server starts it on the shared runner queue or its own connect sandbox`,
          LISTING_ON_SESSION_QUEUE_FAILURE_TYPE,
        );
      }
      activityStarted();
      // The workflow proxies this activity with a 60s heartbeatTimeout, so it
      // MUST heartbeat: a listing slower than 60s (a stdio cold start, issue
      // #243) would otherwise be killed with an opaque heartbeat timeout
      // instead of reaching the listing's actionable init-timeout errors.
      const hb = startHeartbeat(15_000, () => ({
        phase: "listing_plugin_tools",
        pluginId: input.pluginId,
        ...(input.agentId ? { agentId: input.agentId } : {}),
        server: input.server,
      }));
      try {
        return await listPluginTools(input, {
          stigmerClient,
          // A listing serves no conversation, so the runner's own posture
          // decides; a conversation without a computer is refused a stdio
          // server at the agent's save and at its turns, not here.
          transportPosture: resolveMcpTransportPosture(config.mode, true),
          platformEndpoints: config,
        });
      } catch (err) {
        throw listingFailureOf(err);
      } finally {
        hb.stop();
        activityFinished();
      }
    },
  };
}
