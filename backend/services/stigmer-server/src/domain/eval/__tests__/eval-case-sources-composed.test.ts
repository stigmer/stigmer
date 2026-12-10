/**
 * Pins an eval's case sources and listCasesBySession on a real boot.
 *
 * Under the BUILT-IN posture, with Carol, who founded the organization,
 * and Dave, a member:
 *
 *   - a case Carol builds or adds from her conversation's answer is named
 *     after the conversation's title (after the request while the title is
 *     still the placeholder an untitled session carries), its source (the run, the conversation, when) is
 *     in the eval's status, and the conversation lists it with its eval;
 *   - a later push that keeps the case keeps its source, a push of the
 *     same folder keeps it, and a push without the case drops it, so the
 *     conversation lists it no more;
 *   - Dave may not list the cases of Carol's private conversation; listing
 *     his own, an eval he may not view that holds a source of it is left
 *     out, while the eval he added to is listed;
 *   - a conversation that is not there is not found, and an organization
 *     with no evals lists nothing.
 *
 * On a TRUSTED-LOCAL boot, where every row is the caller's:
 *
 *   - a case's newest eval run is the newest of its run's agent's eval runs
 *     that ran it (its status names the eval with the case), or, still
 *     pending, was asked to (its spec names the eval and its glob takes the
 *     case); another case's run and another agent's are not it; a case
 *     with none has none;
 *   - an organization holding more evals than the scan reads logs one
 *     warning naming it and still answers from the newest;
 *   - a case whose conversation is gone is named after its request, and a
 *     fault reading the conversation is an internal fault, building a case
 *     or listing a conversation's cases;
 *   - under a composed read scope that rules only the kinds organization
 *     lists serve (the hosted edition's refuses any other), a
 *     conversation's case is listed with its eval run, and its agent's
 *     eval runs are asked can_view each, never offered to the scope: a
 *     denied newest one gives way to an older allowed one, all denied
 *     answer none, and one eval run is asked about once however many of
 *     the conversation's cases it ran;
 *   - a conversation's cases list newest first; a conversation that is not
 *     there is not found; a case whose run is gone has no eval run; a fault
 *     reading the evals, a case's run or its agent's eval runs is internal.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { create } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError, createClient } from "@connectrpc/connect";
import type { Transport } from "@connectrpc/connect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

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
import type { LogFields, Logger } from "../../../boot/logger.js";
import { baseConfig, fakeJwt, fakeVerifier, silentLogger, transportFor } from "../../../extensions/__tests__/composed-support.js";
import type { Authorizer } from "../../../extensions/authorizer.js";
import type { ListReadScope } from "../../../extensions/list-read-scope.js";
import type { ServerExtension } from "../../../extensions/registry.js";
import { RunEventsBuilder, appendRunEvents } from "../../session/events/__tests__/run-events-fixture.js";
import { organizationId, seedOrganizations } from "../../organization/__tests__/support.js";
import { AUTO_CREATED_SESSION_SUBJECT } from "../../run/create-steps.js";
import { EVAL_CASES_BY_SESSION_SCAN_CAP } from "../constants.js";

const CAROL = "fake|carol";
const DAVE = "fake|dave";
const ORG = "case-sources-org";
const EMPTY_ORG = "case-sources-empty";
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

/** Saves a private one-turn conversation of `owner`'s, titled `subject`; its ended run's id. */
async function seedTurn(
  server: ComposedServer,
  orgId: string,
  sessionId: string,
  options: { readonly owner?: string; readonly subject?: string; readonly agentId?: string } = {},
): Promise<string> {
  const audit = options.owner === undefined ? undefined : { specAudit: { createdBy: { id: options.owner } } };
  await server.store.saveResource(
    ApiResourceKind.session,
    sessionId,
    SessionSchema,
    create(SessionSchema, {
      metadata: { id: sessionId, org: orgId },
      spec: { harness: Harness.STIGMER, subject: options.subject ?? "" },
      status: { audit },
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
      status: { phase: RunPhase.RUN_COMPLETED, audit, agentId: options.agentId ?? "" },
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

describe("an eval's case sources (built-in posture, composed server)", () => {
  let dir: string;
  let server: ComposedServer;
  let port: number;
  let orgId: string;
  let emptyOrgId: string;
  let carolId: string;
  let daveId: string;

  const asCarol = (): Transport => transportFor(port, fakeJwt(CAROL, "carol@example.com"));
  const asDave = (): Transport => transportFor(port, fakeJwt(DAVE, "dave@example.com"));
  const carolEvals = () => createClient(EvalCommandController, asCarol());
  const carolQuery = () => createClient(EvalQueryController, asCarol());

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
    const organizations = createClient(OrganizationCommandController, asCarol());
    const organization = (slug: string) =>
      organizations.create({ apiVersion: "tenancy.stigmer.ai/v1", kind: "Organization", metadata: { name: slug, slug, org: "" }, spec: { description: slug } });
    orgId = (await organization(ORG)).metadata!.id;
    emptyOrgId = (await organization(EMPTY_ORG)).metadata!.id;
    daveId = (await createClient(IdentityAccountCommandController, asDave()).provisionMyAccount({})).metadata!.id;
  });

  afterAll(async () => {
    await server.shutdown();
    rmSync(dir, { recursive: true, force: true });
  });

  it("names a case after its conversation, keeps its source in the eval, and lists it for the conversation", async () => {
    const runId = await seedTurn(server, orgId, "ses_titled", { owner: carolId, subject: TITLE });
    const slug = "budget-evals";
    await carolEvals().push({ org: ORG, slug, artifact: folder("first") });
    const added = await carolEvals().addCaseFromRun({ runId, eval: { slug } });

    expect(added.status?.cases.map((c) => c.caseName).sort()).toEqual(["first", "overall-budget-status-check"]);
    expect(added.status?.caseSources.map((s) => [s.caseName, s.runId, s.sessionId])).toEqual([
      ["overall-budget-status-check", runId, "ses_titled"],
    ]);
    expect(added.status?.caseSources[0]?.addedAt).toBeDefined();

    const listed = await carolQuery().listCasesBySession({ sessionId: "ses_titled" });
    expect(listed.entries.map((e) => [e.evalId, e.evalSlug, e.caseName, e.runId, e.latestEvalRunId])).toEqual([
      [added.metadata?.id, slug, "overall-budget-status-check", runId, ""],
    ]);
  });

  it("names a built case after the conversation's title, and after the request while the title is still the placeholder", async () => {
    const titled = await seedTurn(server, orgId, "ses_built_titled", { owner: carolId, subject: TITLE });
    expect((await carolQuery().buildCaseFromRun({ runId: titled })).caseName).toBe("overall-budget-status-check");
    const untitled = await seedTurn(server, orgId, "ses_placeholder", { owner: carolId, subject: AUTO_CREATED_SESSION_SUBJECT });
    expect((await carolQuery().buildCaseFromRun({ runId: untitled })).caseName).toBe("how-is-the-budget-doing-overall");
    const added = await carolEvals().addCaseFromRun({ runId: untitled, eval: { org: ORG, slug: "placeholder-evals" } });
    expect(added.status?.caseSources.map((s) => s.caseName)).toEqual(["how-is-the-budget-doing-overall"]);
  });

  it("keeps a source through a push that keeps its case and one of the same folder, and drops it with its case", async () => {
    const runId = await seedTurn(server, orgId, "ses_kept", { owner: carolId, subject: "Kept Through Pushes" });
    const slug = "kept-evals";
    const added = await carolEvals().addCaseFromRun({ runId, eval: { org: ORG, slug }, caseName: "kept" });
    expect(added.status?.caseSources.map((s) => s.caseName)).toEqual(["kept"]);

    // The CLI's pull, edit and push: the case's files and one more case.
    const withAnother = await carolEvals().push({ org: ORG, slug, artifact: folder("kept", "another") });
    expect(withAnother.status?.caseSources.map((s) => [s.caseName, s.runId])).toEqual([["kept", runId]]);
    const retagged = await carolEvals().push({ org: ORG, slug, artifact: folder("kept", "another"), tag: "stable" });
    expect(retagged.status?.caseSources.map((s) => s.caseName)).toEqual(["kept"]);
    const converged = await carolEvals().push({ org: ORG, slug, artifact: folder("kept", "another") });
    expect(converged.status?.caseSources.map((s) => s.caseName)).toEqual(["kept"]);

    const without = await carolEvals().push({ org: ORG, slug, artifact: folder("another") });
    expect(without.status?.caseSources).toEqual([]);
    expect((await carolQuery().listCasesBySession({ sessionId: "ses_kept" })).entries).toEqual([]);
  });

  it("refuses Dave the cases of Carol's private conversation, and leaves out of his own an eval he may not view", async () => {
    await seedTurn(server, orgId, "ses_carols_private", { owner: carolId });
    const dave = createClient(EvalQueryController, asDave());
    const refused = await failureOf(dave.listCasesBySession({ sessionId: "ses_carols_private" }));
    expect(refused.code).toBe(Code.PermissionDenied);
    expect(refused.rawMessage).toBe("unauthorized to list eval cases of session");

    const davesRun = await seedTurn(server, orgId, "ses_daves", { owner: daveId });
    const his = await createClient(EvalCommandController, asDave()).addCaseFromRun({ runId: davesRun, eval: { org: ORG, slug: "daves-evals" }, caseName: "his" });
    // A private eval of Carol's holding a source of Dave's conversation, as
    // a copy of his case she was given would leave it.
    const hers = await carolEvals().push({ org: ORG, slug: "carols-hidden", artifact: folder("his"), visibility: ApiResourceVisibility.visibility_private });
    const row = await server.store.getResource(ApiResourceKind.eval, hers.metadata!.id, EvalSchema);
    row.status!.caseSources = [create(EvalCaseSourceSchema, { caseName: "his", runId: davesRun, sessionId: "ses_daves", addedAt: timestampFromMs(Date.now()) })];
    await server.store.saveResource(ApiResourceKind.eval, hers.metadata!.id, EvalSchema, row);

    const listed = await dave.listCasesBySession({ sessionId: "ses_daves" });
    expect(listed.entries.map((e) => [e.evalId, e.caseName])).toEqual([[his.metadata?.id, "his"]]);
    expect((await carolQuery().getByReference({ org: ORG, slug: "carols-hidden" })).status?.caseSources).toHaveLength(1);
  });

  it("answers a conversation that is not there as not found, and one of an organization with no evals with nothing", async () => {
    const missing = await failureOf(carolQuery().listCasesBySession({ sessionId: "ses_01jzzzzzzzzzzzzzzzzzzzzzzz" }));
    expect(missing.code).toBe(Code.NotFound);
    await seedTurn(server, emptyOrgId, "ses_empty_org", { owner: carolId });
    expect((await carolQuery().listCasesBySession({ sessionId: "ses_empty_org" })).entries).toEqual([]);
  });
});

/** A logger that keeps its warnings and drops the rest. */
function warningsLogger(): { readonly logger: Logger; readonly warnings: Array<{ message: string; fields?: LogFields }> } {
  const warnings: Array<{ message: string; fields?: LogFields }> = [];
  return {
    warnings,
    logger: {
      debug: () => {},
      info: () => {},
      error: () => {},
      warn: (message, fields) => warnings.push({ message, fields }),
    },
  };
}

describe("an eval's case sources (trusted-local, composed server)", () => {
  let dir: string;
  let server: ComposedServer;
  let transport: Transport;
  let orgId: string;
  const logged = warningsLogger();

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "eval-case-sources-local-"));
    server = await composeServer({ config: loadConfig(baseConfig(dir)), logger: logged.logger, portOverride: 0, host: "127.0.0.1" });
    transport = transportFor(await server.start(), "");
    orgId = organizationId(await seedOrganizations(transport, ["local-org"]), "local-org");
  });

  afterAll(async () => {
    await server.shutdown();
    rmSync(dir, { recursive: true, force: true });
  });

  /** Saves an eval run of `agentId` created at `atMs`. */
  async function seedEvalRun(
    id: string,
    agentId: string,
    atMs: number,
    shape: { readonly ran?: { readonly evalId: string; readonly caseName: string }; readonly asked?: { readonly evalId: string; readonly glob: string } },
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
          ...(shape.asked === undefined ? {} : { cases: [{ source: { case: "eval", value: { id: shape.asked.evalId } } }], caseGlob: shape.asked.glob }),
        },
        status: {
          audit,
          phase: shape.ran === undefined ? EvalRunPhase.pending : EvalRunPhase.completed,
          evals: shape.ran === undefined ? [] : [{ evalId: shape.ran.evalId, cases: [{ caseName: shape.ran.caseName }] }],
        },
      }),
    );
  }

  it("finds each case's newest eval run on its agent: finished, or pending and asked for", async () => {
    const evals = createClient(EvalCommandController, transport);
    const query = createClient(EvalQueryController, transport);
    const finishedRun = await seedTurn(server, orgId, "ses_latest", { agentId: "agt_budget", subject: "Budget" });
    const evalResource = await evals.addCaseFromRun({ runId: finishedRun, eval: { org: orgId, slug: "latest-evals" }, caseName: "finished" });
    const evalId = evalResource.metadata!.id;
    const base = Date.parse("2026-12-01T00:00:00Z");
    await seedEvalRun("evr_old", "agt_budget", base, { ran: { evalId, caseName: "finished" } });
    await seedEvalRun("evr_new", "agt_budget", base + 60_000, { ran: { evalId, caseName: "finished" } });
    await seedEvalRun("evr_other_case", "agt_budget", base + 120_000, { ran: { evalId, caseName: "another" } });
    await seedEvalRun("evr_other_agent", "agt_other", base + 180_000, { ran: { evalId, caseName: "finished" } });

    const listed = await query.listCasesBySession({ sessionId: "ses_latest" });
    expect(listed.entries.map((e) => [e.caseName, e.latestEvalRunId])).toEqual([["finished", "evr_new"]]);

    await seedEvalRun("evr_pending", "agt_budget", base + 240_000, { asked: { evalId, glob: "fin*" } });
    expect((await query.listCasesBySession({ sessionId: "ses_latest" })).entries[0]?.latestEvalRunId).toBe("evr_pending");

    const noneRun = await seedTurn(server, orgId, "ses_no_eval_run", { agentId: "agt_budget" });
    await evals.addCaseFromRun({ runId: noneRun, eval: { org: orgId, slug: "latest-evals" }, caseName: "never-ran" });
    expect((await query.listCasesBySession({ sessionId: "ses_no_eval_run" })).entries.map((e) => [e.caseName, e.latestEvalRunId])).toEqual([["never-ran", ""]]);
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

  it("lists a conversation's cases newest first, says a gone conversation is not found, and a gone run has no eval run", async () => {
    const query = createClient(EvalQueryController, transport);
    const evals = createClient(EvalCommandController, transport);
    expect((await failureOf(query.listCasesBySession({ sessionId: "ses_never_was" }))).code).toBe(Code.NotFound);

    const runId = await seedTurn(server, orgId, "ses_two_cases", { agentId: "agt_two" });
    await evals.addCaseFromRun({ runId, eval: { org: orgId, slug: "two-first" }, caseName: "older" });
    await evals.addCaseFromRun({ runId, eval: { org: orgId, slug: "two-second" }, caseName: "newer" });
    expect((await query.listCasesBySession({ sessionId: "ses_two_cases" })).entries.map((e) => [e.evalSlug, e.caseName])).toEqual([
      ["two-second", "newer"],
      ["two-first", "older"],
    ]);

    await server.store.deleteResource(ApiResourceKind.run, runId);
    expect((await query.listCasesBySession({ sessionId: "ses_two_cases" })).entries.map((e) => e.latestEvalRunId)).toEqual(["", ""]);
  });

  it("answers a fault reading the evals, a case's run or its agent's eval runs as internal", async () => {
    const query = createClient(EvalQueryController, transport);
    const runId = await seedTurn(server, orgId, "ses_faults", { agentId: "agt_faults" });
    await createClient(EvalCommandController, transport).addCaseFromRun({ runId, eval: { org: orgId, slug: "fault-evals" }, caseName: "faulted" });
    const list = () => query.listCasesBySession({ sessionId: "ses_faults" });
    expect((await failureOf(withFailingQuery(ApiResourceKind.eval, list))).code).toBe(Code.Internal);
    expect((await failureOf(withFailingRead(ApiResourceKind.run, list))).code).toBe(Code.Internal);
    expect((await failureOf(withFailingQuery(ApiResourceKind.eval_run, list))).code).toBe(Code.Internal);
  });

  it("reads at most the scan's cap of an organization's evals, says so once, and answers from the newest", async () => {
    const scanOrgId = organizationId(await seedOrganizations(transport, ["scan-org"]), "scan-org");
    const runId = await seedTurn(server, scanOrgId, "ses_scan", { subject: "Scan" });
    const evals = createClient(EvalCommandController, transport);
    const holding = await evals.addCaseFromRun({ runId, eval: { org: scanOrgId, slug: "holds-the-case" }, caseName: "scanned" });
    const later = Date.now() + 60_000;
    for (let i = 0; i < EVAL_CASES_BY_SESSION_SCAN_CAP; i += 1) {
      const id = `evl_filler_${String(i).padStart(4, "0")}`;
      await server.store.saveResource(
        ApiResourceKind.eval,
        id,
        EvalSchema,
        create(EvalSchema, {
          metadata: { id, name: id, slug: id.replaceAll("_", "-"), org: scanOrgId },
          status: { audit: { specAudit: { createdAt: timestampFromMs(later + i) } } },
        }),
      );
    }
    const before = logged.warnings.length;
    const listed = await createClient(EvalQueryController, transport).listCasesBySession({ sessionId: "ses_scan" });
    // The eval holding the case is the oldest, past the cap.
    expect(listed.entries).toEqual([]);
    const warned = logged.warnings.slice(before).filter((w) => w.message.startsWith("eval cases of a session"));
    expect(warned.map((w) => w.fields)).toEqual([{ org: scanOrgId, cap: EVAL_CASES_BY_SESSION_SCAN_CAP }]);
    expect(holding.status?.caseSources).toHaveLength(1);
  }, 60_000);
});

describe("an eval's case sources under a composed read scope that rules only organization lists", () => {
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
    // As the hosted edition's scope does, this one answers the kinds an
    // organization list serves and refuses any other.
    const scope: ListReadScope = {
      authorizedResourceIds: () => Promise.reject(new Error("not asked here")),
      restrictListEntries(_caller, kind, entries) {
        offered.push(kind);
        if (kind !== ApiResourceKind.eval) {
          return Promise.reject(new Error(`ListReadScope asked for unruled kind ${ApiResourceKind[kind]}`));
        }
        return Promise.resolve(new Set(entries.map((entry) => entry.id)));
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

  /** Saves a finished eval run of `agentId`, created `minutesAgo` before now, that ran each named case of the eval. */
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

  /** A conversation with a case added to `slug`, its eval's id. */
  async function conversationWithCase(sessionId: string, agentId: string, slug: string, caseName: string): Promise<string> {
    const runId = await seedTurn(server, orgId, sessionId, { agentId });
    const added = await createClient(EvalCommandController, asCarol()).addCaseFromRun({ runId, eval: { org: "scoped-org", slug }, caseName });
    return added.metadata!.id;
  }

  const listed = (sessionId: string) => createClient(EvalQueryController, asCarol()).listCasesBySession({ sessionId });

  it("lists a conversation's case and finds its eval run, never offering eval runs to the scope", async () => {
    const evalId = await conversationWithCase("ses_scoped", "agt_scoped", "scoped-evals", "scoped");
    await seedRanEvalRun("evr_scoped", "agt_scoped", 1, evalId, ["scoped"]);
    offered.length = 0;
    const answer = await listed("ses_scoped");
    expect(answer.entries.map((e) => [e.evalSlug, e.caseName, e.latestEvalRunId])).toEqual([["scoped-evals", "scoped", "evr_scoped"]]);
    expect(offered).toEqual([ApiResourceKind.eval]);
  });

  it("skips an eval run the caller may not view for an older one they may, and answers none when every one is denied", async () => {
    const evalId = await conversationWithCase("ses_denied", "agt_denied", "denied-evals", "denied");
    await seedRanEvalRun("evr_denied_old", "agt_denied", 30, evalId, ["denied"]);
    await seedRanEvalRun("evr_denied_new", "agt_denied", 10, evalId, ["denied"]);
    deniedEvalRuns.add("evr_denied_new");
    expect((await listed("ses_denied")).entries.map((e) => e.latestEvalRunId)).toEqual(["evr_denied_old"]);
    deniedEvalRuns.add("evr_denied_old");
    expect((await listed("ses_denied")).entries.map((e) => e.latestEvalRunId)).toEqual([""]);
  });

  it("asks about an eval run once however many of the conversation's cases it ran", async () => {
    const runId = await seedTurn(server, orgId, "ses_shared", { agentId: "agt_shared" });
    const evals = createClient(EvalCommandController, asCarol());
    await evals.addCaseFromRun({ runId, eval: { org: "scoped-org", slug: "shared-evals" }, caseName: "first" });
    const evalId = (await evals.addCaseFromRun({ runId, eval: { org: "scoped-org", slug: "shared-evals" }, caseName: "second" })).metadata!.id;
    await seedRanEvalRun("evr_shared", "agt_shared", 1, evalId, ["first", "second"]);
    askedEvalRuns.length = 0;
    expect((await listed("ses_shared")).entries.map((e) => [e.caseName, e.latestEvalRunId])).toEqual([
      ["second", "evr_shared"],
      ["first", "evr_shared"],
    ]);
    expect(askedEvalRuns).toEqual(["evr_shared"]);
  });
});
