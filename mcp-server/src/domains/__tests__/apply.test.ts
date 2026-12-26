// In-process test for the apply tools. Drives apply_agent through the full
// MCP boundary and asserts the codegen projection (src/gen/*) reconstitutes
// the proto correctly: metadata hoist + slug generation, the agent tool
// lists, enum-string conversion, ApiResourceReference kind injection for
// the skills and plugins an agent lists, the MCP servers written in the
// agent itself (the advertised mcp_servers item shape and its proto), and
// an unknown nested key refused before the backend is called.

import { clone } from "@bufbuild/protobuf";
import type { ConnectRouter } from "@connectrpc/connect";
import { connectNodeAdapter } from "@connectrpc/connect-node";
import {
  createServer as createHttp2Server,
  type Http2Server,
  type ServerHttp2Session,
} from "node:http2";
import type { AddressInfo } from "node:net";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { type Agent, AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentCommandController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/command_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import type { UpdateVisibilityInput } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { configureLogger } from "../../logger";
import { createServer } from "../../server";

configureLogger({ level: "error", format: "text" });

let backend: Http2Server;
let client: Client;
let appliedAgent: Agent | undefined;
const visibilityUpdates: UpdateVisibilityInput[] = [];

// The single-door contract (oss#573): a plain update preserves the STORED
// visibility, so the apply response can disagree with the request. This slug
// makes the mock backend simulate that — apply echoes back a pre-existing
// resource whose stored level is org, regardless of the requested one.
const STORED_ORG_SLUG = "stored-org-agent";
const openSessions = new Set<ServerHttp2Session>();

interface ToolResult {
  content: Array<{ type: string; text?: string }>;
  isError?: boolean;
}

async function callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  return (await client.callTool({ name, arguments: args })) as ToolResult;
}

beforeAll(async () => {
  const routes = (router: ConnectRouter) => {
    router.service(AgentCommandController, {
      apply: (req) => {
        appliedAgent = req;
        if (req.metadata?.slug === STORED_ORG_SLUG) {
          const stored = clone(AgentSchema, req);
          stored.metadata!.id = "agent-stored-1";
          stored.metadata!.visibility = ApiResourceVisibility.visibility_org;
          return stored;
        }
        return req;
      },
      updateVisibility: (input) => {
        visibilityUpdates.push(input);
        const updated = clone(AgentSchema, appliedAgent!);
        updated.metadata!.id = input.resourceId;
        updated.metadata!.visibility = input.visibility;
        return updated;
      },
    });
  };
  backend = createHttp2Server(connectNodeAdapter({ routes }));
  backend.on("session", (session) => {
    openSessions.add(session);
    session.on("close", () => openSessions.delete(session));
  });
  await new Promise<void>((resolve) => backend.listen(0, "127.0.0.1", resolve));
  const port = (backend.address() as AddressInfo).port;

  const mcp = createServer({ serverAddress: `127.0.0.1:${port}`, apiKey: "" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "apply-integration", version: "test" });
  await Promise.all([mcp.connect(serverTransport), client.connect(clientTransport)]);
});

afterAll(async () => {
  await client?.close();
  for (const session of openSessions) session.destroy();
  await new Promise<void>((resolve) => backend.close(() => resolve()));
});

describe("apply tools integration", () => {
  it("advertises the apply tool and no MCP server tools", async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toContain("apply_agent");
    expect(names.filter((name) => name.includes("mcp_server"))).toEqual([]);
  });

  it("apply_agent hoists metadata, generates slug, and injects reference kinds", async () => {
    const result = await callTool("apply_agent", {
      name: "Code Reviewer",
      org: "acme",
      visibility: "visibility_child_orgs",
      instructions: "Review code carefully.",
      skill_refs: [{ slug: "web-search", version: "stable" }],
      plugins: [{ slug: "github" }],
      tools: ["Read", "mcp__github"],
      disallowed_tools: ["Bash"],
    });
    expect(result.isError).toBeFalsy();

    const agent = appliedAgent;
    expect(agent?.apiVersion).toBe("agentic.stigmer.ai/v1");
    expect(agent?.kind).toBe("Agent");
    expect(agent?.metadata?.name).toBe("Code Reviewer");
    expect(agent?.metadata?.slug).toBe("code-reviewer"); // auto-generated from name
    expect(agent?.metadata?.org).toBe("acme");
    expect(agent?.metadata?.visibility).toBe(ApiResourceVisibility.visibility_child_orgs);
    expect(agent?.spec?.instructions).toBe("Review code carefully.");

    const skillRef = agent?.spec?.skillRefs?.[0];
    expect(skillRef?.slug).toBe("web-search");
    expect(skillRef?.kind).toBe(ApiResourceKind.skill);
    expect(skillRef?.version).toBe("stable"); // version kept for versioned kind

    const plugin = agent?.spec?.plugins?.[0];
    expect(plugin?.slug).toBe("github");
    expect(plugin?.kind).toBe(ApiResourceKind.plugin);
    expect(agent?.spec?.tools).toEqual(["Read", "mcp__github"]);
    expect(agent?.spec?.disallowedTools).toEqual(["Bash"]);
  });

  it("apply_agent lands a declared visibility the update preserved away via UpdateVisibility (oss#573)", async () => {
    const result = await callTool("apply_agent", {
      name: "Stored Org Agent",
      org: "acme",
      visibility: "visibility_child_orgs",
      instructions: "i",
    });
    expect(result.isError).toBeFalsy();

    // Server "preserved" stored org; the tool must follow up once through
    // the guarded door and return the landed level, not the stale one.
    expect(visibilityUpdates).toHaveLength(1);
    expect(visibilityUpdates[0]!.resourceId).toBe("agent-stored-1");
    expect(visibilityUpdates[0]!.visibility).toBe(ApiResourceVisibility.visibility_child_orgs);
    const text = result.content.find((c) => c.type === "text")?.text ?? "";
    expect(JSON.parse(text).metadata.visibility).toBe("visibility_child_orgs");
  });

  it("apply_agent skips the follow-up when the server already matches", async () => {
    visibilityUpdates.length = 0;
    const result = await callTool("apply_agent", {
      name: "Plain Agent",
      org: "acme",
      visibility: "visibility_child_orgs",
      instructions: "i",
    });
    expect(result.isError).toBeFalsy();
    // The echo backend returns the requested level (and no id) — no diff,
    // no follow-up.
    expect(visibilityUpdates).toHaveLength(0);
  });

  it("apply_agent advertises mcp_servers as a list of name, url and headers", async () => {
    const { tools } = await client.listTools();
    const applyAgent = tools.find((t) => t.name === "apply_agent");
    const properties = applyAgent?.inputSchema.properties as
      | Record<string, { type?: string; items?: { type?: string; properties?: Record<string, { type?: string }> } }>
      | undefined;
    const mcpServers = properties?.mcp_servers;
    expect(mcpServers?.type).toBe("array");
    expect(mcpServers?.items?.type).toBe("object");
    const item = mcpServers?.items?.properties;
    expect(Object.keys(item ?? {}).sort()).toEqual(["headers", "name", "url"]);
    expect(item?.name?.type).toBe("string");
    expect(item?.url?.type).toBe("string");
    expect(item?.headers?.type).toBe("object");
  });

  it("apply_agent carries mcp_servers to the proto", async () => {
    const result = await callTool("apply_agent", {
      name: "Support Bot",
      org: "acme",
      instructions: "Answer tickets.",
      mcp_servers: [
        {
          name: "zendesk",
          url: "https://acme-co.zendesk.com/mcp",
          headers: { "X-Api-Key": "${ZENDESK_KEY}" },
        },
      ],
    });
    expect(result.isError).toBeFalsy();

    const servers = appliedAgent?.spec?.mcpServers ?? [];
    expect(servers).toHaveLength(1);
    expect(servers[0]!.name).toBe("zendesk");
    expect(servers[0]!.url).toBe("https://acme-co.zendesk.com/mcp");
    expect(servers[0]!.headers).toEqual({ "X-Api-Key": "${ZENDESK_KEY}" });
  });

  it("apply_agent refuses an unknown key inside a nested object, naming it, and applies nothing", async () => {
    appliedAgent = undefined;

    const result = await callTool("apply_agent", {
      name: "Support Bot",
      org: "acme",
      run_config: { model_nmae: "claude-sonnet-4-5" },
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toMatch(/-32602: Input validation error/);
    expect(result.content[0]?.text).toContain("model_nmae");
    expect(appliedAgent, "a refused call never reaches the backend").toBeUndefined();
  });
});
