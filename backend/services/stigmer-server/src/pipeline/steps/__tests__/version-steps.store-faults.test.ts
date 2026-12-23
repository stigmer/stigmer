/**
 * Pins how the shared version steps (version-history.ts, version-archive.ts)
 * answer a store that is missing a row or failing, at step level over a
 * store stand-in exposing only the members each step touches; the composed
 * suites cannot make the real store fail selectively.
 *
 *   - getVersionEntry: a missing resource and a missing version are NotFound,
 *     naming which; a failing read of either is Internal; the head answers
 *     itself as current, and an archived version carries the audit column's
 *     tag written on;
 *   - resolveVersionHash: a version the resource does not hold is undefined,
 *     a failing audit read Internal;
 *   - the getByReference ladder: a reference with no slug is
 *     InvalidArgument before the store is read; a failing audit query and
 *     an undecodable audit row are Internal, never a NotFound;
 *   - the tag move: a missing resource is NotFound; a failing tag write or
 *     head reconcile is Internal; the head's tag reconciles to "" when the
 *     head has no hash or no audit row, and a failing head-tag read is
 *     Internal; a head an apply repointed mid-move keeps its own version's
 *     tag, a second move of the same tag mid-move leaves the head with the
 *     audit column's tag, and a head whose tag keeps moving is ABORTED
 *     WRITE_CONFLICT after GUARDED_WRITE_ATTEMPTS writes;
 *   - the apply's tag (the archive step, another tag writer): an apply naming
 *     none shows the tag its archived version holds with one write, and
 *     writes nothing when that version holds none; a tag move landing
 *     mid-apply leaves the head with the audit column's tag (#2758), as does
 *     a move landing between a named-tag apply's two writes (#2908); a
 *     same-content apply's named tag survives a concurrent apply naming
 *     none; a tag that keeps moving is logged after GUARDED_WRITE_ATTEMPTS
 *     writes and the apply still succeeds, as is a failing write with the
 *     store's fault; a shown tag answers the stored
 *     etag for a kind whose tag is inside its spec, and the response's own
 *     content's etag when another write of the same version landed
 *     mid-apply; and a kind whose tag is its content (the plugin) never has
 *     its head written;
 *   - the version-metadata rule leaves a head with no hash or no metadata as
 *     it is, and on an unchanged hash keeps the stored id and chain;
 *   - a version page whose head hash no audit row holds marks no version
 *     current, and a failing read of the current record is Internal;
 *   - a version's number: a page counts its first record's place once and
 *     numbers down from it, getVersionEntry counts its record's (0 when no
 *     record holds it), a failing count is Internal, and a kind whose
 *     entries carry no number counts nothing.
 */
import { clone, create, toBinary } from "@bufbuild/protobuf";
import type { DescMessage, MessageShape } from "@bufbuild/protobuf";
import { ConnectError, Code } from "@connectrpc/connect";
import { beforeEach, describe, expect, it } from "vitest";

import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import {
  ListAgentVersionsInputSchema,
  TagAgentVersionInputSchema,
} from "@stigmer/apis/ai/stigmer/agentic/agent/v1/version_pb";
import type { ListAgentVersionsResponse } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/version_pb";
import { PluginSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { PushPluginRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/io_pb";
import { SkillSchema } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import { PushSkillRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiResourceReferenceSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";

import { createLogger } from "../../../boot/logger.js";
import { agentVersionBinding, newSaveAgentVersionStep } from "../../../domain/agent/versions.js";
import { newArchiveCurrentPluginStep } from "../../../domain/plugin/push.js";
import { SKILL_KEY, newArchiveCurrentSkillStep } from "../../../domain/skill/push.js";
import { GUARDED_WRITE_ATTEMPTS, WRITE_CONFLICT_REASON } from "../../guarded-write.js";
import { RequestContext } from "../../request-context.js";
import { testCallerIdentity } from "../../__tests__/support.js";
import {
  AuditNotFoundError,
  ResourceNotFoundError,
} from "../../../store/interface.js";
import type { AuditRecord, Store } from "../../../store/interface.js";
import { etagOf, stampEtag } from "../../../store/etag.js";
import { PUSHED_RESOURCE_KEY } from "../archive-push.js";
import { EXISTING_RESOURCE_KEY } from "../load-existing.js";
import { VERSION_HASH_KEY, newPopulateVersionStep } from "../version-archive.js";
import {
  LIST_VERSIONS_HEAD_HASH_KEY,
  LIST_VERSIONS_RESOURCE_ID_KEY,
  LIST_VERSIONS_RESPONSE_KEY,
  getVersionEntry,
  newLoadAndMapVersionsStep,
  newLoadByReferenceWithVersionStep,
  loadByReferenceWithVersion,
  newLoadForTagVersionStep,
  newTagVersionStep,
  resolveVersionHash,
} from "../version-history.js";
import type { VersionTagBinding } from "../version-history.js";

const HEAD = "a".repeat(64);
const OLD = "b".repeat(64);
const STORE_DOWN = new Error("store is down");

function agent(hash: string, tag = ""): Agent {
  return create(AgentSchema, {
    metadata: { id: "agt_1", org: "acme", slug: "reviewer", version: { tag } },
    spec: { instructions: `Instructions at ${hash.slice(0, 4)}.` },
    status: { versionHash: hash },
  });
}

function record(hash: string, tag: string): AuditRecord {
  return {
    data: toBinary(AgentSchema, agent(hash, "archived-with")),
    versionHash: hash,
    tag,
  } as unknown as AuditRecord;
}

/** A store exposing only what a step touches; every member may be overridden. */
function storeWith(members: Record<string, unknown>): Store {
  return members as unknown as Store;
}

/** setAuditTag's single-holder move over a tag column by hash: any prior holder is cleared. */
function moveTag(audit: Map<string, string>, hash: string, tag: string): void {
  for (const [held, heldTag] of audit) {
    if (heldTag === tag) audit.set(held, "");
  }
  audit.set(hash, tag);
}

async function failureOf(run: Promise<unknown>): Promise<ConnectError> {
  const error = await run.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ConnectError);
  return error as ConnectError;
}

describe("getVersionEntry", () => {
  const lookup = { resourceId: "agt_1", versionHash: OLD };

  it("answers the head as current with its live tag and its record's place", async () => {
    const counted: string[] = [];
    const store = storeWith({
      getResource: async () => agent(HEAD, "stable"),
      getAuditRecordByHash: async () => ({ ...record(HEAD, "stable"), seq: "41" }),
      countAuditRecordsThrough: async (_kind: ApiResourceKind, _id: string, through: string) => {
        counted.push(through);
        return 8;
      },
    });
    const entry = await getVersionEntry(store, agentVersionBinding, {
      resourceId: "agt_1",
      versionHash: HEAD,
    });
    expect([entry.isCurrent, entry.tag, entry.number]).toEqual([true, "stable", 8]);
    expect(counted).toEqual(["41"]);
  });

  it("answers an archived version with the audit column's tag and its place", async () => {
    const store = storeWith({
      getResource: async () => agent(HEAD),
      getAuditRecordByHash: async () => ({ ...record(OLD, "prod"), seq: "12" }),
      countAuditRecordsThrough: async () => 5,
    });
    const entry = await getVersionEntry(store, agentVersionBinding, lookup);
    expect(entry.isCurrent).toBe(false);
    expect(entry.tag).toBe("prod");
    expect(entry.number).toBe(5);
    expect(entry.specSnapshot?.instructions).toBe("Instructions at bbbb.");
  });

  it("numbers a head no record holds 0 without counting, and is Internal when the count fails", async () => {
    const unarchived = await getVersionEntry(
      storeWith({
        getResource: async () => agent(HEAD),
        getAuditRecordByHash: async () => Promise.reject(new AuditNotFoundError("none")),
        countAuditRecordsThrough: async () => Promise.reject(new Error("never counted")),
      }),
      agentVersionBinding,
      { resourceId: "agt_1", versionHash: HEAD },
    );
    expect([unarchived.isCurrent, unarchived.number]).toEqual([true, 0]);
    const failure = await failureOf(
      getVersionEntry(
        storeWith({
          getResource: async () => agent(HEAD),
          getAuditRecordByHash: async () => ({ ...record(OLD, ""), seq: "12" }),
          countAuditRecordsThrough: async () => Promise.reject(STORE_DOWN),
        }),
        agentVersionBinding,
        lookup,
      ),
    );
    expect([failure.code, failure.rawMessage]).toEqual([Code.Internal, "failed to number version"]);
  });

  it("counts nothing for a kind whose entries carry no number", async () => {
    const unnumbered = { ...agentVersionBinding };
    delete unnumbered.numberEntry;
    const entry = await getVersionEntry(
      storeWith({
        getResource: async () => agent(HEAD),
        getAuditRecordByHash: async () => record(OLD, ""),
        countAuditRecordsThrough: async () => Promise.reject(new Error("never counted")),
      }),
      unnumbered,
      lookup,
    );
    expect(entry.number).toBe(0);
  });

  it("is NotFound for a missing resource and Internal for a failing read of it", async () => {
    let error = await failureOf(
      getVersionEntry(
        storeWith({ getResource: async () => Promise.reject(new ResourceNotFoundError("agent agt_1")) }),
        agentVersionBinding,
        lookup,
      ),
    );
    expect(error.code).toBe(Code.NotFound);
    error = await failureOf(
      getVersionEntry(storeWith({ getResource: async () => Promise.reject(STORE_DOWN) }), agentVersionBinding, lookup),
    );
    expect(error.code).toBe(Code.Internal);
  });

  it("is NotFound naming the short hash for a missing version, Internal for a failing audit read", async () => {
    let error = await failureOf(
      getVersionEntry(
        storeWith({
          getResource: async () => agent(HEAD),
          getAuditRecordByHash: async () => Promise.reject(new AuditNotFoundError("none")),
        }),
        agentVersionBinding,
        lookup,
      ),
    );
    expect(error.code).toBe(Code.NotFound);
    expect(error.rawMessage).toContain("bbbbbbbbbbbb...");
    error = await failureOf(
      getVersionEntry(
        storeWith({ getResource: async () => agent(HEAD), getAuditRecordByHash: async () => Promise.reject(STORE_DOWN) }),
        agentVersionBinding,
        lookup,
      ),
    );
    expect(error.code).toBe(Code.Internal);
  });
});

describe("resolveVersionHash", () => {
  it("answers the archived row's hash, undefined for a version the resource does not hold, Internal for a failing read", async () => {
    expect(
      await resolveVersionHash(storeWith({ getAuditRecordByTag: async () => record(OLD, "v1") }), agentVersionBinding, agent(HEAD), "v1"),
    ).toBe(OLD);
    expect(
      await resolveVersionHash(
        storeWith({ getAuditRecordByHash: async () => Promise.reject(new AuditNotFoundError("none")) }),
        agentVersionBinding,
        agent(HEAD),
        OLD,
      ),
    ).toBeUndefined();
    const error = await failureOf(
      resolveVersionHash(storeWith({ getAuditRecordByTag: async () => Promise.reject(STORE_DOWN) }), agentVersionBinding, agent(HEAD), "v1"),
    );
    expect(error.code).toBe(Code.Internal);
  });
});

describe("the getByReference ladder", () => {
  function ladderContext(): RequestContext<typeof ApiResourceReferenceSchema> {
    return new RequestContext(
      ApiResourceReferenceSchema,
      create(ApiResourceReferenceSchema, { org: "acme", slug: "reviewer", version: OLD }),
      testCallerIdentity(),
      ApiResourceKind.agent,
    );
  }
  const listed = async () => [toBinary(AgentSchema, agent(HEAD))];

  it("is InvalidArgument for a reference with neither slug nor id, before the store is read", async () => {
    const error = await failureOf(
      loadByReferenceWithVersion(
        storeWith({}),
        agentVersionBinding,
        create(ApiResourceReferenceSchema, { org: "acme", slug: "", version: OLD }),
      ),
    );
    expect(error.code).toBe(Code.InvalidArgument);
    expect(error.rawMessage).toBe("slug or id is required in reference");
  });

  it("is Internal, never NotFound, for a failing read of the head a reference names by id", async () => {
    const error = await failureOf(
      loadByReferenceWithVersion(
        storeWith({ getResource: async () => Promise.reject(STORE_DOWN) }),
        agentVersionBinding,
        create(ApiResourceReferenceSchema, { org: "acme", id: "agt_1", version: OLD }),
      ),
    );
    expect(error.code).toBe(Code.Internal);
  });

  it("is Internal for a failing audit query", async () => {
    const step = newLoadByReferenceWithVersionStep(
      storeWith({ listResources: listed, getAuditRecordByHash: async () => Promise.reject(STORE_DOWN) }),
      agentVersionBinding,
      "LoadAgentByReference",
    );
    expect((await failureOf(Promise.resolve(step.execute(ladderContext())))).code).toBe(Code.Internal);
  });

  it("is Internal for an audit row that does not decode", async () => {
    const step = newLoadByReferenceWithVersionStep(
      storeWith({
        listResources: listed,
        getAuditRecordByHash: async () => ({ data: new Uint8Array([0xff, 0xff, 0xff]), tag: "" }),
      }),
      agentVersionBinding,
      "LoadAgentByReference",
    );
    expect((await failureOf(Promise.resolve(step.execute(ladderContext())))).code).toBe(Code.Internal);
  });
});

describe("the tag move", () => {
  const binding: VersionTagBinding<typeof AgentSchema, typeof TagAgentVersionInputSchema> = {
    ...agentVersionBinding,
    overlayTag: agentVersionBinding.overlayTag!,
    tagInput: (req) => ({ resourceId: req.agentId, versionHash: req.versionHash, tag: req.tag }),
  };

  function tagContext(versionHash = OLD): RequestContext<typeof TagAgentVersionInputSchema> {
    return new RequestContext(
      TagAgentVersionInputSchema,
      create(TagAgentVersionInputSchema, { agentId: "agt_1", versionHash, tag: "stable" }),
      testCallerIdentity(),
      ApiResourceKind.agent,
    );
  }

  async function move(head: Agent, members: Record<string, unknown>): Promise<Agent> {
    const ctx = tagContext();
    ctx.set("head", head);
    const updated: Agent[] = [];
    await newTagVersionStep(
      storeWith({
        setAuditTag: async () => undefined,
        updateResource: async (_k: unknown, _id: unknown, _s: unknown, modify: (a: Agent) => void) => {
          const copy = agent(head.status?.versionHash ?? "", "before");
          modify(copy);
          updated.push(copy);
          return copy;
        },
        ...members,
      }),
      binding,
      "TagAgentVersion",
      "head",
      "result",
    ).execute(ctx);
    return updated[0]!;
  }

  it("is NotFound for a missing resource and Internal for a failing load", async () => {
    const load = (getResource: () => Promise<Agent>) =>
      Promise.resolve(
        newLoadForTagVersionStep(storeWith({ getResource }), binding, "LoadAgentForTagVersion", "head").execute(
          tagContext(),
        ),
      );
    expect((await failureOf(load(async () => Promise.reject(new ResourceNotFoundError("agent agt_1"))))).code).toBe(
      Code.NotFound,
    );
    expect((await failureOf(load(async () => Promise.reject(STORE_DOWN)))).code).toBe(Code.Internal);
  });

  it("is Internal for a failing tag write and a failing head reconcile", async () => {
    expect((await failureOf(move(agent(HEAD), { setAuditTag: async () => Promise.reject(STORE_DOWN) }))).code).toBe(
      Code.Internal,
    );
    expect(
      (
        await failureOf(
          move(agent(HEAD), {
            getAuditRecordByHash: async () => record(HEAD, "stable"),
            updateResource: async () => Promise.reject(STORE_DOWN),
          }),
        )
      ).code,
    ).toBe(Code.Internal);
  });

  it("reconciles the head to no tag when it has no hash or no audit row, and is Internal when the read fails", async () => {
    expect((await move(agent(""), {})).metadata?.version?.tag).toBe("");
    expect(
      (await move(agent(HEAD), { getAuditRecordByHash: async () => Promise.reject(new AuditNotFoundError("none")) }))
        .metadata?.version?.tag,
    ).toBe("");
    expect(
      (await failureOf(move(agent(HEAD), { getAuditRecordByHash: async () => Promise.reject(STORE_DOWN) }))).code,
    ).toBe(Code.Internal);
  });

  /**
   * The store other writers share with the move: `row` is the live head,
   * `audit` the tag column by hash, and `beforeWrite(n)` lands another
   * writer's commit just before the move's n-th head write.
   */
  interface Shared {
    row: Agent;
    audit: Map<string, string>;
    beforeWrite(write: number): void;
  }

  // How many head writes the last moveAmid made.
  let writes = 0;
  beforeEach(() => {
    writes = 0;
  });

  async function moveAmid(loaded: Agent, versionHash: string, shared: Shared): Promise<Agent> {
    const ctx = tagContext(versionHash);
    ctx.set("head", loaded);
    await newTagVersionStep(
      storeWith({
        setAuditTag: async (_k: unknown, _id: unknown, hash: string, tag: string) => {
          moveTag(shared.audit, hash, tag);
        },
        getAuditRecordByHash: async (_k: unknown, _id: unknown, hash: string) => {
          const tag = shared.audit.get(hash);
          if (tag === undefined) throw new AuditNotFoundError(hash);
          return record(hash, tag);
        },
        updateResource: async (_k: unknown, _id: unknown, _s: unknown, modify: (a: Agent) => void) => {
          writes += 1;
          shared.beforeWrite(writes);
          modify(shared.row);
          return clone(AgentSchema, shared.row);
        },
      }),
      binding,
      "TagAgentVersion",
      "head",
      "result",
    ).execute(ctx);
    return ctx.get("result") as Agent;
  }

  it("leaves a head an apply repointed mid-move with its own version's tag", async () => {
    const shared: Shared = {
      row: agent(OLD),
      audit: new Map([
        [OLD, ""],
        [HEAD, "v2"],
      ]),
      beforeWrite: (write) => {
        if (write === 1) shared.row = agent(HEAD, "v2");
      },
    };
    const head = await moveAmid(agent(OLD), OLD, shared);
    expect(head.status?.versionHash).toBe(HEAD);
    expect(head.metadata?.version?.tag).toBe("v2");
    expect(shared.row.metadata?.version?.tag).toBe("v2");
  });

  it("leaves the head with the audit column's tag when the same tag moves again mid-move", async () => {
    const shared: Shared = {
      row: agent(HEAD),
      audit: new Map([
        [HEAD, ""],
        [OLD, ""],
      ]),
      beforeWrite: (write) => {
        if (write === 1) {
          shared.audit.set(HEAD, "");
          shared.audit.set(OLD, "stable");
        }
      },
    };
    const head = await moveAmid(agent(HEAD), HEAD, shared);
    expect(head.metadata?.version?.tag).toBe("");
    expect(shared.row.metadata?.version?.tag).toBe("");
  });

  it("is ABORTED WRITE_CONFLICT when the head's tag keeps moving", async () => {
    const shared: Shared = {
      row: agent(HEAD),
      audit: new Map([
        [HEAD, ""],
        [OLD, ""],
      ]),
      beforeWrite: () => {
        const onHead = shared.audit.get(HEAD) === "stable";
        shared.audit.set(HEAD, onHead ? "" : "stable");
        shared.audit.set(OLD, onHead ? "stable" : "");
      },
    };
    const conflict = await failureOf(moveAmid(agent(HEAD), HEAD, shared));
    expect(conflict.code).toBe(Code.Aborted);
    expect(conflict.rawMessage).toBe("Agent 'acme/reviewer' kept changing while this update was being saved; try again");
    expect(conflict.findDetails(ErrorInfoSchema)[0]?.reason).toBe(WRITE_CONFLICT_REASON);
    expect(writes).toBe(GUARDED_WRITE_ATTEMPTS);
  });
});

describe("the apply's tag", () => {
  /**
   * The store an apply's archive step shares with other writers: `row` is
   * the live head, already holding what the chain's own write stored and
   * restamped on every write as every driver does; `audit` is the tag column
   * by hash; `beforeWrite(n)` lands another writer's commit just before the
   * step's n-th head write.
   */
  interface Live<Desc extends DescMessage> {
    schema: Desc;
    row: MessageShape<Desc>;
    audit: Map<string, string>;
    beforeWrite(write: number): void;
  }

  // How many head writes, and which error lines, the apply steps made.
  let writes = 0;
  let errors: string[] = [];
  beforeEach(() => {
    writes = 0;
    errors = [];
  });
  const logger = createLogger({ level: "error", pretty: false, write: (line) => errors.push(line) });

  function liveStore<Desc extends DescMessage>(live: Live<Desc>): Store {
    return storeWith({
      getAuditByHash: async (_k: unknown, _id: unknown, hash: string) => {
        if (!live.audit.has(hash)) throw new AuditNotFoundError(hash);
        return clone(live.schema, live.row);
      },
      saveAudit: async (_k: unknown, _id: unknown, _s: unknown, _r: unknown, hash: string) => {
        live.audit.set(hash, "");
      },
      setAuditTag: async (_k: unknown, _id: unknown, hash: string, tag: string) => {
        moveTag(live.audit, hash, tag);
      },
      getAuditRecordByHash: async (_k: unknown, _id: unknown, hash: string) => {
        const tag = live.audit.get(hash);
        if (tag === undefined) throw new AuditNotFoundError(hash);
        return record(hash, tag);
      },
      updateResource: async (_k: unknown, _id: unknown, _s: unknown, modify: (row: MessageShape<Desc>) => void) => {
        writes += 1;
        live.beforeWrite(writes);
        modify(live.row);
        stampEtag(live.schema, live.row);
        return clone(live.schema, live.row);
      },
    });
  }

  function liveAgent(row: Agent, audit: Array<[string, string]>, beforeWrite = (_write: number): void => {}): Live<typeof AgentSchema> {
    return { schema: AgentSchema, row, audit: new Map(audit), beforeWrite };
  }

  /** Runs the agent's archive step for an apply whose stored head is `head`, and answers its response. */
  async function apply(head: Agent, live: Live<typeof AgentSchema>): Promise<Agent> {
    const ctx = new RequestContext(AgentSchema, head, testCallerIdentity(), ApiResourceKind.agent);
    await newSaveAgentVersionStep(liveStore(live), logger).execute(ctx);
    return ctx.newState;
  }

  const tagOf = (head: Agent): string | undefined => head.metadata?.version?.tag;

  it("shows the tag its archived version holds, with one write", async () => {
    const live = liveAgent(agent(HEAD), [[HEAD, "stable"]]);
    const response = await apply(agent(HEAD), live);
    expect([tagOf(live.row), tagOf(response), writes]).toEqual(["stable", "stable", 1]);
  });

  it("writes nothing when its archived version holds no tag", async () => {
    const live = liveAgent(agent(HEAD), [[HEAD, ""]]);
    const response = await apply(agent(HEAD), live);
    expect([tagOf(live.row), tagOf(response), writes]).toEqual(["", "", 0]);
  });

  it("leaves the head with the audit column's tag when a tag move lands mid-apply (#2758)", async () => {
    const live = liveAgent(
      agent(HEAD),
      [
        [HEAD, "stable"],
        [OLD, ""],
      ],
      (write) => {
        if (write === 1) moveTag(live.audit, OLD, "stable");
      },
    );
    const response = await apply(agent(HEAD), live);
    expect([tagOf(live.row), tagOf(response)]).toEqual(["", ""]);
  });

  it("shows the named tag when a tag move's reconcile landed between the apply's two writes (#2908)", async () => {
    // The move read the column before the apply's setAuditTag and wrote
    // that tag over the one the apply's row landed with.
    const live = liveAgent(agent(HEAD, "old"), [[HEAD, "old"]]);
    const response = await apply(agent(HEAD, "beta"), live);
    expect([tagOf(live.row), tagOf(response), live.audit.get(HEAD)]).toEqual(["beta", "beta", "beta"]);
  });

  it("keeps a same-content apply's named tag over a concurrent apply naming none", async () => {
    const live = liveAgent(agent(HEAD), [[HEAD, "stable"]], (write) => {
      // The second apply's row lands, naming beta; its setAuditTag is to come.
      if (write === 1) live.row = agent(HEAD, "beta");
    });
    await apply(agent(HEAD), live);
    live.beforeWrite = () => {};
    await apply(agent(HEAD, "beta"), live);
    expect([tagOf(live.row), live.audit.get(HEAD)]).toEqual(["beta", "beta"]);
  });

  it("logs a tag that keeps moving after GUARDED_WRITE_ATTEMPTS writes, and the apply succeeds", async () => {
    const live = liveAgent(
      agent(HEAD),
      [
        [HEAD, "stable"],
        [OLD, ""],
      ],
      () => moveTag(live.audit, live.audit.get(HEAD) === "stable" ? OLD : HEAD, "stable"),
    );
    await apply(agent(HEAD), live);
    expect(writes).toBe(GUARDED_WRITE_ATTEMPTS);
    expect(errors.map((line) => (JSON.parse(line) as { message: string }).message)).toEqual([
      "failed to write agent after reconciling its tag",
    ]);
  });

  it("logs the store's fault when the reconcile cannot write the head, and the apply succeeds", async () => {
    const live = liveAgent(agent(HEAD), [[HEAD, "stable"]]);
    const store = { ...liveStore(live), updateResource: async () => Promise.reject(STORE_DOWN) } as Store;
    const ctx = new RequestContext(AgentSchema, agent(HEAD), testCallerIdentity(), ApiResourceKind.agent);
    await newSaveAgentVersionStep(store, logger).execute(ctx);
    expect(tagOf(ctx.newState)).toBe("");
    expect(errors.map((line) => (JSON.parse(line) as { error: string }).error)).toEqual([
      "[internal] failed to reconcile agent head tag: store is down",
    ]);
  });

  it("answers the stored etag when it shows a tag kept inside the spec", async () => {
    const skill = create(SkillSchema, {
      metadata: { id: "skl_1", org: "acme", slug: "notes", version: { id: HEAD } },
      spec: { tag: "" },
      status: { versionHash: HEAD },
    });
    stampEtag(SkillSchema, skill);
    const stored = skill.metadata?.etag;
    const live: Live<typeof SkillSchema> = {
      schema: SkillSchema,
      row: clone(SkillSchema, skill),
      audit: new Map([[HEAD, "stable"]]),
      beforeWrite: () => {},
    };
    const ctx = new RequestContext(
      PushSkillRequestSchema,
      create(PushSkillRequestSchema, {}),
      testCallerIdentity(),
      ApiResourceKind.skill,
    );
    ctx.set(SKILL_KEY, skill);

    await newArchiveCurrentSkillStep(liveStore(live), logger).execute(ctx);

    expect(skill.spec?.tag).toBe("stable");
    expect(skill.metadata?.etag).not.toBe(stored);
    expect(skill.metadata?.etag).toBe(live.row.metadata?.etag);
  });

  it("answers its own content's etag when another write of the same version landed mid-apply", async () => {
    // A second update of the same spec stored other labels before the
    // reconcile; the response shows this apply's labels, so the etag it
    // answers must not admit an editor's save over the other write's.
    const response = agent(HEAD);
    response.metadata!.labels = { team: "x" };
    stampEtag(AgentSchema, response);
    const live = liveAgent(clone(AgentSchema, response), [[HEAD, "stable"]], (write) => {
      if (write === 1) live.row.metadata!.labels = { team: "y" };
    });
    const ctx = new RequestContext(AgentSchema, response, testCallerIdentity(), ApiResourceKind.agent);

    await newSaveAgentVersionStep(liveStore(live), logger).execute(ctx);

    expect(tagOf(ctx.newState)).toBe("stable");
    expect(ctx.newState.metadata?.etag).toBe(etagOf(AgentSchema, ctx.newState));
    expect(ctx.newState.metadata?.etag).not.toBe(live.row.metadata?.etag);
  });

  it("never writes the head of a kind whose tag is its content", async () => {
    const plugin = create(PluginSchema, {
      metadata: { id: "plg_1", org: "acme", slug: "kit" },
      spec: { version: "1.2.0" },
      status: { digest: HEAD },
    });
    const live: Live<typeof PluginSchema> = {
      schema: PluginSchema,
      row: clone(PluginSchema, plugin),
      audit: new Map([[HEAD, "1.0.0"]]),
      beforeWrite: () => {},
    };
    const ctx = new RequestContext(
      PushPluginRequestSchema,
      create(PushPluginRequestSchema, {}),
      testCallerIdentity(),
      ApiResourceKind.plugin,
    );
    ctx.set(PUSHED_RESOURCE_KEY, plugin);

    await newArchiveCurrentPluginStep(liveStore(live), logger).execute(ctx);

    expect([live.audit.get(HEAD), writes]).toEqual(["1.2.0", 0]);
  });
});

describe("the version-metadata rule", () => {
  const populate = newPopulateVersionStep<typeof AgentSchema>({
    headHashOf: (a) => a.status?.versionHash ?? "",
    setHeadHash: (a, hash) => {
      a.status!.versionHash = hash;
    },
  });

  it("on an unchanged hash keeps the stored id, chain and message, and moves a named tag", () => {
    const stored = create(AgentSchema, {
      metadata: { id: "agt_1", version: { id: HEAD, previousVersionId: OLD, message: "stored", tag: "old" } },
      status: { versionHash: HEAD },
    });
    const ctx = new RequestContext(
      AgentSchema,
      create(AgentSchema, {
        metadata: { id: "agt_1", version: { id: "", message: "client", tag: "new" } },
        status: { versionHash: HEAD },
      }),
      testCallerIdentity(),
      ApiResourceKind.agent,
    );
    ctx.set(EXISTING_RESOURCE_KEY, stored);
    ctx.set(VERSION_HASH_KEY, HEAD);

    populate.execute(ctx);

    expect(ctx.newState.metadata?.version).toMatchObject({
      id: HEAD,
      previousVersionId: OLD,
      message: "stored",
      tag: "new",
    });
  });

  it("leaves a head with no computed hash, or with no metadata, as it is", () => {
    const noHash = new RequestContext(AgentSchema, agent(HEAD), testCallerIdentity(), ApiResourceKind.agent);
    populate.execute(noHash);
    expect(noHash.newState.status?.versionHash).toBe(HEAD);

    const bare = create(AgentSchema, { status: { versionHash: HEAD } });
    const noMetadata = new RequestContext(AgentSchema, bare, testCallerIdentity(), ApiResourceKind.agent);
    noMetadata.set(VERSION_HASH_KEY, OLD);
    populate.execute(noMetadata);
    expect(noMetadata.newState.status?.versionHash).toBe(HEAD);
  });
});

describe("a version page", () => {
  async function page(
    getAuditRecordByHash: () => Promise<AuditRecord>,
    countAuditRecordsThrough: (kind: ApiResourceKind, id: string, through: string) => Promise<number> = async () => 2,
    binding: typeof agentVersionBinding = agentVersionBinding,
  ): Promise<ListAgentVersionsResponse> {
    const ctx = new RequestContext(
      ListAgentVersionsInputSchema,
      create(ListAgentVersionsInputSchema, { org: "acme", slug: "reviewer" }),
      testCallerIdentity(),
      ApiResourceKind.agent,
    );
    ctx.set(LIST_VERSIONS_RESOURCE_ID_KEY, "agt_1");
    ctx.set(LIST_VERSIONS_HEAD_HASH_KEY, HEAD);
    await newLoadAndMapVersionsStep(
      storeWith({
        listAuditRecordsPage: async () => [
          { ...record(OLD, ""), seq: "2" },
          { ...record(HEAD, ""), seq: "1" },
        ],
        getAuditRecordByHash,
        countAuditRecordsThrough,
      }),
      binding,
      "LoadAndMapAgentVersions",
    ).execute(ctx);
    return ctx.get(LIST_VERSIONS_RESPONSE_KEY) as ListAgentVersionsResponse;
  }

  it("marks no version current when no audit row holds the head's hash", async () => {
    const listed = await page(async () => Promise.reject(new AuditNotFoundError("none")));
    expect(listed.entries.map((entry) => entry.isCurrent)).toEqual([false, false]);
  });

  it("is Internal when the read of the current record fails", async () => {
    const failure = await failureOf(page(async () => Promise.reject(STORE_DOWN)));
    expect([failure.code, failure.rawMessage]).toEqual([Code.Internal, "failed to load version history"]);
  });

  it("numbers the page down from its first record's place, counted once", async () => {
    const counted: string[] = [];
    const listed = await page(
      async () => ({ ...record(HEAD, ""), seq: "1" }),
      async (_kind, _id, through) => {
        counted.push(through);
        return 9;
      },
    );
    expect(listed.entries.map((entry) => entry.number)).toEqual([9, 8]);
    expect(counted).toEqual(["2"]);
  });

  it("is Internal when the count fails, and counts nothing for a kind whose entries carry no number", async () => {
    const failure = await failureOf(
      page(
        async () => ({ ...record(HEAD, ""), seq: "1" }),
        async () => Promise.reject(STORE_DOWN),
      ),
    );
    expect([failure.code, failure.rawMessage]).toEqual([Code.Internal, "failed to number version history"]);

    const unnumbered = { ...agentVersionBinding };
    delete unnumbered.numberEntry;
    const listed = await page(
      async () => ({ ...record(HEAD, ""), seq: "1" }),
      async () => Promise.reject(new Error("never counted")),
      unnumbered,
    );
    expect(listed.entries.map((entry) => entry.number)).toEqual([0, 0]);
  });
});
