/**
 * Composed-server round trips for the Eval kind: a real server over a temp
 * SQLite store, raw Connect clients, folders zipped by the server's own
 * deterministic writer. Every agent keeps one set of evals, and every act
 * names the agent.
 *
 * Pins the push contract: a first push onto an agent makes its evals under
 * the name derived from the agent's id, as "Evals", the agent's own, with
 * their cases, findings and mocked servers in the status; a re-push of the
 * same bytes returns them unchanged; a re-push naming a tag moves the tag
 * and adds no version; a changed folder is a second version on the same
 * row, with its message, reachable by tag and by digest; a stored display
 * name and the agent are kept; each agent's evals are its own; the agent
 * is named by id or by organization and slug, and one that is not there
 * is NotFound. A push names the version it was prepared against: another
 * than the current one, or none onto evals that exist, or one onto an
 * agent with none, is refused naming both, writing nothing, and `force`
 * pushes whatever is current. A folder where no case loads, an archive
 * that is not a zip, an entry that fails to inflate and a `latest` tag are
 * refused writing nothing; a push returning to an archived version naming
 * no tag shows the tag that version holds; a staged push whose write loses
 * once runs again on the bytes it consumed.
 *
 * Downloads by agent return the bytes that were pushed, at the head and at
 * an older digest or tag, inline and over the transfer lane, as does a
 * push staged through an upload URL; the skill lane, which serves its
 * archives by storage key, answers an eval's key as not found. An agent
 * with no evals answers every read NotFound naming the push that makes
 * them. removeCase writes a version without the case, refuses one the
 * evals do not hold, and may remove the last case, the history kept, even
 * from a folder holding nothing else (an empty archive no client may push);
 * addCase writes a case from fields onto the current version, its version
 * message and tag, no case source kept, makes the agent's evals on their
 * first case, keeps every case of first cases racing for one agent, and
 * refuses a name the evals hold, a reserved name and a blank prompt or PASS
 * line, writing nothing; and deleting the agent deletes its evals and their
 * history.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { Code, ConnectError, createClient } from "@connectrpc/connect";
import type { Client, Transport } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildZip } from "@stigmer/zip-structure/testing";

import { AgentCommandController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/command_pb";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { EvalCommandController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/command_pb";
import { EvalQueryController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/query_pb";
import { SkillQueryController } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/query_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";

import { writeArchive } from "../../../archive/write.js";
import { loadConfig } from "../../../boot/config.js";
import { composeServer } from "../../../boot/compose.js";
import type { ComposedServer } from "../../../boot/compose.js";
import { createLogger } from "../../../boot/logger.js";
import { defaultVisibilityFor } from "../../../pipeline/apiresource-meta.js";
import { errorReasonOf } from "../../../pipeline/errors.js";
import { writeLandsMidUpdate } from "../../../pipeline/__tests__/race-support.js";
import { organizationId, seedOrganizations } from "../../organization/__tests__/support.js";
import { evalSlugOfAgent } from "../agent-evals.js";
import {
  AGENT_HAS_NO_EVALS,
  EVAL_DISPLAY_NAME,
  EVALS_CHANGED,
  agentHasNoEvalsMessage,
  evalCaseBlankFieldMessage,
  evalCaseExistsMessage,
  evalCaseMissingMessage,
  evalCaseRemovedMessage,
  evalCaseReservedNameMessage,
  evalCaseWrittenMessage,
  evalReplacesStaleMessage,
} from "../constants.js";

const silentLogger = createLogger({ level: "error", pretty: false, write: () => {} });
const ORG = "acme";
let ORG_ID: string;

let server: ComposedServer;
let agents: Client<typeof AgentCommandController>;
let evals: Client<typeof EvalCommandController>;
let evalQuery: Client<typeof EvalQueryController>;
let skillQuery: Client<typeof SkillQueryController>;
let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "eval-domain-test-"));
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
  const transport: Transport = createGrpcTransport({ baseUrl: `http://127.0.0.1:${port}` });
  ORG_ID = organizationId(await seedOrganizations(transport, [ORG]), ORG);
  agents = createClient(AgentCommandController, transport);
  evals = createClient(EvalCommandController, transport);
  evalQuery = createClient(EvalQueryController, transport);
  skillQuery = createClient(SkillQueryController, transport);
});

afterAll(async () => {
  await server.shutdown();
  rmSync(dir, { recursive: true, force: true });
});

const encoder = new TextEncoder();
const JUDGE = "---\ntype: llm\n---\n\nPASS if the reply follows the refund policy.\n";

/** An evals/ folder as the archive the CLI would push. */
function folder(files: Readonly<Record<string, string>>): Uint8Array {
  return writeArchive(Object.entries(files).map(([filePath, content]) => ({ path: filePath, bytes: encoder.encode(content) })));
}

/** Two cases, a suite-level mock and a case that does not load. */
function supportCases(extraPrompt = ""): Uint8Array {
  return folder({
    "refund-within-policy/prompt.md": `---\ntags: [refunds]\n---\nCan I return shoes I bought last week?${extraPrompt}`,
    "refund-within-policy/graders/judge.md": JUDGE,
    "escalates-angry-customer/prompt.md": "This is the third time I've asked!",
    "escalates-angry-customer/graders/judge.md": JUDGE,
    "broken/prompt.md": "No grader here.",
    "mocks/billing/refund.md": "Refunded.",
  });
}

function digestOf(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

let counter = 0;
function uniqueSlug(prefix: string): string {
  counter += 1;
  return `${prefix}-${counter}`;
}

/** An agent of the organization, as the reference every eval act names it by. */
interface TestAgent {
  readonly id: string;
  readonly slug: string;
  readonly ref: { kind: ApiResourceKind; id: string };
}

async function newAgent(prefix: string): Promise<TestAgent> {
  const slug = uniqueSlug(prefix);
  const created = await agents.create({
    apiVersion: "agentic.stigmer.ai/v1",
    kind: "Agent",
    metadata: { name: slug, org: ORG, slug },
    spec: { instructions: "an agent whose evals the test pushes" },
  });
  const id = created.metadata!.id;
  return { id, slug, ref: { kind: ApiResourceKind.agent, id } };
}

async function expectCode(promise: Promise<unknown>, code: Code, contains?: string): Promise<ConnectError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ConnectError);
    const connectError = error as ConnectError;
    expect(connectError.code, connectError.rawMessage).toBe(code);
    if (contains !== undefined) {
      expect(connectError.rawMessage).toContain(contains);
    }
    return connectError;
  }
  throw new Error("expected the call to fail");
}

async function versionCount(id: string): Promise<number> {
  return server.store.countAuditEntries(ApiResourceKind.eval, id);
}

describe("Eval push", () => {
  it("makes the agent's evals under the name derived from it, its cases, findings and mocked servers in their status", async () => {
    const agent = await newAgent("support");
    const artifact = supportCases();
    const pushed = await evals.push({ agent: agent.ref, artifact, message: "9c2e4b7" });

    expect(pushed.kind).toBe("Eval");
    expect(pushed.metadata?.id).toMatch(/^evs_/);
    expect(pushed.metadata?.org).toBe(ORG_ID);
    expect(pushed.metadata?.slug).toBe(evalSlugOfAgent(agent.id));
    expect(pushed.metadata?.name).toBe(EVAL_DISPLAY_NAME);
    expect(pushed.metadata?.visibility).toBe(defaultVisibilityFor(ApiResourceKind.eval));
    expect(pushed.metadata?.version?.id).toBe(digestOf(artifact));
    expect(pushed.metadata?.version?.message).toBe("9c2e4b7");
    expect(pushed.spec?.tag).toBe("");
    expect(pushed.spec?.agentId).toBe(agent.id);
    const status = pushed.status!;
    expect(status.digest).toBe(digestOf(artifact));
    expect(status.caseCount).toBe(2);
    expect(status.caseTags).toEqual(["refunds"]);
    expect(status.cases.map((c) => [c.caseName, c.path])).toEqual([
      ["escalates-angry-customer", "escalates-angry-customer"],
      ["refund-within-policy", "refund-within-policy"],
    ]);
    expect(status.findings.map((f) => [f.kind, f.path])).toEqual([["eval-case-invalid", "broken"]]);
    expect(status.mockServers).toEqual(["billing"]);

    const got = await evalQuery.get({ value: pushed.metadata!.id });
    expect(got.status?.digest).toBe(status.digest);
    expect(await versionCount(pushed.metadata!.id)).toBe(1);
  });

  it("refreshes a legacy file check on re-push without creating another version", async () => {
    const agent = await newAgent("legacy");
    const artifact = folder({
      "report/prompt.md": "Write a report.",
      "report/graders/output.md": "---\ntype: file_exists\npath: report.md\n---\n",
    });
    const first = await evals.push({ agent: agent.ref, artifact, tag: "stable" });
    const id = first.metadata!.id;
    await server.store.updateResource(ApiResourceKind.eval, id, EvalSchema, (stored) => {
      stored.status!.cases[0]!.checksFiles = false;
    });
    const again = await evals.push({ agent: agent.ref, artifact, replaces: first.status!.digest });
    expect(again.status?.cases[0]?.checksFiles).toBe(true);
    expect((await evalQuery.get({ value: id })).status?.cases[0]?.checksFiles).toBe(true);
    expect(again.metadata?.version).toEqual(first.metadata?.version);
    expect(again.spec?.tag).toBe("stable");
    expect(await versionCount(id)).toBe(1);
  });

  it("records a case's scaffold, and refreshes one stored without it on re-push", async () => {
    const agent = await newAgent("legacy-scaffold");
    const artifact = folder({
      "seeded/case.yaml":
        'schema_version: "1.1"\nname: seeded\ncontext:\n  scaffold_script: setup.sh\nexecution:\n  prompt: Hi.\n',
      "seeded/setup.sh": "echo ready",
      "seeded/graders/judge.md": "---\ntype: llm\n---\nPASS if it greets.\n",
    });
    const first = await evals.push({ agent: agent.ref, artifact });
    expect(first.status?.cases.map((c) => [c.caseName, c.checksFiles, c.runsScaffold])).toEqual([["seeded", false, true]]);
    const id = first.metadata!.id;
    await server.store.updateResource(ApiResourceKind.eval, id, EvalSchema, (stored) => {
      stored.status!.cases[0]!.runsScaffold = false;
    });
    const again = await evals.push({ agent: agent.ref, artifact, replaces: first.status!.digest });
    expect(again.status?.cases[0]?.runsScaffold).toBe(true);
    expect(await versionCount(id)).toBe(1);
  });

  it("returns the stored evals unchanged for a re-push of the same bytes", async () => {
    const agent = await newAgent("same");
    const first = await evals.push({ agent: agent.ref, artifact: supportCases() });
    const again = await evals.push({
      agent: agent.ref,
      artifact: supportCases(),
      message: "ignored",
      replaces: first.status!.digest,
    });
    expect(again).toEqual(first);
    expect(await versionCount(first.metadata!.id)).toBe(1);
  });

  it("moves a tag onto the held folder without a version, and a changed folder is a second version of the same evals", async () => {
    const agent = await newAgent("tagged");
    const v1 = supportCases();
    const first = await evals.push({ agent: agent.ref, artifact: v1, message: "first" });
    const id = first.metadata!.id;

    const retagged = await evals.push({ agent: agent.ref, artifact: v1, tag: "stable", replaces: digestOf(v1) });
    expect(retagged.spec?.tag).toBe("stable");
    expect(retagged.status?.digest).toBe(digestOf(v1));
    // The version is the one the head already had, message and chain kept.
    expect(retagged.metadata?.version).toEqual(first.metadata?.version);
    expect(await versionCount(id)).toBe(1);

    const v2 = supportCases(" I paid by card.");
    const second = await evals.push({ agent: agent.ref, artifact: v2, message: "second", replaces: digestOf(v1) });
    expect(second.metadata?.id).toBe(id);
    expect(second.metadata?.slug).toBe(first.metadata?.slug);
    expect(second.status?.digest).toBe(digestOf(v2));
    expect(second.metadata?.version?.previousVersionId).toBe(digestOf(v1));
    expect(second.spec?.tag).toBe("");

    const history = await evalQuery.listVersions({ agent: agent.ref });
    expect(history.entries.map((e) => [e.digest, e.tag, e.isCurrent, e.message])).toEqual([
      [digestOf(v2), "", true, "second"],
      [digestOf(v1), "stable", false, "first"],
    ]);

    const byTag = await evalQuery.getByAgent({ agent: agent.ref, version: "stable" });
    expect(byTag.status?.digest).toBe(digestOf(v1));
    expect(byTag.spec?.tag).toBe("stable");
    const byDigest = await evalQuery.getByAgent({ agent: agent.ref, version: digestOf(v2) });
    expect(byDigest.status?.digest).toBe(digestOf(v2));
    const head = await evalQuery.getByAgent({ agent: agent.ref });
    expect(head.status?.digest).toBe(digestOf(v2));
    expect(head.metadata?.id).toBe(id);
  });

  it("names the agent by organization and slug as by id, keeps each agent's evals its own, and refuses an agent that is not there", async () => {
    const one = await newAgent("one");
    const two = await newAgent("two");
    const byName = await evals.push({ agent: { kind: ApiResourceKind.agent, org: ORG, slug: one.slug }, artifact: supportCases(" One.") });
    expect(byName.spec?.agentId).toBe(one.id);
    const other = await evals.push({ agent: two.ref, artifact: supportCases(" Two.") });
    expect(other.metadata?.id).not.toBe(byName.metadata?.id);
    expect(other.spec?.agentId).toBe(two.id);
    expect((await evalQuery.getByAgent({ agent: one.ref })).metadata?.id).toBe(byName.metadata?.id);

    await expectCode(
      evals.push({ agent: { kind: ApiResourceKind.agent, org: ORG, slug: "no-such-agent" }, artifact: supportCases() }),
      Code.NotFound,
    );
    await expectCode(evals.push({ artifact: supportCases() }), Code.InvalidArgument);
  });

  it("keeps a stored display name and the agent through a retag and a new version", async () => {
    const agent = await newAgent("kept");
    const first = await evals.push({ agent: agent.ref, artifact: supportCases() });
    const id = first.metadata!.id;
    await server.store.updateResource(ApiResourceKind.eval, id, EvalSchema, (stored) => {
      stored.metadata!.name = "Support agent tests";
    });

    const retagged = await evals.push({ agent: agent.ref, artifact: supportCases(), tag: "stable", replaces: first.status!.digest });
    expect(retagged.metadata?.name).toBe("Support agent tests");
    expect(retagged.spec?.agentId).toBe(agent.id);
    const next = await evals.push({ agent: agent.ref, artifact: supportCases(" Again."), replaces: first.status!.digest });
    expect(next.metadata?.name).toBe("Support agent tests");
    expect(next.spec?.agentId).toBe(agent.id);
    expect((await evalQuery.get({ value: id })).spec?.agentId).toBe(agent.id);
  });

  it("refuses a push prepared against another version than the current one, writing nothing, unless forced", async () => {
    const agent = await newAgent("stale");
    const v1 = supportCases(" One.");
    const v2 = supportCases(" Two.");

    // Prepared against evals the agent does not have.
    await expectCode(
      evals.push({ agent: agent.ref, artifact: v1, replaces: "f".repeat(64) }),
      Code.FailedPrecondition,
      evalReplacesStaleMessage("f".repeat(64), ""),
    );
    await expectCode(evalQuery.getByAgent({ agent: agent.ref }), Code.NotFound);

    const first = await evals.push({ agent: agent.ref, artifact: v1 });
    const id = first.metadata!.id;
    // Prepared against no evals, onto evals that exist.
    await expectCode(
      evals.push({ agent: agent.ref, artifact: v2 }),
      Code.FailedPrecondition,
      evalReplacesStaleMessage("", digestOf(v1)),
    );
    // Prepared against a version someone has since replaced; the reason
    // tells this refusal from the push's others, and names the current one.
    await evals.push({ agent: agent.ref, artifact: v2, replaces: digestOf(v1) });
    const stale = await expectCode(
      evals.push({ agent: agent.ref, artifact: supportCases(" Three."), replaces: digestOf(v1) }),
      Code.FailedPrecondition,
      evalReplacesStaleMessage(digestOf(v1), digestOf(v2)),
    );
    expect(errorReasonOf(stale)).toBe(EVALS_CHANGED);
    expect(stale.findDetails(ErrorInfoSchema)[0]?.metadata).toEqual({ current: digestOf(v2) });
    expect(await versionCount(id)).toBe(2);
    expect((await evalQuery.getByAgent({ agent: agent.ref })).status?.digest).toBe(digestOf(v2));

    const forced = await evals.push({ agent: agent.ref, artifact: supportCases(" Three."), replaces: digestOf(v1), force: true });
    expect(forced.metadata?.id).toBe(id);
    expect(forced.status?.digest).toBe(digestOf(supportCases(" Three.")));
    expect(await versionCount(id)).toBe(3);
  });

  it("refuses a folder where no case loads, naming why, and writes nothing", async () => {
    const agent = await newAgent("caseless");
    await expectCode(
      evals.push({ agent: agent.ref, artifact: folder({ "c/prompt.md": "No grader." }) }),
      Code.InvalidArgument,
      "eval cannot be pushed: no case in the folder loads, 1 problem found:\n  - c: ",
    );
    await expectCode(
      evals.push({ agent: agent.ref, artifact: folder({ "README.md": "notes" }) }),
      Code.InvalidArgument,
      "eval cannot be pushed: the folder holds no case",
    );
    await expectCode(
      evals.push({ agent: agent.ref, artifact: encoder.encode("not a zip") }),
      Code.InvalidArgument,
      "failed to read eval archive:",
    );
    await expectCode(evalQuery.getByAgent({ agent: agent.ref }), Code.NotFound);
  });

  it("refuses a folder whose entry fails to inflate, naming the entry", async () => {
    const agent = await newAgent("corrupt");
    const sentinel = "PROMPT-SENTINEL-0123456789";
    const zip = buildZip([
      { name: "c/prompt.md", content: sentinel },
      { name: "c/graders/judge.md", content: JUDGE },
    ]);
    // The payload is stored, so its bytes sit in the archive as written:
    // change one and its checksum no longer matches.
    const at = Buffer.from(zip).indexOf(sentinel);
    expect(at).toBeGreaterThan(0);
    const corrupt = new Uint8Array(zip);
    corrupt[at] = "Q".charCodeAt(0);
    await expectCode(
      evals.push({ agent: agent.ref, artifact: corrupt }),
      Code.InvalidArgument,
      "failed to read eval archive: failed to read 'c/prompt.md' from the eval archive: zip: checksum error",
    );
  });

  it("shows the tag a version holds when a push returns to it naming none", async () => {
    const agent = await newAgent("returned");
    const v1 = supportCases(" One.");
    const v2 = supportCases(" Two.");
    await evals.push({ agent: agent.ref, artifact: v1, tag: "stable" });
    await evals.push({ agent: agent.ref, artifact: v2, replaces: digestOf(v1) });
    const back = await evals.push({ agent: agent.ref, artifact: v1, replaces: digestOf(v2) });
    expect(back.status?.digest).toBe(digestOf(v1));
    expect(back.spec?.tag).toBe("stable");
    const head = await evalQuery.getByAgent({ agent: agent.ref });
    expect(head.spec?.tag).toBe("stable");
  });

  it("runs a staged push again from a fresh read when a write lands mid-push, its consumed upload kept", async () => {
    const agent = await newAgent("raced");
    const first = await evals.push({ agent: agent.ref, artifact: supportCases(" First.") });
    const id = first.metadata!.id;
    const next = supportCases(" Next.");
    const minted = await evals.createArtifactUploadUrl({ agent: agent.ref, sizeBytes: BigInt(next.length) });
    const put = await fetch(minted.url, { method: "PUT", body: Buffer.from(next), headers: { "content-type": "application/zip" } });
    expect(put.status).toBe(204);

    const { result, writes } = await writeLandsMidUpdate(
      server.store,
      ApiResourceKind.eval,
      id,
      () =>
        server.store.updateResource(ApiResourceKind.eval, id, EvalSchema, (stored) => {
          stored.metadata!.name = "Landed meanwhile";
        }),
      () => evals.push({ agent: agent.ref, artifactUploadRef: minted.artifactUploadRef, replaces: first.status!.digest }),
    );
    expect(writes).toBeGreaterThanOrEqual(2);
    expect(result.status?.digest).toBe(digestOf(next));
    // What the landed write set is kept: the push re-read the row.
    expect(result.metadata?.name).toBe("Landed meanwhile");
    expect(await versionCount(id)).toBe(2);
  });

  it("refuses latest as a tag", async () => {
    const agent = await newAgent("latest");
    await expectCode(evals.push({ agent: agent.ref, artifact: supportCases(), tag: "latest" }), Code.InvalidArgument);
  });
});

describe("Eval downloads", () => {
  it("return the bytes that were pushed, at the head and at an older digest, inline and over the transfer lane", async () => {
    const agent = await newAgent("downloaded");
    const v1 = supportCases();
    const v2 = supportCases(" Twice.");
    await evals.push({ agent: agent.ref, artifact: v1, tag: "stable" });
    await evals.push({ agent: agent.ref, artifact: v2, replaces: digestOf(v1) });

    const head = await evalQuery.download({ agent: agent.ref });
    expect(head.digest).toBe(digestOf(v2));
    expect(new Uint8Array(head.artifact)).toEqual(v2);

    const old = await evalQuery.download({ agent: agent.ref, version: digestOf(v1) });
    expect(new Uint8Array(old.artifact)).toEqual(v1);
    const stable = await evalQuery.download({ agent: agent.ref, version: "stable" });
    expect(stable.digest).toBe(digestOf(v1));

    const minted = await evalQuery.getDownloadUrl({ agent: agent.ref, version: "stable" });
    expect(minted.digest).toBe(digestOf(v1));
    expect(minted.sizeBytes).toBe(BigInt(v1.length));
    const response = await fetch(minted.url);
    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(v1);

    await expectCode(evalQuery.download({ agent: agent.ref, version: "0".repeat(64) }), Code.NotFound);
  });

  it("are served by no lane that takes a storage key: the skill lane answers an eval's key as not found", async () => {
    const agent = await newAgent("keyed");
    const artifact = supportCases(" Keyed.");
    await evals.push({ agent: agent.ref, artifact });
    const key = `evals/${digestOf(artifact)}.zip`;
    await expectCode(skillQuery.getArtifact({ artifactStorageKey: key }), Code.NotFound, `skill artifact not found: ${key}`);
    await expectCode(skillQuery.getArtifactDownloadUrl({ artifactStorageKey: key }), Code.NotFound, `skill artifact not found: ${key}`);
    await expectCode(skillQuery.getArtifact({ artifactStorageKey: `skills/../${key}` }), Code.NotFound);
  });

  it("stores a push staged through an upload URL as an inline one", async () => {
    const agent = await newAgent("staged");
    const artifact = supportCases();
    const minted = await evals.createArtifactUploadUrl({ agent: agent.ref, sizeBytes: BigInt(artifact.length) });
    expect(minted.artifactUploadRef).toMatch(/^sau_/);
    const put = await fetch(minted.url, {
      method: "PUT",
      body: Buffer.from(artifact),
      headers: { "content-type": "application/zip" },
    });
    expect(put.status).toBe(204);
    const pushed = await evals.push({ agent: agent.ref, artifactUploadRef: minted.artifactUploadRef });
    expect(pushed.status?.digest).toBe(digestOf(artifact));
    const back = await evalQuery.download({ agent: agent.ref });
    expect(new Uint8Array(back.artifact)).toEqual(artifact);

    await expectCode(
      evals.createArtifactUploadUrl({ agent: agent.ref, sizeBytes: BigInt(100 * 1024 * 1024 + 1) }),
      Code.InvalidArgument,
      "exceeds the 104857600-byte (100MB) archive limit",
    );
  });

  it("answer an agent with no evals as NotFound naming the push that makes them, on every read, told from an agent not there by its reason", async () => {
    const agent = await newAgent("empty");
    const message = agentHasNoEvalsMessage(agent.slug);
    for (const call of [
      () => evalQuery.getByAgent({ agent: agent.ref }),
      () => evalQuery.download({ agent: agent.ref }),
      () => evalQuery.getDownloadUrl({ agent: agent.ref }),
      () => evalQuery.listVersions({ agent: agent.ref }),
      () => evals.removeCase({ agent: agent.ref, caseName: "any" }),
    ]) {
      const refused = await expectCode(call(), Code.NotFound, message);
      expect(errorReasonOf(refused)).toBe(AGENT_HAS_NO_EVALS);
      expect(refused.findDetails(ErrorInfoSchema)[0]?.metadata).toEqual({ agent: agent.id });
    }
    const missing = await expectCode(evalQuery.getByAgent({ agent: { kind: ApiResourceKind.agent, id: "agt_00000000000000000000000000" } }), Code.NotFound);
    expect(errorReasonOf(missing)).toBeUndefined();
  });
});

describe("Eval case removal", () => {
  it("writes a version without the case, refuses one the evals do not hold, and may remove the last, the history kept", async () => {
    const agent = await newAgent("removed");
    const artifact = supportCases();
    const first = await evals.push({ agent: agent.ref, artifact });
    const id = first.metadata!.id;

    const fewer = await evals.removeCase({ agent: agent.ref, caseName: "refund-within-policy" });
    expect(fewer.metadata?.id).toBe(id);
    expect(fewer.status?.caseCount).toBe(1);
    expect(fewer.status?.cases.map((c) => c.caseName)).toEqual(["escalates-angry-customer"]);
    expect(fewer.metadata?.version?.message).toBe(evalCaseRemovedMessage("refund-within-policy"));
    expect(fewer.metadata?.version?.previousVersionId).toBe(digestOf(artifact));

    await expectCode(
      evals.removeCase({ agent: agent.ref, caseName: "refund-within-policy" }),
      Code.NotFound,
      evalCaseMissingMessage("refund-within-policy"),
    );

    const none = await evals.removeCase({ agent: agent.ref, caseName: "escalates-angry-customer", message: "start over" });
    expect(none.status?.caseCount).toBe(0);
    expect(none.metadata?.version?.message).toBe("start over");
    expect(await versionCount(id)).toBe(3);
    // The old version is still there to download.
    const old = await evalQuery.download({ agent: agent.ref, version: digestOf(artifact) });
    expect(new Uint8Array(old.artifact)).toEqual(artifact);
    // A push of a folder with no case that loads is still refused.
    await expectCode(
      evals.push({ agent: agent.ref, artifact: folder({ "README.md": "notes" }), replaces: none.status!.digest }),
      Code.InvalidArgument,
    );
    const again = await evals.push({ agent: agent.ref, artifact: supportCases(" Again."), replaces: none.status!.digest });
    expect(again.metadata?.id).toBe(id);
    expect(again.status?.caseCount).toBe(2);
  });

  it("removes the last case of a folder that holds nothing else, leaving an empty version a push can follow", async () => {
    const agent = await newAgent("only-cases");
    const artifact = folder({ "only/prompt.md": "Can I return these?", "only/graders/judge.md": JUDGE });
    const first = await evals.push({ agent: agent.ref, artifact });
    const none = await evals.removeCase({ agent: agent.ref, caseName: "only" });
    expect(none.metadata?.id).toBe(first.metadata?.id);
    expect(none.status?.caseCount).toBe(0);
    const empty = await evalQuery.download({ agent: agent.ref });
    expect(empty.digest).toBe(none.status?.digest);
    // A client's empty folder is still refused by the archive gate.
    await expectCode(
      evals.push({ agent: agent.ref, artifact: folder({}), replaces: none.status!.digest }),
      Code.InvalidArgument,
    );
    const again = await evals.push({ agent: agent.ref, artifact, replaces: none.status!.digest });
    expect(again.status?.caseCount).toBe(1);
  });

  it("answers an agent with no evals as NotFound", async () => {
    const agent = await newAgent("no-cases");
    await expectCode(evals.removeCase({ agent: agent.ref, caseName: "anything" }), Code.NotFound, agentHasNoEvalsMessage(agent.slug));
  });
});

describe("Eval written cases", () => {
  const WRITTEN = {
    prompt: "Is account 4100 over budget this quarter?",
    passWhen: "names account 4100 as over budget",
    failWhen: "says it is within budget",
  };

  it("makes the agent's evals on their first case, holding it alone, with no case source", async () => {
    const agent = await newAgent("written-first");
    const made = await evals.addCase({ agent: agent.ref, ...WRITTEN });
    expect(made.metadata?.name).toBe(EVAL_DISPLAY_NAME);
    expect(made.metadata?.slug).toBe(evalSlugOfAgent(agent.id));
    expect(made.spec?.agentId).toBe(agent.id);
    expect(made.status?.cases.map((c) => c.caseName)).toEqual(["is-account-4100-over-budget-this-quarter"]);
    expect(made.status?.findings).toEqual([]);
    expect(made.status?.caseSources).toEqual([]);
    expect(made.metadata?.version?.message).toBe(evalCaseWrittenMessage("is-account-4100-over-budget-this-quarter"));
    const archive = await evalQuery.download({ agent: agent.ref });
    expect(archive.digest).toBe(made.status?.digest);
  });

  it("adds onto the current version, keeping every file, with its message and tag", async () => {
    const agent = await newAgent("written-onto");
    const first = await evals.push({ agent: agent.ref, artifact: supportCases() });
    const added = await evals.addCase({ agent: agent.ref, ...WRITTEN, caseName: "over-budget", message: "typed in", tag: "stable" });
    expect(added.metadata?.id).toBe(first.metadata?.id);
    expect(added.status?.cases.map((c) => c.caseName).sort()).toEqual(["escalates-angry-customer", "over-budget", "refund-within-policy"]);
    expect(added.status?.mockServers).toEqual(first.status?.mockServers);
    expect(added.metadata?.version?.message).toBe("typed in");
    expect(added.metadata?.version?.previousVersionId).toBe(first.status?.digest);
    expect(added.spec?.tag).toBe("stable");
    const byTag = await evalQuery.getByAgent({ agent: agent.ref, version: "stable" });
    expect(byTag.status?.digest).toBe(added.status?.digest);
  });

  it("refuses a name the evals hold, a reserved name and a blank prompt or PASS line, writing nothing", async () => {
    const agent = await newAgent("written-refused");
    const first = await evals.push({ agent: agent.ref, artifact: supportCases() });
    const id = first.metadata!.id;
    await expectCode(
      evals.addCase({ agent: agent.ref, ...WRITTEN, caseName: "refund-within-policy" }),
      Code.AlreadyExists,
      evalCaseExistsMessage("refund-within-policy"),
    );
    await expectCode(evals.addCase({ agent: agent.ref, ...WRITTEN, caseName: "mocks" }), Code.InvalidArgument, evalCaseReservedNameMessage("mocks"));
    await expectCode(evals.addCase({ agent: agent.ref, ...WRITTEN, prompt: "   " }), Code.InvalidArgument, evalCaseBlankFieldMessage("prompt"));
    await expectCode(evals.addCase({ agent: agent.ref, ...WRITTEN, passWhen: " " }), Code.InvalidArgument, evalCaseBlankFieldMessage("pass_when"));
    await expectCode(evals.addCase({ agent: agent.ref, ...WRITTEN, passWhen: "\u0085" }), Code.InvalidArgument, evalCaseBlankFieldMessage("pass_when"));
    await expectCode(evals.addCase({ agent: agent.ref, ...WRITTEN, prompt: "\u0085\u2028" }), Code.InvalidArgument, evalCaseBlankFieldMessage("prompt"));
    await expectCode(evals.addCase({ agent: agent.ref, ...WRITTEN, passWhen: "line one\nline two" }), Code.InvalidArgument);
    await expectCode(evals.addCase({ agent: agent.ref, ...WRITTEN, prompt: "x".repeat(32_769) }), Code.InvalidArgument);
    expect(await versionCount(id)).toBe(1);
  });

  it("refuses a name a case answers to by the reader: a nested case's folder, another case's frontmatter name", async () => {
    const agent = await newAgent("written-named");
    const first = await evals.push({
      agent: agent.ref,
      artifact: folder({
        "support/refund/prompt.md": "Can I return these shoes?",
        "support/refund/graders/judge.md": JUDGE,
        "r1/prompt.md": "---\nname: late-invoice\n---\nWhere is my invoice?",
        "r1/graders/judge.md": JUDGE,
      }),
    });
    expect(first.status?.cases.map((c) => c.caseName).sort()).toEqual(["late-invoice", "refund"]);
    for (const caseName of ["refund", "late-invoice"]) {
      await expectCode(evals.addCase({ agent: agent.ref, ...WRITTEN, caseName }), Code.AlreadyExists, evalCaseExistsMessage(caseName));
    }
    expect(await versionCount(first.metadata!.id)).toBe(1);
  });

  it("refuses an agent that is not there", async () => {
    await expectCode(evals.addCase({ agent: { kind: ApiResourceKind.agent, id: "agt_01jzzzzzzzzzzzzzzzzzzzzzzz" }, ...WRITTEN }), Code.NotFound);
  });

  it("keeps every case of three first cases racing for one agent, in one set of evals", async () => {
    const agent = await newAgent("written-race");
    const added = await Promise.all(
      ["first-try", "second-try", "third-try"].map((caseName) => evals.addCase({ agent: agent.ref, ...WRITTEN, caseName })),
    );
    expect(new Set(added.map((made) => made.metadata?.id)).size).toBe(1);
    const head = await evalQuery.getByAgent({ agent: agent.ref });
    expect(head.status?.cases.map((c) => c.caseName).sort()).toEqual(["first-try", "second-try", "third-try"]);
    expect(await versionCount(head.metadata!.id)).toBe(3);
  });
});

describe("Eval removal with the agent", () => {
  it("deletes the agent's evals and their history when the agent is deleted", async () => {
    const agent = await newAgent("deleted");
    const first = await evals.push({ agent: agent.ref, artifact: supportCases(" A.") });
    await evals.push({ agent: agent.ref, artifact: supportCases(" B."), replaces: first.status!.digest });
    const id = first.metadata!.id;
    expect(await versionCount(id)).toBe(2);

    await agents.delete({ value: agent.id });
    await expectCode(evalQuery.get({ value: id }), Code.NotFound);
    expect(await versionCount(id)).toBe(0);
    await expectCode(evalQuery.getByAgent({ agent: agent.ref }), Code.NotFound);
  });
});
