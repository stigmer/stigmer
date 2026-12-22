/**
 * Pins an eval's case sources and listCasesBySession on a real boot. A
 * conversation's cases are kept by the agent it ran (the session's
 * status.agent_id), so they are read from that agent's evals.
 *
 * Under the BUILT-IN posture, with Carol, who founded the organization,
 * and Dave, a member:
 *
 *   - a case Carol builds or adds from her conversation's answer is named
 *     after the conversation's title (after the request while the title is
 *     still the placeholder an untitled session carries), its source (the
 *     run, the conversation, when) is in the agent's evals' status, and the
 *     conversation lists it with those evals;
 *   - a later push that keeps the case keeps its source, a push of the
 *     same folder keeps it, and a push without the case drops it, so the
 *     conversation lists it no more;
 *   - Dave may not list the cases of Carol's private conversation; listing
 *     his own, the cases kept by an agent whose evals he may view are
 *     listed, and those kept by one whose evals he may not view are not;
 *   - a conversation that is not there is not found, and one that ran no
 *     agent, or whose agent has no evals, lists nothing.
 *
 * On a TRUSTED-LOCAL boot, where every row is the caller's:
 *
 *   - a case's newest eval run is the newest of the agent's eval runs that
 *     ran it (its status names the evals with the case), or, still
 *     pending, was asked to (its spec names the agent's evals, or names no
 *     source, which runs them, and its glob takes the case); another
 *     case's, another agent's and a pending one naming only plugins are
 *     not it; a case with none has none;
 *   - only the conversation's agent's evals are read: another agent's
 *     evals holding a source of the conversation are not listed;
 *   - a case whose conversation is gone is named after its request, and a
 *     fault reading the conversation is an internal fault, building a case
 *     or listing a conversation's cases;
 *   - a conversation's cases list newest first; a conversation that is not
 *     there is not found; a fault reading the agent's evals or its eval
 *     runs is internal.
 *
 * Under a composed authorizer that denies named eval runs, beside a read
 * scope that refuses every kind it is asked about: the read scope is never
 * asked, the agent's eval runs are asked can_view each, a denied newest one
 * gives way to an older allowed one, all denied answer none, and one eval
 * run is asked about once however many of the conversation's cases it ran.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { create } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError, createClient } from "@connectrpc/connect";
import type { Transport } from "@connectrpc/connect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AgentCommandController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/command_pb";
import { EvalSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/api_pb";
import { EvalCommandController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/command_pb";
import { EvalQueryController } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/query_pb";
import { EvalCaseSourceSchema } from "@stigmer/apis/ai/stigmer/agentic/eval/v1/status_pb";
import { EvalRunSchema } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunPhase } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import { IdentityAccountCommandController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/command_pb";
import { OrganizationCommandController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/command_pb";

import { writeArchive } from "../../../archive/write.js";
import { loadConfig } from "../../../boot/config.js";
import { composeServer } from "../../../boot/compose.js";
import type { ComposedServer } from "../../../boot/compose.js";
import { baseConfig, fakeJwt, fakeVerifier, silentLogger, transportFor } from "../../../extensions/__tests__/composed-support.js";
import type { Authorizer } from "../../../extensions/authorizer.js";
import type { ListReadScope } from "../../../extensions/list-read-scope.js";
import type { ServerExtension } from "../../../extensions/registry.js";
import { RunEventsBuilder, appendRunEvents } from "../../session/events/__tests__/run-events-fixture.js";
import { organizationId, seedOrganizations } from "../../organization/__tests__/support.js";
import { AUTO_CREATED_SESSION_SUBJECT } from "../../run/create-steps.js";

const CAROL = "fake|carol";
const DAVE = "fake|dave";
const ORG = "case-sources-org";
const TITLE = "Overall Budget Status Check";

const encoder = new TextEncoder();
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

/** An agent made over `transport` in `org`, visible to the organization unless told otherwise; its id. */
async function agentOf(transport: Transport, org: string, slug: string, visibility = ApiResourceVisibility.visibility_org): Promise<string> {
  const agent = await createClient(AgentCommandController, transport).create({
    apiVersion: "agentic.stigmer.ai/v1",
    kind: "Agent",
    metadata: { name: slug, org, slug, visibility },
    spec: { instructions: "answer budget questions" },
  });
  return agent.metadata!.id;
}

/** Saves a private one-turn conversation of `owner`'s with the agent, titled `subject`; its ended run's id. */
async function seedTurn(
  server: ComposedServer,
  orgId: string,
  sessionId: string,
  options: { readonly owner?: string; readonly subject?: string; readonly agentId?: string } = {},
): Promise<string> {
  const audit = options.owner === undefined ? undefined : { specAudit: { createdBy: { id: options.owner } } };
  const agentId = options.agentId ?? "";
  await server.store.saveResource(
    ApiResourceKind.session,
    sessionId,
    SessionSchema,
    create(SessionSchema, {
      metadata: { id: sessionId, org: orgId },
      spec: { harness: Harness.STIGMER, subject: options.subject ?? "" },
      status: { audit, agentId },
    }),
  );
  const runId = `${sessionId}_r1`;
  await server.store.saveResource(
    ApiResourceKind.run,
    runId,
    RunSchema,
    create(RunSchema, {
      metadata: { id: runId, org: orgId },
      spec: { target: { case: "sessionId", value: sessionId }, message: "How is the budget doing overall?" },
      status: { phase: RunPhase.RUN_COMPLETED, audit, agentId },
    }),
  );
  await appendRunEvents(
    server.store,
    sessionId,
    orgId,
    new RunEventsBuilder(runId).user("How is the budget doing overall?").turnMessage("Rent is 20% over.").build(),
  );
  return runId;
}

/** Writes a source of the session's case into the stored evals, as a case the evals were given by a push would leave. */
async function holdSourceOf(server: ComposedServer, evalId: string, sessionId: string, runId: string, caseName: string): Promise<void> {
  const row = await server.store.getResource(ApiResourceKind.eval, evalId, EvalSchema);
  row.status!.caseSources = [create(EvalCaseSourceSchema, { caseName, runId, sessionId, addedAt: timestampFromMs(Date.now()) })];
  await server.store.saveResource(ApiResourceKind.eval, evalId, EvalSchema, row);
}

describe("an eval's case sources (built-in posture, composed server)", () => {
  let dir: string;
  let server: ComposedServer;
  let port: number;
  let orgId: string;
  let carolId: string;
  let daveId: string;

  const asCarol = (): Transport => transportFor(port, fakeJwt(CAROL, "carol@example.com"));
  const asDave = (): Transport => transportFor(port, fakeJwt(DAVE, "dave@example.com"));
  const carolEvals = () => createClient(EvalCommandController, asCarol());
  const carolQuery = () => createClient(EvalQueryController, asCarol());
  const carolsAgent = (slug: string, visibility?: ApiResourceVisibility) => agentOf(asCarol(), ORG, slug, visibility);
  const pushTo = (agentId: string, artifact: Uint8Array, tag = "") => carolEvals().push({ agent: { id: agentId }, artifact, tag, force: true });

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "eval-case-sources-"));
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
    orgId = (
      await createClient(OrganizationCommandController, asCarol()).create({
        apiVersion: "tenancy.stigmer.ai/v1",
        kind: "Organization",
        metadata: { name: ORG, slug: ORG, org: "" },
        spec: { description: ORG },
      })
    ).metadata!.id;
    daveId = (await createClient(IdentityAccountCommandController, asDave()).provisionMyAccount({})).metadata!.id;
  });

  afterAll(async () => {
    await server.shutdown();
    rmSync(dir, { recursive: true, force: true });
  });

  it("names a case after its conversation, keeps its source in the agent's evals, and lists it for the conversation", async () => {
    const agentId = await carolsAgent("budget");
    const runId = await seedTurn(server, orgId, "ses_titled", { owner: carolId, subject: TITLE, agentId });
    await pushTo(agentId, folder("first"));
    const added = await carolEvals().addCaseFromRun({ runId });

    expect(added.status?.cases.map((c) => c.caseName).sort()).toEqual(["first", "overall-budget-status-check"]);
    expect(added.status?.caseSources.map((s) => [s.caseName, s.runId, s.sessionId])).toEqual([
      ["overall-budget-status-check", runId, "ses_titled"],
    ]);
    expect(added.status?.caseSources[0]?.addedAt).toBeDefined();

    const listed = await carolQuery().listCasesBySession({ sessionId: "ses_titled" });
    expect(listed.entries.map((e) => [e.evalId, e.caseName, e.runId, e.latestEvalRunId])).toEqual([
      [added.metadata?.id, "overall-budget-status-check", runId, ""],
    ]);
  });

  it("names a built case after the conversation's title, and after the request while the title is still the placeholder", async () => {
    const agentId = await carolsAgent("placeholder");
    const titled = await seedTurn(server, orgId, "ses_built_titled", { owner: carolId, subject: TITLE, agentId });
    expect((await carolQuery().buildCaseFromRun({ runId: titled })).caseName).toBe("overall-budget-status-check");
    const untitled = await seedTurn(server, orgId, "ses_placeholder", { owner: carolId, subject: AUTO_CREATED_SESSION_SUBJECT, agentId });
    expect((await carolQuery().buildCaseFromRun({ runId: untitled })).caseName).toBe("how-is-the-budget-doing-overall");
    const added = await carolEvals().addCaseFromRun({ runId: untitled });
    expect(added.status?.caseSources.map((s) => s.caseName)).toEqual(["how-is-the-budget-doing-overall"]);
  });

  it("keeps a source through a push that keeps its case and one of the same folder, and drops it with its case", async () => {
    const agentId = await carolsAgent("kept");
    const runId = await seedTurn(server, orgId, "ses_kept", { owner: carolId, subject: "Kept Through Pushes", agentId });
    const added = await carolEvals().addCaseFromRun({ runId, caseName: "kept" });
    expect(added.status?.caseSources.map((s) => s.caseName)).toEqual(["kept"]);

    // The CLI's pull, edit and push: the case's files and one more case.
    const withAnother = await pushTo(agentId, folder("kept", "another"));
    expect(withAnother.status?.caseSources.map((s) => [s.caseName, s.runId])).toEqual([["kept", runId]]);
    const retagged = await pushTo(agentId, folder("kept", "another"), "stable");
    expect(retagged.status?.caseSources.map((s) => s.caseName)).toEqual(["kept"]);
    const converged = await pushTo(agentId, folder("kept", "another"));
    expect(converged.status?.caseSources.map((s) => s.caseName)).toEqual(["kept"]);

    const without = await pushTo(agentId, folder("another"));
    expect(without.status?.caseSources).toEqual([]);
    expect((await carolQuery().listCasesBySession({ sessionId: "ses_kept" })).entries).toEqual([]);
  });

  it("refuses Dave the cases of Carol's private conversation, and lists of his own only those kept by evals he may view", async () => {
    await seedTurn(server, orgId, "ses_carols_private", { owner: carolId });
    const dave = createClient(EvalQueryController, asDave());
    const refused = await failureOf(dave.listCasesBySession({ sessionId: "ses_carols_private" }));
    expect(refused.code).toBe(Code.PermissionDenied);
    expect(refused.rawMessage).toBe("unauthorized to list eval cases of session");

    // Carol's agents: one every member sees, one private. Each one's evals
    // hold a source of Dave's conversation with it.
    const seen = await carolsAgent("dave-sees");
    const seenRun = await seedTurn(server, orgId, "ses_daves_seen", { owner: daveId, agentId: seen });
    const seenEvals = await pushTo(seen, folder("his"));
    await holdSourceOf(server, seenEvals.metadata!.id, "ses_daves_seen", seenRun, "his");
    const hidden = await carolsAgent("dave-cannot-see", ApiResourceVisibility.visibility_private);
    const hiddenRun = await seedTurn(server, orgId, "ses_daves_hidden", { owner: daveId, agentId: hidden });
    const hiddenEvals = await pushTo(hidden, folder("his"));
    await holdSourceOf(server, hiddenEvals.metadata!.id, "ses_daves_hidden", hiddenRun, "his");

    expect((await dave.listCasesBySession({ sessionId: "ses_daves_seen" })).entries.map((e) => [e.evalId, e.caseName])).toEqual([
      [seenEvals.metadata?.id, "his"],
    ]);
    expect((await dave.listCasesBySession({ sessionId: "ses_daves_hidden" })).entries).toEqual([]);
    expect((await carolQuery().getByAgent({ agent: { id: hidden } })).status?.caseSources).toHaveLength(1);
  });

  it("answers a conversation that is not there as not found, and one with no agent or whose agent has no evals with nothing", async () => {
    const missing = await failureOf(carolQuery().listCasesBySession({ sessionId: "ses_01jzzzzzzzzzzzzzzzzzzzzzzz" }));
    expect(missing.code).toBe(Code.NotFound);
    await seedTurn(server, orgId, "ses_no_agent", { owner: carolId });
    expect((await carolQuery().listCasesBySession({ sessionId: "ses_no_agent" })).entries).toEqual([]);
    await seedTurn(server, orgId, "ses_no_evals", { owner: carolId, agentId: await carolsAgent("no-evals") });
    expect((await carolQuery().listCasesBySession({ sessionId: "ses_no_evals" })).entries).toEqual([]);
  });
});

/** What an eval run's spec asked for while pending: the agent's evals named, no source named, or only a plugin. */
type Asked = "agent-evals" | "default" | "plugin-only";

/** The spec's case sources an `asked` names. */
function casesOf(asked: Asked) {
  if (asked === "default") return [];
  return asked === "agent-evals"
    ? [{ source: { case: "agentEvals" as const, value: { version: "" } } }]
    : [{ source: { case: "plugin" as const, value: { slug: "budget-plugin" } } }];
}

describe("an eval's case sources (trusted-local, composed server)", () => {
  let dir: string;
  let server: ComposedServer;
  let transport: Transport;
  let orgId: string;

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "eval-case-sources-local-"));
    server = await composeServer({ config: loadConfig(baseConfig(dir)), logger: silentLogger, portOverride: 0, host: "127.0.0.1" });
    transport = transportFor(await server.start(), "");
    orgId = organizationId(await seedOrganizations(transport, ["local-org"]), "local-org");
  });

  afterAll(async () => {
    await server.shutdown();
    rmSync(dir, { recursive: true, force: true });
  });

  /** Saves an eval run of `agentId` created at `atMs`: finished, having run a case, or pending, as `asked` with `glob`. */
  async function seedEvalRun(
    id: string,
    agentId: string,
    atMs: number,
    shape: { readonly ran?: { readonly evalId: string; readonly caseName: string }; readonly asked?: { readonly as: Asked; readonly glob: string } },
  ): Promise<void> {
    const audit = { specAudit: { createdAt: timestampFromMs(atMs) } };
    await server.store.saveResource(
      ApiResourceKind.eval_run,
      id,
      EvalRunSchema,
      create(EvalRunSchema, {
        metadata: { id, name: id, org: orgId },
        spec: {
          subject: { case: "agentId", value: agentId },
          maxCostUsd: 2,
          ...(shape.asked === undefined ? {} : { cases: casesOf(shape.asked.as), caseGlob: shape.asked.glob }),
        },
        status: {
          audit,
          phase: shape.ran === undefined ? EvalRunPhase.pending : EvalRunPhase.completed,
          evals: shape.ran === undefined ? [] : [{ evalId: shape.ran.evalId, cases: [{ caseName: shape.ran.caseName }] }],
        },
      }),
    );
  }

  it("finds each case's newest eval run on the agent: finished, or pending and asked for", async () => {
    const evals = createClient(EvalCommandController, transport);
    const query = createClient(EvalQueryController, transport);
    const budget = await agentOf(transport, orgId, "budget");
    const other = await agentOf(transport, orgId, "other");
    const finishedRun = await seedTurn(server, orgId, "ses_latest", { agentId: budget, subject: "Budget" });
    const evalResource = await evals.addCaseFromRun({ runId: finishedRun, caseName: "finished" });
    const evalId = evalResource.metadata!.id;
    const base = Date.parse("2026-12-01T00:00:00Z");
    await seedEvalRun("evr_old", budget, base, { ran: { evalId, caseName: "finished" } });
    await seedEvalRun("evr_new", budget, base + 60_000, { ran: { evalId, caseName: "finished" } });
    await seedEvalRun("evr_other_case", budget, base + 120_000, { ran: { evalId, caseName: "another" } });
    await seedEvalRun("evr_other_agent", other, base + 180_000, { ran: { evalId, caseName: "finished" } });

    const latest = async (sessionId: string) => (await query.listCasesBySession({ sessionId })).entries.map((e) => [e.caseName, e.latestEvalRunId]);
    expect(await latest("ses_latest")).toEqual([["finished", "evr_new"]]);

    await seedEvalRun("evr_pending", budget, base + 240_000, { asked: { as: "agent-evals", glob: "fin*" } });
    expect(await latest("ses_latest")).toEqual([["finished", "evr_pending"]]);
    await seedEvalRun("evr_plugin_only", budget, base + 300_000, { asked: { as: "plugin-only", glob: "" } });
    await seedEvalRun("evr_other_glob", budget, base + 330_000, { asked: { as: "default", glob: "never-*" } });
    expect(await latest("ses_latest")).toEqual([["finished", "evr_pending"]]);

    const noneRun = await seedTurn(server, orgId, "ses_no_eval_run", { agentId: budget });
    await evals.addCaseFromRun({ runId: noneRun, caseName: "unrun" });
    expect(await latest("ses_no_eval_run")).toEqual([["unrun", ""]]);

    await seedEvalRun("evr_default", budget, base + 360_000, { asked: { as: "default", glob: "fin*" } });
    expect(await latest("ses_latest")).toEqual([["finished", "evr_default"]]);
  });

  it("reads only the conversation's agent's evals, leaving out another agent's that hold a source of it", async () => {
    const query = createClient(EvalQueryController, transport);
    const own = await agentOf(transport, orgId, "own");
    const another = await agentOf(transport, orgId, "another");
    const runId = await seedTurn(server, orgId, "ses_own_agent", { agentId: own });
    const kept = await createClient(EvalCommandController, transport).addCaseFromRun({ runId, caseName: "kept" });
    const elsewhere = await createClient(EvalCommandController, transport).push({ agent: { id: another }, artifact: folder("copied") });
    await holdSourceOf(server, elsewhere.metadata!.id, "ses_own_agent", runId, "copied");
    expect((await query.listCasesBySession({ sessionId: "ses_own_agent" })).entries.map((e) => [e.evalId, e.caseName])).toEqual([
      [kept.metadata?.id, "kept"],
    ]);
  });

  /** Runs `call` with the store's read of `kind` failing. */
  async function withFailingRead<T>(kind: ApiResourceKind, call: () => Promise<T>): Promise<T> {
    const getResource = server.store.getResource.bind(server.store);
    server.store.getResource = (async (...args: Parameters<typeof getResource>) => {
      if (args[0] === kind) {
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

  it("names a case after the request once its conversation is gone, and answers a fault reading the conversation as internal", async () => {
    const query = createClient(EvalQueryController, transport);
    const runId = await seedTurn(server, orgId, "ses_gone_title", { subject: "Gone Title" });
    await server.store.deleteResource(ApiResourceKind.session, "ses_gone_title");
    expect((await query.buildCaseFromRun({ runId })).caseName).toBe("how-is-the-budget-doing-overall");

    const faulted = await seedTurn(server, orgId, "ses_fault_title", { subject: "Fault Title" });
    expect((await failureOf(withFailingRead(ApiResourceKind.session, () => query.buildCaseFromRun({ runId: faulted })))).code).toBe(Code.Internal);
    expect((await failureOf(withFailingRead(ApiResourceKind.session, () => query.listCasesBySession({ sessionId: "ses_fault_title" })))).code).toBe(
      Code.Internal,
    );
  });

  /** Runs `call` with the store's indexed reads of `kind` failing. */
  async function withFailingQuery<T>(kind: ApiResourceKind, call: () => Promise<T>): Promise<T> {
    const queryResources = server.store.queryResources.bind(server.store);
    server.store.queryResources = (async (...args: Parameters<typeof queryResources>) => {
      if (args[0].kind === kind) {
        throw new Error("disk unavailable");
      }
      return queryResources(...args);
    }) as typeof server.store.queryResources;
    try {
      return await call();
    } finally {
      server.store.queryResources = queryResources;
    }
  }

  it("lists a conversation's cases newest first, and says a gone conversation is not found", async () => {
    const query = createClient(EvalQueryController, transport);
    const evals = createClient(EvalCommandController, transport);
    expect((await failureOf(query.listCasesBySession({ sessionId: "ses_never_was" }))).code).toBe(Code.NotFound);

    const runId = await seedTurn(server, orgId, "ses_two_cases", { agentId: await agentOf(transport, orgId, "two") });
    await evals.addCaseFromRun({ runId, caseName: "older" });
    await evals.addCaseFromRun({ runId, caseName: "newer" });
    expect((await query.listCasesBySession({ sessionId: "ses_two_cases" })).entries.map((e) => e.caseName)).toEqual(["newer", "older"]);
  });

  it("answers a fault reading the agent's evals or its eval runs as internal", async () => {
    const query = createClient(EvalQueryController, transport);
    const runId = await seedTurn(server, orgId, "ses_faults", { agentId: await agentOf(transport, orgId, "faults") });
    await createClient(EvalCommandController, transport).addCaseFromRun({ runId, caseName: "faulted" });
    const list = () => query.listCasesBySession({ sessionId: "ses_faults" });
    expect((await failureOf(withFailingQuery(ApiResourceKind.eval, list))).code).toBe(Code.Internal);
    expect((await failureOf(withFailingQuery(ApiResourceKind.eval_run, list))).code).toBe(Code.Internal);
    expect((await list()).entries.map((e) => e.caseName)).toEqual(["faulted"]);
  });
});

describe("an eval's case sources under a composed authorizer that denies named eval runs", () => {
  let dir: string;
  let server: ComposedServer;
  let port: number;
  let orgId: string;
  const offered: ApiResourceKind[] = [];
  // The unit's authorizer allows every question but can_view on the eval
  // runs named here, and records each eval run it is asked about.
  const deniedEvalRuns = new Set<string>();
  const askedEvalRuns: string[] = [];

  const asCarol = (): Transport => transportFor(port, fakeJwt(CAROL, "carol@example.com"));

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "eval-case-sources-scope-"));
    // A read scope that refuses every kind it is asked about: a
    // conversation's cases are authorized row by row, never through it.
    const scope: ListReadScope = {
      authorizedResourceIds: () => Promise.reject(new Error("not asked here")),
      restrictListEntries(_caller, kind) {
        offered.push(kind);
        return Promise.reject(new Error(`ListReadScope asked for ${ApiResourceKind[kind]}`));
      },
    };
    const authorizer: Authorizer = {
      authorize(_caller, check) {
        if (check.resourceKind === ApiResourceKind.eval_run) {
          askedEvalRuns.push(check.resourceId);
          if (deniedEvalRuns.has(check.resourceId)) return Promise.resolve({ kind: "deny", reason: "not theirs" });
        }
        return Promise.resolve({ kind: "allow" });
      },
    };
    const unit: ServerExtension = {
      name: "fake-oidc-with-scope",
      requireAuthentication: true,
      identityVerifiers: [fakeVerifier],
      authorizer,
      drivers: { listReadScope: scope },
    };
    server = await composeServer({
      config: loadConfig(baseConfig(dir)),
      logger: silentLogger,
      extensions: [unit],
      portOverride: 0,
      host: "127.0.0.1",
    });
    port = await server.start();
    await createClient(IdentityAccountCommandController, asCarol()).provisionMyAccount({});
    orgId = (
      await createClient(OrganizationCommandController, asCarol()).create({
        apiVersion: "tenancy.stigmer.ai/v1",
        kind: "Organization",
        metadata: { name: "scoped-org", slug: "scoped-org", org: "" },
        spec: { description: "scoped-org" },
      })
    ).metadata!.id;
  });

  afterAll(async () => {
    await server.shutdown();
    rmSync(dir, { recursive: true, force: true });
  });

  /** Saves a finished eval run of `agentId`, created `minutesAgo` before now, that ran each named case of the evals. */
  async function seedRanEvalRun(id: string, agentId: string, minutesAgo: number, evalId: string, caseNames: string[]): Promise<void> {
    await server.store.saveResource(
      ApiResourceKind.eval_run,
      id,
      EvalRunSchema,
      create(EvalRunSchema, {
        metadata: { id, name: id, org: orgId },
        spec: { subject: { case: "agentId", value: agentId }, maxCostUsd: 2 },
        status: {
          audit: { specAudit: { createdAt: timestampFromMs(Date.now() - minutesAgo * 60_000) } },
          phase: EvalRunPhase.completed,
          evals: [{ evalId, cases: caseNames.map((caseName) => ({ caseName })) }],
        },
      }),
    );
  }

  /** A conversation with an agent of its own and a case added to the agent's evals: the agent's and the evals' ids. */
  async function conversationWithCase(sessionId: string, caseName: string): Promise<{ agentId: string; evalId: string }> {
    const agentId = await agentOf(asCarol(), "scoped-org", sessionId.replaceAll("_", "-"));
    const runId = await seedTurn(server, orgId, sessionId, { agentId });
    const added = await createClient(EvalCommandController, asCarol()).addCaseFromRun({ runId, caseName });
    return { agentId, evalId: added.metadata!.id };
  }

  const listed = (sessionId: string) => createClient(EvalQueryController, asCarol()).listCasesBySession({ sessionId });

  it("lists a conversation's case and finds its eval run, never asking the read scope", async () => {
    const { agentId, evalId } = await conversationWithCase("ses_scoped", "scoped");
    await seedRanEvalRun("evr_scoped", agentId, 1, evalId, ["scoped"]);
    offered.length = 0;
    const answer = await listed("ses_scoped");
    expect(answer.entries.map((e) => [e.evalId, e.caseName, e.latestEvalRunId])).toEqual([[evalId, "scoped", "evr_scoped"]]);
    expect(offered).toEqual([]);
  });

  it("skips an eval run the caller may not view for an older one they may, and answers none when every one is denied", async () => {
    const { agentId, evalId } = await conversationWithCase("ses_denied", "denied");
    await seedRanEvalRun("evr_denied_old", agentId, 30, evalId, ["denied"]);
    await seedRanEvalRun("evr_denied_new", agentId, 10, evalId, ["denied"]);
    deniedEvalRuns.add("evr_denied_new");
    expect((await listed("ses_denied")).entries.map((e) => e.latestEvalRunId)).toEqual(["evr_denied_old"]);
    deniedEvalRuns.add("evr_denied_old");
    expect((await listed("ses_denied")).entries.map((e) => e.latestEvalRunId)).toEqual([""]);
  });

  it("asks about an eval run once however many of the conversation's cases it ran", async () => {
    const agentId = await agentOf(asCarol(), "scoped-org", "shared");
    const runId = await seedTurn(server, orgId, "ses_shared", { agentId });
    const evals = createClient(EvalCommandController, asCarol());
    await evals.addCaseFromRun({ runId, caseName: "first" });
    const evalId = (await evals.addCaseFromRun({ runId, caseName: "second" })).metadata!.id;
    await seedRanEvalRun("evr_shared", agentId, 1, evalId, ["first", "second"]);
    askedEvalRuns.length = 0;
    expect((await listed("ses_shared")).entries.map((e) => [e.caseName, e.latestEvalRunId])).toEqual([
      ["second", "evr_shared"],
      ["first", "evr_shared"],
    ]);
    expect(askedEvalRuns).toEqual(["evr_shared"]);
  });
});
