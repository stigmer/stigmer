/**
 * A tools listing: the tools one MCP server offers now, asked as the
 * caller, with nothing stored. Whoever holds the server, a plugin
 * (PluginCommandController.listTools, `stigmer connect plugin`, the plugin
 * page's Check tools) or an agent that writes it itself
 * (AgentCommandController.listServerTools, `stigmer connect agent`, the
 * agent page's Check tools), the lane is this one. Each entry loads its
 * holder, checks the RPC's own annotation, admits the organization
 * ({@link admitListingOrganization}), finds the server and hands it here as
 * the run would read it (run/run-servers.ts `RunServer`).
 *
 * The listing runs on a RUNNER, never in this server: the server's address
 * or local program is reached from where the organization's turns run.
 * This module starts the connect workflow (the wire name
 * `stigmer/mcp-server/connect`, the server's own workflow, whose one
 * activity runs on the runner) through the engine seam (engine.ts) and
 * waits for its answer. Which runner serves it, the shared queue's or a
 * connect sandbox provisioned for this listing alone, is sandbox.ts's
 * decision (stigmer/stigmer#1474).
 *
 * The caller's values. A server that reads a key or takes a login is
 * planned over the caller's My vault first, so a listing missing a required
 * key is refused naming it before anything starts (the runner's fetch plans
 * it again and opens it). The listing records a connect attempt
 * (attempt.ts) that binds the runner credential minted for it to the
 * caller and this one server of its holder, and ends it when the listing
 * settles.
 *
 * Every listing runs under a workflow id of its own: two people listing one
 * server each get their own run, read with their own vault.
 *
 * A refused login (the server refused the login or key it was sent, or the
 * caller's sign-in expired and could not be renewed) reaches the runner's
 * failure as one type, and the listing answers it with the refusal reason
 * {@link LOGIN_REFUSED_REASON}: a client offers to sign in again by the
 * reason, never by the sentence, so an unreachable server is never mistaken
 * for one (stigmer/stigmer#3571).
 *
 * Proven by domain/plugin/__tests__/list-tools.test.ts,
 * domain/agent/__tests__/list-server-tools.test.ts, and the execution
 * conformance suites plugin-tools.conformance.test.ts and
 * agent-server-tools.conformance.test.ts (CONFORMANCE_TARGET=local-execution).
 */
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";

import { PluginToolSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/io_pb";
import type { PluginTool } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/io_pb";
import type { McpServerEntry } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/status_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { IamPermission } from "@stigmer/apis/ai/stigmer/iam/v1/enum_pb";

import type { Logger } from "../../boot/logger.js";
import type { Authorizer } from "../../extensions/authorizer.js";
import type { CallerIdentity } from "../../extensions/identity.js";
import { failedPreconditionError, internalError, unavailableError } from "../../pipeline/errors.js";
import { authorizeResolvedResource } from "../../pipeline/steps/authorize.js";
import type { OrganizationAdmission } from "../../pipeline/steps/refuse-bound-elsewhere.js";
import { refuseBoundElsewhere } from "../../pipeline/steps/refuse-bound-elsewhere.js";
import type { RunnerCredentialProvider } from "../../runnerauth/runner-credential-provider.js";
import { TOKEN_TYPE_EXECUTION_SCOPED } from "../../runnerauth/runnerauth.js";
import type { SandboxLane } from "../../sandbox/lane.js";
import type { ConnectAttemptHolder, Store } from "../../store/interface.js";
import type { RunServer } from "../run/run-servers.js";
import { runPersonOfCaller, toolNameOf, toolRequirements } from "../vault/resolve.js";
import type { VaultResolver } from "../vault/resolve.js";
import {
  LEGACY_OAUTH_REQUIRED_FAILURE_TYPE,
  LISTING_LOGIN_REFUSED_FAILURE_TYPE,
} from "../../temporal/plugintools/names.js";
import { endConnectAttempt, recordConnectAttempt } from "./attempt.js";
import type {
  PluginToolsEngineStateProvider,
  ToolsRunFailure,
  ToolsTaskQueue,
  ToolsWorkflowInput,
} from "./engine.js";
import { newConnectExecutionId } from "./execution-id.js";
import { acquireConnectRoute } from "./sandbox.js";
import type { ConnectRoute } from "./sandbox.js";

/**
 * The listing workflow's WorkflowRunTimeout: the runner's 270 s allowance
 * for a local program's first start (a first run may download and compile
 * packages through npx, uvx or go run) plus margin for the listing itself.
 * Anything smaller makes the runner's own, actionable timeout unreachable.
 * It is also the bound on "no runner ever picked up the task", so a listing
 * against a dead runner waits the full budget before DEADLINE_EXCEEDED.
 */
export const LIST_TOOLS_TIMEOUT = { ms: 420_000, label: "7m0s" } as const;

/** The refusal when the caller cannot view the organization a listing would run in. */
export const LIST_TOOLS_ORG_DENIED = "unauthorized to list a server's tools in this organization";

/** Added to the budget to bound the handler's wait on the result: a backstop only. */
export const LIST_TOOLS_GET_BUFFER_MS = 15_000;

export interface ServerToolsDeps {
  readonly store: Store;
  readonly logger: Logger;
  /** Evaluates each entry's annotation (can_view on its holder) and the organization's view. */
  readonly authorizer: Authorizer;
  /** The composed credential binding: a bound credential lists only in the organizations it reaches. */
  readonly credentialBinding: OrganizationAdmission;
  readonly engineState: PluginToolsEngineStateProvider;
  /** Mints the listing's runner credential. */
  readonly runnerAuth: RunnerCredentialProvider;
  /** The run credential resolver: a listing's values come from the caller's My vault, by the run rule. */
  readonly vaultResolver: VaultResolver;
  /** The composed sandbox lane: disabled, a listing runs on the shared runner queue. */
  readonly sandboxLane: SandboxLane;
}

/**
 * The organization a listing runs in: it reads the caller's vault there,
 * records its attempt there (and a hosting edition starts its sandbox
 * there), so a credential that does not reach it may not list, and nor may
 * a caller who cannot view it. Each entry calls it after its holder's own
 * check and before it says whether the server exists.
 */
export async function admitListingOrganization(
  deps: Pick<ServerToolsDeps, "authorizer" | "credentialBinding">,
  identity: CallerIdentity,
  org: string,
): Promise<void> {
  await refuseBoundElsewhere(deps.credentialBinding, identity, org);
  await authorizeResolvedResource(
    deps.authorizer,
    identity,
    { permission: IamPermission.can_view, resourceKind: ApiResourceKind.organization, resourceId: org },
    LIST_TOOLS_ORG_DENIED,
  );
}

/** Lists `server`'s tools in `org` as `identity`, through a runner; stores nothing past the listing. */
export async function listServerTools(
  deps: ServerToolsDeps,
  identity: CallerIdentity,
  org: string,
  server: RunServer,
): Promise<PluginTool[]> {
  const engineState = deps.engineState();
  if (!engineState.connected) {
    throw failedPreconditionError("listing a server's tools is not available: Temporal not configured");
  }

  const person = runPersonOfCaller(identity);
  const needsValues = toolRequirements(server).length > 0;
  if (needsValues) {
    await deps.vaultResolver.planConnect({ orgId: org, person, server });
  }

  const holder = holderOf(server);
  const executionId = newConnectExecutionId(holder.kind === "plugin" ? holder.pluginId : holder.agentId);
  try {
    await recordConnectAttempt(deps.store, deps.logger, {
      id: executionId,
      org,
      createdBy: identity.identityId,
      person,
      holder,
      server: server.entry.name,
      ttlMs: LIST_TOOLS_TIMEOUT.ms + LIST_TOOLS_GET_BUFFER_MS,
    });
  } catch (error) {
    throw internalError(error, "failed to record the tools listing");
  }

  let route: ConnectRoute | undefined;
  try {
    route = await acquireConnectRoute(deps.sandboxLane, deps.logger, {
      connectExecutionId: executionId,
      org,
      caller: identity,
    });
    const workflowInput = withCredential(deps, executionId, needsValues, route.taskQueue, workflowInputOf(server));
    let run;
    try {
      run = await engineState.engine.startListing(executionId, workflowInput, LIST_TOOLS_TIMEOUT.ms, route.taskQueue);
    } catch (error) {
      deps.logger.error("Failed to start a tools listing", {
        ...holderLogFields(holder),
        server: server.entry.name,
        error: error instanceof Error ? error.message : String(error),
      });
      throw internalError(error, "failed to start the tools listing");
    }
    const outcome = await run.result(LIST_TOOLS_TIMEOUT.ms + LIST_TOOLS_GET_BUFFER_MS);
    if (!outcome.ok) {
      throw mapListingFailure(deps.logger, server, run.workflowId, outcome.failure);
    }
    return (outcome.output.tools ?? []).map((tool) =>
      create(PluginToolSchema, {
        name: tool.name ?? "",
        description: tool.description ?? "",
        destructive: tool.destructiveHint === true,
      }),
    );
  } finally {
    await route?.release();
    await endConnectAttempt(deps.store, deps.logger, executionId);
  }
}

/** The saved resource a server's attempt names. */
function holderOf(server: RunServer): ConnectAttemptHolder {
  const home = server.home;
  switch (home.kind) {
    case "plugin":
      return { kind: "plugin", pluginId: home.pluginId };
    case "agent":
      return { kind: "agent", agentId: home.agentId };
    /* v8 ignore next -- @preserve: the exhaustiveness guard over a closed union; no value reaches it */
    default: {
      const unreachable: never = home;
      return unreachable;
    }
  }
}

/** The workflow's ids-only input: the holder and the server's name in it. */
function workflowInputOf(server: RunServer): ToolsWorkflowInput {
  const holder = holderOf(server);
  return holder.kind === "plugin"
    ? { plugin_id: holder.pluginId, server: server.entry.name }
    : { plugin_id: "", agent_id: holder.agentId, server: server.entry.name };
}

function holderLogFields(holder: ConnectAttemptHolder): Record<string, string> {
  return holder.kind === "plugin" ? { plugin_id: holder.pluginId } : { agent_id: holder.agentId };
}

/**
 * The workflow input with the listing's attempt and, when the server reads
 * values on the shared runner queue, the runner credential bound to it. A
 * minting failure degrades, not fails: the fetch then refuses with an
 * actionable error.
 *
 * A connect sandbox gets no credential on its input: its runner already
 * holds one minted for this person and this listing alone (sandbox.ts),
 * and with no per-call token the values fetch falls back to it. The input
 * is written to Temporal history in the clear, so a token there is
 * readable by anything that reads the job store; the shared runner route
 * is the one place it still travels, because no sandbox exists there to
 * hold it.
 */
function withCredential(
  deps: ServerToolsDeps,
  executionId: string,
  needsValues: boolean,
  taskQueue: ToolsTaskQueue,
  input: ToolsWorkflowInput,
): ToolsWorkflowInput {
  if (!needsValues) {
    return input;
  }
  const withAttempt: ToolsWorkflowInput = { ...input, execution_context_id: executionId };
  if (taskQueue.kind === "sandbox" || !deps.runnerAuth.isEnabled(TOKEN_TYPE_EXECUTION_SCOPED)) {
    return withAttempt;
  }
  try {
    const minted = deps.runnerAuth.mint(TOKEN_TYPE_EXECUTION_SCOPED, executionId, 0);
    return { ...withAttempt, execution_context_token: minted.token };
  } catch (error) {
    deps.logger.warn("Failed to mint the listing's runner credential — the runner cannot fetch its values", {
      execution_id: executionId,
      error: error instanceof Error ? error.message : String(error),
    });
    return withAttempt;
  }
}

/** The name a listing's messages give a server: its plugin's tool name, or an agent's server name. */
export function listedServerName(server: RunServer): string {
  return server.home.kind === "plugin" ? toolNameOf(server.home.pluginName, server.entry.name) : server.entry.name;
}

/**
 * The reason a tools listing's refused login carries, documented on
 * PluginCommandController.listTools and AgentCommandController.listServerTools:
 * the server refused the login or key it was sent, or the caller's sign-in
 * for it expired and could not be renewed. No metadata.
 */
export const LOGIN_REFUSED_REASON = "LOGIN_REFUSED";

/** The failure types a refused login arrives as: the runner's, and the one a runner before it sends. */
const LOGIN_REFUSED_FAILURE_TYPES: ReadonlySet<string> = new Set([
  LISTING_LOGIN_REFUSED_FAILURE_TYPE,
  LEGACY_OAUTH_REQUIRED_FAILURE_TYPE,
]);

/**
 * Maps a classified listing failure to the gRPC status: the runner's own
 * user-facing message as FAILED_PRECONDITION (the server, its address or
 * its login refused; a refused login, told by the failure's type, passes
 * the runner's sentence through and carries {@link LOGIN_REFUSED_REASON}),
 * the budget that fired as DEADLINE_EXCEEDED, a run
 * Temporal lost as UNAVAILABLE. Anything else is a fault in Stigmer's own
 * run (a workflow task failure, a cancelled or terminated run, a dropped
 * connection to the engine), answered as INTERNAL in authored words that
 * name the server: no advice that sends the person to their sign-in or
 * command, and the cause stays in the server's log (internalError), beside
 * the workflow id this function logs (stigmer/stigmer#3511).
 */
export function mapListingFailure(
  logger: Logger,
  server: RunServer,
  workflowId: string,
  failure: ToolsRunFailure,
): ConnectError {
  const name = listedServerName(server);
  logger.error("Tools listing failed", {
    workflow_id: workflowId,
    ...holderLogFields(holderOf(server)),
    server: server.entry.name,
    failure_kind: failure.kind,
    ...(failure.kind === "application" && failure.type !== undefined ? { failure_type: failure.type } : {}),
  });
  switch (failure.kind) {
    case "application":
      if (failure.type !== undefined && LOGIN_REFUSED_FAILURE_TYPES.has(failure.type)) {
        return failedPreconditionError(failure.message, { reason: LOGIN_REFUSED_REASON });
      }
      return failedPreconditionError(listingFailureMessage(name, server.entry, failure.message));
    case "timeout":
      return new ConnectError(
        `listing the tools of ${name} did not complete within the ${LIST_TOOLS_TIMEOUT.label} budget — ` +
          "if this repeats, check that your runner is running and healthy",
        Code.DeadlineExceeded,
      );
    case "service-not-found":
      return unavailableError(`listing the tools of ${name} is temporarily unavailable`);
    case "other":
      return internalError(new Error(failure.message), `failed to list the tools of ${name}`);
    /* v8 ignore next -- @preserve: the exhaustiveness guard over a closed union; no value reaches it */
    default: {
      const exhaustive: never = failure;
      throw new Error(`unhandled listing failure ${String(exhaustive)}`);
    }
  }
}

/**
 * A transport-aware failure message for a failure that is not a refused
 * login (those pass the runner's own sentence through, by their type). A
 * local program fails on a missing command or its arguments; a server at an
 * address on reachability or its login, which the runner could not tell
 * apart.
 */
export function listingFailureMessage(name: string, entry: McpServerEntry, cause: string): string {
  if (entry.transport.case === "stdio") {
    return (
      `listing the tools of ${name} failed: ${cause}. It is a local program the runner starts — ` +
      "check that the command is installed and its arguments and variables are right"
    );
  }
  return (
    `listing the tools of ${name} failed: ${cause}. Check that the server's address is ` +
    "reachable and your sign-in or key is valid"
  );
}
