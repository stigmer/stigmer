// In-process test for `connect agent` orchestration over an in-memory
// backend serving the agent and vault controllers.
//
// Pins: the agent resolves by slug in the caller's organization, or by id;
// its one server is used without --server, several are refused naming them,
// and an unknown --server or an agent that writes no server is refused
// (pointing at `connect plugin`); the listing is the agent's
// listServerTools with the agent id, the server's name and the org; a
// server that asked for a sign-in at the agent's save, at its current
// address, is listed without one when My vault holds a login there, and off
// where no sign-in can finish it stops with the command to run where one
// can, offering no pasted key; an answer recorded at another address asks nothing; a listing
// refused for its login (the server's reason LOGIN_REFUSED) is said in the
// server's words, ending with the command that signs in again, and an
// unreachable server's refusal, which carries no reason, is not
// (stigmer/stigmer#3571). The renderer names the agent.

import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { type Agent, AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentCommandController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/command_pb";
import {
  type ListAgentServerToolsInput,
  ListAgentServerToolsOutputSchema,
} from "@stigmer/apis/ai/stigmer/agentic/agent/v1/io_pb";
import { AgentQueryController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/query_pb";
import type { AgentServerSignInSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/status_pb";
import { VaultSchema } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/api_pb";
import { VaultQueryController } from "@stigmer/apis/ai/stigmer/agentic/vault/v1/query_pb";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { Stigmer } from "@stigmer/client";
import { beforeEach, describe, expect, it } from "vitest";
import { CliExitError, UsageError } from "../../../errors/index.js";
import { type ConnectAgentOptions, connectAgent } from "../connect-agent.js";
import { renderAgentConnectResult } from "../display.js";

const ADDRESS = "https://tools.acme.test/mcp";

let listCalls: ListAgentServerToolsInput[] = [];
let listFailure: ConnectError | undefined;
let served: Agent;
// The caller's My vault: undefined answers NOT_FOUND (none yet).
let myConnections: string[] | undefined;

type SignInInit = MessageInitShape<typeof AgentServerSignInSchema>;

function agentWith(
  servers: readonly { name: string; url: string; headers?: Record<string, string> }[],
  answers: readonly SignInInit[] = [],
): Agent {
  return create(AgentSchema, {
    metadata: { id: "agt_1", slug: "support", org: "acme" },
    spec: { mcpServers: servers.map((server) => ({ headers: {}, ...server })) },
    status: { serverSignIns: [...answers] },
  });
}

const client = new Stigmer({
  baseUrl: "/",
  getAccessToken: () => "t",
  customTransport: createRouterTransport(({ service }) => {
    service(AgentQueryController, {
      get: (id) => {
        if (id.value !== "agt_1") throw new ConnectError("no agent", Code.NotFound);
        return served;
      },
      getByReference: (ref) => {
        if (ref.org !== "acme" || ref.slug !== "support") throw new ConnectError("no agent", Code.NotFound);
        return served;
      },
    });
    service(AgentCommandController, {
      listServerTools: (input) => {
        listCalls.push(input);
        if (listFailure !== undefined) throw listFailure;
        return create(ListAgentServerToolsOutputSchema, {
          tools: [
            { name: "list_invoices", description: "List invoices" },
            { name: "void_invoice", description: "Void an invoice", destructive: true },
          ],
        });
      },
    });
    service(VaultQueryController, {
      getMine: () => {
        if (myConnections === undefined) throw new ConnectError("no My vault", Code.NotFound);
        return create(VaultSchema, {
          spec: { connections: Object.fromEntries(myConnections.map((address) => [address, {}])) },
        });
      },
    });
  }),
});

function options(overrides: Partial<ConnectAgentOptions> = {}): ConnectAgentOptions {
  return {
    reference: "support",
    org: "acme",
    consoleURL: () => "https://app.stigmer.ai",
    probeLocalConsole: false,
    canSignIn: false,
    ...overrides,
  };
}

beforeEach(() => {
  listCalls = [];
  listFailure = undefined;
  myConnections = undefined;
  served = agentWith([{ name: "acme-tools", url: ADDRESS }]);
});

describe("connectAgent: choosing the server", () => {
  it("lists the agent's only server through listServerTools, naming the agent, the server and the org", async () => {
    const result = await connectAgent(client, options());
    expect(listCalls).toHaveLength(1);
    expect(listCalls[0]).toMatchObject({ agentId: "agt_1", server: "acme-tools", org: "acme" });
    expect(result.tools.map((tool) => tool.name)).toEqual(["list_invoices", "void_invoice"]);
  });

  it("refuses an agent with several servers until --server names one, then lists that one", async () => {
    served = agentWith([
      { name: "billing", url: "https://a.example/mcp" },
      { name: "docs", url: "https://b.example/mcp" },
    ]);
    const err = await connectAgent(client, options()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UsageError);
    expect(String((err as Error).message)).toContain("writes 2 MCP servers: billing, docs");
    expect(String((err as Error).message)).toContain("stigmer connect agent support --server <name>");
    expect(listCalls).toHaveLength(0);

    await connectAgent(client, options({ server: "docs" }));
    expect(listCalls[0]?.server).toBe("docs");
  });

  it("resolves an agent named by its id", async () => {
    const result = await connectAgent(client, options({ reference: "agt_1" }));
    expect(result.agent.metadata?.id).toBe("agt_1");
    expect(listCalls[0]?.agentId).toBe("agt_1");
  });

  it("refuses an unknown --server, and an agent that writes no server, pointing at connect plugin", async () => {
    await expect(connectAgent(client, options({ server: "nope" }))).rejects.toThrow(
      "agent 'support' has no MCP server 'nope'; its servers are: acme-tools",
    );
    served = agentWith([]);
    const err = await connectAgent(client, options()).catch((e: unknown) => e);
    expect(String((err as Error).message)).toContain("writes no MCP server of its own");
    expect(String((err as Error).message)).toContain("stigmer connect plugin <plugin>");
  });
});

describe("connectAgent: a server that asked for a sign-in at the agent's save", () => {
  const asked = (url: string): SignInInit => ({ name: "acme-tools", url, signIn: { oauthOnly: true } });

  it("lists without signing in when My vault holds a login at the server's address", async () => {
    served = agentWith([{ name: "acme-tools", url: ADDRESS }], [asked(ADDRESS)]);
    myConnections = [ADDRESS];
    await connectAgent(client, options());
    expect(listCalls).toHaveLength(1);
  });

  it("stops where no sign-in can finish, with the command to run where one can, offering no pasted key", async () => {
    served = agentWith([{ name: "acme-tools", url: ADDRESS }], [asked(ADDRESS)]);
    const err = await connectAgent(client, options()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UsageError);
    const message = String((err as Error).message);
    expect(message).toContain("MCP server 'acme-tools' of agent 'support' needs a sign-in, which needs a browser here or a terminal");
    expect(message).not.toContain("vault set-secret");
    expect(listCalls).toHaveLength(0);
  });

  it("asks nothing for an answer recorded at another address: the server moved since", async () => {
    served = agentWith([{ name: "acme-tools", url: ADDRESS }], [asked("https://old.acme.test/mcp")]);
    await connectAgent(client, options());
    expect(listCalls).toHaveLength(1);
  });

  it("says a listing refused for its login in the server's words, ending with the command that signs in again", async () => {
    served = agentWith([{ name: "acme-tools", url: ADDRESS }], [asked(ADDRESS)]);
    myConnections = [ADDRESS];
    listFailure = new ConnectError(
      "MCP server 'acme-tools' refused its login: its endpoint answered HTTP 401",
      Code.FailedPrecondition,
      undefined,
      [{ desc: ErrorInfoSchema, value: create(ErrorInfoSchema, { reason: "LOGIN_REFUSED", domain: "stigmer.ai" }) }],
    );
    const err = await connectAgent(client, options()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CliExitError);
    expect((err as CliExitError).hints?.at(-1)).toContain("stigmer connect agent support --sign-in-again");
  });

  it("gives an unreachable server no command that signs in again: its refusal carries no reason", async () => {
    served = agentWith([{ name: "acme-tools", url: ADDRESS }], [asked(ADDRESS)]);
    myConnections = [ADDRESS];
    listFailure = new ConnectError(
      "listing the tools of acme-tools failed: fetch failed. Check that the server's address is reachable and your sign-in or key is valid",
      Code.FailedPrecondition,
    );
    const err = await connectAgent(client, options()).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(CliExitError);
    expect(String((err as Error).message)).toContain("Check that the server's address is reachable");
  });

  it("passes any other failure on as the server said it, and a login refusal from a server that asked no sign-in too", async () => {
    served = agentWith([{ name: "acme-tools", url: ADDRESS }], [asked(ADDRESS)]);
    myConnections = [ADDRESS];
    listFailure = new ConnectError("listing the tools of acme-tools failed: the server did not answer", Code.Unavailable);
    const unreachable = await connectAgent(client, options()).catch((e: unknown) => e);
    expect(unreachable).not.toBeInstanceOf(CliExitError);
    expect(String((unreachable as Error).message)).toContain("the server did not answer");

    served = agentWith([{ name: "acme-tools", url: ADDRESS }]);
    listFailure = new ConnectError("MCP server 'acme-tools' refused its login", Code.FailedPrecondition, undefined, [
      { desc: ErrorInfoSchema, value: create(ErrorInfoSchema, { reason: "LOGIN_REFUSED", domain: "stigmer.ai" }) },
    ]);
    const refused = await connectAgent(client, options()).catch((e: unknown) => e);
    expect(refused).not.toBeInstanceOf(CliExitError);
    expect(String((refused as Error).message)).toContain("refused its login");
  });
});

describe("renderAgentConnectResult", () => {
  it("names the agent and its server, and marks the destructive tool", async () => {
    const result = await connectAgent(client, options());
    const lines: string[] = [];
    renderAgentConnectResult(result, (line) => lines.push(line), false, "acme");
    const text = lines.join("\n");
    expect(text).toContain("Agent:      acme/support");
    expect(text).toContain(`MCP server: acme-tools (`);
    expect(text).toContain(ADDRESS);
    expect(text).toMatch(/void_invoice\s+\[destructive\] Void an invoice/);
    expect(text).toContain("✓ Listed as you; nothing stored");
  });
});
