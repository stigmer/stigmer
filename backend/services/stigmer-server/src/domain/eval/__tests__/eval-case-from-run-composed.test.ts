/**
 * Pins buildCaseFromRun and addCaseFromRun on a real boot under the
 * BUILT-IN posture, with two people of one organization: Carol, who
 * founded it, and Dave, a member. Their conversations are stored rows and
 * session events, as a turn leaves them, each naming the agent it ran
 * (the session's status.agent_id); the agents' evals are pushed as the CLI
 * pushes them.
 *
 *   - Carol builds a case from her ended turn: the archive holds the case
 *     under its suggested name, its history and its mocks with the tool as
 *     the turn offered it (`_tools.json`), and its digest is the archive's;
 *     added to evals whose suite lists that server's tools, the case's
 *     `_tools.json` keeps the suite's beside the turn's;
 *   - she adds it to the evals of the agent her conversation ran: the new
 *     version holds their cases and the new one, under the version message
 *     the request named or one naming the run, and the tag it named; the
 *     case's source (the run and its conversation) is kept in the status;
 *     adding a case of a name the evals hold is refused;
 *   - a turn that has not ended, a run that is not there, a case name an
 *     eval's root keeps for itself, and a skill not named as
 *     `<plugin>:<skill>` on one line are refused, building or adding;
 *   - a conversation that ran no agent keeps no case, and one in another
 *     organization than its agent's (a child organization's conversation
 *     with its parent's shared agent) keeps none either: either can be
 *     built and downloaded instead; an agent deleted since is not found;
 *   - Dave may not build from Carol's private conversation, nor add his own
 *     turn to the evals of an agent he may only view, nor of one he cannot
 *     see: whatever case name he names he gets the one refusal a push
 *     gets, before an archive is read, whether the agent has evals yet or
 *     not;
 *   - an agent with no evals gets them on its first case, under the name
 *     derived from the agent, holding the case alone, with the caller's
 *     PASS sentence and the file the conversation was sent; three first
 *     cases racing for one agent keep every case in one set of evals, a
 *     first case whose name claim lost to evals not yet stored retries onto
 *     them, and evals pushed for the agent while the add builds are added
 *     to, never replaced;
 *   - a file the conversation was sent that is gone, of another
 *     organization or not the caller's to view is left out with a note
 *     that names no file; a fault deciding whether the caller may read it
 *     is an Internal, never a file left out;
 *   - a push landing while a case is being added is kept: one landing as
 *     the add writes, one landing after the add read the evals and one
 *     after the push read them, each makes the add run again on it; an
 *     agent deleted under an add answers not found, and evals the add made
 *     for an agent deleted meanwhile are removed with it.
 *
 * And on a trusted-local boot, where no authorization answers first: a run
 * that is not there is not found, evals whose archive is gone answer their
 * archive not found, and a store fault reading the run, finding the
 * agent's evals, a fault reading the conversation's file or its bytes are
 * internal faults, never a refusal and never a file quietly left out.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createClient } from "@connectrpc/connect";
import type { Transport } from "@connectrpc/connect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { inMemoryPluginFiles, readEvalFolder } from "@stigmer/plugin-package";
import { AgentCommandController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/command_pb";
import { EvalCommandController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/command_pb";
import { EvalQueryController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/query_pb";
import { FileCommandController } from "@stigmer/apis/ai/stigmer/agentic/file/v1/command_pb";
import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import { IdentityAccountCommandController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/command_pb";
import { OrganizationCommandController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/command_pb";

import { openArchiveFiles } from "../../../archive/open-files.js";
import { writeArchive } from "../../../archive/write.js";
import { loadConfig } from "../../../boot/config.js";
import { composeServer } from "../../../boot/compose.js";
import type { ComposedServer } from "../../../boot/compose.js";
import { baseConfig, fakeJwt, fakeVerifier, silentLogger, transportFor } from "../../../extensions/__tests__/composed-support.js";
import type { ServerExtension } from "../../../extensions/registry.js";
import { writeLandsMidUpdate } from "../../../pipeline/__tests__/race-support.js";
import type { Store } from "../../../store/interface.js";
import { RunEventsBuilder, appendRunEvents } from "../../session/events/__tests__/run-events-fixture.js";
import { organizationId, seedOrganizations } from "../../organization/__tests__/support.js";
import { evalSlugOfAgent } from "../agent-evals.js";
import {
  EVAL_CASE_NO_AGENT,
  EVAL_CASE_OTHER_ORGANIZATION,
  EVAL_CASE_RUN_DENIED,
  EVAL_DISPLAY_NAME,
  EVAL_PUSH_DENIED,
  evalCaseExistsMessage,
  evalCaseReservedNameMessage,
  evalCaseSkillMessage,
  evalCaseRunNotEndedMessage,
  evalCaseVersionMessage,
} from "../constants.js";
import { evalListIndex } from "../list-index.js";

const CAROL = "fake|carol";
const DAVE = "fake|dave";
const ORG = "case-from-run-org";
const CHILD_ORG = "case-from-run-child";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const JUDGE = "---\ntype: llm\n---\n\nPASS if the reply answers.\n";

function folder(...cases: string[]): Uint8Array {
  return writeArchive(
    cases.flatMap((name) => [
      { path: `${name}/prompt.md`, bytes: encoder.encode(`The ${name} case.\n`) },
      { path: `${name}/graders/judge.md`, bytes: encoder.encode(JUDGE) },
    ]),
  );
}

async function failureOf(promise: Promise<unknown>): Promise<ConnectError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ConnectError);
    return error as ConnectError;
  }
  throw new Error("expected the call to fail");
}

/**
 * Runs `call` with `hook` run after each read of the eval list index (the
 * agent's evals found), told which read it was; the reads pass through.
 */
async function afterEvalLookups<T>(store: Store, hook: (nth: number) => Promise<void>, call: () => Promise<T>): Promise<T> {
  const queryResources = store.queryResources.bind(store);
  let reads = 0;
  store.queryResources = (async (...args: Parameters<typeof queryResources>) => {
    const rows = await queryResources(...args);
    if ((args[0] as unknown) === evalListIndex) {
      await hook(++reads);
    }
    return rows;
  }) as typeof store.queryResources;
  try {
    return await call();
  } finally {
    store.queryResources = queryResources;
  }
}

/** Removes the stored archive of the version `digest` from under `root`. */
function removeArchive(root: string, digest: string): void {
  const archive = `${digest}.zip`;
  const walk = (at: string): void => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const full = path.join(at, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === archive) rmSync(full);
    }
  };
  walk(root);
}

describe("an eval case from a run (built-in posture, composed server)", () => {
  let dir: string;
  let server: ComposedServer;
  let port: number;
  let orgId: string;
  let childOrgId: string;
  let carolId: string;
  let daveId: string;

  const asCarol = (): Transport => transportFor(port, fakeJwt(CAROL, "carol@example.com"));
  const asDave = (): Transport => transportFor(port, fakeJwt(DAVE, "dave@example.com"));
  const carolEvals = () => createClient(EvalCommandController, asCarol());
  const carolQuery = () => createClient(EvalQueryController, asCarol());

  /** An agent of Carol's in the organization, seen by every member unless private; its id. */
  async function agentOf(slug: string, visibility = ApiResourceVisibility.visibility_org): Promise<string> {
    const agent = await createClient(AgentCommandController, asCarol()).create({
      apiVersion: "agentic.stigmer.ai/v1",
      kind: "Agent",
      metadata: { name: slug, org: ORG, slug, visibility },
      spec: { instructions: "answer support questions" },
    });
    return agent.metadata!.id;
  }

  /** Carol's push of `artifact` as the agent's evals, whatever they hold now. */
  const pushTo = (agentId: string, artifact: Uint8Array) => carolEvals().push({ agent: { id: agentId }, artifact, force: true });

  /** The agent's evals as Carol reads them, at their current version. */
  const evalsOf = (agentId: string) => carolQuery().getByAgent({ agent: { id: agentId } });

  /** One version's archive of the agent's evals, opened. */
  const filesOf = async (agentId: string) => openArchiveFiles((await carolQuery().download({ agent: { id: agentId } })).artifact, "eval").files;

  interface Conversation {
    readonly owner: string;
    readonly agentId: string;
    readonly phase?: RunPhase;
    readonly fileIds?: string[];
    readonly org?: string;
  }

  /** A private conversation of `owner`'s with the agent: an earlier turn, then the given turn's, with the given phase. */
  async function seedConversation(sessionId: string, conversation: Conversation): Promise<string> {
    const { owner, agentId, phase = RunPhase.RUN_COMPLETED, fileIds = [], org = orgId } = conversation;
    const audit = { specAudit: { createdBy: { id: owner } } };
    await server.store.saveResource(
      ApiResourceKind.session,
      sessionId,
      SessionSchema,
      create(SessionSchema, { metadata: { id: sessionId, org }, spec: { harness: Harness.STIGMER }, status: { audit, agentId } }),
    );
    const run = (id: string, message: string, runPhase: RunPhase, files: string[] = []) =>
      create(RunSchema, {
        metadata: { id, org },
        spec: { target: { case: "sessionId", value: sessionId }, message, fileIds: files },
        status: { phase: runPhase, audit },
      });
    const earlier = `${sessionId}_r1`;
    const turn = `${sessionId}_r2`;
    await server.store.saveResource(ApiResourceKind.run, earlier, RunSchema, run(earlier, "Where is order 1042?", RunPhase.RUN_COMPLETED));
    await appendRunEvents(
      server.store,
      sessionId,
      org,
      new RunEventsBuilder(earlier)
        .user("Where is order 1042?")
        .turnMessage("Looking.", [{ id: "a1", name: "lookup_order", mcpServer: "billing", result: "shipped" }])
        .turnMessage("It shipped.")
        .build(),
    );
    await server.store.saveResource(ApiResourceKind.run, turn, RunSchema, run(turn, "Refund it.", phase, fileIds));
    await appendRunEvents(
      server.store,
      sessionId,
      org,
      new RunEventsBuilder(turn)
        .user("Refund it.")
        .turnMessage("", [
          {
            id: "b1",
            name: "refund",
            mcpServer: "billing",
            result: "refund refused: past the window",
            isError: true,
            definition: { description: "Refund an order.", inputSchema: { type: "object", required: ["order_id"] } },
          },
        ])
        .turnMessage("I cannot refund it.")
        .build(),
    );
    return turn;
  }

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "eval-case-from-run-"));
    const unit: ServerExtension = { name: "fake-oidc-only", requireAuthentication: true, identityVerifiers: [fakeVerifier] };
    server = await composeServer({
      config: loadConfig(baseConfig(dir)),
      logger: silentLogger,
      extensions: [unit],
      portOverride: 0,
      host: "127.0.0.1",
    });
    port = await server.start();
    carolId = (await createClient(IdentityAccountCommandController, asCarol()).provisionMyAccount({})).metadata!.id;
    const organizations = createClient(OrganizationCommandController, asCarol());
    const organization = (slug: string, parentOrg = "") =>
      organizations.create({
        apiVersion: "tenancy.stigmer.ai/v1",
        kind: "Organization",
        metadata: { name: slug, slug, org: "" },
        spec: { description: slug, parentOrg },
      });
    orgId = (await organization(ORG)).metadata!.id;
    childOrgId = (await organization(CHILD_ORG, ORG)).metadata!.id;
    daveId = (await createClient(IdentityAccountCommandController, asDave()).provisionMyAccount({})).metadata!.id;
  });

  afterAll(async () => {
    await server.shutdown();
    rmSync(dir, { recursive: true, force: true });
  });

  it("builds the case of an ended turn as an archive: the case, its history and its mocks, its digest the archive's", async () => {
    const runId = await seedConversation("ses_build", { owner: carolId, agentId: await agentOf("builder") });
    const built = await carolQuery().buildCaseFromRun({ runId });
    expect(built.caseName).toBe("refund-it");
    expect(built.digest).toBe(createHash("sha256").update(built.artifact).digest("hex"));
    expect(built.notes).toEqual([]);
    const { files } = openArchiveFiles(built.artifact, "eval");
    expect(files.entries.map((entry) => entry.path).sort()).toEqual([
      "refund-it/case.yaml",
      "refund-it/graders/criteria.md",
      "refund-it/history.jsonl",
      "refund-it/mocks/billing/_tools.json",
      "refund-it/mocks/billing/refund.md",
      "refund-it/prompt.md",
    ]);
    expect(JSON.parse(decoder.decode(files.read("refund-it/mocks/billing/_tools.json")))).toEqual({
      tools: [{ name: "refund", description: "Refund an order.", inputSchema: { type: "object", required: ["order_id"] } }],
    });
    expect(decoder.decode(files.read("refund-it/mocks/billing/refund.md"))).toBe("---\ntype: fixed\nerror: true\n---\nrefund refused: past the window");
    expect(decoder.decode(files.read("refund-it/history.jsonl"))).toContain("Where is order 1042?");
    expect(readEvalFolder(files).findings).toEqual([]);
  });

  it("adds the case to the evals of the agent the conversation ran, as a version with its message, its tag and its source", async () => {
    const agentId = await agentOf("adder");
    const runId = await seedConversation("ses_add", { owner: carolId, agentId });
    const pushed = await pushTo(agentId, folder("first"));

    const named = await carolEvals().addCaseFromRun({ runId, caseName: "refused-refund", message: "from the support queue", tag: "triaged" });
    expect(named.metadata?.id).toBe(pushed.metadata?.id);
    expect(named.spec?.agentId).toBe(agentId);
    expect(named.status?.cases.map((c) => c.caseName).sort()).toEqual(["first", "refused-refund"]);
    expect(named.spec?.tag).toBe("triaged");
    const unnamed = await carolEvals().addCaseFromRun({ runId });
    expect(unnamed.status?.cases.map((c) => c.caseName).sort()).toEqual(["first", "refund-it", "refused-refund"]);
    expect(unnamed.status?.caseSources.map((source) => [source.caseName, source.runId, source.sessionId])).toEqual([
      ["refused-refund", runId, "ses_add"],
      ["refund-it", runId, "ses_add"],
    ]);

    const versions = await carolQuery().listVersions({ agent: { id: agentId } });
    expect(versions.entries.map((entry) => entry.message)).toEqual([evalCaseVersionMessage("refund-it", runId), "from the support queue", ""]);

    const collision = await failureOf(carolEvals().addCaseFromRun({ runId, caseName: "first" }));
    expect(collision.code).toBe(Code.AlreadyExists);
    expect(collision.rawMessage).toBe(evalCaseExistsMessage("first"));
  });

  it("adds a case whose _tools.json keeps the suite's own tools of its server beside the turn's", async () => {
    const agentId = await agentOf("suite-tools");
    const runId = await seedConversation("ses_suite_tools", { owner: carolId, agentId });
    const suiteTools = { tools: [{ name: "lookup_order", description: "Look an order up.", inputSchema: { type: "object", required: ["id"] } }] };
    await pushTo(
      agentId,
      writeArchive([
        { path: "first/prompt.md", bytes: encoder.encode("The first case.\n") },
        { path: "first/graders/judge.md", bytes: encoder.encode(JUDGE) },
        { path: "mocks/billing/_tools.json", bytes: encoder.encode(JSON.stringify(suiteTools)) },
      ]),
    );

    await carolEvals().addCaseFromRun({ runId, caseName: "with-suite-tools" });
    const files = await filesOf(agentId);
    expect(JSON.parse(decoder.decode(files.read("with-suite-tools/mocks/billing/_tools.json")))).toEqual({
      tools: [
        { name: "refund", description: "Refund an order.", inputSchema: { type: "object", required: ["order_id"] } },
        { name: "lookup_order", description: "Look an order up.", inputSchema: { type: "object", required: ["id"] } },
      ],
    });
    expect(readEvalFolder(files).findings).toEqual([]);
  });

  it("refuses a turn that has not ended, a run that is not there and a name an eval's root keeps, building or adding", async () => {
    const agentId = await agentOf("unended");
    const running = await seedConversation("ses_running", { owner: carolId, agentId, phase: RunPhase.RUN_IN_PROGRESS });
    await pushTo(agentId, folder("first"));
    for (const call of [() => carolQuery().buildCaseFromRun({ runId: running }), () => carolEvals().addCaseFromRun({ runId: running })]) {
      const refused = await failureOf(call());
      expect(refused.code).toBe(Code.FailedPrecondition);
      expect(refused.rawMessage).toBe(evalCaseRunNotEndedMessage(running));
    }
    expect((await failureOf(carolQuery().buildCaseFromRun({ runId: "run_absent" }))).code).toBe(Code.NotFound);
    expect((await failureOf(carolEvals().addCaseFromRun({ runId: "run_absent" }))).code).toBe(Code.NotFound);
    const reserved = await failureOf(carolQuery().buildCaseFromRun({ runId: running, caseName: "mocks" }));
    expect(reserved.code).toBe(Code.InvalidArgument);
    expect(reserved.rawMessage).toBe(evalCaseReservedNameMessage("mocks"));
    for (const skill of ["refund-policy", "thermos:", ":refund-policy", "thermos:refund\npolicy"]) {
      for (const call of [
        () => carolQuery().buildCaseFromRun({ runId: running, skill }),
        () => carolEvals().addCaseFromRun({ runId: running, skill }),
      ]) {
        const refused = await failureOf(call());
        expect([refused.code, refused.rawMessage]).toEqual([Code.InvalidArgument, evalCaseSkillMessage(skill)]);
      }
    }
  });

  it("keeps no case of a conversation with no agent or in another organization than the agent's, and builds either", async () => {
    const noAgent = await seedConversation("ses_no_agent", { owner: carolId, agentId: "" });
    const refused = await failureOf(carolEvals().addCaseFromRun({ runId: noAgent }));
    expect([refused.code, refused.rawMessage]).toEqual([Code.FailedPrecondition, EVAL_CASE_NO_AGENT]);
    expect((await carolQuery().buildCaseFromRun({ runId: noAgent })).caseName).toBe("refund-it");

    const shared = await agentOf("shared-with-children", ApiResourceVisibility.visibility_child_orgs);
    const childs = await seedConversation("ses_child_org", { owner: carolId, agentId: shared, org: childOrgId });
    const elsewhere = await failureOf(carolEvals().addCaseFromRun({ runId: childs }));
    expect([elsewhere.code, elsewhere.rawMessage]).toEqual([Code.FailedPrecondition, EVAL_CASE_OTHER_ORGANIZATION]);
    expect((await carolQuery().buildCaseFromRun({ runId: childs })).caseName).toBe("refund-it");
    expect((await failureOf(evalsOf(shared))).code).toBe(Code.NotFound);

    const gone = await seedConversation("ses_agent_gone", { owner: carolId, agentId: "agt_01gone0000000000000000000" });
    expect((await failureOf(carolEvals().addCaseFromRun({ runId: gone }))).code).toBe(Code.NotFound);
  });

  it("refuses Dave a case from Carol's private conversation, and his own turn added to an agent's evals he may not change", async () => {
    const viewable = await agentOf("dave-views");
    const carols = await seedConversation("ses_carols", { owner: carolId, agentId: viewable });
    const davesTurn = await seedConversation("ses_daves", { owner: daveId, agentId: viewable });
    const dave = createClient(EvalQueryController, asDave());

    const fromHers = await failureOf(dave.buildCaseFromRun({ runId: carols }));
    expect(fromHers.code).toBe(Code.PermissionDenied);
    expect(fromHers.rawMessage).toBe(EVAL_CASE_RUN_DENIED);
    expect((await dave.buildCaseFromRun({ runId: davesTurn })).caseName).toBe("refund-it");
    // With no evals yet, the push's own question is asked of the agent.
    const first = await failureOf(createClient(EvalCommandController, asDave()).addCaseFromRun({ runId: davesTurn }));
    expect([first.code, first.rawMessage]).toEqual([Code.PermissionDenied, EVAL_PUSH_DENIED]);
    expect((await failureOf(evalsOf(viewable))).code).toBe(Code.NotFound);
  });

  it("refuses Dave the evals of an agent he may not change before their archive is read, whatever case name he names", async () => {
    for (const visibility of [ApiResourceVisibility.visibility_org, ApiResourceVisibility.visibility_private]) {
      const agentId = await agentOf(`dave-probes-${visibility}`, visibility);
      const davesTurn = await seedConversation(`ses_daves_probe_${visibility}`, { owner: daveId, agentId });
      const held = await pushTo(agentId, folder("first"));
      // With the archive gone, any read of it would answer otherwise.
      removeArchive(dir, held.status?.digest ?? "");
      const dave = createClient(EvalCommandController, asDave());
      for (const caseName of ["first", "a-new-one"]) {
        const refused = await failureOf(dave.addCaseFromRun({ runId: davesTurn, caseName }));
        expect([refused.code, refused.rawMessage]).toEqual([Code.PermissionDenied, EVAL_PUSH_DENIED]);
      }
    }
  });

  it("makes an agent's evals on its first case, under the agent's name, holding the case alone with its PASS sentence and the conversation's file", async () => {
    const agentId = await agentOf("first-case");
    const ledger = await createClient(FileCommandController, asCarol()).upload({
      org: ORG,
      filename: "ledger.csv",
      mimeType: "text/csv",
      source: { case: "data", value: encoder.encode("account,amount\nrent,1200\n") },
    });
    const runId = await seedConversation("ses_new_eval", { owner: carolId, agentId, fileIds: [ledger.metadata!.id] });
    const made = await carolEvals().addCaseFromRun({ runId, passWhen: "refunds order 1042" });
    expect([made.metadata?.org, made.metadata?.slug, made.metadata?.name, made.spec?.agentId]).toEqual([
      orgId,
      evalSlugOfAgent(agentId),
      EVAL_DISPLAY_NAME,
      agentId,
    ]);
    expect(made.status?.cases.map((c) => c.caseName)).toEqual(["refund-it"]);
    expect(made.status?.caseSources.map((source) => [source.caseName, source.runId])).toEqual([["refund-it", runId]]);
    expect((await evalsOf(agentId)).metadata?.id).toBe(made.metadata?.id);
    const files = await filesOf(agentId);
    expect(decoder.decode(files.read("refund-it/files/ledger.csv"))).toBe("account,amount\nrent,1200\n");
    expect(decoder.decode(files.read("refund-it/graders/criteria.md"))).toContain("PASS if the response does this: refunds order 1042.\n");
    expect(decoder.decode(files.read("refund-it/case.yaml"))).toContain("add_dirs:\n    - files\n");
    expect(readEvalFolder(inMemoryPluginFiles(new Map(files.entries.map((entry) => [entry.path, files.read(entry.path)])))).findings).toEqual([]);
  });

  it("adds to evals pushed for the agent while its first case builds, never replacing them", async () => {
    const agentId = await agentOf("first-landed");
    const notes = await createClient(FileCommandController, asCarol()).upload({
      org: ORG,
      filename: "notes.txt",
      source: { case: "data", value: encoder.encode("notes") },
    });
    const runId = await seedConversation("ses_new_landed", { owner: carolId, agentId, fileIds: [notes.metadata!.id] });
    const getResource = server.store.getResource.bind(server.store);
    let landed = false;
    // The case's build reads the conversation's file after the add found no
    // evals for the agent; a push lands there, before the add's own push.
    server.store.getResource = (async (...args: Parameters<typeof getResource>) => {
      const row = await getResource(...args);
      if (args[0] === ApiResourceKind.file && args[1] === notes.metadata!.id && !landed) {
        landed = true;
        await pushTo(agentId, folder("landed"));
      }
      return row;
    }) as typeof server.store.getResource;
    try {
      const added = await carolEvals().addCaseFromRun({ runId });
      expect(landed).toBe(true);
      expect(added.status?.cases.map((c) => c.caseName).sort()).toEqual(["landed", "refund-it"]);
    } finally {
      server.store.getResource = getResource;
    }
  });

  it("leaves out a file that is gone, of another organization or not the caller's, naming none", async () => {
    const agentId = await agentOf("dave-files");
    const carolsOwn = await createClient(FileCommandController, asCarol()).upload({
      org: ORG,
      filename: "carols-private.csv",
      source: { case: "data", value: encoder.encode("private") },
    });
    const elsewhere = await createClient(FileCommandController, asCarol()).upload({
      org: CHILD_ORG,
      filename: "elsewhere.csv",
      source: { case: "data", value: encoder.encode("elsewhere") },
    });
    const runId = await seedConversation("ses_dave_files", {
      owner: daveId,
      agentId,
      fileIds: [carolsOwn.metadata!.id, elsewhere.metadata!.id, "file_gone"],
    });
    const built = await createClient(EvalQueryController, asDave()).buildCaseFromRun({ runId });
    expect(built.notes).toContain("3 files sent in the conversation are no longer there or not yours to read, so the case runs without them");
    expect(built.notes.join(" ")).not.toMatch(/carols-private|elsewhere|file_/);
  });

  it("answers a fault deciding whether Carol may read the conversation's file as internal, never as a file left out", async () => {
    const ledger = await createClient(FileCommandController, asCarol()).upload({
      org: ORG,
      filename: "ledger-faults.csv",
      source: { case: "data", value: encoder.encode("ledger") },
    });
    const runId = await seedConversation("ses_file_question", { owner: carolId, agentId: await agentOf("file-faults"), fileIds: [ledger.metadata!.id] });
    const getResource = server.store.getResource.bind(server.store);
    let reads = 0;
    // The case reads the File first; the File's own get question reads it again.
    server.store.getResource = (async (...args: Parameters<typeof getResource>) => {
      if (args[0] === ApiResourceKind.file && args[1] === ledger.metadata!.id && ++reads >= 2) throw new Error("disk unavailable");
      return getResource(...args);
    }) as typeof server.store.getResource;
    try {
      const refused = await failureOf(carolQuery().buildCaseFromRun({ runId }));
      expect(refused.code).toBe(Code.Internal);
    } finally {
      server.store.getResource = getResource;
    }
  });

  it("keeps every case of three first cases racing for one agent, in one set of evals", async () => {
    const agentId = await agentOf("first-race");
    const runId = await seedConversation("ses_new_race", { owner: carolId, agentId });
    const added = await Promise.all(["first-try", "second-try", "third-try"].map((caseName) => carolEvals().addCaseFromRun({ runId, caseName })));
    expect(new Set(added.map((one) => one.metadata?.id)).size).toBe(1);
    const head = await evalsOf(agentId);
    expect(head.metadata?.slug).toBe(evalSlugOfAgent(agentId));
    expect(head.status?.cases.map((c) => c.caseName).sort()).toEqual(["first-try", "second-try", "third-try"]);
    const rows = await server.store.queryResources(evalListIndex, { anyKey: [{ name: "agent", value: agentId }] });
    expect(rows).toHaveLength(1);
  });

  it("keeps a first case whose name claim lost to another not yet stored, adding it to those evals", async () => {
    const agentId = await agentOf("claim-window");
    const runId = await seedConversation("ses_claim_window", { owner: carolId, agentId });
    const saveResource = server.store.saveResource.bind(server.store);
    const claim = server.store.resourceNames.claim.bind(server.store.resourceNames);
    // A's evals are held at their save, after A claimed the derived name:
    // B's claim loses to a name whose evals no read can find yet. B's next
    // claim lets A finish first.
    let enterHeld!: () => void;
    const aHeld = new Promise<void>((resolve) => (enterHeld = resolve));
    let letAThrough!: () => void;
    const aReleased = new Promise<void>((resolve) => (letAThrough = resolve));
    let held = false;
    let lost = 0;
    let first: Promise<unknown> | undefined;
    server.store.saveResource = (async (...args: Parameters<typeof saveResource>) => {
      if (args[0] === ApiResourceKind.eval && !held) {
        held = true;
        enterHeld();
        await aReleased;
      }
      return saveResource(...args);
    }) as typeof server.store.saveResource;
    server.store.resourceNames.claim = (async (...args: Parameters<typeof claim>) => {
      if (args[0].kind === "eval" && lost > 0) {
        letAThrough();
        await first;
      }
      const claimed = await claim(...args);
      if (args[0].kind === "eval" && !claimed.claimed) lost += 1;
      return claimed;
    }) as typeof server.store.resourceNames.claim;
    try {
      first = carolEvals().addCaseFromRun({ runId, caseName: "first-in" });
      await aHeld;
      const second = await carolEvals().addCaseFromRun({ runId, caseName: "second-in" });
      await first;
      expect(lost).toBeGreaterThan(0);
      expect(second.status?.cases.map((c) => c.caseName).sort()).toEqual(["first-in", "second-in"]);
      expect(await server.store.queryResources(evalListIndex, { anyKey: [{ name: "agent", value: agentId }] })).toHaveLength(1);
    } finally {
      letAThrough();
      await first?.catch(() => undefined);
      server.store.saveResource = saveResource;
      server.store.resourceNames.claim = claim;
    }
  });

  it("keeps a push landing as the add writes, adding the case to it", async () => {
    const agentId = await agentOf("race-write");
    const runId = await seedConversation("ses_race_write", { owner: carolId, agentId });
    const pushed = await pushTo(agentId, folder("first"));
    const { result, writes } = await writeLandsMidUpdate(
      server.store,
      ApiResourceKind.eval,
      pushed.metadata!.id,
      () => pushTo(agentId, folder("first", "concurrent")),
      () => carolEvals().addCaseFromRun({ runId }),
    );
    expect(writes).toBeGreaterThanOrEqual(2);
    expect(result.status?.cases.map((c) => c.caseName).sort()).toEqual(["concurrent", "first", "refund-it"]);
  });

  it("builds again on a push landing after the add or its push read the evals, and answers not found once the agent is gone", async () => {
    const agentId = await agentOf("race-read");
    const runId = await seedConversation("ses_race_read", { owner: carolId, agentId });
    await pushTo(agentId, folder("first"));
    // The add reads the agent's evals once per attempt, then its push reads
    // them again; a write lands after the read the test names.
    const landAfter = <T>(nth: number, land: () => Promise<unknown>, add: () => Promise<T>): Promise<T> =>
      afterEvalLookups(
        server.store,
        async (read) => {
          if (read === nth) await land();
        },
        add,
      );

    const afterAdd = await landAfter(1, () => pushTo(agentId, folder("first", "landed")), () => carolEvals().addCaseFromRun({ runId }));
    expect(afterAdd.status?.cases.map((c) => c.caseName).sort()).toEqual(["first", "landed", "refund-it"]);
    const afterPush = await landAfter(
      2,
      () => pushTo(agentId, folder("first", "landed", "refund-it", "late")),
      () => carolEvals().addCaseFromRun({ runId, caseName: "after-push-read" }),
    );
    expect(afterPush.status?.cases.map((c) => c.caseName).sort()).toEqual(["after-push-read", "first", "landed", "late", "refund-it"]);

    // The agent deleted after the add read its evals, before the push resolves it.
    const agents = createClient(AgentCommandController, asCarol());
    const gone = await failureOf(landAfter(1, () => agents.delete({ value: agentId }), () => carolEvals().addCaseFromRun({ runId, caseName: "after-delete" })));
    expect(gone.code).toBe(Code.NotFound);
    expect(await server.store.queryResources(evalListIndex, { anyKey: [{ name: "agent", value: agentId }] })).toEqual([]);
  });

  it("removes the evals a first case made for an agent deleted meanwhile, and answers the agent not found", async () => {
    const agentId = await agentOf("deleted-meanwhile");
    const runId = await seedConversation("ses_deleted_meanwhile", { owner: carolId, agentId });
    // The agent's row goes as the evals are stored, after every question
    // the push asks of it: as a delete whose cascade found no evals leaves it.
    const saveResource = server.store.saveResource.bind(server.store);
    const deleteResource = server.store.deleteResource.bind(server.store);
    const removed: string[] = [];
    server.store.saveResource = (async (...args: Parameters<typeof saveResource>) => {
      if (args[0] === ApiResourceKind.eval) await deleteResource(ApiResourceKind.agent, agentId);
      return saveResource(...args);
    }) as typeof server.store.saveResource;
    server.store.deleteResource = (async (...args: Parameters<typeof deleteResource>) => {
      if (args[0] === ApiResourceKind.eval) removed.push(args[1]);
      return deleteResource(...args);
    }) as typeof server.store.deleteResource;
    let gone: ConnectError;
    try {
      gone = await failureOf(carolEvals().addCaseFromRun({ runId }));
    } finally {
      server.store.saveResource = saveResource;
      server.store.deleteResource = deleteResource;
    }
    expect([gone.code, gone.rawMessage]).toEqual([Code.NotFound, `agent not found: ${agentId}`]);
    // The evals were made, then removed with the agent gone.
    expect(removed).toHaveLength(1);
    expect(await server.store.queryResources(evalListIndex, { anyKey: [{ name: "agent", value: agentId }] })).toEqual([]);
  });
});

describe("an eval case from a run (trusted-local, composed server)", () => {
  let dir: string;
  let server: ComposedServer;
  let transport: Transport;
  let orgId: string;

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "eval-case-from-run-local-"));
    server = await composeServer({ config: loadConfig(baseConfig(dir)), logger: silentLogger, portOverride: 0, host: "127.0.0.1" });
    transport = transportFor(await server.start(), "");
    orgId = organizationId(await seedOrganizations(transport, ["local-org"]), "local-org");
  });

  afterAll(async () => {
    await server.shutdown();
    rmSync(dir, { recursive: true, force: true });
  });

  /** A local agent; its id. */
  async function agentOf(slug: string): Promise<string> {
    const agent = await createClient(AgentCommandController, transport).create({
      apiVersion: "agentic.stigmer.ai/v1",
      kind: "Agent",
      metadata: { name: slug, org: orgId, slug },
      spec: { instructions: "answer support questions" },
    });
    return agent.metadata!.id;
  }

  async function seedTurn(runId: string, agentId: string, fileIds: string[] = []): Promise<void> {
    await server.store.saveResource(
      ApiResourceKind.session,
      `ses_${runId}`,
      SessionSchema,
      create(SessionSchema, { metadata: { id: `ses_${runId}`, org: orgId }, spec: { harness: Harness.STIGMER }, status: { agentId } }),
    );
    await server.store.saveResource(
      ApiResourceKind.run,
      runId,
      RunSchema,
      create(RunSchema, {
        metadata: { id: runId, org: orgId },
        spec: { target: { case: "sessionId", value: `ses_${runId}` }, message: "Refund it.", fileIds },
        status: { phase: RunPhase.RUN_COMPLETED },
      }),
    );
    await appendRunEvents(server.store, `ses_${runId}`, orgId, new RunEventsBuilder(runId).user("Refund it.").turnMessage("No.").build());
  }

  /** Runs `call` with the store's read of `kind` failing from its `nth` call on. */
  async function withFailingRead<T>(kind: ApiResourceKind, nth: number, call: () => Promise<T>): Promise<T> {
    const getResource = server.store.getResource.bind(server.store);
    let reads = 0;
    server.store.getResource = (async (...args: Parameters<typeof getResource>) => {
      if (args[0] === kind && ++reads >= nth) {
        throw new Error("disk unavailable");
      }
      return getResource(...args);
    }) as typeof server.store.getResource;
    try {
      return await call();
    } finally {
      server.store.getResource = getResource;
    }
  }

  /** Runs `call` with the eval list index's read failing. */
  async function withFailingEvalLookup<T>(call: () => Promise<T>): Promise<T> {
    const queryResources = server.store.queryResources.bind(server.store);
    server.store.queryResources = (async (...args: Parameters<typeof queryResources>) => {
      if ((args[0] as unknown) === evalListIndex) throw new Error("index unavailable");
      return queryResources(...args);
    }) as typeof server.store.queryResources;
    try {
      return await call();
    } finally {
      server.store.queryResources = queryResources;
    }
  }

  const noEvalsOf = async (agentId: string): Promise<void> => {
    const none = await failureOf(createClient(EvalQueryController, transport).getByAgent({ agent: { id: agentId } }));
    expect(none.code).toBe(Code.NotFound);
  };

  it("answers a run that is not there as not found, and a fault reading the run as internal", async () => {
    const query = createClient(EvalQueryController, transport);
    expect((await failureOf(query.buildCaseFromRun({ runId: "run_absent" }))).code).toBe(Code.NotFound);
    await seedTurn("run_local_fault", await agentOf("local-fault"));
    const fault = await failureOf(withFailingRead(ApiResourceKind.run, 1, () => query.buildCaseFromRun({ runId: "run_local_fault" })));
    expect(fault.code).toBe(Code.Internal);
  });

  it("answers evals whose archive is gone as their archive not found, and a fault finding them as internal", async () => {
    const agentId = await agentOf("local-add");
    await seedTurn("run_local_add", agentId);
    const evals = createClient(EvalCommandController, transport);
    const pushed = await evals.push({ agent: { id: agentId }, artifact: folder("first") });
    const add = () => evals.addCaseFromRun({ runId: "run_local_add" });

    expect((await failureOf(withFailingEvalLookup(add))).code).toBe(Code.Internal);
    expect((await failureOf(withFailingRead(ApiResourceKind.session, 1, add))).code).toBe(Code.Internal);

    removeArchive(dir, pushed.status?.digest ?? "");
    const gone = await failureOf(add());
    expect(gone.code).toBe(Code.NotFound);
    expect(gone.rawMessage).toContain("eval archive");
  });

  it("answers a fault reading the conversation's file as internal, and makes no evals", async () => {
    const agentId = await agentOf("local-files");
    const file = await createClient(FileCommandController, transport).upload({
      org: orgId,
      filename: "ledger.csv",
      source: { case: "data", value: encoder.encode("ledger") },
    });
    await seedTurn("run_local_files", agentId, [file.metadata!.id]);
    const add = () => createClient(EvalCommandController, transport).addCaseFromRun({ runId: "run_local_files" });

    expect((await failureOf(withFailingRead(ApiResourceKind.file, 1, add))).code).toBe(Code.Internal);
    await noEvalsOf(agentId);
  });

  it("answers faults reading the file's bytes and finding the agent's evals as internal, and makes no evals", async () => {
    const agentId = await agentOf("local-faults");
    const file = await createClient(FileCommandController, transport).upload({
      org: orgId,
      filename: "receipts.csv",
      source: { case: "data", value: encoder.encode("receipts") },
    });
    await seedTurn("run_local_faults", agentId, [file.metadata!.id]);
    const add = () => createClient(EvalCommandController, transport).addCaseFromRun({ runId: "run_local_faults" });

    expect((await failureOf(withFailingEvalLookup(add))).code).toBe(Code.Internal);

    const blobKeyOf = server.store.files.blobKeyOf.bind(server.store.files);
    server.store.files.blobKeyOf = () => Promise.reject(new Error("bucket unreachable"));
    try {
      const unread = await failureOf(add());
      expect(unread.code).toBe(Code.Internal);
      expect(unread.rawMessage).not.toContain("bucket unreachable");
    } finally {
      server.store.files.blobKeyOf = blobKeyOf;
    }
    await noEvalsOf(agentId);
  });
});
