/**
 * Pins the skill domain — the controller, push, version repointing, the
 * transfer lane and getArtifact — through the REAL stack: a composed server on an
 * ephemeral port, a native gRPC client, the full interceptor chain, and
 * plain fetch against the HTTP transfer lane.
 *
 * The load-bearing pins the conformance suite CANNOT cover (needs direct
 * store access): repoint-never-duplicate row counts, the single-holder tag
 * column (a version fetched after its tag moved reports the tag it holds
 * now), audit-slot preservation across pushes (#540), and delete's archive
 * cleanup. Also the refusal of a frontmatter name whose derived slug no
 * reference could hold (stigmer#1283), with its exact copy.
 *
 * A re-push whose write loses once runs again, keeps the write that
 * landed, and archives only the version that went live: an
 * updateVisibility that lands between the push's read and its swap makes
 * the push run again from a fresh read, so the stored skill carries the
 * new content and the status_audit stamp the landed write made, and the
 * history holds the first push and the re-push, each once. The same race
 * over a single-use upload reference lands: the retried push reuses the
 * bytes the first attempt consumed. A re-push keeps the level
 * updateVisibility set, since a push names no visibility. The
 * organization's skills list newest first, one page at a time. Each version
 * carries its number, its place counted from the oldest, page after page,
 * and a repoint moves no number. A skill an agent of its organization
 * names is not deleted (STILL_LISTED, naming the agent) until none does,
 * and agent.listBySkill answers those agents, each with its own reference.
 */
import { mkdtempSync, rmSync } from "node:fs";
import http2 from "node:http2";
import { tmpdir } from "node:os";
import path from "node:path";

import { Code, ConnectError, createClient } from "@connectrpc/connect";
import type { Client, Transport } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildZip } from "@stigmer/zip-structure/testing";
import { SkillSchema } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import type { Skill } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import { SkillCommandController } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/command_pb";
import { SkillQueryController } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/query_pb";
import { AgentCommandController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/command_pb";
import { AgentQueryController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/query_pb";
import { FileCommandController } from "@stigmer/apis/ai/stigmer/agentic/file/v1/command_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import { loadConfig } from "../../../boot/config.js";
import { composeServer } from "../../../boot/compose.js";
import type { ComposedServer } from "../../../boot/compose.js";
import { createLogger } from "../../../boot/logger.js";
import { writeLandsMidUpdate } from "../../../pipeline/__tests__/race-support.js";
import {
  organizationId,
  seedOrganizations,
} from "../../organization/__tests__/support.js";

const silentLogger = createLogger({ level: "error", pretty: false, write: () => {} });

const ORG = "acme";
const OTHER_ORG = "other-org";
// The ids the server minted for ORG and OTHER_ORG: a pushed skill stores
// its organization by id, and the not-found copy names it the same way.
let ORG_ID: string;
let OTHER_ORG_ID: string;

type CommandClient = Client<typeof SkillCommandController>;
type QueryClient = Client<typeof SkillQueryController>;

let server: ComposedServer;
let command: CommandClient;
let query: QueryClient;
let files: Client<typeof FileCommandController>;
let agents: Client<typeof AgentCommandController>;
let agentQuery: Client<typeof AgentQueryController>;
let baseUrl: string;
let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "skill-domain-test-"));
  // An ephemeral port needs no reservation: the transfer lane mints its
  // capability URLs for the port the listener actually binds
  // (boot/skill-transfer-origin.ts, stigmer#1386), and the artifact lane
  // binds ephemeral beside it (boot/artifact-lane.ts).
  server = await composeServer({
    config: loadConfig({
      STIGMER_MODEL_REGISTRY_REFRESH: "off",
      // No engine behind composed tests: 127.0.0.1:1 is deterministically
      // closed, so boots fail the non-fatal connect fast and can never touch
      // a live local Temporal (the conformance CRUD harness does the same).
      TEMPORAL_HOST_PORT: "127.0.0.1:1",
      DB_PATH: path.join(dir, "stigmer.db"),
      ARTIFACT_LOCAL_BASE_PATH: path.join(dir, "artifacts"),
      STORAGE_PATH: path.join(dir, "storage"),
    }),
    logger: silentLogger,
    portOverride: 0,
    host: "127.0.0.1",
  });
  const port = await server.start();
  baseUrl = `http://127.0.0.1:${port}`;
  const transport: Transport = createGrpcTransport({ baseUrl });
  const ids = await seedOrganizations(transport, [ORG, OTHER_ORG]);
  ORG_ID = organizationId(ids, ORG);
  OTHER_ORG_ID = organizationId(ids, OTHER_ORG);
  command = createClient(SkillCommandController, transport);
  query = createClient(SkillQueryController, transport);
  files = createClient(FileCommandController, transport);
  agents = createClient(AgentCommandController, transport);
  agentQuery = createClient(AgentQueryController, transport);
});

afterAll(async () => {
  await server.shutdown();
  rmSync(dir, { recursive: true, force: true });
});

let nameCounter = 0;
function uniqueName(): string {
  nameCounter += 1;
  return `test-skill-${nameCounter}`;
}

function makeArtifact(name: string, extra?: { body?: string; file?: string }): Uint8Array {
  return buildZip([
    {
      name: "SKILL.md",
      content: `---\nname: ${name}\ndescription: composed-server test skill\n---\n${extra?.body ?? "# Skill body"}`,
    },
    { name: extra?.file ?? "references/data.md", content: "supporting file" },
  ]);
}

/** PUT over cleartext HTTP/2 (h2c with prior knowledge — the demux's h2 lane). */
function h2Put(url: string, body: Buffer): Promise<number> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const session = http2.connect(target.origin);
    session.on("error", reject);
    const stream = session.request({
      ":method": "PUT",
      ":path": target.pathname,
      "content-type": "application/zip",
    });
    stream.on("error", reject);
    stream.on("response", (headers) => {
      const status = Number(headers[":status"]);
      stream.resume();
      stream.on("end", () => {
        session.close();
        resolve(status);
      });
    });
    stream.end(body);
  });
}

async function expectCode(promise: Promise<unknown>, code: Code, arm: string): Promise<ConnectError> {
  try {
    await promise;
  } catch (error) {
    const connectError = ConnectError.from(error);
    expect(connectError.code, `${arm}: expected ${Code[code]}, got ${Code[connectError.code]} (${connectError.rawMessage})`).toBe(code);
    return connectError;
  }
  throw new Error(`${arm}: expected a ${Code[code]} error, got success`);
}

describe("push — identity and versioning", () => {
  it("creates a skill with frontmatter-derived identity and content-addressed status", async () => {
    const name = uniqueName();
    const skill = await command.push({ org: ORG, artifact: makeArtifact(name) });

    expect(skill.metadata?.id).toMatch(/^skl_[0-9a-z]{26}$/);
    expect(skill.metadata?.name).toBe(name);
    expect(skill.metadata?.slug).toBe(name);
    expect(skill.metadata?.org).toBe(ORG_ID);
    // Skill is a blueprint kind: default visibility is org (proto config).
    expect(skill.metadata?.visibility).toBe(ApiResourceVisibility.visibility_org);
    expect(skill.spec?.name).toBe(name);
    expect(skill.spec?.description).toBe("composed-server test skill");
    expect(skill.spec?.skillMd).toContain(`name: ${name}`);
    expect(skill.status?.versionHash).toMatch(/^[a-f0-9]{64}$/);
    expect(skill.status?.artifactStorageKey).toBe(`skills/${skill.status?.versionHash}.zip`);
    expect(skill.metadata?.version?.id).toBe(skill.status?.versionHash);
    expect(skill.metadata?.version?.previousVersionId).toBe("");
  });

  it("re-push with the same slug updates in place: same id, chained versions, spec_audit-only stamp (#540)", async () => {
    const name = uniqueName();
    const first = await command.push({ org: ORG, artifact: makeArtifact(name) });
    const second = await command.push({
      org: ORG,
      artifact: makeArtifact(name, { body: "# Changed body" }),
      message: "second push",
    });

    expect(second.metadata?.id).toBe(first.metadata?.id);
    expect(second.status?.versionHash).not.toBe(first.status?.versionHash);
    expect(second.metadata?.version?.previousVersionId).toBe(first.status?.versionHash);
    expect(second.metadata?.version?.message).toBe("second push");
    // #540: a push is a definition change — spec_audit re-stamped with the
    // original creation preserved; status_audit untouched.
    expect(second.status?.audit?.specAudit?.createdAt).toEqual(
      first.status?.audit?.specAudit?.createdAt,
    );
    expect(second.status?.audit?.statusAudit).toEqual(first.status?.audit?.statusAudit);
  });

  it("re-pushing identical bytes repoints without a new history row (A→B→A, #475)", async () => {
    const name = uniqueName();
    const artifactA = makeArtifact(name, { body: "# A" });
    const artifactB = makeArtifact(name, { body: "# B" });

    const pushA = await command.push({ org: ORG, artifact: artifactA });
    await command.push({ org: ORG, artifact: artifactB });
    const repushA = await command.push({ org: ORG, artifact: artifactA });

    expect(repushA.status?.versionHash).toBe(pushA.status?.versionHash);

    // Exactly TWO history rows — the A re-push repointed, never duplicated.
    const history = await query.listVersions({ org: ORG, slug: name });
    expect(history.entries).toHaveLength(2);
    const current = history.entries.filter((v) => v.isCurrent);
    expect(current).toHaveLength(1);
    expect(current[0]?.versionHash).toBe(pushA.status?.versionHash);
    // Direct store proof: two audit rows, not three.
    expect(
      await server.store.countAuditEntries(ApiResourceKind.skill, repushA.metadata!.id),
    ).toBe(2);
    // The repointed version keeps its number: A is version 1 and current again.
    expect(history.entries.map((v) => [v.number, v.isCurrent])).toEqual([
      [2, false],
      [1, true],
    ]);
  });

  it("a tag is a single-holder: re-tagging content moves the tag off its prior holder", async () => {
    const name = uniqueName();
    await command.push({ org: ORG, artifact: makeArtifact(name, { body: "# A" }), tag: "stable" });
    await command.push({ org: ORG, artifact: makeArtifact(name, { body: "# B" }), tag: "stable" });

    const history = await query.listVersions({ org: ORG, slug: name });
    const tagged = history.entries.filter((v) => v.tag === "stable");
    expect(tagged).toHaveLength(1);
    expect(tagged[0]?.isCurrent).toBe(true);
  });

  it("refuses a frontmatter name whose slug no reference could hold, naming the name and the fix", async () => {
    const prefix = uniqueName();
    const name = prefix + "a".repeat(64 - prefix.length);
    const error = await expectCode(
      command.push({ org: ORG, artifact: makeArtifact(name) }),
      Code.InvalidArgument,
      "64-character name",
    );
    expect(error.rawMessage).toBe(
      `the skill name '${name}' derives the slug '${name}' (64 characters), which is not a valid slug: it must be at most 63 characters; rename the skill in its SKILL.md frontmatter`,
    );
  });

  it("push into a different org creates an independent skill under the same slug", async () => {
    const name = uniqueName();
    const inAcme = await command.push({ org: ORG, artifact: makeArtifact(name) });
    const inOther = await command.push({ org: OTHER_ORG, artifact: makeArtifact(name) });
    expect(inOther.metadata?.id).not.toBe(inAcme.metadata?.id);
    expect(inAcme.metadata?.org).toBe(ORG_ID);
    expect(inOther.metadata?.org).toBe(OTHER_ORG_ID);
  });
});

describe("push — a write that lands mid-push", () => {
  /**
   * Pushes a skill, then re-pushes changed content through `rePush` while
   * an updateVisibility lands on its row between the re-push's read and
   * its swap. A re-push keeps the stored status_audit slot (#540), so the
   * stamp the landed write made survives only a push that read again.
   */
  async function rePushWithLandingWrite(
    rePush: (artifact: Uint8Array) => Promise<Skill>,
  ) {
    const name = uniqueName();
    const first = await command.push({
      org: ORG,
      artifact: makeArtifact(name, { body: "# v1" }),
    });
    const id = first.metadata!.id;
    let landed: Skill | undefined;
    const race = await writeLandsMidUpdate(
      server.store,
      ApiResourceKind.skill,
      id,
      async () => {
        landed = await command.updateVisibility({
          resourceId: id,
          visibility: ApiResourceVisibility.visibility_private,
        });
      },
      () => rePush(makeArtifact(name, { body: "# v2" })),
    );
    expect(landed?.status?.audit?.statusAudit).toBeDefined();
    expect(landed?.status?.audit?.statusAudit).not.toEqual(
      first.status?.audit?.statusAudit,
    );
    return { id, first, landed: landed!, ...race };
  }

  /** The stored head is the re-push over the landed write; the history holds each version once. */
  async function expectLiveAndArchived(
    id: string,
    first: Skill,
    landed: Skill,
    pushed: Skill,
  ): Promise<void> {
    const firstHash = first.status!.versionHash;
    const stored = await server.store.getResource(ApiResourceKind.skill, id, SkillSchema);
    const liveHash = stored.status!.versionHash;
    expect(liveHash).not.toBe(firstHash);
    expect(pushed.status?.versionHash).toBe(liveHash);
    expect(stored.spec?.skillMd).toContain("# v2");
    for (const skill of [stored, pushed]) {
      expect(skill.metadata?.visibility).toBe(
        ApiResourceVisibility.visibility_private,
      );
      expect(skill.status?.audit?.statusAudit).toEqual(
        landed.status?.audit?.statusAudit,
      );
      expect(skill.status?.audit?.specAudit?.createdAt).toEqual(
        first.status?.audit?.specAudit?.createdAt,
      );
    }

    const archived = await server.store.listAuditRecords(ApiResourceKind.skill, id);
    expect(archived.map((record) => record.versionHash)).toEqual([liveHash, firstHash]);
  }

  it("a re-push whose write loses once runs again, keeps the write that landed, and archives only the version that went live", async () => {
    const { id, first, landed, result, writes } = await rePushWithLandingWrite(
      (artifact) => command.push({ org: ORG, artifact }),
    );
    expect(writes).toBeGreaterThanOrEqual(2);
    await expectLiveAndArchived(id, first, landed, result);
  });

  it("a re-push through an upload reference whose write loses once lands on the bytes its first attempt consumed", async () => {
    const { id, first, landed, result, writes } = await rePushWithLandingWrite(
      async (artifact) => {
        const minted = await command.createArtifactUploadUrl({
          org: ORG,
          sizeBytes: BigInt(artifact.length),
        });
        const put = await fetch(minted.url, {
          method: "PUT",
          body: Buffer.from(artifact),
          headers: { "content-type": "application/zip" },
        });
        expect(put.status).toBe(204);
        return command.push({ org: ORG, artifactUploadRef: minted.artifactUploadRef });
      },
    );
    expect(writes).toBeGreaterThanOrEqual(2);
    await expectLiveAndArchived(id, first, landed, result);
  });
});

describe("get / getByReference — the version ladder", () => {
  it("gets by id and answers NotFound for unknown ids", async () => {
    const pushed = await command.push({ org: ORG, artifact: makeArtifact(uniqueName()) });
    const got = await query.get({ value: pushed.metadata!.id });
    expect(got.metadata?.id).toBe(pushed.metadata?.id);
    await expectCode(query.get({ value: "skl_missing" }), Code.NotFound, "get unknown id");
  });

  it("resolves empty and 'latest' to the live head", async () => {
    const name = uniqueName();
    await command.push({ org: ORG, artifact: makeArtifact(name, { body: "# v1" }) });
    const head = await command.push({ org: ORG, artifact: makeArtifact(name, { body: "# v2" }) });

    for (const version of ["", "latest"]) {
      const got = await query.getByReference({ org: ORG, slug: name, version });
      expect(got.status?.versionHash).toBe(head.status?.versionHash);
    }
  });

  it("resolves an archived version by its 64-hex hash", async () => {
    const name = uniqueName();
    const v1 = await command.push({ org: ORG, artifact: makeArtifact(name, { body: "# v1" }) });
    await command.push({ org: ORG, artifact: makeArtifact(name, { body: "# v2" }) });

    const got = await query.getByReference({
      org: ORG,
      slug: name,
      version: v1.status!.versionHash,
    });
    expect(got.status?.versionHash).toBe(v1.status?.versionHash);
    expect(got.spec?.skillMd).toContain("# v1");
  });

  it("resolves a tag on the live head and on archived versions", async () => {
    const name = uniqueName();
    const v1 = await command.push({
      org: ORG,
      artifact: makeArtifact(name, { body: "# v1" }),
      tag: "v1",
    });
    const v2 = await command.push({
      org: ORG,
      artifact: makeArtifact(name, { body: "# v2" }),
      tag: "v2",
    });

    const byLiveTag = await query.getByReference({ org: ORG, slug: name, version: "v2" });
    expect(byLiveTag.status?.versionHash).toBe(v2.status?.versionHash);
    const byArchivedTag = await query.getByReference({ org: ORG, slug: name, version: "v1" });
    expect(byArchivedTag.status?.versionHash).toBe(v1.status?.versionHash);
  });

  it("a version fetched by hash reports the tag it holds now, not the one it was pushed with", async () => {
    const name = uniqueName();
    const v1 = await command.push({
      org: ORG,
      artifact: makeArtifact(name, { body: "# v1" }),
      tag: "stable",
    });
    await command.push({
      org: ORG,
      artifact: makeArtifact(name, { body: "# v2" }),
      tag: "stable",
    });

    const archived = await query.getByReference({
      org: ORG,
      slug: name,
      version: v1.status!.versionHash,
    });
    expect(archived.status?.versionHash).toBe(v1.status?.versionHash);
    expect(archived.spec?.tag).toBe("");
  });

  it("answers NotFound for an unknown version and an unknown slug", async () => {
    const name = uniqueName();
    await command.push({ org: ORG, artifact: makeArtifact(name) });
    const versionError = await expectCode(
      query.getByReference({ org: ORG, slug: name, version: "no-such-tag" }),
      Code.NotFound,
      "unknown version",
    );
    expect(versionError.rawMessage).toBe(`skill version not found: ${name}:no-such-tag`);
    await expectCode(
      query.getByReference({ org: ORG, slug: "no-such-skill" }),
      Code.NotFound,
      "unknown slug",
    );
  });

  it("rejects an org-less reference (org-scoped kind) and a kind mismatch", async () => {
    const orgError = await expectCode(
      query.getByReference({ slug: "anything" }),
      Code.InvalidArgument,
      "org-less reference",
    );
    // The kind's proto meta name ("Skill").
    expect(orgError.rawMessage).toBe("org is required for Skill lookup");
    const kindError = await expectCode(
      query.getByReference({ org: ORG, slug: "anything", kind: ApiResourceKind.agent }),
      Code.InvalidArgument,
      "kind mismatch",
    );
    expect(kindError.rawMessage).toBe("kind mismatch: expected skill, got agent");
  });
});

describe("listVersions — pagination", () => {
  it("pages newest first by token, and a push between two pages repeats nothing", async () => {
    const name = uniqueName();
    for (const body of ["# 1", "# 2", "# 3"]) {
      await command.push({ org: ORG, artifact: makeArtifact(name, { body }) });
    }

    const page1 = await query.listVersions({ org: ORG, slug: name, pageSize: 2 });
    expect(page1.entries).toHaveLength(2);
    expect(page1.nextPageToken).not.toBe("");

    // A version pushed between two pages lands before the first page:
    // the next page continues after the last row it returned.
    const pushed = await command.push({
      org: ORG,
      artifact: makeArtifact(name, { body: "# 4" }),
    });

    const page2 = await query.listVersions({
      org: ORG,
      slug: name,
      pageSize: 2,
      pageToken: page1.nextPageToken,
    });
    expect(page2.entries).toHaveLength(1);
    expect(page2.nextPageToken).toBe("");

    const hashes = [...page1.entries, ...page2.entries].map((v) => v.versionHash);
    expect(new Set(hashes).size).toBe(3);
    expect(hashes).not.toContain(pushed.status?.versionHash);

    // Each page numbers its rows by their place, the oldest 1: the second
    // page goes on from the first's numbers, the push between them aside.
    expect([...page1.entries, ...page2.entries].map((v) => v.number)).toEqual([3, 2, 1]);

    // A fresh walk sees the new version first, marked current once, and its
    // number is how many versions there are.
    const fresh = await query.listVersions({ org: ORG, slug: name, pageSize: 1 });
    expect(fresh.entries.map((v) => [v.versionHash, v.isCurrent, v.number])).toEqual([
      [pushed.status?.versionHash, true, 4],
    ]);
  });

  it("rejects malformed page tokens", async () => {
    const name = uniqueName();
    await command.push({ org: ORG, artifact: makeArtifact(name) });
    for (const pageToken of ["!!!not-base64!!!", Buffer.from("garbage").toString("base64")]) {
      const err = await expectCode(
        query.listVersions({ org: ORG, slug: name, pageToken }),
        Code.InvalidArgument,
        `page token ${pageToken}`,
      );
      expect(err.rawMessage).toBe("invalid page_token");
    }
  });

  it("answers NotFound for an unknown slug, naming the org", async () => {
    const err = await expectCode(
      query.listVersions({ org: ORG, slug: "never-pushed" }),
      Code.NotFound,
      "listVersions unknown slug",
    );
    expect(err.rawMessage).toBe(`skill not found: never-pushed (org: ${ORG_ID})`);
  });
});

describe("getArtifact — capability-key reads", () => {
  it("returns the pushed ZIP verbatim", async () => {
    const artifact = makeArtifact(uniqueName());
    const pushed = await command.push({ org: ORG, artifact });
    const got = await query.getArtifact({
      artifactStorageKey: pushed.status!.artifactStorageKey,
    });
    expect(Buffer.from(got.artifact).equals(Buffer.from(artifact))).toBe(true);
  });

  it("answers NotFound for unknown and traversal-shaped keys", async () => {
    const missing = await expectCode(
      query.getArtifact({ artifactStorageKey: "skills/deadbeef.zip" }),
      Code.NotFound,
      "unknown key",
    );
    expect(missing.rawMessage).toBe("skill artifact not found: skills/deadbeef.zip");
    await expectCode(
      query.getArtifact({ artifactStorageKey: "../../etc/passwd" }),
      Code.NotFound,
      "traversal key",
    );
  });
});

describe("transfer lane (#675) — mint → PUT → push-by-ref → download", () => {
  it("round-trips bytes and identity exactly like an inline push", async () => {
    const name = uniqueName();
    const artifact = makeArtifact(name);

    const minted = await command.createArtifactUploadUrl({
      org: ORG,
      sizeBytes: BigInt(artifact.length),
    });
    expect(minted.url).toMatch(/^http:\/\//);
    expect(minted.artifactUploadRef).toMatch(/^sau_/);
    expect(minted.ttlSeconds).toBe(900);

    const put = await fetch(minted.url, {
      method: "PUT",
      body: Buffer.from(artifact),
      headers: { "content-type": "application/zip" },
    });
    expect(put.status).toBe(204);

    const pushed = await command.push({ org: ORG, artifactUploadRef: minted.artifactUploadRef });
    expect(pushed.metadata?.name).toBe(name);

    const stored = await query.getArtifact({
      artifactStorageKey: pushed.status!.artifactStorageKey,
    });
    expect(Buffer.from(stored.artifact).equals(Buffer.from(artifact))).toBe(true);
  });

  it("rejects a replayed upload ref (single-use) with the re-mint hint", async () => {
    const artifact = makeArtifact(uniqueName());
    const minted = await command.createArtifactUploadUrl({
      org: ORG,
      sizeBytes: BigInt(artifact.length),
    });
    await fetch(minted.url, { method: "PUT", body: Buffer.from(artifact) });
    await command.push({ org: ORG, artifactUploadRef: minted.artifactUploadRef });

    const err = await expectCode(
      command.push({ org: ORG, artifactUploadRef: minted.artifactUploadRef }),
      Code.InvalidArgument,
      "replayed ref",
    );
    expect(err.rawMessage).toBe(
      "artifact_upload_ref not usable: upload reference unknown or expired — request a new upload URL via createArtifactUploadUrl",
    );
  });

  it("a ref whose slot was minted but never uploaded is rejected at push — the one condition every driver can answer", async () => {
    const minted = await command.createArtifactUploadUrl({ org: ORG, sizeBytes: 1024n });
    const err = await expectCode(
      command.push({ org: ORG, artifactUploadRef: minted.artifactUploadRef }),
      Code.InvalidArgument,
      "empty slot",
    );
    expect(err.rawMessage).toBe(
      "artifact_upload_ref not usable: upload reference unknown or expired — request a new upload URL via createArtifactUploadUrl",
    );
  });

  it("mint refuses an over-limit declaration BEFORE any bytes move, naming the limit", async () => {
    const err = await expectCode(
      command.createArtifactUploadUrl({ org: ORG, sizeBytes: BigInt(101 * 1024 * 1024) }),
      Code.InvalidArgument,
      "over-limit mint",
    );
    expect(err.rawMessage).toBe(
      "skill artifact size 105906176 bytes exceeds the 104857600-byte (100MB) skill limit",
    );
  });

  it("HTTP lane arms: unknown ref 404, size mismatch 400, replay 409, wrong methods 405", async () => {
    expect((await fetch(`${baseUrl}/v1/skill-artifacts/uploads/sau_unknown`, { method: "PUT", body: "x" })).status).toBe(404);

    const minted = await command.createArtifactUploadUrl({ org: ORG, sizeBytes: 10n });
    const short = await fetch(minted.url, { method: "PUT", body: "short" });
    expect(short.status).toBe(400);
    expect(await short.text()).toContain("upload size mismatch: received 5 bytes, declared 10");

    const artifact = makeArtifact(uniqueName());
    const minted2 = await command.createArtifactUploadUrl({ org: ORG, sizeBytes: BigInt(artifact.length) });
    await fetch(minted2.url, { method: "PUT", body: Buffer.from(artifact) });
    expect((await fetch(minted2.url, { method: "PUT", body: Buffer.from(artifact) })).status).toBe(409);

    expect((await fetch(minted2.url, { method: "GET" })).status).toBe(405);
    expect((await fetch(`${baseUrl}/v1/skill-artifacts/skills/x.zip`, { method: "PUT", body: "x" })).status).toBe(405);
  });

  it("the lane serves BOTH protocol stacks: a PUT and a size-mismatch arm over h2c behave exactly as over HTTP/1.1", async () => {
    // fetch speaks HTTP/1.1; the demux hands cleartext-HTTP/2 connections
    // to the http2 server, which runs the SAME lane router — this pins the
    // Http2ServerRequest/Response half of the LaneHandler contract.
    const name = uniqueName();
    const artifact = makeArtifact(name);
    const minted = await command.createArtifactUploadUrl({
      org: ORG,
      sizeBytes: BigInt(artifact.length),
    });
    expect(await h2Put(minted.url, Buffer.from(artifact))).toBe(204);
    const pushed = await command.push({ org: ORG, artifactUploadRef: minted.artifactUploadRef });
    expect(pushed.metadata?.name).toBe(name);

    const mismatch = await command.createArtifactUploadUrl({ org: ORG, sizeBytes: 10n });
    expect(await h2Put(mismatch.url, Buffer.from("short"))).toBe(400);
  });

  it("getArtifactDownloadUrl serves the exact stored bytes over HTTP; download space is the archive stores' keys only", async () => {
    const artifact = makeArtifact(uniqueName());
    const pushed = await command.push({ org: ORG, artifact });

    const minted = await query.getArtifactDownloadUrl({
      artifactStorageKey: pushed.status!.artifactStorageKey,
    });
    // The floor of the URL's validity, the same on every driver; the local
    // lane's link is signed for it and refused after it.
    expect(minted.ttlSeconds).toBe(3600);
    expect(minted.sizeBytes).toBe(BigInt(artifact.length));

    const resp = await fetch(minted.url);
    expect(resp.status).toBe(200);
    expect(resp.headers.get("content-type")).toBe("application/zip");
    expect(new Uint8Array(await resp.arrayBuffer())).toEqual(artifact);

    // Keys outside skills/ never reach the artifact store from this lane.
    expect((await fetch(`${baseUrl}/v1/skill-artifacts/etc/passwd`)).status).toBe(404);

    await expectCode(
      query.getArtifactDownloadUrl({ artifactStorageKey: "skills/deadbeef.zip" }),
      Code.NotFound,
      "download-url unknown key",
    );
  });

  it("the lane answers an unsigned or tampered download link as it answers a missing key", async () => {
    const pushed = await command.push({ org: ORG, artifact: makeArtifact(uniqueName()) });
    const minted = new URL(
      (await query.getArtifactDownloadUrl({ artifactStorageKey: pushed.status!.artifactStorageKey })).url,
    );
    const missing = await fetch(`${baseUrl}/v1/skill-artifacts/skills/${"0".repeat(64)}.zip`);
    expect(missing.status).toBe(404);
    const notFound = await missing.text();

    const unsigned = await fetch(`${minted.origin}${minted.pathname}`);
    expect(unsigned.status).toBe(404);
    expect(await unsigned.text()).toBe(notFound);

    const tampered = new URL(minted);
    tampered.searchParams.set("exp", String(Number(tampered.searchParams.get("exp")) + 60));
    const refused = await fetch(tampered);
    expect(refused.status).toBe(404);
    expect(await refused.text()).toBe(notFound);

    expect((await fetch(minted)).status).toBe(200);

    // A key the lane cannot decode is refused the same way, before the
    // signature is read.
    const malformed = await fetch(`${baseUrl}/v1/skill-artifacts/skills/%E0%A4%A.zip?${minted.searchParams}`);
    expect(malformed.status).toBe(404);
    expect(await malformed.text()).toBe(notFound);
  });
});

describe("updateVisibility", () => {
  it("flips only metadata.visibility and stamps status_audit", async () => {
    const pushed = await command.push({ org: ORG, artifact: makeArtifact(uniqueName()) });
    const updated = await command.updateVisibility({
      resourceId: pushed.metadata!.id,
      visibility: ApiResourceVisibility.visibility_private,
    });
    expect(updated.metadata?.visibility).toBe(ApiResourceVisibility.visibility_private);
    expect(updated.spec?.skillMd).toBe(pushed.spec?.skillMd);
    expect(updated.status?.versionHash).toBe(pushed.status?.versionHash);
  });

  it("a re-push keeps the level updateVisibility set: a push names no visibility", async () => {
    const name = uniqueName();
    const pushed = await command.push({ org: ORG, artifact: makeArtifact(name, { body: "# v1" }) });
    const id = pushed.metadata!.id;
    await command.updateVisibility({
      resourceId: id,
      visibility: ApiResourceVisibility.visibility_private,
    });
    const rePushed = await command.push({ org: ORG, artifact: makeArtifact(name, { body: "# v2" }) });
    const stored = await server.store.getResource(ApiResourceKind.skill, id, SkillSchema);
    expect([rePushed.metadata?.visibility, stored.metadata?.visibility]).toEqual([
      ApiResourceVisibility.visibility_private,
      ApiResourceVisibility.visibility_private,
    ]);
  });
});

describe("delete", () => {
  it("returns the deleted skill and cleans up its version history", async () => {
    const name = uniqueName();
    await command.push({ org: ORG, artifact: makeArtifact(name, { body: "# v1" }) });
    const head = await command.push({ org: ORG, artifact: makeArtifact(name, { body: "# v2" }) });
    const skillId = head.metadata!.id;
    expect(await server.store.countAuditEntries(ApiResourceKind.skill, skillId)).toBe(2);

    const deleted = await command.delete({ value: skillId });
    expect(deleted.metadata?.id).toBe(skillId);

    await expectCode(query.get({ value: skillId }), Code.NotFound, "get after delete");
    expect(await server.store.countAuditEntries(ApiResourceKind.skill, skillId)).toBe(0);
  });
});

describe("delete — a skill an agent names", () => {
  /** An agent of ORG naming the skill `slug` at `version` (empty: the newest). */
  function reader(name: string, slug: string, version = "") {
    return agents.create({
      apiVersion: "agentic.stigmer.ai/v1",
      kind: "Agent",
      metadata: { name, org: ORG },
      spec: {
        instructions: "Reads the chart of accounts before answering.",
        skillRefs: [{ kind: ApiResourceKind.skill, slug, version }],
      },
    });
  }

  it("is refused naming the agents, which listBySkill answers with their own references, and goes once none names it", async () => {
    const name = uniqueName();
    const first = await command.push({ org: ORG, artifact: makeArtifact(name, { body: "# v1" }) });
    await command.push({ org: ORG, artifact: makeArtifact(name, { body: "# v2" }), tag: "stable" });
    const skillId = first.metadata!.id;
    const newest = await reader(`${name}-newest`, name);
    const held = await reader(`${name}-held`, name, first.status!.versionHash);
    const tagged = await reader(`${name}-tagged`, name, "stable");

    const refused = await expectCode(command.delete({ value: skillId }), Code.FailedPrecondition, "delete a named skill");
    expect(refused.rawMessage).toBe(
      `skill '${name}' is still used by agent '${held.metadata!.slug}', agent '${newest.metadata!.slug}', agent '${tagged.metadata!.slug}'; remove it from their skills first`,
    );

    const page = await agentQuery.listBySkill({ skillId, org: ORG });
    expect(
      page.entries.map((agent) => [agent.metadata!.id, agent.spec!.skillRefs[0]!.version]),
      "newest first, each with the version its reference holds",
    ).toEqual([
      [tagged.metadata!.id, "stable"],
      [held.metadata!.id, first.status!.versionHash],
      [newest.metadata!.id, ""],
    ]);
    expect((await agentQuery.listBySkill({ skillId, org: OTHER_ORG })).entries, "another organization's scan").toEqual([]);

    for (const agent of [newest, held, tagged]) await agents.delete({ value: agent.metadata!.id });
    expect((await agentQuery.listBySkill({ skillId, org: ORG })).entries).toEqual([]);
    const deleted = await command.delete({ value: skillId });
    expect(deleted.metadata?.id).toBe(skillId);
  });
});

describe("pushFromFile — a skill from a File", () => {
  async function uploadZip(org: string, data: Uint8Array): Promise<string> {
    const file = await files.upload({
      org,
      filename: "my-skill.zip",
      mimeType: "application/zip",
      source: { case: "data", value: data },
    });
    return file.metadata?.id ?? "";
  }

  it("rejects missing required fields — the protovalidate interceptor answers on the wire", async () => {
    const cases: Array<[Record<string, string>, string]> = [
      [{ org: ORG }, "file_id: must be at least 1 characters [string.min_len]"],
      [{ fileId: "file_x" }, "org: value is required [required]"],
    ];
    for (const [request, message] of cases) {
      const err = await expectCode(command.pushFromFile(request), Code.InvalidArgument, message);
      expect(err.rawMessage).toBe(message);
    }
  });

  it("pushes the ZIP a File holds as a skill in the named org", async () => {
    const name = uniqueName();
    const fileId = await uploadZip(ORG, makeArtifact(name));

    const skill = await command.pushFromFile({ org: ORG, fileId, tag: "from-file" });

    expect(skill.metadata?.name).toBe(name);
    expect(skill.metadata?.org).toBe(ORG_ID);
    expect(skill.spec?.tag).toBe("from-file");
    const fetched = await query.get({ value: skill.metadata?.id ?? "" });
    expect(fetched.status?.versionHash).toBe(skill.status?.versionHash);
  });

  it("answers not-found for a File that does not exist", async () => {
    const err = await expectCode(
      command.pushFromFile({ org: ORG, fileId: "file_missing" }),
      Code.NotFound,
      "missing file",
    );
    expect(err.rawMessage).toBe("file not found: file_missing");
  });

  it("answers not-found for another organization's File, saying nothing about it", async () => {
    const fileId = await uploadZip(OTHER_ORG, makeArtifact(uniqueName()));

    const err = await expectCode(command.pushFromFile({ org: ORG, fileId }), Code.NotFound, "foreign file");
    expect(err.rawMessage).toBe(`file not found: ${fileId}`);
  });
});

describe("list — an organization's skills", () => {
  it("pages newest first by token, every skill once", async () => {
    const older = await command.push({ org: ORG, artifact: makeArtifact(uniqueName()) });
    const newer = await command.push({ org: ORG, artifact: makeArtifact(uniqueName()) });

    const ids: string[] = [];
    let pageToken = "";
    do {
      const page = await query.list({ org: ORG, pageSize: 1, pageToken });
      expect(page.entries.length).toBeLessThanOrEqual(1);
      ids.push(...page.entries.map((skill) => skill.metadata!.id));
      pageToken = page.nextPageToken;
    } while (pageToken !== "");

    expect(new Set(ids).size).toBe(ids.length);
    const newerAt = ids.indexOf(newer.metadata!.id);
    const olderAt = ids.indexOf(older.metadata!.id);
    expect(newerAt).toBeGreaterThanOrEqual(0);
    expect(olderAt).toBeGreaterThan(newerAt);
  });
});
