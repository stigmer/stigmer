/**
 * Pins evalAgentServers (written-servers.ts): the servers an evaluated
 * agent version and each subagent it lists write themselves, the subagent
 * read at the version the agent pinned (not its head), each name once. A
 * subagent whose pinned version is gone adds nothing, and refuses nothing:
 * the try's own run is refused naming it. A store fault is thrown, never
 * taken for a missing subagent or plugin.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { create } from "@bufbuild/protobuf";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import type { AgentSpec } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiResourceReferenceSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";

import { namingSaves } from "../../../store/__tests__/named-saves.js";
import type { Store } from "../../../store/interface.js";
import { SqliteStore } from "../../../store/sqlite/store.js";
import { evalAgentServers } from "../written-servers.js";

const ORG = "acme";
const HEAD = "a".repeat(64);
const PINNED = "b".repeat(64);

let dir: string;
let store: Store;

function serversOf(...names: string[]): Array<{ name: string; url: string }> {
  return names.map((name) => ({ name, url: `https://${name}.example.com/mcp` }));
}

function triage(versionHash: string, servers: string[]) {
  return create(AgentSchema, {
    metadata: { id: "agt_triage", org: ORG, slug: "triage", name: "triage" },
    spec: { instructions: "Triage the ticket.", mcpServers: serversOf(...servers) },
    status: { versionHash },
  });
}

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "written-servers-test-"));
  store = namingSaves(SqliteStore.open(path.join(dir, "stigmer.db")));
  await store.saveResource(ApiResourceKind.agent, "agt_triage", AgentSchema, triage(HEAD, ["crm", "added-since"]));
  const pinned = triage(PINNED, ["crm", "zendesk"]);
  pinned.spec!.plugins.push(create(ApiResourceReferenceSchema, { kind: ApiResourceKind.plugin, id: "plg_gone" }));
  await store.saveAudit(ApiResourceKind.agent, "agt_triage", AgentSchema, pinned, PINNED, "");
});

afterAll(async () => {
  await store.close();
  rmSync(dir, { recursive: true, force: true });
});

function parent(subagentVersion: string): AgentSpec {
  return create(AgentSpecSchema, {
    instructions: "Help the customer.",
    mcpServers: serversOf("zendesk"),
    subagents: [{ kind: ApiResourceKind.agent, org: ORG, id: "agt_triage", version: subagentVersion }],
  });
}

describe("evalAgentServers", () => {
  it("names the version's own servers, then each subagent's at its pinned version, each once", async () => {
    expect(await evalAgentServers(store, parent(PINNED), ORG, [])).toEqual({
      written: ["zendesk", "crm"],
      subagentPlugins: [],
    });
  });

  it("adds nothing for a subagent whose pinned version is gone", async () => {
    expect((await evalAgentServers(store, parent("c".repeat(64)), ORG, [])).written).toEqual(["zendesk"]);
  });

  it.each([ApiResourceKind.agent, ApiResourceKind.plugin])("propagates a store fault reading kind %s", async (failingKind) => {
    const faulty = new Proxy(store, {
      get(target, property, receiver) {
        if (property === "getResource") {
          const read: Store["getResource"] = (kind, id, schema) =>
            kind === failingKind ? Promise.reject(new Error("disk unavailable")) : target.getResource(kind, id, schema);
          return read;
        }
        const value: unknown = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    await expect(evalAgentServers(faulty, parent(PINNED), ORG, [])).rejects.toThrow();
  });

  it("names nothing for no agent", async () => {
    expect(await evalAgentServers(store, undefined, ORG, [])).toEqual({ written: [], subagentPlugins: [] });
  });
});
