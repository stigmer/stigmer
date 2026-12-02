// Conformance suite for listing the tools of an MCP server an agent writes
// itself (Class B).
// Domain: agentic / agent — the server tools facet, engine-backed.
//
// AgentCommandController.listServerTools lists the tools one of an agent's
// own MCP servers (an entry of spec.mcp_servers) offers now, as the caller,
// and stores nothing. It runs the plugin listing's lane (the connect
// workflow on a runner) against the McpToolFixture, so this facet is the
// execution class's. The contract pinned here:
//
//   - the answer is the server's own tool list, each tool with `destructive`
//     true exactly when its MCP annotation says `destructiveHint: true`, and
//     a listing asks no model;
//   - a listing stores nothing: the agent, its version and its sign-in
//     answers read the same before and after;
//   - the request's own rules: an empty agent id, server or organization is
//     InvalidArgument; an unknown agent, or a server the agent does not
//     write, is NotFound;
//   - a key the server's headers read is planned over the caller's My vault
//     before anything starts: a required key My vault lacks is
//     FailedPrecondition naming the server and the key, and once My vault
//     holds it the runner fetches it and sends it in the header;
//   - a server that answered the OAuth challenge at the agent's save needs a
//     sign-in: none is refused naming the server's login key, and once the
//     caller signs in at its address the listing sends that login.
//
// Out of scope: who may list (direct-handler-authorization, the annotation
// and load-first order; credential-binding, an organization the credential
// does not reach), the save-time probe itself
// (suites/agent-server-sign-in-probe.conformance.test.ts), and the lane's
// renewal and failure classes, which are the plugin listing's and pinned
// there (plugin-tools.conformance.test.ts): one lane serves both holders.
import { Code } from "@connectrpc/connect";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { expectGrpcCode } from "../contract/errors";
import type { ConformanceClients } from "../harness/clients";
import { FixtureTracker } from "../harness/fixtures";
import {
  DESTRUCTIVE_ECHO_TOOL_NAME,
  ECHO_TOOL_NAME,
  FAIL_TOOL_NAME,
  type FixtureTool,
  type McpToolFixture,
} from "../harness/mcp-server";
import type { MockLlmProxy } from "@stigmer/test-support/mock-llm";
import { MockOAuthAuthorizationServer } from "@stigmer/test-support/oauth-authorization-server";
import { makeAgent } from "../support/agents";
import { uniqueName } from "../support/naming";
import { requireLlmProxy, requireMcpFixture } from "../support/runs";
import { myVaultTarget, setSecretsInput, type EnvVarDeclarationInit } from "../support/vaults";
import { createTarget, type TargetProfile } from "../targets";

let target: TargetProfile;
let clients: ConformanceClients;
let mockLlm: MockLlmProxy;
let mcpTools: McpToolFixture;
const fixtures = new FixtureTracker();
const mockAs = new MockOAuthAuthorizationServer();

beforeAll(async () => {
  target = createTarget();
  await target.setup();
  clients = target.clients();
  mockLlm = requireLlmProxy(target);
  mcpTools = requireMcpFixture(target);
  await mockAs.start();
});

afterEach(async () => {
  mockAs.reset();
  mockLlm.reset();
  mcpTools.releaseHolds();
  mcpTools.resetCaptured();
  mcpTools.requireOAuth(undefined);
  await fixtures.cleanup();
});

afterAll(async () => {
  await mockAs.close();
  await target?.teardown();
});

// The server's name inside every agent here, and the login key a sign-in
// saves for it.
const SERVER = "app-tools";
const SERVER_ACCESS_TOKEN = "APP_TOOLS_ACCESS_TOKEN";

const MIXED_SURFACE: readonly FixtureTool[] = [ECHO_TOOL_NAME, DESTRUCTIVE_ECHO_TOOL_NAME, FAIL_TOOL_NAME];

const MIXED_SURFACE_MARKS = {
  [ECHO_TOOL_NAME]: false,
  [DESTRUCTIVE_ECHO_TOOL_NAME]: true,
  [FAIL_TOOL_NAME]: false,
};

/** An agent of `org` writing one server at `url`, removed with the test. */
async function applyAgent(
  org: string,
  url: string,
  headers: Record<string, string> = {},
  env?: Record<string, EnvVarDeclarationInit>,
): Promise<Agent> {
  const agent = await clients.agentCommand.apply(
    makeAgent({
      org,
      name: uniqueName("agt-tools"),
      mcpServers: [{ name: SERVER, url, headers }],
      ...(env !== undefined ? { env } : {}),
    }),
  );
  fixtures.defer(() => clients.agentCommand.delete({ value: agent.metadata!.id }));
  return agent;
}

function listServerTools(agent: Agent, org: string, server: string = SERVER) {
  return clients.agentCommand.listServerTools({ agentId: agent.metadata!.id, server, org });
}

// Puts the fixture behind the mock login server, so the agent's save
// records a sign-in for a server at `address`.
function challengeAt(address: string): void {
  mcpTools.requireOAuth({
    resourceMetadataUrl: `${new URL(address).origin}/.well-known/oauth-protected-resource${new URL(address).pathname}`,
    authorizationServerOrigin: mockAs.issuer(),
  });
}

// Signs the caller in at `address` into their My vault, which is removed
// with the test.
async function signIn(org: string, address: string): Promise<void> {
  const started = await clients.vaultCommand.startSignIn({ vault: myVaultTarget(org), address });
  await clients.vaultCommand.completeSignIn({ state: started.state, code: "conformance-auth-code" });
  const mine = await clients.vaultQuery.getMine({ org });
  fixtures.defer(() => clients.vaultCommand.delete({ resourceId: mine.metadata!.id }));
}

describe("[rpc:AgentCommandController.listServerTools] Agent server tools conformance — the request's own rules", () => {
  it("rejects a missing agent id, server or organization (InvalidArgument each)", async () => {
    const { org } = await target.provisionTenancy();
    await expectGrpcCode(
      () => clients.agentCommand.listServerTools({ agentId: "", server: SERVER, org }),
      Code.InvalidArgument,
      "empty agent_id",
    );
    await expectGrpcCode(
      () => clients.agentCommand.listServerTools({ agentId: "agt_x", server: "", org }),
      Code.InvalidArgument,
      "empty server",
    );
    await expectGrpcCode(
      () => clients.agentCommand.listServerTools({ agentId: "agt_x", server: SERVER, org: "" }),
      Code.InvalidArgument,
      "empty org",
    );
  });

  it("answers NotFound for an agent that does not exist and for a server the agent does not write", async () => {
    const { org } = await target.provisionTenancy();
    await expectGrpcCode(
      () => clients.agentCommand.listServerTools({ agentId: "agt_doesnotexist", server: SERVER, org }),
      Code.NotFound,
      "unknown agent",
    );
    const agent = await applyAgent(org, mcpTools.url([ECHO_TOOL_NAME]));
    const err = await expectGrpcCode(() => listServerTools(agent, org, "elsewhere"), Code.NotFound, "unknown server");
    expect(err.rawMessage).toContain("elsewhere");
  });
});

describe("[rpc:AgentCommandController.listServerTools] Agent server tools conformance — a listing", () => {
  it("answers the server's tools with each one's destructive mark, asking no model", async () => {
    const { org } = await target.provisionTenancy();
    const agent = await applyAgent(org, mcpTools.url(MIXED_SURFACE));

    const listed = await listServerTools(agent, org);

    expect(Object.fromEntries(listed.tools.map((tool) => [tool.name, tool.destructive]))).toEqual(MIXED_SURFACE_MARKS);
    expect(listed.tools.every((tool) => tool.description !== ""), "each tool carries its description").toBe(true);
    expect(mockLlm.requests(), "a listing asks no model").toEqual([]);
  });

  it("stores nothing: the agent, its version and its sign-in answers read the same after two listings", async () => {
    const { org } = await target.provisionTenancy();
    const agent = await applyAgent(org, mcpTools.url(MIXED_SURFACE));
    const before = await clients.agentQuery.get({ value: agent.metadata!.id });

    await listServerTools(agent, org);
    await listServerTools(agent, org);

    const after = await clients.agentQuery.get({ value: agent.metadata!.id });
    expect(after, "the stored agent is untouched").toEqual(before);
    expect(after.status?.versionHash).toBe(agent.status?.versionHash);
  });
});

describe("[rpc:AgentCommandController.listServerTools] Agent server tools conformance — the caller's keys", () => {
  it("refuses a server whose required key is in none of the caller's vaults, naming the server and the key", async () => {
    const { org } = await target.provisionTenancy();
    const agent = await applyAgent(
      org,
      mcpTools.url([ECHO_TOOL_NAME]),
      { "X-Conf-Credential": "${CONF_REQUIRED_KEY}" },
      { CONF_REQUIRED_KEY: { isSecret: true } },
    );

    const err = await expectGrpcCode(() => listServerTools(agent, org), Code.FailedPrecondition, "a key saved nowhere");
    expect(err.rawMessage).toContain(`${SERVER} needs CONF_REQUIRED_KEY`);
    expect(mcpTools.capturedRequests().filter((request) => request.method === "tools/list")).toEqual([]);
  });

  it("lists a server that reads a key once My vault holds it — the runner fetches it and sends it to the server", async () => {
    const { org } = await target.provisionTenancy();
    const mine = await clients.vaultCommand.setSecrets(
      setSecretsInput(myVaultTarget(org), { CONF_REQUIRED_KEY: "conformance-credential" }),
    );
    fixtures.defer(() => clients.vaultCommand.delete({ resourceId: mine.metadata!.id }));
    const agent = await applyAgent(
      org,
      mcpTools.url([ECHO_TOOL_NAME]),
      { "X-Conf-Credential": "${CONF_REQUIRED_KEY}" },
      { CONF_REQUIRED_KEY: { isSecret: true } },
    );
    mcpTools.resetCaptured();

    const listed = await listServerTools(agent, org);

    expect(listed.tools.map((tool) => tool.name)).toEqual([ECHO_TOOL_NAME]);
    const carried = mcpTools
      .capturedRequests()
      .map((request) => request.headers["x-conf-credential"])
      .filter((value) => value !== undefined);
    expect(carried.length, "the listing reached the fixture").toBeGreaterThan(0);
    expect(new Set(carried), "the value came from My vault").toEqual(new Set(["conformance-credential"]));
  });
});

describe("[rpc:AgentCommandController.listServerTools] Agent server tools conformance — a server that asked for a sign-in at the agent's save", () => {
  it("refuses a listing nobody signed in for, naming the login key, and lists with the caller's sign-in once made", async () => {
    const { org } = await target.provisionTenancy();
    const address = mcpTools.url();
    challengeAt(address);
    const agent = await applyAgent(org, address);
    expect(agent.status?.serverSignIns.map((answer) => answer.signIn?.oauthOnly), "the save recorded a sign-in").toEqual([
      true,
    ]);

    const refused = await expectGrpcCode(() => listServerTools(agent, org), Code.FailedPrecondition, "no sign-in");
    expect(refused.rawMessage).toContain(`${SERVER} needs ${SERVER_ACCESS_TOKEN}`);

    await signIn(org, address);
    mcpTools.resetCaptured();
    const listed = await listServerTools(agent, org);

    expect(listed.tools.map((tool) => tool.name)).toEqual([ECHO_TOOL_NAME]);
    const lists = mcpTools.capturedRequests().filter((request) => request.method === "tools/list");
    expect(lists.length).toBeGreaterThan(0);
    expect(
      lists.every((request) => String(request.headers.authorization ?? "").startsWith("Bearer mock-access-token-")),
      "every request that reached the tool surface carried the caller's login",
    ).toBe(true);
  });
});
