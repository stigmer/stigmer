/**
 * Pins how a try reads its case from its source's archive
 * (`case-archive.ts`): the archive at the eval's digest is fetched, verified
 * and indexed by cleaned path; a plugin is asked for at the eval's digest, so
 * a version the plugin has moved past still serves its own case; one that
 * cannot be read, is answered at another version, records no archive, cannot
 * be fetched, holds no bytes or serves bytes of another digest is refused
 * with a sentence naming why. An
 * Eval's archive is read through the run's own door, under the run's
 * scoped credential acquired once, never via a plugin (stigmer#2364): its
 * link, or its inline read when the link says the server has no transfer
 * lane (`FailedPrecondition`), from the same door under the same
 * credential; refused naming the Eval when the door or the read is (any
 * other refusal of the door, `Unimplemented` included, never falls back),
 * when it holds no bytes, or when the bytes are another version's. The index
 * answers the root (`""`) with every file, an Eval's suite being its root.
 */

import { createHash } from "node:crypto";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { PluginSchema, type Plugin } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import { EvalCaseContextSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/eval_case_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import type { ApiResourceReference } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { buildZip } from "@stigmer/zip-structure/testing";
import { describe, expect, it } from "vitest";
import type { StigmerClient } from "../../../client/stigmer-client.js";
import { mintedDownload } from "../../../__test-utils__/minted-download.js";
import { caseArchiveOf, CaseArchiveError, fetchCaseArchive, joinCasePath } from "../case-archive.js";

const ARCHIVE = buildZip([
  { name: "evals/fix/case.yaml", content: "name: fix\n" },
  { name: "evals/fix/resources/b.md", content: "B" },
  { name: "evals/fix/resources/a.md", content: "A" },
]);
const DIGEST = createHash("sha256").update(ARCHIVE).digest("hex");

const RUN_ID = "run_1";
const SCOPED = "scoped-run-token";

const context = (digest = DIGEST) => create(EvalCaseContextSchema, { pluginId: "plg_1", pluginDigest: digest });

const pluginRecord = (status: { digest?: string; artifactStorageKey?: string }): Plugin =>
  create(PluginSchema, { status: { digest: DIGEST, artifactStorageKey: "plugins/abc.zip", ...status } });

/** A client whose transfer lane serves `bytes`, or whose mint fails with `fetchError`. */
function clientServing(fields: {
  plugin?: (ref: ApiResourceReference) => Promise<Plugin>;
  bytes?: Uint8Array;
  fetchError?: Error;
}): StigmerClient {
  return {
    getPluginByReference: fields.plugin ?? (() => Promise.resolve(pluginRecord({}))),
    getPluginArtifactDownloadUrl: () =>
      fields.fetchError !== undefined ? Promise.reject(fields.fetchError) : Promise.resolve(mintedDownload(fields.bytes ?? ARCHIVE)),
  } as unknown as StigmerClient;
}

describe("fetchCaseArchive", () => {
  it("indexes the verified archive's files by path", async () => {
    const archive = await fetchCaseArchive(clientServing({}), context(), RUN_ID);
    expect(archive.text("evals/fix/case.yaml")).toBe("name: fix\n");
    expect(archive.under("evals/fix/resources").map(([path]) => path)).toEqual(["a.md", "b.md"]);
  });

  it("reads the eval's version of a plugin that has moved past it", async () => {
    const pushed = buildZip([{ name: "evals/fix/case.yaml", content: "name: newer\n" }]);
    const asked: ApiResourceReference[] = [];
    const client = {
      // The server's ladder: the version named, else the current one.
      getPluginByReference: (ref: ApiResourceReference) => {
        asked.push(ref);
        return Promise.resolve(
          ref.version === DIGEST
            ? pluginRecord({})
            : pluginRecord({ digest: createHash("sha256").update(pushed).digest("hex"), artifactStorageKey: "plugins/new.zip" }),
        );
      },
      getPluginArtifactDownloadUrl: (key: string) => Promise.resolve(mintedDownload(key === "plugins/abc.zip" ? ARCHIVE : pushed)),
    } as unknown as StigmerClient;
    const archive = await fetchCaseArchive(client, context(), RUN_ID);
    expect(archive.text("evals/fix/case.yaml")).toBe("name: fix\n");
    expect(asked.map(({ kind, id, version }) => [kind, id, version])).toEqual([[ApiResourceKind.plugin, "plg_1", DIGEST]]);
  });

  it.each([
    ["the plugin cannot be read", { plugin: () => Promise.reject(new Error("not found")) }, context(), "the plugin could not be read (not found)"],
    ["the read fails with a non-error", { plugin: () => Promise.reject("gone") }, context(), "the plugin could not be read (gone)"],
    ["the server answers another version", {}, context("b".repeat(64)), "the server answered another version of the plugin than the eval's"],
    ["the plugin records no archive", { plugin: () => Promise.resolve(pluginRecord({ artifactStorageKey: "" })) }, context(), "the plugin records no archive"],
    ["the fetch fails", { fetchError: new Error("connection reset") }, context(), "the archive could not be fetched (connection reset)"],
    ["the server holds no bytes", { bytes: new Uint8Array() }, context(), "the server holds no archive for the plugin"],
    ["the bytes are another version's", { bytes: buildZip([{ name: "x", content: "y" }]) }, context(), "the fetched archive does not match the eval's version"],
  ] as const)("refuses when %s", async (_why, fields, ctx, detail) => {
    const refused = fetchCaseArchive(clientServing(fields), ctx, RUN_ID);
    await expect(refused).rejects.toBeInstanceOf(CaseArchiveError);
    await expect(refused).rejects.toThrow(`the eval run's case could not be read: ${detail}`);
  });

  it("refuses a plugin whose status carries no digest", async () => {
    const client = clientServing({ plugin: () => Promise.resolve(create(PluginSchema, {})) });
    await expect(fetchCaseArchive(client, context(), RUN_ID)).rejects.toThrow("the server answered another version of the plugin than the eval's");
  });
});

const EVAL_ID = "evs_1";
const evalContext = (digest = DIGEST) => create(EvalCaseContextSchema, { evalId: EVAL_ID, evalDigest: digest, caseDir: "fix" });

/**
 * A client serving an Eval's reads through the run's door, recording each
 * ask of its link and of its inline read and each credential acquired;
 * `getPluginByReference` is never asked. The link answers as `door` says, by default
 * as a server with no transfer lane.
 */
function evalClient(fields: {
  door?: () => Promise<{ url: string; sizeBytes: bigint }>;
  inline?: () => Promise<{ artifact: Uint8Array }>;
  doorAsks?: Array<[string, string | undefined]>;
  inlineAsks?: Array<[string, string | undefined]>;
  acquired?: string[];
}): StigmerClient {
  return {
    getPluginByReference: () => Promise.reject(new Error("an Eval's case reads no plugin")),
    acquireScopedRunnerToken: ({ agentExecutionId }: { agentExecutionId: string }) => {
      fields.acquired?.push(agentExecutionId);
      return Promise.resolve(agentExecutionId === RUN_ID ? SCOPED : undefined);
    },
    getRunEvalCaseArchiveDownloadUrl: (runId: string, scopedToken?: string) => {
      fields.doorAsks?.push([runId, scopedToken]);
      return (fields.door ?? (() => Promise.reject(new ConnectError("no lane", Code.FailedPrecondition))))();
    },
    getRunEvalCaseArchive: (runId: string, scopedToken?: string) => {
      fields.inlineAsks?.push([runId, scopedToken]);
      return (fields.inline ?? (() => Promise.resolve({ artifact: ARCHIVE })))();
    },
  } as unknown as StigmerClient;
}

describe("fetchCaseArchive for an Eval's case", () => {
  it("reads the case through the run's door's link under its scoped credential", async () => {
    const doorAsks: Array<[string, string | undefined]> = [];
    const inlineAsks: Array<[string, string | undefined]> = [];
    const client = evalClient({
      door: () => Promise.resolve(mintedDownload(ARCHIVE)),
      doorAsks,
      inlineAsks,
    });
    const archive = await fetchCaseArchive(client, evalContext(), RUN_ID);
    expect(archive.text("evals/fix/case.yaml")).toBe("name: fix\n");
    expect(doorAsks).toEqual([[RUN_ID, SCOPED]]);
    expect(inlineAsks).toEqual([]);
  });

  it("reads it inline from the same door, under the same credential acquired once, when the link says the server has no transfer lane", async () => {
    const doorAsks: Array<[string, string | undefined]> = [];
    const inlineAsks: Array<[string, string | undefined]> = [];
    const acquired: string[] = [];
    const client = evalClient({
      door: () => Promise.reject(new ConnectError("no lane", Code.FailedPrecondition)),
      doorAsks,
      inlineAsks,
      acquired,
    });
    const archive = await fetchCaseArchive(client, evalContext(), RUN_ID);
    expect(archive.text("evals/fix/case.yaml")).toBe("name: fix\n");
    expect(doorAsks).toEqual([[RUN_ID, SCOPED]]);
    expect(inlineAsks).toEqual([[RUN_ID, SCOPED]]);
    expect(acquired).toEqual([RUN_ID]);
  });

  it("never falls back past the door's refusal", async () => {
    const inlineAsks: Array<[string, string | undefined]> = [];
    const client = evalClient({
      door: () => Promise.reject(new ConnectError("only the runner acting for this run may fetch its eval case", Code.PermissionDenied)),
      inlineAsks,
    });
    const refused = fetchCaseArchive(client, evalContext(), RUN_ID);
    await expect(refused).rejects.toBeInstanceOf(CaseArchiveError);
    await expect(refused).rejects.toThrow(`eval ${EVAL_ID} could not be read ([permission_denied] only the runner acting for this run`);
    expect(inlineAsks).toEqual([]);
  });

  it("never falls back past a door that answers Unimplemented", async () => {
    const inlineAsks: Array<[string, string | undefined]> = [];
    const client = evalClient({ door: () => Promise.reject(new ConnectError("no door", Code.Unimplemented)), inlineAsks });
    const refused = fetchCaseArchive(client, evalContext(), RUN_ID);
    await expect(refused).rejects.toThrow(`eval ${EVAL_ID} could not be read ([unimplemented] no door)`);
    expect(inlineAsks).toEqual([]);
  });

  it.each([
    [
      "the inline read is refused",
      { inline: () => Promise.reject(new ConnectError("only the runner acting for this run may fetch its eval case", Code.PermissionDenied)) },
      `eval ${EVAL_ID} could not be read ([permission_denied] only the runner acting for this run may fetch its eval case)`,
    ],
    ["the server holds no bytes", { inline: () => Promise.resolve({ artifact: new Uint8Array() }) }, `the server holds no archive for eval ${EVAL_ID}`],
    [
      "the bytes are another version's",
      { inline: () => Promise.resolve({ artifact: buildZip([{ name: "x", content: "y" }]) }) },
      "the fetched archive does not match the eval's version",
    ],
  ] as const)("refuses when %s, naming the Eval", async (_why, fields, detail) => {
    const refused = fetchCaseArchive(evalClient(fields), evalContext(), RUN_ID);
    await expect(refused).rejects.toBeInstanceOf(CaseArchiveError);
    await expect(refused).rejects.toThrow(`the eval run's case could not be read: ${detail}`);
  });
});

describe("caseArchiveOf", () => {
  it("answers undefined for a path the archive lacks", () => {
    const archive = caseArchiveOf([]);
    expect([archive.read("a"), archive.text("a"), archive.under("a")]).toEqual([undefined, undefined, []]);
  });

  it("answers the root with every file, an Eval's suite being its archive's root", () => {
    const archive = caseArchiveOf([
      { path: "fix/prompt.md", content: new Uint8Array([1]) },
      { path: "mocks/billing/refund.md", content: new Uint8Array([2]) },
    ]);
    expect(archive.under("").map(([path]) => path)).toEqual(["fix/prompt.md", "mocks/billing/refund.md"]);
  });
});

describe("joinCasePath", () => {
  it("joins under a directory, and names a root path as itself", () => {
    expect([joinCasePath("evals", "mocks/x.md"), joinCasePath("", "mocks/x.md")]).toEqual(["evals/mocks/x.md", "mocks/x.md"]);
  });
});
