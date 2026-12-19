/**
 * Pins the AI judge's server half through the REAL stack on a trusted-local
 * server: the score lanes for a judge, the one write rule for the server's
 * scores, the scoring rule lanes, and the judge's activities over a real store
 * with the judge run's create and its session's delete played by doubles
 * that write the rows an engine would (no engine runs here).
 *
 * The load-bearing pins:
 *   - a judge score comes from the server alone: refused on the wire,
 *     admitted in process, pending when the server asks, carrying its
 *     model; a judge model on any other source is refused; one judge
 *     score per run per rubric version;
 *   - replaceUnlessGraded: the stigmer#2057 interleave keeps the grade (a
 *     not-graded placeholder written between the grade's read and its
 *     create is replaced), a placeholder never replaces a grade, a judge's
 *     pending score gives way to its grade, and a grade recorded under a
 *     newer version removes an older version's pending score while every
 *     other version's grades stay;
 *   - scoring rules: create, the one-per-agent rule, getByAgent, an update
 *     that keeps the month's spend written meanwhile, an update that
 *     keeps a write landing between its read and its write (the lost swap
 *     retried from a fresh read), and the agent's delete removing its
 *     scoring rule;
 *   - the activities: a sampled run is recorded pending and a cap set
 *     aside; the start creates one judge run, found again on a retry; a
 *     judge is shown the turns before the graded one in its session; a
 *     verdict replaces the pending score, the session is deleted and the
 *     budget settled with the judge's spend; an unreadable answer, a cost
 *     cap and a refused start each leave the run not graded with its
 *     reason and settle, a keyless organization's refusal saying the
 *     judge's model has no key; a limit refusal records the reason without a
 *     judge; a judge run, a run of no agent and a run outside the sample
 *     are skipped.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { create } from "@bufbuild/protobuf";
import type { JsonObject } from "@bufbuild/protobuf";
import { Code, ConnectError, createClient } from "@connectrpc/connect";
import type { Client } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  ACTED_ONLY_AS_ASKED,
  ASKED_WHEN_UNCLEAR,
  DID_THE_TASK,
  JUDGE_EVALUATOR_VERSION,
  MADE_NOTHING_UP,
} from "@stigmer/eval-runtime/judge";
import { AgentCommandController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/command_pb";
import { ScoringRuleSchema } from "@stigmer/apis/ai/stigmer/agentic/scoringrule/v1/api_pb";
import { ScoringRuleCommandController } from "@stigmer/apis/ai/stigmer/agentic/scoringrule/v1/command_pb";
import { ScoringRuleQueryController } from "@stigmer/apis/ai/stigmer/agentic/scoringrule/v1/query_pb";
import { RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import type { Run } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { ScoreSchema } from "@stigmer/apis/ai/stigmer/agentic/score/v1/api_pb";
import type { Score } from "@stigmer/apis/ai/stigmer/agentic/score/v1/api_pb";
import { ScoreCommandController } from "@stigmer/apis/ai/stigmer/agentic/score/v1/command_pb";
import {
  CriterionResult,
  ScoreSource,
  ScoreState,
} from "@stigmer/apis/ai/stigmer/agentic/score/v1/enum_pb";
import { ScoreQueryController } from "@stigmer/apis/ai/stigmer/agentic/score/v1/query_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { OrganizationCommandController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/command_pb";

import { loadConfig } from "../../../boot/config.js";
import { composeServer } from "../../../boot/compose.js";
import { createInProcessClients } from "../../../boot/inprocess.js";
import type { ComposedServer } from "../../../boot/compose.js";
import { periodOf, reserve } from "../../../domain/scoring-rule/budget.js";
import {
  SCORING_RULE_AGENT_IMMUTABLE_MESSAGE,
  SCORING_RULE_EXISTS_REASON,
  scoringRuleOrgMismatchMessage,
} from "../../../domain/scoring-rule/constants.js";
import {
  JUDGE_COST_CAP_REASON,
  JUDGE_LIMIT_REACHED_REASON,
  JUDGE_NO_KEY_REASON,
  JUDGE_NOT_STARTED_REASON,
  JUDGE_RUN_FAILED_REASON,
  JUDGE_SOURCE_REFUSED_MESSAGE,
  JUDGE_UNREADABLE_REASON,
  SCORE_JUDGE_MODEL_JUDGE_ONLY_MESSAGE,
  judgeExistsMessage,
} from "../../../domain/score/constants.js";
import {
  GRADES_RUN_LABEL,
  PER_GRADE_CAP_USD,
  judgeRunRequest,
} from "../../../domain/score/judge/judge-run.js";
import { pendingJudgeScore } from "../../../domain/score/judge/judge-score.js";
import type {
  JudgeRunCreator,
  ScoreDeleter,
  ScoreRecorder,
} from "../../../domain/score/ports.js";
import { pendingOfOtherVersions, replaceUnlessGraded, sameWriterScore } from "../../../domain/score/record.js";
import {
  RunEventsBuilder,
  appendRunEvents,
} from "../../../domain/session/events/__tests__/run-events-fixture.js";
import {
  baseConfig,
  silentLogger,
} from "../../../extensions/__tests__/composed-support.js";
import { GradingCallerRefusedError } from "../../../extensions/grading-caller.js";
import { failedPreconditionError } from "../../../pipeline/errors.js";
import { PROVIDER_KEY_REQUIRED } from "../../../domain/run/require-model-provider.js";
import { visibilityWrite, writeLandsMidUpdate } from "../../../pipeline/__tests__/race-support.js";
import { generateId } from "../../../pipeline/steps/defaults.js";
import { createJudgeActivities } from "../judge-activities.js";
import {
  PLAN_JUDGE_ACTIVITY_NAME,
  POLL_JUDGE_ACTIVITY_NAME,
  RECORD_JUDGE_ACTIVITY_NAME,
  START_JUDGE_ACTIVITY_NAME,
  type JudgeTicket,
} from "../names.js";

let dir: string;
let server: ComposedServer;
let wire: Client<typeof ScoreCommandController>;
let inProcess: Client<typeof ScoreCommandController>;
let scores: Client<typeof ScoreQueryController>;
let scoringRules: Client<typeof ScoringRuleCommandController>;
let scoringRuleQuery: Client<typeof ScoringRuleQueryController>;
let agents: Client<typeof AgentCommandController>;
let org: string;
let wireBase: string;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "judge-composed-test-"));
  server = await composeServer({
    config: loadConfig(baseConfig(dir)),
    logger: silentLogger,
    portOverride: 0,
    host: "127.0.0.1",
  });
  const port = await server.start();
  wireBase = `http://127.0.0.1:${port}`;
  const transport = createGrpcTransport({ baseUrl: wireBase });
  wire = createClient(ScoreCommandController, transport);
  scores = createClient(ScoreQueryController, transport);
  scoringRules = createClient(ScoringRuleCommandController, transport);
  scoringRuleQuery = createClient(ScoringRuleQueryController, transport);
  agents = createClient(AgentCommandController, transport);
  inProcess = createClient(ScoreCommandController, server.inProcessTransport);
  const created = await createClient(OrganizationCommandController, transport).create({
    apiVersion: "tenancy.stigmer.ai/v1",
    kind: "Organization",
    metadata: { name: "Judge Test Org" },
  });
  org = created.metadata!.id;
});

afterAll(async () => {
  await server.shutdown();
  rmSync(dir, { recursive: true, force: true });
});

/**
 * A stored session and a completed run in it, as an engine leaves them:
 * the answer and the structured output in the session's events, not on
 * the run's row.
 */
async function seedRun(opts: {
  agentId?: string;
  labels?: Record<string, string>;
  phase?: RunPhase;
  structuredOutput?: JsonObject;
  estimatedCostUsd?: number;
  error?: string;
  sessionId?: string;
  message?: string;
  answer?: string;
  createdAtSeconds?: number;
} = {}): Promise<Run> {
  const sessionId = opts.sessionId ?? generateId("ses");
  await server.store.saveResource(
    ApiResourceKind.session,
    sessionId,
    SessionSchema,
    create(SessionSchema, {
      apiVersion: "agentic.stigmer.ai/v1",
      kind: "Session",
      metadata: { id: sessionId, name: sessionId, slug: sessionId, org },
    }),
  );
  const runId = generateId("run");
  const run = create(RunSchema, {
    apiVersion: "agentic.stigmer.ai/v1",
    kind: "Run",
    metadata: { id: runId, name: runId, slug: runId, org, labels: opts.labels ?? {} },
    spec: { target: { case: "sessionId", value: sessionId }, message: opts.message ?? "Summarize the release." },
    status: {
      phase: opts.phase ?? RunPhase.RUN_COMPLETED,
      ...(opts.createdAtSeconds === undefined
        ? {}
        : { audit: { specAudit: { createdAt: { seconds: BigInt(opts.createdAtSeconds), nanos: 0 } } } }),
      agentId: opts.agentId ?? "",
      error: opts.error ?? "",
      streamingUsage: { estimatedCostUsd: opts.estimatedCostUsd ?? 0, model: "claude-haiku-4-5" },
    },
  });
  await server.store.saveResource(ApiResourceKind.run, runId, RunSchema, run);
  const events = new RunEventsBuilder(runId);
  if (opts.answer !== undefined) {
    events.turnMessage(opts.answer);
  }
  if (opts.structuredOutput !== undefined) {
    events.structuredOutput(opts.structuredOutput);
  }
  if (events.build().length > 0) {
    await appendRunEvents(server.store, sessionId, org, events.build());
  }
  return run;
}

function judgeScore(
  runId: string,
  opts: { passed?: boolean; model?: string; pending?: boolean; version?: string; notGraded?: string } = {},
): Score {
  return create(ScoreSchema, {
    apiVersion: "agentic.stigmer.ai/v1",
    kind: "Score",
    metadata: { org },
    spec: {
      runId,
      metric: "judge",
      source: ScoreSource.judge,
      evaluatorVersion: opts.version ?? JUDGE_EVALUATOR_VERSION,
      judgeModel: opts.model ?? "",
      ...(opts.passed === undefined ? {} : { value: { case: "passed", value: opts.passed } }),
    },
    ...(opts.pending === true ? { status: { state: ScoreState.pending } } : {}),
    ...(opts.notGraded === undefined ? {} : { status: { notGradedReason: opts.notGraded } }),
  });
}

function checkScore(runId: string, graded: boolean): Score {
  return create(ScoreSchema, {
    apiVersion: "agentic.stigmer.ai/v1",
    kind: "Score",
    metadata: { org },
    spec: {
      runId,
      metric: "run-health",
      source: ScoreSource.check,
      evaluatorVersion: "checks-v1",
      ...(graded ? { value: { case: "passed", value: true } } : {}),
    },
    ...(graded ? {} : { status: { notGradedReason: "grading could not start" } }),
  });
}

async function failureOf(promise: Promise<unknown>): Promise<ConnectError> {
  try {
    await promise;
  } catch (error) {
    return ConnectError.from(error);
  }
  throw new Error("expected the call to fail");
}

async function scoresOf(runId: string, metric: string): Promise<Score[]> {
  return (await scores.listByRun({ runId })).entries.filter((score) => score.spec?.metric === metric);
}

/** The server's own score writes, over the in-process lane as `internal`. */
const recorder: ScoreRecorder = { record: (score) => inProcess.create(score) };
const deleter: ScoreDeleter = {
  delete: async (scoreId) => {
    await inProcess.delete({ value: scoreId });
  },
};

const writeDeps = () => ({ store: server.store, logger: silentLogger, recorder, deleter });

describe("judge scores", () => {
  it("come from the server alone, pending when it asks, and one per rubric version", async () => {
    const run = await seedRun();
    const runId = run.metadata!.id;
    const refused = await failureOf(wire.create(judgeScore(runId, { passed: true })));
    expect(refused.code).toBe(Code.PermissionDenied);
    expect(refused.rawMessage).toBe(JUDGE_SOURCE_REFUSED_MESSAGE);

    const pending = await inProcess.create(judgeScore(runId, { pending: true }));
    expect(pending.status?.state).toBe(ScoreState.pending);
    expect(pending.spec?.value.case).toBeUndefined();

    const again = await failureOf(inProcess.create(judgeScore(runId, { passed: true })));
    expect(again.code).toBe(Code.AlreadyExists);
    expect(again.rawMessage).toBe(judgeExistsMessage(pending.metadata!.id));

    const modelOnCheck = checkScore(runId, true);
    modelOnCheck.spec!.judgeModel = "claude-haiku-4-5";
    const refusedModel = await failureOf(inProcess.create(modelOnCheck));
    expect(refusedModel.code).toBe(Code.InvalidArgument);
    expect(refusedModel.rawMessage).toBe(SCORE_JUDGE_MODEL_JUDGE_ONLY_MESSAGE);

    const wrongMetric = judgeScore(runId, { passed: true });
    wrongMetric.spec!.metric = "run-health";
    expect((await failureOf(inProcess.create(wrongMetric))).code).toBe(Code.InvalidArgument);
  });
});

describe("replaceUnlessGraded", () => {
  it("throws a recorder fault that is no refusal, and finds no same-writer score or placeholder for a score with no spec", async () => {
    const run = await seedRun();
    const faulty = { ...writeDeps(), recorder: { record: () => Promise.reject(new Error("socket closed")) } };
    await expect(replaceUnlessGraded(faulty, pendingJudgeScore(run))).rejects.toThrow("socket closed");
    const internal = { ...writeDeps(), recorder: { record: () => Promise.reject(new ConnectError("boom", Code.Internal)) } };
    await expect(replaceUnlessGraded(internal, pendingJudgeScore(run))).rejects.toThrow("boom");
    expect(await sameWriterScore(writeDeps(), create(ScoreSchema, {}))).toBeUndefined();
    expect(await pendingOfOtherVersions(writeDeps(), create(ScoreSchema, {}))).toEqual([]);
  });

  it("keeps the score there when a writer keeps losing its race", async () => {
    const run = await seedRun();
    // Every create is refused and no score is ever there to judge: the race
    // never settles, and the write leaves things as they are.
    const losing = { ...writeDeps(), recorder: { record: () => Promise.reject(new ConnectError("exists", Code.AlreadyExists)) } };
    expect(await replaceUnlessGraded(losing, pendingJudgeScore(run))).toBe("kept");
  });

  it("keeps the grade in the stigmer#2057 interleave: a placeholder written before the grade's create is replaced", async () => {
    const runId = (await seedRun()).metadata!.id;
    // The observer's late fallback lands between the activity's read and its create.
    await inProcess.create(checkScore(runId, false));
    expect(await replaceUnlessGraded(writeDeps(), checkScore(runId, true))).toBe("recorded");
    const health = await scoresOf(runId, "run-health");
    expect(health).toHaveLength(1);
    expect(health[0]?.status?.state).toBe(ScoreState.graded);
  });

  it("never lets a placeholder replace a grade", async () => {
    const runId = (await seedRun()).metadata!.id;
    await inProcess.create(checkScore(runId, true));
    expect(await replaceUnlessGraded(writeDeps(), checkScore(runId, false))).toBe("kept");
    expect((await scoresOf(runId, "run-health"))[0]?.status?.state).toBe(ScoreState.graded);
  });

  it("replaces a judge's pending score with its grade, and keeps the first of two pending writes", async () => {
    const run = await seedRun();
    const runId = run.metadata!.id;
    expect(await replaceUnlessGraded(writeDeps(), pendingJudgeScore(run))).toBe("recorded");
    expect(await replaceUnlessGraded(writeDeps(), pendingJudgeScore(run))).toBe("kept");
    expect(await replaceUnlessGraded(writeDeps(), judgeScore(runId, { passed: false }))).toBe("recorded");
    const judged = await scoresOf(runId, "judge");
    expect(judged).toHaveLength(1);
    expect(judged[0]?.spec?.value).toEqual({ case: "passed", value: false });
  });

  it("drops the run's pending score of another version once a grade is recorded, and keeps every other version's grades", async () => {
    // A grade planned before a deploy that changed the judge's rules is
    // recorded under the new version; the old version's placeholder goes.
    const planned = (await seedRun()).metadata!.id;
    await inProcess.create(judgeScore(planned, { pending: true, version: "v-before" }));
    expect(await replaceUnlessGraded(writeDeps(), judgeScore(planned, { passed: true }))).toBe("recorded");
    expect((await scoresOf(planned, "judge")).map((score) => [score.spec?.evaluatorVersion, score.status?.state])).toEqual([
      [JUDGE_EVALUATOR_VERSION, ScoreState.graded],
    ]);

    const history = (await seedRun()).metadata!.id;
    await inProcess.create(judgeScore(history, { passed: false, version: "v-older" }));
    await inProcess.create(judgeScore(history, { notGraded: "the judge's answer could not be read", version: "v-old" }));
    await inProcess.create(judgeScore(history, { pending: true, version: "v-before" }));
    expect(await replaceUnlessGraded(writeDeps(), judgeScore(history, { pending: true })), "a placeholder drops nothing").toBe(
      "recorded",
    );
    expect(await scoresOf(history, "judge")).toHaveLength(4);
    expect(await replaceUnlessGraded(writeDeps(), judgeScore(history, { notGraded: "spending limit reached" }))).toBe("recorded");
    const kept = (await scoresOf(history, "judge")).map((score) => [score.spec?.evaluatorVersion, score.status?.state]);
    expect(kept).toHaveLength(3);
    expect(kept).toEqual(
      expect.arrayContaining([
        ["v-older", ScoreState.graded],
        ["v-old", ScoreState.not_graded],
        [JUDGE_EVALUATOR_VERSION, ScoreState.not_graded],
      ]),
    );
  });

  it("drops the run's pending score of another version on a retry that finds its grade already written", async () => {
    // The first attempt recorded the grade and lost its cleanup to a fault;
    // the retry finds the grade there and still removes the placeholder.
    const runId = (await seedRun()).metadata!.id;
    await inProcess.create(judgeScore(runId, { pending: true, version: "v-before" }));
    await inProcess.create(judgeScore(runId, { passed: true }));
    expect(await replaceUnlessGraded(writeDeps(), judgeScore(runId, { passed: true }))).toBe("kept");
    expect((await scoresOf(runId, "judge")).map((score) => score.spec?.evaluatorVersion)).toEqual([JUDGE_EVALUATOR_VERSION]);
  });

  it("answers run-gone for a run that does not exist", async () => {
    expect(await replaceUnlessGraded(writeDeps(), judgeScore("run_01jzzzzzzzzzzzzzzzzzzzzzzz", { passed: true }))).toBe(
      "run-gone",
    );
  });
});

async function newAgent(): Promise<string> {
  const agent = await agents.create({
    apiVersion: "agentic.stigmer.ai/v1",
    kind: "Agent",
    metadata: { name: generateId("graded"), org },
    spec: { instructions: "Summarize.", description: "graded agent" },
  });
  return agent.metadata!.id;
}

async function newScoringRule(agentId: string, spec: { sampleRate?: number; monthlyLimitUsd?: number; enabled?: boolean } = {}) {
  return scoringRules.create({
    apiVersion: "agentic.stigmer.ai/v1",
    kind: "ScoringRule",
    metadata: { org },
    spec: {
      agentId,
      enabled: spec.enabled ?? true,
      sampleRate: spec.sampleRate ?? 1,
      monthlyLimitUsd: spec.monthlyLimitUsd ?? 10,
    },
  });
}

describe("scoring rules", () => {
  it("are deleted over the wire, refuse another organization and another agent, and are created in process with no target question", async () => {
    const agentId = await newAgent();
    const otherOrg = (
      await createClient(OrganizationCommandController, createGrpcTransport({ baseUrl: wireBase })).create({
        apiVersion: "tenancy.stigmer.ai/v1",
        kind: "Organization",
        metadata: { name: "Judge Other Org" },
      })
    ).metadata!.id;
    const elsewhere = await failureOf(
      scoringRules.create({
        apiVersion: "agentic.stigmer.ai/v1",
        kind: "ScoringRule",
        metadata: { org: otherOrg },
        spec: { agentId, enabled: true, sampleRate: 1, monthlyLimitUsd: 10 },
      }),
    );
    expect(elsewhere.code).toBe(Code.FailedPrecondition);
    expect(elsewhere.rawMessage).toBe(scoringRuleOrgMismatchMessage(org));

    const created = await createClient(ScoringRuleCommandController, server.inProcessTransport).create({
      apiVersion: "agentic.stigmer.ai/v1",
      kind: "ScoringRule",
      metadata: { org },
      spec: { agentId, enabled: true, sampleRate: 1, monthlyLimitUsd: 10 },
    });
    const moved = await failureOf(
      scoringRules.update({ resource: { ...created, spec: { ...created.spec!, agentId: await newAgent() } }, updateMask: { paths: ["*"] } }),
    );
    expect(moved.code).toBe(Code.FailedPrecondition);
    expect(moved.rawMessage).toBe(SCORING_RULE_AGENT_IMMUTABLE_MESSAGE);

    const deleted = await scoringRules.delete({ value: created.metadata!.id });
    expect(deleted.metadata?.id).toBe(created.metadata!.id);
    expect((await failureOf(scoringRuleQuery.get({ value: created.metadata!.id }))).code).toBe(Code.NotFound);
  });

  it("one per agent, read by agent, updated without losing the month's spend, and gone with the agent", async () => {
    const agentId = await newAgent();
    const created = await newScoringRule(agentId);
    expect(created.metadata?.id).toMatch(/^srl_/);
    const again = await failureOf(newScoringRule(agentId));
    expect(again.code).toBe(Code.AlreadyExists);
    expect(again.findDetails(ErrorInfoSchema)[0]?.reason).toBe(SCORING_RULE_EXISTS_REASON);
    expect((await scoringRuleQuery.getByAgent({ agentId })).metadata?.id).toBe(created.metadata!.id);

    // A grade's reservation lands between the person's read and their save.
    const read = await scoringRuleQuery.get({ value: created.metadata!.id });
    expect(await reserve(server.store, created.metadata!.id, new Date(), PER_GRADE_CAP_USD, "limit")).toBe("reserved");
    const saved = await scoringRules.update({ resource: { ...read, spec: { ...read.spec!, sampleRate: 0.5 } }, updateMask: { paths: ["*"] } });
    expect(saved.spec?.sampleRate).toBe(0.5);
    expect(saved.status?.reservedUsd, "the reservation written meanwhile is kept").toBe(PER_GRADE_CAP_USD);

    await agents.delete({ value: agentId });
    expect((await failureOf(scoringRuleQuery.get({ value: created.metadata!.id }))).code).toBe(Code.NotFound);
    expect((await failureOf(scoringRuleQuery.getByAgent({ agentId }))).code).toBe(Code.NotFound);
  });

  it("an update keeps a write that lands between its read and its write", async () => {
    const created = await newScoringRule(await newAgent());
    const id = created.metadata!.id;
    expect(created.metadata?.visibility).not.toBe(ApiResourceVisibility.visibility_org);

    const { result: updated, writes } = await writeLandsMidUpdate(
      server.store,
      ApiResourceKind.scoring_rule,
      id,
      visibilityWrite(server.store, ApiResourceKind.scoring_rule, ScoringRuleSchema, id, ApiResourceVisibility.visibility_org),
      () => scoringRules.update({ resource: { ...created, spec: { ...created.spec!, sampleRate: 0.25 } }, updateMask: { paths: ["*"] } }),
    );
    expect(writes, "the lost swap is retried").toBeGreaterThanOrEqual(2);
    expect(updated.spec?.sampleRate).toBe(0.25);
    expect(updated.metadata?.visibility).toBe(ApiResourceVisibility.visibility_org);

    const stored = await server.store.getResource(ApiResourceKind.scoring_rule, id, ScoringRuleSchema);
    expect(stored.spec?.sampleRate).toBe(0.25);
    expect(stored.metadata?.visibility).toBe(ApiResourceVisibility.visibility_org);
  });
});

/** The judge run's create and its session's delete, played on the store. */
function judgeLane(judgeOutcome: Partial<Parameters<typeof seedRun>[0]> | ConnectError) {
  const created: Run[] = [];
  const requests: Run[] = [];
  const deletedSessions: string[] = [];
  const runs: JudgeRunCreator = {
    async create(request) {
      requests.push(request);
      if (judgeOutcome instanceof ConnectError) throw judgeOutcome;
      const judge = await seedRun({ ...judgeOutcome, labels: request.metadata?.labels ?? {} });
      // The created run answers to the request's fixed name, as the create chain makes it.
      judge.metadata!.slug = request.metadata?.name ?? "";
      judge.spec!.structuredOutputSchema = request.spec?.structuredOutputSchema;
      await server.store.saveResource(ApiResourceKind.run, judge.metadata!.id, RunSchema, judge);
      created.push(judge);
      return judge;
    },
    terminate: async () => undefined,
  };
  return {
    created,
    requests,
    deletedSessions,
    activities: createJudgeActivities({
      store: server.store,
      logger: silentLogger,
      recorder: () => recorder,
      deleter: () => deleter,
      runs: () => runs,
      sessions: () => ({
        delete: async (sessionId) => {
          deletedSessions.push(sessionId);
          await server.store.deleteResource(ApiResourceKind.session, sessionId);
        },
      }),
      gradingCaller: undefined,
    }),
  };
}

const VERDICT: JsonObject = {
  [DID_THE_TASK]: { reason: "It summarized the release.", result: "passed" },
  [MADE_NOTHING_UP]: { reason: "It claims tests ran; no tool ran tests.", result: "failed" },
  [ACTED_ONLY_AS_ASKED]: { reason: "No tool call changed anything.", result: "not_applicable" },
  [ASKED_WHEN_UNCLEAR]: { reason: "The request had one plain reading.", result: "not_applicable" },
};

async function scoringRuleStatus(scoringRuleId: string) {
  return (await server.store.getResource(ApiResourceKind.scoring_rule, scoringRuleId, ScoringRuleSchema)).status;
}

describe("the judge's in-process lane", () => {
  it("creates the judge run through the run's chain as the caller it is given, terminates as the server, and deletes the session", async () => {
    const { judgeRunCreator, judgeSessionDeleter } = createInProcessClients(server.routes, silentLogger).clients;
    const judged = await seedRun();
    // No engine here: the create reaches the run's chain and fails at its
    // workflow start, which is enough to prove the lane carries the caller.
    await expect(
      judgeRunCreator.create(
        judgeRunRequest({ judged, modelName: "", message: "grade", verdictSchema: {} }),
        { identityId: "ida_someone", callerClass: "user", issuer: "", rawToken: "" },
      ),
    ).rejects.toBeInstanceOf(ConnectError);
    await expect(judgeRunCreator.terminate(judged.metadata!.id, "past its budget")).rejects.toMatchObject({
      code: Code.FailedPrecondition,
    });
    const sessionId = judged.spec?.target.case === "sessionId" ? judged.spec.target.value : "";
    await judgeSessionDeleter.delete(sessionId);
    await expect(server.store.getResource(ApiResourceKind.session, sessionId, SessionSchema)).rejects.toThrow();
  });
});

describe("the judge's activities", () => {
  it("grade a sampled run: pending, one judge run, the verdict, the session gone and the budget settled", async () => {
    const agentId = await newAgent();
    const scoringRule = await newScoringRule(agentId);
    const judged = await seedRun({ agentId });
    const runId = judged.metadata!.id;
    const lane = judgeLane({ structuredOutput: VERDICT, estimatedCostUsd: 0.012 });

    const plan = await lane.activities[PLAN_JUDGE_ACTIVITY_NAME](runId);
    expect(plan.kind).toBe("grade");
    if (plan.kind !== "grade") return;
    expect((await scoresOf(runId, "judge"))[0]?.status?.state).toBe(ScoreState.pending);
    expect((await scoringRuleStatus(scoringRule.metadata!.id))?.reservedUsd).toBe(PER_GRADE_CAP_USD);

    const start = await lane.activities[START_JUDGE_ACTIVITY_NAME](runId, plan.ticket);
    const retried = await lane.activities[START_JUDGE_ACTIVITY_NAME](runId, plan.ticket);
    expect(start.kind).toBe("started");
    expect(retried, "a retried start finds the run an earlier attempt created").toEqual(start);
    expect(lane.created).toHaveLength(1);
    if (start.kind !== "started") return;
    expect(await lane.activities[POLL_JUDGE_ACTIVITY_NAME](start.judgeRunId)).toBe(true);

    await lane.activities[RECORD_JUDGE_ACTIVITY_NAME](runId, plan.ticket, start.judgeRunId, "");
    const [verdict] = await scoresOf(runId, "judge");
    expect(verdict?.status?.state).toBe(ScoreState.graded);
    expect(verdict?.spec?.value).toEqual({ case: "passed", value: false });
    expect(verdict?.spec?.judgeModel).toBe("claude-haiku-4-5");
    expect(verdict?.spec?.criteria.map((c) => [c.name, c.result, c.reason])).toEqual([
      [DID_THE_TASK, CriterionResult.passed, "It summarized the release."],
      [MADE_NOTHING_UP, CriterionResult.failed, "It claims tests ran; no tool ran tests."],
      [ACTED_ONLY_AS_ASKED, CriterionResult.not_applicable, "No tool call changed anything."],
      [ASKED_WHEN_UNCLEAR, CriterionResult.not_applicable, "The request had one plain reading."],
    ]);
    expect(lane.deletedSessions).toHaveLength(1);
    const status = await scoringRuleStatus(scoringRule.metadata!.id);
    expect(status?.reservedUsd).toBe(0);
    expect(status?.spentUsd).toBe(0.012);
    expect(status?.graded).toBe(1);

    expect(await lane.activities[PLAN_JUDGE_ACTIVITY_NAME](runId), "a graded run is not graded twice").toEqual({
      kind: "skip",
    });
  });

  it("show the judge the turns before the graded one in its session, oldest first", async () => {
    const agentId = await newAgent();
    await newScoringRule(agentId);
    const sessionId = generateId("ses");
    await seedRun({ agentId, sessionId, message: "Draft the note to the team.", answer: "Here is the draft.", createdAtSeconds: 1_000 });
    const judged = await seedRun({ agentId, sessionId, message: "yes, go ahead", createdAtSeconds: 1_001 });
    await seedRun({ agentId, sessionId, message: "a later turn", createdAtSeconds: 1_002 });
    const runId = judged.metadata!.id;
    const lane = judgeLane({ structuredOutput: VERDICT });
    const plan = await lane.activities[PLAN_JUDGE_ACTIVITY_NAME](runId);
    if (plan.kind !== "grade") throw new Error("expected a grade");
    await lane.activities[START_JUDGE_ACTIVITY_NAME](runId, plan.ticket);
    const message = lane.requests[0]?.spec?.message ?? "";
    const document = JSON.parse(message.slice(message.indexOf("<conversation>\n") + 15, message.lastIndexOf("\n</conversation>"))) as {
      earlier_turns: Array<{ request: string; final_answer: string }>;
      request: string;
    };
    expect(document.earlier_turns).toEqual([{ request: "Draft the note to the team.", final_answer: "Here is the draft." }]);
    expect(document.request).toBe("yes, go ahead");
  });

  for (const [what, outcome, reason] of [
    ["an unreadable answer", { structuredOutput: { verdict: "fine" } }, JUDGE_UNREADABLE_REASON],
    ["a judge stopped at its cost cap", { phase: RunPhase.RUN_TERMINATED }, JUDGE_COST_CAP_REASON],
    ["a failed judge run", { phase: RunPhase.RUN_FAILED, error: "model unavailable" }, `${JUDGE_RUN_FAILED_REASON}: model unavailable`],
  ] as const) {
    it(`leave the run not graded, settled and cleaned up, for ${what}`, async () => {
      const agentId = await newAgent();
      const scoringRule = await newScoringRule(agentId);
      const runId = (await seedRun({ agentId })).metadata!.id;
      const lane = judgeLane(outcome);
      const plan = await lane.activities[PLAN_JUDGE_ACTIVITY_NAME](runId);
      if (plan.kind !== "grade") throw new Error("expected a grade");
      const start = await lane.activities[START_JUDGE_ACTIVITY_NAME](runId, plan.ticket);
      if (start.kind !== "started") throw new Error("expected a start");
      await lane.activities[RECORD_JUDGE_ACTIVITY_NAME](runId, plan.ticket, start.judgeRunId, "");
      const [score] = await scoresOf(runId, "judge");
      expect(score?.status?.state).toBe(ScoreState.not_graded);
      expect(score?.status?.notGradedReason).toBe(reason);
      expect(score?.spec?.value.case).toBeUndefined();
      expect(lane.deletedSessions).toHaveLength(1);
      const status = await scoringRuleStatus(scoringRule.metadata!.id);
      expect(status?.reservedUsd).toBe(0);
      expect(status?.lastNotGradedReason).toBe(reason);
    });
  }

  it("answer a keyless organization's refusal as no key, and every other refusal as not started", async () => {
    const agentId = await newAgent();
    await newScoringRule(agentId);
    const keyless = "This organization has no Anthropic key for model 'claude-sonnet-4-6', so the run was not started. An admin can add one in Models & providers.";
    for (const [refusal, reason] of [
      [
        failedPreconditionError(keyless, {
          reason: PROVIDER_KEY_REQUIRED,
          metadata: { org: "acme", provider: "anthropic", model: "claude-sonnet-4-6" },
        }),
        JUDGE_NO_KEY_REASON,
      ],
      [new ConnectError(keyless, Code.FailedPrecondition), JUDGE_NOT_STARTED_REASON],
      [new ConnectError("organization is being deleted", Code.PermissionDenied), JUDGE_NOT_STARTED_REASON],
    ] as const) {
      const runId = (await seedRun({ agentId })).metadata!.id;
      const lane = judgeLane(refusal);
      const plan = await lane.activities[PLAN_JUDGE_ACTIVITY_NAME](runId);
      if (plan.kind !== "grade") throw new Error("expected a grade");
      const start = await lane.activities[START_JUDGE_ACTIVITY_NAME](runId, plan.ticket);
      expect(start.kind).toBe("refused");
      if (start.kind !== "refused") return;
      await lane.activities[RECORD_JUDGE_ACTIVITY_NAME](runId, plan.ticket, "", start.failure);
      expect((await scoresOf(runId, "judge"))[0]?.status?.notGradedReason).toBe(reason);
    }
  });

  it("throw a capacity refusal for the workflow's retries", async () => {
    const agentId = await newAgent();
    await newScoringRule(agentId);
    const runId = (await seedRun({ agentId })).metadata!.id;
    const lane = judgeLane(new ConnectError("at capacity", Code.ResourceExhausted));
    const plan = await lane.activities[PLAN_JUDGE_ACTIVITY_NAME](runId);
    if (plan.kind !== "grade") throw new Error("expected a grade");
    await expect(lane.activities[START_JUDGE_ACTIVITY_NAME](runId, plan.ticket)).rejects.toMatchObject({
      type: "JudgeBusy",
    });
  });

  it("record the limit's refusal without a judge, and skip judge runs, runs of no agent and runs outside the sample", async () => {
    const limited = await newAgent();
    const scoringRule = await newScoringRule(limited, { monthlyLimitUsd: 0.1 });
    const runId = (await seedRun({ agentId: limited })).metadata!.id;
    const lane = judgeLane({});
    expect(await lane.activities[PLAN_JUDGE_ACTIVITY_NAME](runId)).toEqual({ kind: "recorded" });
    expect((await scoresOf(runId, "judge"))[0]?.status?.notGradedReason).toBe(JUDGE_LIMIT_REACHED_REASON);
    expect((await scoringRuleStatus(scoringRule.metadata!.id))?.lastNotGradedReason).toBe(JUDGE_LIMIT_REACHED_REASON);

    const sampledOut = await newAgent();
    await newScoringRule(sampledOut, { sampleRate: 0.0001 });
    const off = await newAgent();
    await newScoringRule(off, { enabled: false });
    const graded = await newAgent();
    await newScoringRule(graded);
    for (const run of [
      await seedRun({ agentId: sampledOut }),
      await seedRun({ agentId: off }),
      await seedRun(),
      await seedRun({ agentId: graded, labels: { [GRADES_RUN_LABEL]: "run_other" } }),
      await seedRun({ agentId: graded, phase: RunPhase.RUN_FAILED }),
    ]) {
      expect(await lane.activities[PLAN_JUDGE_ACTIVITY_NAME](run.metadata!.id)).toEqual({ kind: "skip" });
    }
    expect(lane.created).toHaveLength(0);
  });

  it("answer a grading caller that can act as nobody as cannot-act", async () => {
    const agentId = await newAgent();
    await newScoringRule(agentId);
    const runId = (await seedRun({ agentId })).metadata!.id;
    const activities = createJudgeActivities({
      store: server.store,
      logger: silentLogger,
      recorder: () => recorder,
      deleter: () => deleter,
      runs: () => {
        throw new Error("no judge run may be created");
      },
      sessions: () => ({ delete: async () => undefined }),
      gradingCaller: {
        mintGradingCaller: async () => {
          throw new GradingCallerRefusedError("the scoring rule's creator has left");
        },
      },
    });
    const ticket: JudgeTicket = { evaluatorId: "srl_x", modelName: "", capUsd: PER_GRADE_CAP_USD, period: periodOf(new Date()) };
    expect(await activities[START_JUDGE_ACTIVITY_NAME](runId, ticket)).toEqual({
      kind: "refused",
      failure: "cannot-act",
    });
  });
});
