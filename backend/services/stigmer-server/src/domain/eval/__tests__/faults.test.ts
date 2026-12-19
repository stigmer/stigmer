/**
 * Pins the eval controller's fault answers, which the composed suites
 * cannot reach because their store, archive store and transfer lane all
 * work: an agent's evals served on an in-process router over a real store
 * that one composed push filled, with the archive store, the staging port
 * and the store's reads made to fail on demand.
 *
 *   - no transfer lane: the upload mint and the download URL answer
 *     FailedPrecondition with the lane's copy;
 *   - an archive the store no longer holds is NotFound naming the version,
 *     any other store fault a sanitized Internal, on both downloads;
 *   - a lane that cannot mint an upload or a download URL is an Internal;
 *   - the agent's read and its evals' read: an agent gone is NotFound,
 *     and a fault reading either is an Internal, on a read, a push and a
 *     case removal.
 *
 * And the version step's degradations (ArchiveCurrentEval): an archive
 * write that fails clears the head's digest, a tag the store cannot assign
 * is cleared from the head, and a push naming no tag onto an archived
 * version shows the tag it holds, on the stored row and the response.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { clone, create } from "@bufbuild/protobuf";
import { Code, createClient, createRouterTransport } from "@connectrpc/connect";
import type { Client } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AgentCommandController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/command_pb";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import type { Eval } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { EvalCommandController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/command_pb";
import { PushEvalRequestSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/io_pb";
import { EvalQueryController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/query_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";

import { ArtifactNotFoundError } from "../../../archive/content-store.js";
import type { ContentAddressedArchiveStore } from "../../../archive/content-store.js";
import { writeArchive } from "../../../archive/write.js";
import { loadConfig } from "../../../boot/config.js";
import { composeServer } from "../../../boot/compose.js";
import type { ComposedServer } from "../../../boot/compose.js";
import { createLogger } from "../../../boot/logger.js";
import { createApiResourceInterceptor } from "../../../pipeline/interceptors/apiresource.js";
import { createVerifierChainInterceptor } from "../../../pipeline/interceptors/auth.js";
import { errorOf, testCallerIdentity, untouchable } from "../../../pipeline/__tests__/support.js";
import { RequestContext } from "../../../pipeline/request-context.js";
import { EXISTING_PUSHED_RESOURCE_KEY, PUSHED_RESOURCE_KEY } from "../../../pipeline/steps/archive-push.js";
import { newPermissiveSingleTeamAuthorizer } from "../../../pipeline/steps/authorize.js";
import { AuditNotFoundError } from "../../../store/interface.js";
import type { AuditRecord, Store } from "../../../store/interface.js";
import { organizationId, seedOrganizations } from "../../organization/__tests__/support.js";
import type { ArchiveStaging } from "../../skill/transfer/staging.js";
import { EVAL_TRANSFER_LANE_NOT_CONFIGURED } from "../constants.js";
import { registerEvalServices } from "../controller.js";
import { newArchiveCurrentEvalStep } from "../push.js";

const silentLogger = createLogger({ level: "error", pretty: false, write: () => {} });
const ORG = "acme";
const encoder = new TextEncoder();
const JUDGE = "---\ntype: llm\n---\n\nPASS if the reply answers.\n";
const CASES = writeArchive([
  { path: "c/prompt.md", bytes: encoder.encode("Hi.") },
  { path: "c/graders/judge.md", bytes: encoder.encode(JUDGE) },
]);

let dir: string;
let server: ComposedServer;
// The router below has no organization-name interceptor: requests name the agent by id.
let agentId: string;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "eval-faults-"));
  server = await composeServer({
    config: loadConfig({
      STIGMER_MODEL_REGISTRY_REFRESH: "off",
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
  const transport = createGrpcTransport({ baseUrl: `http://127.0.0.1:${port}` });
  organizationId(await seedOrganizations(transport, [ORG]), ORG);
  const agent = await createClient(AgentCommandController, transport).create({
    apiVersion: "agentic.stigmer.ai/v1",
    kind: "Agent",
    metadata: { name: "Faulty", org: ORG, slug: "faulty" },
    spec: { instructions: "an agent whose evals the faults read" },
  });
  agentId = agent.metadata!.id;
  await createClient(EvalCommandController, transport).push({
    agent: { kind: ApiResourceKind.agent, id: agentId },
    artifact: CASES,
  });
});

afterAll(async () => {
  await server.shutdown();
  rmSync(dir, { recursive: true, force: true });
});

/** An archive store whose reads fail with `fault`. */
function archivesFailing(fault: () => Error): ContentAddressedArchiveStore {
  return {
    store: () => Promise.reject(fault()),
    get: () => Promise.reject(fault()),
    exists: () => Promise.reject(fault()),
    size: () => Promise.reject(fault()),
    getStorageKey: (hash) => `evals/${hash}.zip`,
  };
}

/** An archive store that holds every digest, one byte each. */
const archivesPresent: ContentAddressedArchiveStore = {
  store: (hash) => Promise.resolve(`evals/${hash}.zip`),
  get: () => Promise.resolve(new Uint8Array([1])),
  exists: () => Promise.resolve(true),
  size: () => Promise.resolve(1),
  getStorageKey: (hash) => `evals/${hash}.zip`,
};

const failingLane: ArchiveStaging = {
  mint: () => Promise.reject(new Error("bucket unreachable")),
  consume: () => Promise.reject(new Error("not used")),
  downloadUrl: () => Promise.reject(new Error("bucket unreachable")),
};

interface Served {
  readonly command: Client<typeof EvalCommandController>;
  readonly query: Client<typeof EvalQueryController>;
}

function served(options: { store?: Store; archives?: ContentAddressedArchiveStore; staging?: ArchiveStaging }): Served {
  const transport = createRouterTransport(
    (router) => {
      registerEvalServices(router, {
        store: options.store ?? server.store,
        logger: silentLogger,
        authorizer: newPermissiveSingleTeamAuthorizer(),
        authorizationLifecycle: undefined,
        artifactStorage: options.archives ?? archivesPresent,
        fileBlobs: untouchable("fileBlobs"),
        ...(options.staging !== undefined ? { staging: options.staging } : {}),
      });
    },
    {
      router: {
        interceptors: [createVerifierChainInterceptor([], [], silentLogger), createApiResourceInterceptor()],
      },
    },
  );
  return { command: createClient(EvalCommandController, transport), query: createClient(EvalQueryController, transport) };
}

/**
 * The real store with one read made to throw `fault`: the agent's row
 * (getResource of an agent), or the eval list index (queryResources).
 */
function storeFailing(read: "agent" | "evals", fault: () => Error): Store {
  return new Proxy(server.store, {
    get(target, prop, receiver) {
      if (read === "agent" && prop === "getResource") {
        return (kind: ApiResourceKind, ...rest: unknown[]) =>
          kind === ApiResourceKind.agent
            ? Promise.reject(fault())
            : (Reflect.get(target, prop, receiver) as (...args: unknown[]) => unknown).call(target, kind, ...rest);
      }
      if (read === "evals" && prop === "queryResources") {
        return () => Promise.reject(fault());
      }
      const value: unknown = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

const agentRef = (): { kind: ApiResourceKind; id: string } => ({ kind: ApiResourceKind.agent, id: agentId });
const ref = (): { agent: { kind: ApiResourceKind; id: string } } => ({ agent: agentRef() });

describe("the eval controller under faults", () => {
  it("answers FailedPrecondition for the upload mint and the download URL when there is no transfer lane", async () => {
    const { command, query } = served({});
    const mint = await errorOf(() => command.createArtifactUploadUrl({ agent: agentRef(), sizeBytes: 10n }));
    expect(mint.code).toBe(Code.FailedPrecondition);
    expect(mint.rawMessage).toBe(EVAL_TRANSFER_LANE_NOT_CONFIGURED);
    const url = await errorOf(() => query.getDownloadUrl(ref()));
    expect(url.code).toBe(Code.FailedPrecondition);
  });

  it("answers a missing archive as NotFound and any other archive fault as Internal, on both downloads", async () => {
    const missing = served({ archives: archivesFailing(() => new ArtifactNotFoundError("evals/x.zip")), staging: failingLane });
    expect((await errorOf(() => missing.query.download(ref()))).code).toBe(Code.NotFound);
    expect((await errorOf(() => missing.query.getDownloadUrl(ref()))).code).toBe(Code.NotFound);
    const broken = served({ archives: archivesFailing(() => new Error("EIO")), staging: failingLane });
    expect((await errorOf(() => broken.query.download(ref()))).code).toBe(Code.Internal);
    expect((await errorOf(() => broken.query.getDownloadUrl(ref()))).code).toBe(Code.Internal);
  });

  it("answers a lane that cannot mint an upload or a download URL as Internal", async () => {
    const { command, query } = served({ staging: failingLane });
    expect((await errorOf(() => command.createArtifactUploadUrl({ agent: agentRef(), sizeBytes: 10n }))).code).toBe(
      Code.Internal,
    );
    expect((await errorOf(() => query.getDownloadUrl(ref()))).code).toBe(Code.Internal);
  });

  it("answers an agent gone as NotFound, and a fault reading the agent or its evals as Internal", async () => {
    const gone = served({});
    const missing = { agent: { kind: ApiResourceKind.agent, id: "agt_01gonegonegonegonegonegon" } };
    expect((await errorOf(() => gone.query.getByAgent(missing))).code).toBe(Code.NotFound);
    expect((await errorOf(() => gone.command.push({ ...missing, artifact: CASES }))).code).toBe(Code.NotFound);

    const agentDown = served({ store: storeFailing("agent", () => new Error("db down")) });
    expect((await errorOf(() => agentDown.query.getByAgent(ref()))).code).toBe(Code.Internal);
    expect((await errorOf(() => agentDown.command.removeCase({ ...ref(), caseName: "c" }))).code).toBe(Code.Internal);

    const evalsDown = served({ store: storeFailing("evals", () => new Error("db down")) });
    expect((await errorOf(() => evalsDown.query.getByAgent(ref()))).code).toBe(Code.Internal);
    expect((await errorOf(() => evalsDown.query.listVersions(ref()))).code).toBe(Code.Internal);
    expect((await errorOf(() => evalsDown.command.push({ ...ref(), artifact: CASES, force: true }))).code).toBe(Code.Internal);
    expect((await errorOf(() => evalsDown.command.removeCase({ ...ref(), caseName: "c" }))).code).toBe(Code.Internal);
  });
});

describe("ArchiveCurrentEval's degradations", () => {
  const DIGEST = "e".repeat(64);

  function headCtx(tag: string): { ctx: RequestContext<typeof PushEvalRequestSchema>; head: Eval } {
    const head = create(EvalSchema, {
      metadata: { id: "evs_01degrade", org: "org_acme", slug: "degrade", version: { id: DIGEST } },
      spec: { tag },
      status: { digest: DIGEST },
    });
    const ctx = new RequestContext(
      PushEvalRequestSchema,
      create(PushEvalRequestSchema, {}),
      testCallerIdentity(),
      ApiResourceKind.eval,
    );
    ctx.set(PUSHED_RESOURCE_KEY, head);
    ctx.set(EXISTING_PUSHED_RESOURCE_KEY, undefined);
    return { ctx, head };
  }

  /** A store of the version operations alone, each answering as given; a narrow write modifies `row`. */
  function versions(answers: {
    archived: boolean;
    saveAudit?: () => Promise<void>;
    setAuditTag?: () => Promise<void>;
    recordTag?: string;
    row?: Eval;
  }): Store {
    const row = answers.row ?? create(EvalSchema);
    return {
      getAuditByHash: () => (answers.archived ? Promise.resolve(create(EvalSchema)) : Promise.reject(new AuditNotFoundError("none"))),
      saveAudit: answers.saveAudit ?? (() => Promise.resolve()),
      setAuditTag: answers.setAuditTag ?? (() => Promise.resolve()),
      getAuditRecordByHash: () => Promise.resolve({ tag: answers.recordTag ?? "" } as AuditRecord),
      updateResource: (_k: unknown, _id: unknown, _s: unknown, modify: (stored: Eval) => void) => {
        modify(row);
        return Promise.resolve(clone(EvalSchema, row));
      },
    } as unknown as Store;
  }

  it("clears the head's digest when its version cannot be archived", async () => {
    const { ctx, head } = headCtx("stable");
    await newArchiveCurrentEvalStep(versions({ archived: false, saveAudit: () => Promise.reject(new Error("full")) }), silentLogger).execute(ctx);
    expect(head.status?.digest).toBe("");
    expect(head.metadata?.version?.id).toBe("");
  });

  it("clears the head's tag when the store cannot assign it", async () => {
    const { ctx, head } = headCtx("stable");
    await newArchiveCurrentEvalStep(versions({ archived: false, setAuditTag: () => Promise.reject(new Error("locked")) }), silentLogger).execute(ctx);
    expect(head.spec?.tag).toBe("");
    expect(head.status?.digest).toBe(DIGEST);
  });

  it("shows the tag an archived version holds when the push named none", async () => {
    const { ctx, head } = headCtx("");
    const row = clone(EvalSchema, head);
    await newArchiveCurrentEvalStep(versions({ archived: true, recordTag: "stable", row }), silentLogger).execute(ctx);
    expect([row.spec?.tag, head.spec?.tag]).toEqual(["stable", "stable"]);
  });
});
