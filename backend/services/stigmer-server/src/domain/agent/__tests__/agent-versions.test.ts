/**
 * Pins agent versions through the REAL stack: a composed server on an
 * ephemeral port, a native gRPC client and the full interceptor chain,
 * with direct store reads where only the store can answer (row counts,
 * rows left after a delete).
 *
 * The load-bearing pins:
 *   - create records the first version; its snapshot (what getVersion
 *     serves) is the agent as created;
 *   - an unchanged update records nothing and keeps the version chain; a
 *     changed one chains a new version; an A→B→A update repoints without a
 *     new row, and listVersions marks the older row current;
 *   - an agent stored before versions existed (no version hash, no version
 *     rows) gains its first version on its next save, unchanged or not;
 *   - getByReference resolves the head, a hash and a tag, and an archived
 *     version reports the tag it holds now;
 *   - getVersion serves the full spec of any version, NotFound for one the
 *     agent never had;
 *   - every version carries its number, its place counted from the oldest,
 *     page after page, and going back to a version moves no number;
 *   - tagVersion moves a tag single-holder and reconciles the head; an
 *     unchanged re-apply naming a tag moves it too;
 *   - delete drops the agent's version rows;
 *   - a reference to an agent that names a version is accepted on a run
 *     surface (a web channel) and kept as written: the session the
 *     surface starts pins that version.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { Code, ConnectError, createClient } from "@connectrpc/connect";
import type { Client, Transport } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { AgentCommandController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/command_pb";
import { AgentQueryController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/query_pb";
import { ChannelCommandController } from "@stigmer/apis/ai/stigmer/agentic/channel/v1/command_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import { loadConfig } from "../../../boot/config.js";
import { composeServer } from "../../../boot/compose.js";
import type { ComposedServer } from "../../../boot/compose.js";
import { createLogger } from "../../../boot/logger.js";
import { seedOrganizations } from "../../organization/__tests__/support.js";

const silentLogger = createLogger({
  level: "error",
  pretty: false,
  write: () => {},
});

const API_VERSION = "agentic.stigmer.ai/v1";
const ORG = "acme";

let dir: string;
let server: ComposedServer;
let transport: Transport;
let command: Client<typeof AgentCommandController>;
let query: Client<typeof AgentQueryController>;
let channels: Client<typeof ChannelCommandController>;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "agent-versions-test-"));
  server = await composeServer({
    config: loadConfig({
      STIGMER_MODEL_REGISTRY_REFRESH: "off",
      // No engine behind composed tests: a deterministically closed port.
      TEMPORAL_HOST_PORT: "127.0.0.1:1",
      DB_PATH: path.join(dir, "stigmer.db"),
      STORAGE_PATH: path.join(dir, "storage"),
      ARTIFACT_LOCAL_BASE_PATH: path.join(dir, "artifacts"),
    }),
    logger: silentLogger,
    portOverride: 0,
    host: "127.0.0.1",
  });
  const port = await server.start();
  transport = createGrpcTransport({ baseUrl: `http://127.0.0.1:${port}` });
  await seedOrganizations(transport, [ORG]);
  command = createClient(AgentCommandController, transport);
  query = createClient(AgentQueryController, transport);
  channels = createClient(ChannelCommandController, transport);
});

afterAll(async () => {
  await server.shutdown();
  rmSync(dir, { recursive: true, force: true });
});

let counter = 0;
function agentInput(
  name: string,
  instructions: string,
  version?: { tag?: string; message?: string },
) {
  return {
    apiVersion: API_VERSION,
    kind: "Agent",
    metadata: { name, org: ORG, ...(version !== undefined ? { version } : {}) },
    spec: { instructions: said(instructions) },
  };
}

/** The instructions a version carries: long enough for the spec's rule, distinct per label. */
function said(label: string): string {
  return `Agent instructions, ${label}.`;
}

function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix} ${counter}`;
}

async function versionRows(agentId: string): Promise<number> {
  return server.store.countAuditEntries(ApiResourceKind.agent, agentId);
}

async function expectCode(
  call: Promise<unknown>,
  code: Code,
  fragment: string,
): Promise<void> {
  const error = await call.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ConnectError);
  expect((error as ConnectError).code).toBe(code);
  expect((error as ConnectError).rawMessage).toContain(fragment);
}

describe("agent versions: what a write records", () => {
  it("create records the first version, whose snapshot is the agent as created", async () => {
    const created = await command.create(
      agentInput(uniqueName("First"), "v1", { message: "the first cut" }),
    );
    const id = created.metadata!.id;
    const hash = created.status!.versionHash;

    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(created.metadata?.version?.id).toBe(hash);
    expect(created.metadata?.version?.previousVersionId).toBe("");
    expect(await versionRows(id)).toBe(1);

    const archived = await server.store.getAuditByHash(
      ApiResourceKind.agent,
      id,
      hash,
      AgentSchema,
    );
    expect(archived.metadata?.id).toBe(id);
    expect(archived.spec?.instructions).toBe(said("v1"));

    const entry = await query.getVersion({ agentId: id, versionHash: hash });
    expect(entry.isCurrent).toBe(true);
    expect(entry.specSnapshot?.instructions).toBe(said("v1"));
    expect(entry.message).toBe("the first cut");
  });

  it("an unchanged update records nothing and keeps the chain; a changed one chains a version", async () => {
    const name = uniqueName("Chain");
    const v1 = await command.apply(agentInput(name, "v1", { message: "one" }));
    const id = v1.metadata!.id;

    const unchanged = await command.apply(agentInput(name, "v1"));
    expect(await versionRows(id)).toBe(1);
    expect(unchanged.status?.versionHash).toBe(v1.status?.versionHash);
    expect(unchanged.metadata?.version?.id).toBe(v1.status?.versionHash);
    expect(unchanged.metadata?.version?.message).toBe("one");

    const v2 = await command.apply(agentInput(name, "v2", { message: "two" }));
    expect(await versionRows(id)).toBe(2);
    expect(v2.status?.versionHash).not.toBe(v1.status?.versionHash);
    expect(v2.metadata?.version?.id).toBe(v2.status?.versionHash);
    expect(v2.metadata?.version?.previousVersionId).toBe(v1.status?.versionHash);
    expect(v2.metadata?.version?.message).toBe("two");
  });

  it("an A→B→A update repoints without a new row, and the older row is current", async () => {
    const name = uniqueName("Rollback");
    const a = await command.apply(agentInput(name, "A"));
    const id = a.metadata!.id;
    await command.apply(agentInput(name, "B"));
    const back = await command.apply(agentInput(name, "A"));

    expect(back.status?.versionHash).toBe(a.status?.versionHash);
    expect(await versionRows(id)).toBe(2);
    const history = await query.listVersions({ org: ORG, slug: a.metadata!.slug });
    expect(history.entries).toHaveLength(2);
    const current = history.entries.filter((entry) => entry.isCurrent);
    expect(current.map((entry) => entry.versionHash)).toEqual([
      a.status?.versionHash,
    ]);
  });

  it("an agent stored before versions existed gains its first version on an unchanged save", async () => {
    const name = uniqueName("Before versions");
    const stored = await command.apply(agentInput(name, "v1"));
    const id = stored.metadata!.id;
    await server.store.updateResource(
      ApiResourceKind.agent,
      id,
      AgentSchema,
      (agent) => {
        agent.status!.versionHash = "";
        agent.metadata!.version = undefined;
      },
    );
    await server.store.deleteAuditByResourceId(ApiResourceKind.agent, id);
    expect(await versionRows(id)).toBe(0);

    const saved = await command.apply(agentInput(name, "v1"));
    const hash = saved.status!.versionHash;
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(saved.metadata?.version?.id).toBe(hash);
    expect(await versionRows(id)).toBe(1);
    const entry = await query.getVersion({ agentId: id, versionHash: hash });
    expect(entry.isCurrent).toBe(true);
  });
});

describe("agent versions: reading them", () => {
  it("getByReference resolves the head, a hash and a tag; an archived version reports its tag now", async () => {
    const name = uniqueName("Ladder");
    const v1 = await command.apply(agentInput(name, "v1", { tag: "stable" }));
    const slug = v1.metadata!.slug;
    const v2 = await command.apply(agentInput(name, "v2", { tag: "stable" }));

    const head = await query.getByReference({ org: ORG, slug });
    expect(head.spec?.instructions).toBe(said("v2"));
    const byHash = await query.getByReference({
      org: ORG,
      slug,
      version: v1.status!.versionHash,
    });
    expect(byHash.spec?.instructions).toBe(said("v1"));
    expect(byHash.metadata?.version?.tag).toBe("");
    const byTag = await query.getByReference({ org: ORG, slug, version: "stable" });
    expect(byTag.status?.versionHash).toBe(v2.status?.versionHash);
    await expectCode(
      query.getByReference({ org: ORG, slug, version: "nope" }),
      Code.NotFound,
      "agent version",
    );
  });

  it("numbers each version by its place, the oldest 1, across pages, and a going back moves no number", async () => {
    const name = uniqueName("Numbered");
    const first = await command.apply(agentInput(name, "one"));
    const slug = first.metadata!.slug;
    await command.apply(agentInput(name, "two"));
    await command.apply(agentInput(name, "three"));

    const numbered = async () =>
      (await query.listVersions({ org: ORG, slug })).entries.map((entry) => [
        entry.number,
        entry.specSnapshot?.instructions,
        entry.isCurrent,
      ]);
    expect(await numbered()).toEqual([
      [3, said("three"), true],
      [2, said("two"), false],
      [1, said("one"), false],
    ]);

    // Pages of two: the second page goes on from the first's numbers.
    const page1 = await query.listVersions({ org: ORG, slug, pageSize: 2 });
    const page2 = await query.listVersions({
      org: ORG,
      slug,
      pageSize: 2,
      pageToken: page1.nextPageToken,
    });
    expect([...page1.entries, ...page2.entries].map((entry) => entry.number)).toEqual([3, 2, 1]);

    // Going back to version 1 makes it current again where it stands.
    await command.apply(agentInput(name, "one"));
    expect(await numbered()).toEqual([
      [3, said("three"), false],
      [2, said("two"), false],
      [1, said("one"), true],
    ]);
    const current = await query.getVersion({
      agentId: first.metadata!.id,
      versionHash: first.status!.versionHash,
    });
    expect([current.isCurrent, current.number]).toEqual([true, 1]);
  });

  it("getVersion serves an archived version's full spec, and NotFound for a version the agent never had", async () => {
    const name = uniqueName("Get");
    const v1 = await command.apply(agentInput(name, "the old instructions"));
    const id = v1.metadata!.id;
    await command.apply(agentInput(name, "the new instructions"));

    const old = await query.getVersion({
      agentId: id,
      versionHash: v1.status!.versionHash,
    });
    expect(old.isCurrent).toBe(false);
    expect(old.specSnapshot?.instructions).toBe(said("the old instructions"));
    await expectCode(
      query.getVersion({ agentId: id, versionHash: "0".repeat(64) }),
      Code.NotFound,
      "agent version",
    );
    // The input's field rules refuse before the handler runs.
    await expectCode(
      query.getVersion({ agentId: "", versionHash: "0".repeat(64) }),
      Code.InvalidArgument,
      "agent_id",
    );
    await expectCode(
      query.getVersion({ agentId: id, versionHash: "stable" }),
      Code.InvalidArgument,
      "version_hash",
    );
  });
});

describe("agent versions: tags", () => {
  it("tagVersion moves a tag single-holder and reconciles the head", async () => {
    const name = uniqueName("Tagged");
    const v1 = await command.apply(agentInput(name, "v1"));
    const id = v1.metadata!.id;
    const slug = v1.metadata!.slug;
    const v2 = await command.apply(agentInput(name, "v2"));

    let head = await command.tagVersion({
      agentId: id,
      versionHash: v1.status!.versionHash,
      tag: "stable",
    });
    expect(head.metadata?.version?.tag).toBe("");
    head = await command.tagVersion({
      agentId: id,
      versionHash: v2.status!.versionHash,
      tag: "stable",
    });
    expect(head.metadata?.version?.tag).toBe("stable");

    const history = await query.listVersions({ org: ORG, slug });
    expect(history.entries.filter((entry) => entry.tag === "stable")).toHaveLength(1);
    await expectCode(
      command.tagVersion({ agentId: id, versionHash: "0".repeat(64), tag: "stable" }),
      Code.NotFound,
      "agent version",
    );
  });

  it("an unchanged re-apply naming a tag moves it without a new version", async () => {
    const name = uniqueName("Retag");
    const v1 = await command.apply(agentInput(name, "v1"));
    const id = v1.metadata!.id;

    const retagged = await command.apply(agentInput(name, "v1", { tag: "prod" }));
    expect(await versionRows(id)).toBe(1);
    expect(retagged.metadata?.version?.tag).toBe("prod");
    const history = await query.listVersions({ org: ORG, slug: v1.metadata!.slug });
    expect(history.entries.map((entry) => entry.tag)).toEqual(["prod"]);
  });
});

describe("agent versions: delete and references", () => {
  it("delete drops the agent's version rows", async () => {
    const name = uniqueName("Gone");
    const v1 = await command.apply(agentInput(name, "v1"));
    const id = v1.metadata!.id;
    await command.apply(agentInput(name, "v2"));
    expect(await versionRows(id)).toBe(2);

    await command.delete({ value: id });
    expect(await versionRows(id)).toBe(0);
  });

  it("a web channel whose agent reference names a version is accepted and keeps the version as written", async () => {
    const agent = await command.apply(agentInput(uniqueName("Shared"), "v1"));
    const channel = await channels.create({
      apiVersion: API_VERSION,
      kind: "Channel",
      metadata: { name: uniqueName("share"), org: ORG },
      spec: {
        agentRef: {
          kind: ApiResourceKind.agent,
          slug: agent.metadata!.slug,
          version: agent.status!.versionHash,
        },
        type: { case: "web", value: {} },
      },
    });
    expect(channel.spec?.agentRef?.version).toBe(agent.status!.versionHash);
  });
});
