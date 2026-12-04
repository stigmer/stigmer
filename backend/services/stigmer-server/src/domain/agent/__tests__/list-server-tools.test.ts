/**
 * Pins listAgentServerTools, the entry that lists one of an agent's own MCP
 * servers' tools through the shared listing lane (server-tools/list.ts):
 * the input and lookup refusals (InvalidArgument, NotFound for the agent
 * and for a server it does not write), the annotation's can_view on the
 * agent by its id asked after the load and before the server is looked up
 * or the engine read, the server handed to the lane as a run of the agent
 * at its head reads it (its login key from the sign-in answer recorded at
 * the save, its home the agent at its version), and the agent named on the
 * attempt and the workflow input in place of a plugin, and a refused login
 * answered with the reason LOGIN_REFUSED as the plugin's is
 * (stigmer/stigmer#3571). The lane's own rules (credentials, sandbox,
 * failure mapping) are the plugin entry's tests, one lane serving both
 * holders.
 */
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { beforeEach, describe, expect, it } from "vitest";

import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { ListAgentServerToolsInputSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { IamPermission } from "@stigmer/apis/ai/stigmer/iam/v1/enum_pb";

import { UNBOUND_CREDENTIAL_BINDING, admittingBinding } from "../../../authorization/__tests__/unbound-credential-binding.js";
import { BOUND_ELSEWHERE_DENY_REASON } from "../../../authorization/credential-binding.js";
import { createLogger } from "../../../boot/logger.js";
import type { Authorizer, AuthzCheck } from "../../../extensions/authorizer.js";
import type { CallerIdentity } from "../../../extensions/identity.js";
import { errorReasonOf } from "../../../pipeline/errors.js";
import { newPermissiveSingleTeamAuthorizer } from "../../../pipeline/steps/authorize.js";
import type { ConnectAttemptRecord, Store } from "../../../store/interface.js";
import { ResourceNotFoundError } from "../../../store/interface.js";
import type { ConnectPlanInput, VaultResolver } from "../../vault/resolve.js";
import type { PluginToolsEngine, ToolsRunOutcome, ToolsWorkflowInput } from "../../server-tools/engine.js";
import { LIST_TOOLS_ORG_DENIED } from "../../server-tools/list.js";
import type { ServerToolsDeps } from "../../server-tools/list.js";
import { listAgentServerTools } from "../list-server-tools.js";

const silentLogger = createLogger({ level: "error", pretty: false, write: () => {} });

const ORG = "org_acme";
const AGENT_ID = "agt_support";
const VERSION = "v-hash-1";
const ADDRESS = "https://tools.acme.test/mcp";

const caller: CallerIdentity = { identityId: "acc_person", callerClass: "user", issuer: "", rawToken: "" };

/** An agent writing one server that asked for a sign-in at its save, and one that reads a key. */
function storedAgent(): Agent {
  return create(AgentSchema, {
    metadata: { id: AGENT_ID, org: ORG, name: "Support", slug: "support" },
    spec: {
      instructions: "Answer the customer's question.",
      mcpServers: [
        { name: "acme-tools", url: ADDRESS },
        { name: "billing", url: "https://billing.acme.test/mcp", headers: { "X-Key": "${BILLING_KEY}" } },
      ],
      env: { BILLING_KEY: { isSecret: true } },
    },
    status: {
      versionHash: VERSION,
      serverSignIns: [{ name: "acme-tools", url: ADDRESS, signIn: { oauthOnly: true } }],
    },
  });
}

class AttemptTable {
  readonly rows = new Map<string, ConnectAttemptRecord>();
  readonly created: ConnectAttemptRecord[] = [];
  create(attempt: ConnectAttemptRecord): Promise<void> {
    this.created.push(attempt);
    this.rows.set(attempt.id, attempt);
    return Promise.resolve();
  }
  findLive(id: string): Promise<ConnectAttemptRecord | undefined> {
    return Promise.resolve(this.rows.get(id));
  }
  delete(id: string): Promise<void> {
    this.rows.delete(id);
    return Promise.resolve();
  }
  deleteExpired(): Promise<number> {
    return Promise.resolve(0);
  }
  deleteByOrg(): Promise<number> {
    return Promise.resolve(0);
  }
}

/** A store answering the agent read and the attempt table only; any other member throws. */
function fakeStore(attempts: AttemptTable, agent: Agent | null = storedAgent()): Store {
  const answers: Partial<Store> = {
    getResource: ((kind: ApiResourceKind, id: string) => {
      expect(kind).toBe(ApiResourceKind.agent);
      return agent === null || id !== AGENT_ID
        ? Promise.reject(new ResourceNotFoundError(`agent/${id}`))
        : Promise.resolve(agent);
    }) as Store["getResource"],
    connectAttempts: attempts,
  };
  return new Proxy(answers as Store, {
    get(target, prop) {
      if (prop in target) {
        return target[prop as keyof Store];
      }
      throw new Error(`store.${String(prop)} reached by a listing`);
    },
  });
}

function recordingAuthorizer(kind: "allow" | "deny"): { authorizer: Authorizer; checks: AuthzCheck[] } {
  const checks: AuthzCheck[] = [];
  return {
    checks,
    authorizer: {
      authorize(_caller, check) {
        checks.push(check);
        return Promise.resolve(kind === "allow" ? { kind: "allow" } : { kind: "deny", reason: "" });
      },
    },
  };
}

interface Harness {
  readonly deps: ServerToolsDeps;
  readonly planned: ConnectPlanInput[];
  readonly starts: { attemptId: string; input: ToolsWorkflowInput; attemptLive: boolean }[];
}

function harness(
  attempts: AttemptTable,
  overrides: { agent?: Agent | null; authorizer?: Authorizer; outcome?: ToolsRunOutcome; binding?: ServerToolsDeps["credentialBinding"] } = {},
): Harness {
  const planned: ConnectPlanInput[] = [];
  const starts: Harness["starts"] = [];
  const outcome: ToolsRunOutcome = overrides.outcome ?? {
    ok: true,
    output: { tools: [{ name: "list_invoices", description: "Lists invoices", destructiveHint: false }] },
  };
  const engine: PluginToolsEngine = {
    startListing(attemptId, input) {
      starts.push({ attemptId, input, attemptLive: attempts.rows.has(attemptId) });
      return Promise.resolve({ workflowId: `wf-${attemptId}`, result: () => Promise.resolve(outcome) });
    },
  };
  const resolver: VaultResolver = {
    planRun: () => Promise.reject(new Error("not used")),
    openRun: () => Promise.reject(new Error("not used")),
    planConnect: (input) => {
      planned.push(input);
      return Promise.resolve([]);
    },
    openConnect: () => Promise.reject(new Error("not used")),
    planEmbeddingCoverage: () => Promise.reject(new Error("not used")),
  };
  return {
    planned,
    starts,
    deps: {
      store: fakeStore(attempts, overrides.agent === undefined ? storedAgent() : overrides.agent),
      logger: silentLogger,
      authorizer: overrides.authorizer ?? newPermissiveSingleTeamAuthorizer(),
      credentialBinding: overrides.binding ?? UNBOUND_CREDENTIAL_BINDING,
      engineState: () => ({ connected: true, engine }),
      runnerAuth: {
        isEnabled: () => true,
        mint: (_lane, binding) => ({ token: `token-for-${binding}`, ttlSeconds: 60 }),
        verify: () => {
          throw new Error("not used");
        },
      },
      vaultResolver: resolver,
      sandboxLane: { enabled: false },
    },
  };
}

function input(server: string, overrides: { agentId?: string; org?: string } = {}) {
  return create(ListAgentServerToolsInputSchema, {
    agentId: overrides.agentId ?? AGENT_ID,
    server,
    org: overrides.org ?? ORG,
  });
}

async function refusal(promise: Promise<unknown>): Promise<ConnectError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ConnectError);
    return error as ConnectError;
  }
  throw new Error("expected a refusal, the listing succeeded");
}

let attempts: AttemptTable;
beforeEach(() => {
  attempts = new AttemptTable();
});

describe("listAgentServerTools — refusals before anything starts", () => {
  it("refuses a missing agent id, server or organization", async () => {
    const { deps } = harness(attempts);
    for (const bad of [input("acme-tools", { agentId: "" }), input(""), input("acme-tools", { org: "" })]) {
      expect((await refusal(listAgentServerTools(deps, bad, caller))).code).toBe(Code.InvalidArgument);
    }
  });

  it("answers NotFound for an agent that does not exist and for a server it does not write", async () => {
    const { deps } = harness(attempts);
    const agent = await refusal(listAgentServerTools(deps, input("acme-tools", { agentId: "agt_gone" }), caller));
    expect(agent.code).toBe(Code.NotFound);
    expect(agent.rawMessage).toBe("agent not found: agt_gone");
    const server = await refusal(listAgentServerTools(deps, input("elsewhere"), caller));
    expect(server.code).toBe(Code.NotFound);
    expect(server.rawMessage).toContain("elsewhere");
    expect(attempts.created).toEqual([]);
  });

  it("answers NotFound for a missing agent before asking anything, even under denial (load-first)", async () => {
    const { authorizer, checks } = recordingAuthorizer("deny");
    const { deps } = harness(attempts, { agent: null, authorizer });
    expect((await refusal(listAgentServerTools(deps, input("acme-tools"), caller))).code).toBe(Code.NotFound);
    expect(checks).toEqual([]);
  });

  it("denies with the annotation copy, asking can_view on the agent by its id, before the server or the engine is read", async () => {
    const { authorizer, checks } = recordingAuthorizer("deny");
    const { deps, starts } = harness(attempts, { authorizer });
    // A server the agent does not write would answer NOT_FOUND; denial
    // comes first, so the caller learns nothing about its servers.
    const denied = await refusal(listAgentServerTools(deps, input("no-such-server"), caller));
    expect(denied.code).toBe(Code.PermissionDenied);
    expect(denied.rawMessage).toBe("unauthorized to list agent server tools");
    expect(checks).toEqual([
      expect.objectContaining({
        permission: IamPermission.can_view,
        resourceKind: ApiResourceKind.agent,
        resourceId: AGENT_ID,
      }),
    ]);
    expect(starts).toEqual([]);
  });
});

describe("listAgentServerTools — the organization the listing runs in", () => {
  it("refuses a caller allowed on the agent who cannot view the organization the listing names, touching no attempt or engine", async () => {
    const checks: AuthzCheck[] = [];
    const authorizer: Authorizer = {
      authorize(_caller, check) {
        checks.push(check);
        return Promise.resolve(check.resourceKind === ApiResourceKind.agent ? { kind: "allow" } : { kind: "deny", reason: "" });
      },
    };
    const { deps, starts, planned } = harness(attempts, { authorizer });
    const refused = await refusal(listAgentServerTools(deps, input("acme-tools", { org: "org_not_mine" }), caller));
    expect(refused.code).toBe(Code.PermissionDenied);
    expect(refused.rawMessage).toBe(LIST_TOOLS_ORG_DENIED);
    expect(checks.map((check) => [check.resourceKind, check.resourceId])).toEqual([
      [ApiResourceKind.agent, AGENT_ID],
      [ApiResourceKind.organization, "org_not_mine"],
    ]);
    expect(attempts.created).toEqual([]);
    expect(planned).toEqual([]);
    expect(starts).toEqual([]);
  });

  it("refuses a credential bound to another organization, though allowed on the agent, touching no attempt or engine", async () => {
    const { deps, starts, planned } = harness(attempts, { binding: admittingBinding() });
    const refused = await refusal(listAgentServerTools(deps, input("acme-tools"), { ...caller, boundOrg: "org_a" }));
    expect(refused.code).toBe(Code.PermissionDenied);
    expect(refused.rawMessage).toBe(BOUND_ELSEWHERE_DENY_REASON);
    expect(attempts.created).toEqual([]);
    expect(planned).toEqual([]);
    expect(starts).toEqual([]);
  });
});

describe("listAgentServerTools — a listing", () => {
  it("hands the lane the server as a run reads it: the agent at its version, the login key its recorded sign-in asks", async () => {
    const { deps, planned } = harness(attempts);

    await listAgentServerTools(deps, input("acme-tools"), caller);

    expect(planned).toHaveLength(1);
    const server = planned[0]!.server;
    expect(server.home).toEqual({ kind: "agent", agentId: AGENT_ID, agentName: "Support", agentVersion: VERSION });
    expect(server.entry.name).toBe("acme-tools");
    expect(server.entry.env).toEqual(["ACME_TOOLS_ACCESS_TOKEN"]);
    expect(server.entry.signIn?.oauthOnly).toBe(true);
    expect(planned[0]!.orgId).toBe(ORG);
    expect(planned[0]!.person).toBe("acc_person");
  });

  it("names the agent on the attempt and the workflow input, never a plugin, and ends the attempt", async () => {
    const { deps, starts } = harness(attempts);

    const listed = await listAgentServerTools(deps, input("acme-tools"), caller);

    expect(listed.tools.map((tool) => [tool.name, tool.destructive])).toEqual([["list_invoices", false]]);
    expect(attempts.created).toHaveLength(1);
    const attempt = attempts.created[0]!;
    expect(attempt.holder).toEqual({ kind: "agent", agentId: AGENT_ID });
    expect(attempt.server).toBe("acme-tools");
    expect(attempt.id.startsWith(`connect-${AGENT_ID}-`)).toBe(true);
    expect(starts).toEqual([
      {
        attemptId: attempt.id,
        attemptLive: true,
        input: {
          plugin_id: "",
          agent_id: AGENT_ID,
          server: "acme-tools",
          execution_context_id: attempt.id,
          execution_context_token: `token-for-${attempt.id}`,
        },
      },
    ]);
    expect(attempts.rows.size, "the attempt ended with the listing").toBe(0);
  });

  it("reads a key an agent's server templates from the agent's own declaration", async () => {
    const { deps, planned } = harness(attempts);

    await listAgentServerTools(deps, input("billing"), caller);

    const server = planned[0]!.server;
    expect(server.entry.env).toEqual(["BILLING_KEY"]);
    expect(server.env["BILLING_KEY"]?.isSecret).toBe(true);
  });

  it("maps a failed listing with the agent's server name, not a plugin's", async () => {
    const { deps } = harness(attempts, { outcome: { ok: false, failure: { kind: "application", message: "connect ECONNREFUSED" } } });
    const failed = await refusal(listAgentServerTools(deps, input("acme-tools"), caller));
    expect(failed.code).toBe(Code.FailedPrecondition);
    expect(failed.rawMessage).toContain("listing the tools of acme-tools failed: connect ECONNREFUSED");
    expect(errorReasonOf(failed)).toBeUndefined();
  });

  it("answers a refused login with the runner's sentence and the reason LOGIN_REFUSED", async () => {
    const sentence = "MCP server 'acme-tools' refused its login: its endpoint answered HTTP 401";
    const { deps } = harness(attempts, {
      outcome: { ok: false, failure: { kind: "application", message: sentence, type: "ListingLoginRefused" } },
    });
    const failed = await refusal(listAgentServerTools(deps, input("acme-tools"), caller));
    expect(failed.code).toBe(Code.FailedPrecondition);
    expect(failed.rawMessage).toBe(sentence);
    expect(errorReasonOf(failed)).toBe("LOGIN_REFUSED");
  });
});
