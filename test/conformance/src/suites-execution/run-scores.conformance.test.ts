// Conformance suite for a finished run's scores: the run-health grade the
// platform writes when a run completes, and a person's thumbs.
// Domain: agentic / score — graded on a real engine, with the scripted model.
//
// The contract under test:
//   - every completed run gets one run-health score, written by the grading
//     workflow on its own queue, from three free checks: the same tool with
//     the same inputs and the same result three times in a row fails
//     `no-repeated-calls` naming the tool and the steps; a run asked for an
//     answer in a fixed shape that gives none fails
//     `structured-output-delivered`; a clean run passes;
//   - a run-health reason names tools and steps, never what anyone typed;
//   - a failed run is never graded, and nobody can rate it;
//   - a person rates a completed run once (a second rating is ALREADY_EXISTS
//     carrying SCORE_EXISTS and the existing score's id), changes it with
//     update, and cannot change a check's verdict; the run's and the
//     session's lists both carry it;
//   - a score lives in its run's organization;
//   - deleting a run removes its scores, and deleting a session removes its
//     runs' scores;
//   - under an enforcing authorizer, a member who cannot see a colleague's
//     run can neither rate it nor read its scores;
//   - an agent's quality report counts every person's runs of the agent in
//     the organization, and each person's flagged list holds only the runs
//     they can open;
//   - the report counts the runs that ended with no answer on their version
//     and day: a run that failed and one its tool-call limit stopped, never
//     one a person force-stopped;
//   - the flagged list narrows to one agent version when asked.
import { Code } from "@connectrpc/connect";
import type { JsonObject } from "@bufbuild/protobuf";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import type { Run } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import {
  CriterionResult,
  ScoreSource,
  ScoreState,
} from "@stigmer/apis/ai/stigmer/agentic/score/v1/enum_pb";
import type { Score } from "@stigmer/apis/ai/stigmer/agentic/score/v1/api_pb";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { MockLlmProxy } from "@stigmer/test-support/mock-llm";
import {
  anthropicText,
  anthropicToolUse,
  type AnthropicMessageBody,
} from "@stigmer/test-support/mock-llm";
import { expectGrpcCode, grpcCodeOf } from "../contract/errors";
import type { ConformanceClients } from "../harness/clients";
import { FixtureTracker } from "../harness/fixtures";
import type { McpToolFixture } from "../harness/mcp-server";
import { ECHO_TOOL_NAME, mcpToolName } from "../harness/mcp-server";
import { agentRefOf, makeAgent } from "../support/agents";
import { uniqueName } from "../support/naming";
import { turnOfRun } from "../support/turn";
import {
  awaitPhase,
  awaitTerminal,
  makeAgentExecution,
  pushFixturePlugin,
  requireLlmProxy,
  requireMcpFixture,
  sessionIdOf,
} from "../support/runs";
import {
  FEEDBACK,
  NO_REPEATED_CALLS,
  RUN_HEALTH,
  SCORE_CREATE_DENIED_MESSAGE,
  SCORE_EXISTS_REASON,
  STRUCTURED_OUTPUT_DELIVERED,
  awaitRunHealth,
  editedFeedback,
  makeFeedback,
  runNotCompletedMessage,
  scoreOrgMismatchMessage,
} from "../support/scores";
import { createTarget, enforcingLaneOf, type TargetProfile } from "../targets";
import { modelToolName, toolServerSegment } from "../support/plugins";

// What a person typed, sent through the echo tool: no reason may quote it.
const TYPED_TEXT = "private-words-from-a-person";

let target: TargetProfile;
let clients: ConformanceClients;
let mock: MockLlmProxy;
let mcp: McpToolFixture;
const fixtures = new FixtureTracker();

beforeAll(async () => {
  target = createTarget();
  await target.setup();
  clients = target.clients();
  mock = requireLlmProxy(target);
  mcp = requireMcpFixture(target);
});

afterEach(async () => {
  // A run whose arm ended before it reached the model would take the next
  // arm's script; wait, bounded, for every scripted turn to be claimed.
  const claimDeadline = Date.now() + 15_000;
  while (mock.remaining() > 0 && Date.now() < claimDeadline) {
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
  }
  await fixtures.cleanup();
  mock.reset();
  mcp.resetCaptured();
});

afterAll(async () => {
  await target?.teardown();
});

interface RunOptions {
  readonly script: AnthropicMessageBody[];
  /** The name of a plugin to push on the echo surface, whose tool the script calls. */
  readonly echoPlugin?: string;
  readonly schema?: JsonObject;
  readonly sessionId?: string;
}

// One run of a fresh agent in a fresh organization (or a further turn of an
// existing session), scripted on the mock, awaited to its terminal phase.
async function runToEnd(org: string, opts: RunOptions): Promise<Run> {
  const plugins: string[] = [];
  if (opts.echoPlugin !== undefined) {
    const plugin = await pushFixturePlugin(clients, mcp, fixtures, {
      org,
      name: opts.echoPlugin,
      tools: [ECHO_TOOL_NAME],
    });
    plugins.push(plugin.metadata!.slug);
  }
  let agentRef: ReturnType<typeof agentRefOf> | undefined;
  if (opts.sessionId === undefined) {
    const agent = await clients.agentCommand.create(
      makeAgent({ org, name: uniqueName("agent-scores"), plugins }),
    );
    fixtures.defer(() => clients.agentCommand.delete({ value: agent.metadata!.id }));
    agentRef = agentRefOf(agent);
  }
  for (const turn of opts.script) mock.enqueue(turn);
  const created = await clients.agentExecutionCommand.create(
    makeAgentExecution({
      org,
      name: uniqueName("run-scores"),
      ...(opts.sessionId !== undefined ? { sessionId: opts.sessionId } : { agentRef }),
      message: `Use the tool with ${TYPED_TEXT}.`,
      autoApproveAll: true,
      ...(opts.schema !== undefined ? { structuredOutputSchema: opts.schema } : {}),
    }),
  );
  return awaitTerminal(clients, created.metadata!.id);
}

function expectCompleted(run: Run): void {
  expect(
    run.status?.phase,
    `run ${run.metadata?.id} should COMPLETE; reached ${RunPhase[run.status?.phase ?? 0]} (error: ${run.status?.error ?? ""})`,
  ).toBe(RunPhase.RUN_COMPLETED);
}

function criterion(score: Score, name: string) {
  return score.spec?.criteria.find((c) => c.name === name);
}

describe("Run scores", () => {
  it("[rpc:ScoreQueryController.listByRun] a run stuck on the same call three times gets a failed run-health naming the tool", async () => {
    const { org } = await target.provisionTenancy();
    const echoPlugin = uniqueName("mcp-scores");
    const echo = mcpToolName(toolServerSegment(echoPlugin), ECHO_TOOL_NAME);
    const run = await runToEnd(org, {
      echoPlugin,
      script: [
        anthropicToolUse("call_1", echo, { text: TYPED_TEXT }),
        anthropicToolUse("call_2", echo, { text: TYPED_TEXT }),
        anthropicToolUse("call_3", echo, { text: TYPED_TEXT }),
        anthropicText("Done."),
      ],
    });
    expectCompleted(run);

    const health = await awaitRunHealth(clients, run.metadata!.id);
    expect(health.spec?.source).toBe(ScoreSource.check);
    expect(health.spec?.sessionId).toBe(sessionIdOf(run));
    expect(health.spec?.evaluatorVersion).not.toBe("");
    expect(health.status?.state).toBe(ScoreState.graded);
    expect(health.spec?.value).toEqual({ case: "passed", value: false });
    const stuck = criterion(health, NO_REPEATED_CALLS);
    expect(stuck?.result).toBe(CriterionResult.failed);
    expect(stuck?.reason).toContain(ECHO_TOOL_NAME);
    expect(stuck?.reason).toContain("steps 1 to 3");
    for (const c of health.spec?.criteria ?? []) {
      expect(c.reason, `criterion ${c.name} quotes no typed text`).not.toContain(TYPED_TEXT);
    }
  });

  it("[rpc:ScoreQueryController.listByRun] a run asked for a fixed shape that answers in prose fails structured-output-delivered", async () => {
    const { org } = await target.provisionTenancy();
    const run = await runToEnd(org, {
      schema: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] },
      // The final text carries no JSON, so the runner asks an extractor once
      // more; it answers in prose too, and the run completes without output.
      script: [anthropicText("Here is my answer in words."), anthropicText("Still no structure.")],
    });
    expectCompleted(run);
    expect((await turnOfRun(clients, run)).structuredOutput, "no stigmer.agent.structured_output in the log").toBeUndefined();

    const health = await awaitRunHealth(clients, run.metadata!.id);
    expect(health.spec?.value).toEqual({ case: "passed", value: false });
    expect(criterion(health, STRUCTURED_OUTPUT_DELIVERED)?.result).toBe(CriterionResult.failed);
  });

  it("[rpc:ScoreCommandController.create] [rpc:ScoreCommandController.update] [rpc:ScoreQueryController.get] [rpc:ScoreQueryController.listBySession] a clean run passes, and a person rates it once and changes the rating", async () => {
    const { org } = await target.provisionTenancy();
    const run = await runToEnd(org, { script: [anthropicText("Hello.")] });
    expectCompleted(run);
    const runId = run.metadata!.id;

    const health = await awaitRunHealth(clients, runId);
    expect(health.spec?.value).toEqual({ case: "passed", value: true });
    expect(
      health.spec?.criteria.every((c) => c.result !== CriterionResult.failed),
      "no criterion of a clean run failed",
    ).toBe(true);

    // The caller's id is never kept: the server mints the score's own.
    const chosen = makeFeedback(org, runId, false, "picked the wrong label");
    chosen.metadata = { ...chosen.metadata, id: "scr_chosenbythecaller0000000000" };
    const rated = await clients.scoreCommand.create(chosen);
    expect(rated.metadata?.id).not.toBe("scr_chosenbythecaller0000000000");
    expect(rated.metadata?.id).toMatch(/^scr_[0-9a-z]{26}$/);
    expect(rated.spec?.metric).toBe(FEEDBACK);
    expect(rated.spec?.sessionId).toBe(sessionIdOf(run));
    expect(rated.status?.state).toBe(ScoreState.graded);
    expect((await clients.scoreQuery.get({ value: rated.metadata!.id })).spec?.comment).toBe("picked the wrong label");

    const again = await expectGrpcCode(
      () => clients.scoreCommand.create(makeFeedback(org, runId, true)),
      Code.AlreadyExists,
      "a second rating of the same run",
    );
    const [info] = again.findDetails(ErrorInfoSchema);
    expect(info?.reason).toBe(SCORE_EXISTS_REASON);
    expect(info?.metadata["score_id"]).toBe(rated.metadata!.id);

    const changed = await clients.scoreCommand.update({ resource: editedFeedback(rated, true, "fine after all"), updateMask: { paths: ["*"] } });
    expect(changed.spec?.value).toEqual({ case: "passed", value: true });
    expect(changed.spec?.comment).toBe("fine after all");

    // A check's verdict is final on every edition. Where the server derives
    // an owner for it from the operator's stamp (open source), the update
    // reaches the chain and is refused with the copy; where it has no owner
    // (the hosted edition), authorization refuses it first.
    const verdict = await grpcCodeOf(
      () => clients.scoreCommand.update({ resource: editedFeedback(health, true, ""), updateMask: { paths: ["*"] } }),
      "changing a check's verdict",
    );
    expect([Code.FailedPrecondition, Code.PermissionDenied]).toContain(verdict);
    expect((await clients.scoreQuery.get({ value: health.metadata!.id })).spec?.value).toEqual(health.spec?.value);

    const session = await clients.scoreQuery.listBySession({ sessionId: sessionIdOf(run) });
    expect(session.entries.map((s) => s.spec?.metric).sort()).toEqual([FEEDBACK, RUN_HEALTH]);
  });

  it("[rpc:ScoreCommandController.create] a score lives in its run's organization", async () => {
    const { org } = await target.provisionTenancy();
    const { org: elsewhere } = await target.provisionTenancy();
    const run = await runToEnd(org, { script: [anthropicText("Hello.")] });
    expectCompleted(run);
    const refused = await expectGrpcCode(
      () => clients.scoreCommand.create(makeFeedback(elsewhere, run.metadata!.id, true)),
      Code.FailedPrecondition,
      "a score filed in another organization",
    );
    expect(refused.rawMessage).toBe(scoreOrgMismatchMessage(org));
  });

  it("[rpc:ScoreCommandController.create] a failed run is never graded and cannot be rated", async () => {
    const { org } = await target.provisionTenancy();
    mock.enqueueError(400, {
      body: { type: "error", error: { type: "invalid_request_error", message: "refused by the scripted model" } },
    });
    const run = await runToEnd(org, { script: [] });
    expect(run.status?.phase).toBe(RunPhase.RUN_FAILED);
    const runId = run.metadata!.id;

    const refused = await expectGrpcCode(
      () => clients.scoreCommand.create(makeFeedback(org, runId, false)),
      Code.FailedPrecondition,
      "rating a failed run",
    );
    expect(refused.rawMessage).toBe(runNotCompletedMessage(runId));
    // Grading starts on COMPLETED only; give a wrongly started workflow
    // time to write before reading.
    await new Promise<void>((resolve) => setTimeout(resolve, 3_000));
    expect((await clients.scoreQuery.listByRun({ runId })).entries).toEqual([]);
  });

  it("[rpc:ScoreCommandController.delete] deleting a run removes its scores, and deleting a session its runs' scores", async () => {
    const { org } = await target.provisionTenancy();
    const first = await runToEnd(org, { script: [anthropicText("First.")] });
    expectCompleted(first);
    const sessionId = sessionIdOf(first);
    const second = await runToEnd(org, { sessionId, script: [anthropicText("Second.")] });
    expectCompleted(second);

    const firstHealth = await awaitRunHealth(clients, first.metadata!.id);
    const firstRating = await clients.scoreCommand.create(makeFeedback(org, first.metadata!.id, true));
    const secondHealth = await awaitRunHealth(clients, second.metadata!.id);

    // A person deletes their own rating.
    await clients.scoreCommand.delete({ value: firstRating.metadata!.id });
    await expectGrpcCode(
      () => clients.scoreQuery.get({ value: firstRating.metadata!.id }),
      Code.NotFound,
      "a deleted rating",
    );

    await clients.agentExecutionCommand.delete({ value: first.metadata!.id });
    await expectGrpcCode(
      () => clients.scoreQuery.get({ value: firstHealth.metadata!.id }),
      Code.NotFound,
      "a deleted run's run-health score",
    );

    await clients.sessionCommand.delete({ value: sessionId });
    await expectGrpcCode(
      () => clients.scoreQuery.get({ value: secondHealth.metadata!.id }),
      Code.NotFound,
      "a deleted session's run's run-health score",
    );
  });

  it("[rpc:ScoreCommandController.create] [rpc:ScoreQueryController.listByRun] a member who cannot see a colleague's run can neither rate it nor read its scores", async (ctx) => {
    const enforcing = await enforcingLaneOf(target);
    if (enforcing.lane === undefined) return ctx.skip(enforcing.reason);
    const lane = enforcing.lane;
    // A lane with an engine of its own scripts its own runner's model; where
    // the lane is the primary (the hosted edition), the primary's runner
    // dials the target's model.
    const laneMock = lane.llmProxy?.() ?? mock;
    const tenancy = await lane.provisionTenancy();
    fixtures.defer(() => lane.cleanupTenancy(tenancy));
    // A Stigmer run needs a key for its model's provider where provider keys
    // exist (the hosted edition), so the organization saves the fixture keys
    // there first.
    await target.keyTenancy?.(tenancy.org);
    const member = await lane.provisionMember(tenancy);

    const agent = await lane.clients.agentCommand.create(
      makeAgent({ org: tenancy.org, name: uniqueName("agent-scores-lane") }),
    );
    fixtures.defer(() => lane.clients.agentCommand.delete({ value: agent.metadata!.id }));
    laneMock.enqueue(anthropicText("Hello from the founder's run."));
    const created = await lane.clients.agentExecutionCommand.create(
      makeAgentExecution({
        org: tenancy.org,
        name: uniqueName("run-scores-lane"),
        agentRef: agentRefOf(agent),
        autoApproveAll: true,
      }),
    );
    const run = await awaitTerminal(lane.clients, created.metadata!.id);
    expectCompleted(run);
    const runId = run.metadata!.id;
    await awaitRunHealth(lane.clients, runId);

    const refused = await expectGrpcCode(
      () => member.scoreCommand.create(makeFeedback(tenancy.org, runId, false)),
      Code.PermissionDenied,
      "a member rating a colleague's private run",
    );
    expect(refused.rawMessage).toBe(SCORE_CREATE_DENIED_MESSAGE);
    await expectGrpcCode(
      () => member.scoreQuery.listByRun({ runId }),
      Code.PermissionDenied,
      "a member reading a colleague's run's scores",
    );

    const own = await lane.clients.scoreCommand.create(makeFeedback(tenancy.org, runId, true));
    expect(own.spec?.source).toBe(ScoreSource.human);
    await expectGrpcCode(
      () => member.scoreQuery.get({ value: own.metadata!.id }),
      Code.PermissionDenied,
      "a member reading a colleague's rating",
    );
  });
  it("[rpc:ScoreQueryController.getAgentQualityReport] [rpc:ScoreQueryController.listFlaggedByAgent] an agent's quality counts everyone's runs and flags only the reader's own", async (ctx) => {
    // A member's own run needs a runner that acts as each run's creator;
    // the cloud targets' embedded runner acts as the primary user, so
    // there the composition's own local-stack proof stands in.
    if (!target.capabilities.runnerActsAsRunCreator) {
      return ctx.skip("the target's runner does not act as each run's creator");
    }
    const enforcing = await enforcingLaneOf(target);
    if (enforcing.lane === undefined) return ctx.skip(enforcing.reason);
    const lane = enforcing.lane;
    const laneMock = lane.llmProxy?.() ?? mock;
    const tenancy = await lane.provisionTenancy();
    fixtures.defer(() => lane.cleanupTenancy(tenancy));
    await target.keyTenancy?.(tenancy.org);
    const member = await lane.provisionMember(tenancy);

    const agent = await lane.clients.agentCommand.create(
      makeAgent({ org: tenancy.org, name: uniqueName("agent-quality-lane") }),
    );
    fixtures.defer(() => lane.clients.agentCommand.delete({ value: agent.metadata!.id }));
    const agentId = agent.metadata!.id;

    const runAs = async (who: ConformanceClients, text: string): Promise<Run> => {
      laneMock.enqueue(anthropicText(text));
      const created = await who.agentExecutionCommand.create(
        makeAgentExecution({
          org: tenancy.org,
          name: uniqueName("run-quality-lane"),
          agentRef: agentRefOf(agent),
          autoApproveAll: true,
        }),
      );
      const run = await awaitTerminal(who, created.metadata!.id);
      expectCompleted(run);
      await awaitRunHealth(who, run.metadata!.id);
      return run;
    };
    const foundersRun = await runAs(lane.clients, "The founder's answer.");
    const membersRun = await runAs(member, "The member's answer.");
    await member.scoreCommand.create(makeFeedback(tenancy.org, membersRun.metadata!.id, false));

    const report = await lane.clients.scoreQuery.getAgentQualityReport({ org: tenancy.org, agentId });
    expect(report.total?.runs).toBe(2);
    const thumbs = report.total?.metrics.find((m) => m.metric === FEEDBACK);
    expect([thumbs?.passed, thumbs?.failed]).toEqual([0, 1]);
    const health = report.total?.metrics.find((m) => m.metric === RUN_HEALTH);
    expect((health?.passed ?? 0) + (health?.failed ?? 0)).toBe(2);
    expect(JSON.stringify(report)).not.toContain(TYPED_TEXT);

    const founders = await lane.clients.scoreQuery.listFlaggedByAgent({ org: tenancy.org, agentId });
    expect(founders.entries.map((s) => s.spec?.runId)).not.toContain(membersRun.metadata!.id);
    // The member's thumbs down flags their run once, whatever else failed
    // on it; the founder's run counts when the founder's own list holds it.
    const foundersFlagged = founders.entries.some((s) => s.spec?.runId === foundersRun.metadata!.id);
    expect(report.total?.flaggedRuns).toBe(foundersFlagged ? 2 : 1);
    const members = await member.scoreQuery.listFlaggedByAgent({ org: tenancy.org, agentId });
    expect(members.entries.map((s) => s.spec?.runId)).toContain(membersRun.metadata!.id);
    expect(members.entries.map((s) => s.spec?.runId)).not.toContain(foundersRun.metadata!.id);
  });

  it("[rpc:ScoreQueryController.getAgentQualityReport] counts a failed run and one its tool-call limit stopped on their version and day, never a person's force stop", async () => {
    const { org } = await target.provisionTenancy();
    const plugin = await pushFixturePlugin(clients, mcp, fixtures, {
      org,
      name: uniqueName("mcp-quality-limit"),
      tools: [ECHO_TOOL_NAME],
    });
    const agent = await clients.agentCommand.create(
      makeAgent({ org, name: uniqueName("agent-quality-unanswered"), plugins: [plugin.metadata!.slug] }),
    );
    fixtures.defer(() => clients.agentCommand.delete({ value: agent.metadata!.id }));
    const agentId = agent.metadata!.id;
    const version = agent.status!.versionHash;
    const start = (extra: { runConfig?: { maxToolRounds: number } } = {}) =>
      clients.agentExecutionCommand.create(
        makeAgentExecution({
          org,
          name: uniqueName("run-quality-unanswered"),
          agentRef: agentRefOf(agent),
          autoApproveAll: true,
          ...extra,
        }),
      );

    // Failed: the model provider refuses the turn.
    mock.enqueueError(400, {
      body: { type: "error", error: { type: "invalid_request_error", message: "refused by the scripted model" } },
    });
    const failed = await awaitTerminal(clients, (await start()).metadata!.id);
    expect(failed.status?.phase).toBe(RunPhase.RUN_FAILED);

    // A limit: more tool rounds scripted than the run's budget of 10.
    for (let round = 1; round <= 11; round++) {
      mock.enqueue(
        anthropicToolUse(`call_round_${round}`, modelToolName(plugin, ECHO_TOOL_NAME), { text: `round-${round}` }),
      );
    }
    const limited = await awaitTerminal(clients, (await start({ runConfig: { maxToolRounds: 10 } })).metadata!.id);
    expect([limited.status?.phase, limited.status?.stopCause]).toEqual([RunPhase.RUN_TERMINATED, "budget_reached"]);
    // Let the round the budget refused be claimed before the next script.
    const claimDeadline = Date.now() + 15_000;
    while (mock.remaining() > 0 && Date.now() < claimDeadline) {
      await new Promise<void>((resolve) => setTimeout(resolve, 100));
    }
    mock.reset();

    // A person's force stop: held on the model, then terminated.
    mock.enqueue(anthropicText("Working..."), { delayMs: 30_000 });
    const held = await start();
    await awaitPhase(clients, held.metadata!.id, RunPhase.RUN_IN_PROGRESS);
    await clients.agentExecutionCommand.terminate({ id: held.metadata!.id, reason: "conformance" });
    await awaitPhase(clients, held.metadata!.id, RunPhase.RUN_TERMINATED);

    const report = await clients.scoreQuery.getAgentQualityReport({ org, agentId, days: 7 });
    expect(report.total?.failedRuns).toBe(2);
    expect(report.total?.runs).toBe(0);
    const ofVersion = report.versions.find((v) => v.agentVersionHash === version);
    expect(ofVersion?.summary?.failedRuns).toBe(2);
    const days = report.days.filter((d) => (d.summary?.failedRuns ?? 0) > 0);
    expect(days.reduce((sum, d) => sum + (d.summary?.failedRuns ?? 0), 0)).toBe(2);
  });

  it("[rpc:ScoreQueryController.listFlaggedByAgent] narrows an agent's flagged grades to one version", async () => {
    const { org } = await target.provisionTenancy();
    const agent = await clients.agentCommand.create(
      makeAgent({ org, name: uniqueName("agent-quality-version") }),
    );
    fixtures.defer(() => clients.agentCommand.delete({ value: agent.metadata!.id }));
    const agentId = agent.metadata!.id;
    mock.enqueue(anthropicText("An answer."));
    const created = await clients.agentExecutionCommand.create(
      makeAgentExecution({ org, name: uniqueName("run-quality-version"), agentRef: agentRefOf(agent), autoApproveAll: true }),
    );
    const run = await awaitTerminal(clients, created.metadata!.id);
    expectCompleted(run);
    const thumbsDown = await clients.scoreCommand.create(makeFeedback(org, run.metadata!.id, false));

    const own = await clients.scoreQuery.listFlaggedByAgent({
      org,
      agentId,
      agentVersionHash: run.status!.agentVersionHash,
    });
    expect(own.entries.map((s) => s.metadata?.id)).toContain(thumbsDown.metadata?.id);
    const other = await clients.scoreQuery.listFlaggedByAgent({ org, agentId, agentVersionHash: "0".repeat(64) });
    expect(other.entries).toEqual([]);
  });
});
