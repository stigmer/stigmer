// Conformance suite for building an eval case from a run, on a target whose
// runner runs turns and tries.
// Domain: agentic / eval — a run's turn kept as a case.
//
// What is pinned here, on a scripted model:
//   - a conversation's second turn, which called a tool of a server the
//     agent writes itself, becomes a case: its request as the prompt, the
//     first turn as the history (`history.jsonl`, named by `case.yaml`), the
//     tool's recorded answer as a fixed mock under the server's own name,
//     the tool as the run offered it to the model (its description and
//     input schema, in the server's `_tools.json`), and a rubric to fill
//     in; nothing the case leaves out is noted;
//   - the case added to the agent's evals is a new version holding their
//     case and the new one, the version's message naming the case and the
//     run; a second add of the same name is ALREADY_EXISTS, naming it;
//   - the conversation lists the case made from its answer, with the
//     agent's evals, and once an eval run of it is made, that eval run;
//   - an eval run on the agent that names no case source runs the new
//     case: the try resumes the recorded conversation (the model is sent
//     the first turn), the mock stands in for the server (which is never
//     connected) and offers the model the tool as the run offered it, and
//     the case is graded on its rubric's votes;
//   - two first cases saved at once for an agent with no evals are both
//     kept: one makes the evals, the other is added to them;
//   - a conversation that ran no agent keeps no case (FAILED_PRECONDITION),
//     and neither does a child organization's conversation with an agent
//     its parent shares, since the case would copy the child's
//     conversation into the parent's evals;
//   - a turn sent a file, which wrote its report, added to an agent with
//     no evals with the caller's PASS sentence, makes the agent's evals:
//     the case keeps the file under `files/` and lists the tools the answer
//     used (`allowed_tools: [Write, Read]` in `prompt.md`), its rubric has
//     no FAIL line (nothing said what went wrong), its try is told of the
//     file as one the case brings and, the agent's evals granting every
//     built-in tool their case lists to a person who may edit them (the
//     eval run stamps `case_tools_granted`, and the case's notes name the
//     tool), writes its own report with no `allow_tools`; the judge reads
//     the PASS sentence, and a try the judge fails says why on its slot
//     (`failure`); the report the answer wrote is a check of its own
//     (`graders/file-written-1.md`), which that try passes, so it scores
//     half.
//
// The refusals that need no finished run are Class A's
// (suites/eval-case-from-run.conformance.test.ts).
import { Code } from "@connectrpc/connect";
import { EvalRunAblation } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/spec_pb";
import { EvalRunPhase, EvalRunTryState } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { Run } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { ApiResourceVisibility } from "@stigmer/apis/ai/stigmer/commons/apiresource/enum_pb";
import type { MockLlmProxy } from "@stigmer/test-support/mock-llm";
import { anthropicText, anthropicToolUse } from "@stigmer/test-support/mock-llm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { expectGrpcCode } from "../contract/errors";
import type { ConformanceClients } from "../harness/clients";
import { FixtureTracker } from "../harness/fixtures";
import { ECHO_TOOL_NAME, type McpToolFixture, mcpToolName } from "../harness/mcp-server";
import { agentRefOf } from "../support/agents";
import {
  awaitEvalRunEnd,
  cancelAndDeleteEvalRun,
  createAgentWith,
  lastMessageGrader,
  makeEvalRun,
} from "../support/eval-runs";
import {
  EVAL_CASE_NO_AGENT,
  EVAL_CASE_OTHER_ORGANIZATION,
  agentEvalsAt,
  agentRefOfAgent,
  caseArchiveText,
  digestOf,
  evalCaseExistsMessage,
  evalCaseVersionMessage,
  evalFolderArchive,
  pushAgentEvals,
} from "../support/evals";
import { uniqueName, uniqueOrg } from "../support/naming";
import { awaitTerminal, makeAgentExecution, requireLlmProxy, requireMcpFixture, sessionIdOf } from "../support/runs";
import { createTarget, type TargetProfile } from "../targets";
import type { TenancyContext } from "../targets/target";

/** The fixture's echo tool as its server lists it (harness/mcp-server.ts). */
const ECHO_DESCRIPTION = "Returns the input text unchanged. For deterministic conformance assertions.";
const ECHO_TEXT_DESCRIPTION = "the value to echo back";

/** A tool of a `_tools.json` (MCP's `tools/list` shape). */
interface OfferedTool {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema?: { readonly properties?: Record<string, unknown> };
}

/** A tool as an Anthropic request offers it to the model. */
interface OfferedToAnthropic {
  readonly name: string;
  readonly description?: string;
  readonly input_schema?: { readonly properties?: Record<string, unknown> };
}

// Read once at collection time to gate the engine-backed arms.
const runnerServesTries = createTarget().capabilities.runnerActsAsRunCreator;

let target: TargetProfile;
let clients: ConformanceClients;
let mock: MockLlmProxy;
let mcp: McpToolFixture;
let tenancy: TenancyContext;
const fixtures = new FixtureTracker();

beforeAll(async () => {
  target = createTarget();
  await target.setup();
  clients = target.clients();
  mock = requireLlmProxy(target);
  mcp = requireMcpFixture(target);
  tenancy = await target.provisionTenancy();
});

afterEach(async () => {
  // A turn that started after its arm's assertions would take the next arm's
  // script; wait, bounded, for every scripted turn to be claimed.
  const claimDeadline = Date.now() + 30_000;
  while (mock.remaining() > 0 && Date.now() < claimDeadline) {
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
  }
  mock.releaseHolds();
  await fixtures.cleanup();
  mock.reset();
  mcp.resetCaptured();
});

afterAll(async () => {
  if (tenancy !== undefined) {
    await target.cleanupTenancy(tenancy);
  }
  await target?.teardown();
});

const SERVER = "desk";
const FIRST_REQUEST = "My order never arrived.";
const FIRST_REPLY = "Sorry to hear that. Which order is it?";
const SECOND_REQUEST = "It is order 4821.";
const LOOKUP = "ORD-4821";
const DONE = "Order ORD-4821 is on its way.";
const CASE = "order-4821";

/** Where the file-sent arm's answer, and its try, write the report. */
const REPORT_PATH = "variance-report.md";

/** A tool result block of an Anthropic request. */
interface ToolResultBlock {
  readonly type: "tool_result";
  readonly tool_use_id: string;
  readonly is_error?: boolean;
  readonly content?: unknown;
}

/** Every tool result an Anthropic request sends the model. */
function toolResultsOf(body: unknown): ToolResultBlock[] {
  const messages = (body as { messages?: Array<{ content?: unknown }> }).messages ?? [];
  return messages.flatMap((message) =>
    Array.isArray(message.content)
      ? (message.content as Array<{ type?: string }>).filter((block): block is ToolResultBlock => block.type === "tool_result")
      : [],
  );
}

// One judge vote on the case's rubric (graders/criteria.md).
const vote = (result: "passed" | "failed") =>
  anthropicText(JSON.stringify({ criteria: { result, reason: `The judge's ${result} vote.` } }));

async function turn(input: Parameters<typeof makeAgentExecution>[0]): Promise<Run> {
  const created = await clients.agentExecutionCommand.create(makeAgentExecution({ ...input, autoApproveAll: true }));
  fixtures.defer(() => clients.agentExecutionCommand.delete({ value: created.metadata!.id }).then(() => undefined));
  const ended = await awaitTerminal(clients, created.metadata!.id);
  expect(ended.status?.phase, `turn "${input.message ?? ""}": ${ended.status?.error ?? ""}`).toBe(RunPhase.RUN_COMPLETED);
  return ended;
}

/** A conversation on `agent`: a plain first turn, then a second that calls the agent's own server. */
async function conversation(agent: Agent): Promise<Run> {
  mock.enqueue(anthropicText(FIRST_REPLY));
  const first = await turn({ org: tenancy.org, name: uniqueName("ecr-first"), agentRef: agentRefOf(agent), message: FIRST_REQUEST });
  mock.enqueue(anthropicToolUse("call_lookup", mcpToolName(SERVER, ECHO_TOOL_NAME), { text: LOOKUP }));
  mock.enqueue(anthropicText(DONE));
  return turn({ org: tenancy.org, name: uniqueName("ecr-second"), sessionId: sessionIdOf(first), message: SECOND_REQUEST });
}

/** Pushes the agent's first evals, one case; the agent's delete removes them. */
async function pushedEval(agent: Agent): Promise<void> {
  const folder = evalFolderArchive([{ name: "says-hello", prompt: "Say hello.", graders: [lastMessageGrader("says-done", "^Hello")] }]);
  await pushAgentEvals(clients, agent, folder);
}

/** An agent of the support desk that writes its own server, deleted after the arm. */
function deskAgent(org = tenancy.org, visibility?: ApiResourceVisibility): Promise<Agent> {
  return createAgentWith(clients, fixtures, org, [], {
    name: uniqueName("ecr-agent"),
    instructions: "Answer as the support desk.",
    mcpServers: [{ name: SERVER, url: mcp.url([ECHO_TOOL_NAME]) }],
    ...(visibility === undefined ? {} : { visibility }),
  });
}

describe.skipIf(!runnerServesTries)("an eval case built from a run", () => {
  it("[rpc:EvalQueryController.buildCaseFromRun] [rpc:EvalCommandController.addCaseFromRun] [rpc:EvalQueryController.listVersions] [rpc:EvalQueryController.listCasesBySession] a conversation's second turn becomes a case with its history and its tool answer, added to the agent's evals as a new version, and an eval run on the agent replays the turn", async () => {
    const agent = await deskAgent();
    const second = await conversation(agent);
    const runId = second.metadata!.id;

    // The case, built.
    const built = await clients.evalQuery.buildCaseFromRun({ runId, caseName: CASE });
    expect([built.caseName, built.digest]).toEqual([CASE, digestOf(built.artifact)]);
    const files = caseArchiveText(built.artifact);
    expect(Object.keys(files).sort()).toEqual([
      `${CASE}/case.yaml`,
      `${CASE}/graders/criteria.md`,
      `${CASE}/history.jsonl`,
      `${CASE}/mocks/${SERVER}/_tools.json`,
      `${CASE}/mocks/${SERVER}/${ECHO_TOOL_NAME}.md`,
      `${CASE}/prompt.md`,
    ]);
    // An empty frontmatter block first, so a request that opens with "---" stays the prompt.
    expect(files[`${CASE}/prompt.md`]).toBe(`---\n---\n${SECOND_REQUEST}\n`);
    const history = files[`${CASE}/history.jsonl`] ?? "";
    expect([history.includes(FIRST_REQUEST), history.includes(FIRST_REPLY), history.includes(SECOND_REQUEST)]).toEqual([true, true, false]);
    expect(files[`${CASE}/case.yaml`]).toContain("history_file: history.jsonl");
    const lookupMock = files[`${CASE}/mocks/${SERVER}/${ECHO_TOOL_NAME}.md`] ?? "";
    expect([lookupMock.startsWith("---\ntype: fixed\n"), lookupMock.includes(LOOKUP)]).toEqual([true, true]);
    const [listed] = (JSON.parse(files[`${CASE}/mocks/${SERVER}/_tools.json`] ?? "{}") as { tools?: OfferedTool[] }).tools ?? [];
    expect([listed?.name, listed?.description], "the tool as the run offered it").toEqual([ECHO_TOOL_NAME, ECHO_DESCRIPTION]);
    expect(listed?.inputSchema?.properties?.["text"], "with its input schema").toMatchObject({ type: "string", description: ECHO_TEXT_DESCRIPTION });
    expect(files[`${CASE}/graders/criteria.md`]).toContain("type: llm");
    expect(built.notes).toEqual([]);

    // The case, added to the agent's evals as a new version; a second add of its name refused.
    await pushedEval(agent);
    const added = await clients.evalCommand.addCaseFromRun({ runId, caseName: CASE });
    expect(added.spec?.agentId).toBe(agent.metadata!.id);
    expect(added.status?.cases.map((c) => c.caseName).sort()).toEqual([CASE, "says-hello"]);
    const versions = await clients.evalQuery.listVersions({ agent: agentRefOfAgent(agent) });
    expect(versions.entries.map((entry) => entry.message)).toContain(evalCaseVersionMessage(CASE, runId));
    const again = await expectGrpcCode(
      () => clients.evalCommand.addCaseFromRun({ runId, caseName: CASE }),
      Code.AlreadyExists,
      "a second add of the same case name",
    );
    expect(again.rawMessage).toBe(evalCaseExistsMessage(CASE));

    // The conversation lists the case made from its answer, not yet run.
    const sessionId = sessionIdOf(second);
    const ofConversation = await clients.evalQuery.listCasesBySession({ sessionId });
    expect(ofConversation.entries.map((e) => [e.evalId, e.caseName, e.runId, e.latestEvalRunId])).toEqual([
      [added.metadata!.id, CASE, runId, ""],
    ]);

    // The eval's run of the new case replays the turn on the agent.
    mcp.resetCaptured();
    mock.reset();
    mock.enqueue(anthropicToolUse("call_try", mcpToolName(SERVER, ECHO_TOOL_NAME), { text: LOOKUP }));
    mock.enqueue(anthropicText(DONE));
    mock.enqueue(vote("passed"));
    mock.enqueue(vote("passed"));
    mock.enqueue(vote("passed"));
    const evalRun = await clients.evalRunCommand.create(
      makeEvalRun({
        org: tenancy.org,
        agentId: agent.metadata!.id,
        caseGlob: CASE,
        ablation: EvalRunAblation.none,
      }),
    );
    fixtures.defer(() => cancelAndDeleteEvalRun(clients, evalRun.metadata!.id));
    const ended = await awaitEvalRunEnd(clients, evalRun.metadata!.id, 300_000);
    const afterRun = await clients.evalQuery.listCasesBySession({ sessionId });
    expect(afterRun.entries.map((e) => e.latestEvalRunId), "the case's eval run, from the conversation").toEqual([evalRun.metadata!.id]);
    const [block] = ended.status?.evals ?? [];
    const attempt = block?.cases[0]?.targets[0]?.withPlugin?.tries[0];
    const why = `state ${EvalRunTryState[attempt?.state ?? 0]} error "${attempt?.error ?? ""}" reason "${attempt?.notGradedReason ?? ""}"`;
    expect(ended.status?.phase, why).toBe(EvalRunPhase.completed);
    expect(block?.cases.map((c) => [c.caseName, c.mockedServers.map((m) => [m.name, m.tools, m.notStartedReason])])).toEqual([
      [CASE, [[SERVER, [ECHO_TOOL_NAME], ""]]],
    ]);
    expect([attempt?.state, attempt?.score], why).toEqual([EvalRunTryState.graded, 1]);
    const resumed = mock.scriptedRequests().some((request) => JSON.stringify(request.body).includes(FIRST_REQUEST));
    expect(resumed, "the try's model is sent the recorded first turn").toBe(true);
    expect(mcp.capturedRequests().map((r) => r.method), "the mocked server is never connected").toEqual([]);
    const offered = mock
      .scriptedRequests()
      .flatMap((request) => ((request.body as { tools?: OfferedToAnthropic[] }).tools ?? []).filter((tool) => tool.name === mcpToolName(SERVER, ECHO_TOOL_NAME)));
    expect(offered.length, "the try's model is offered the tool").toBeGreaterThan(0);
    for (const tool of offered) {
      expect(tool.description, "as the run offered it, never the stand-in's generic one").toBe(ECHO_DESCRIPTION);
      expect(tool.input_schema?.properties?.["text"]).toMatchObject({ type: "string", description: ECHO_TEXT_DESCRIPTION });
    }
  }, 480_000);

  it("[rpc:EvalCommandController.addCaseFromRun] keeps both of two first cases saved at once for an agent with no evals", async () => {
    const agent = await deskAgent();
    const runId = (await conversation(agent)).metadata!.id;
    const saved = await Promise.all(
      ["first-save", "second-save"].map((caseName) => clients.evalCommand.addCaseFromRun({ runId, caseName })),
    );
    expect(new Set(saved.map((evals) => evals.metadata!.id)).size, "one set of evals for the agent").toBe(1);
    const held = await clients.evalQuery.getByAgent(agentEvalsAt(agent));
    expect(held.status?.cases.map((c) => c.caseName).sort()).toEqual(["first-save", "second-save"]);
    expect((await clients.evalQuery.listVersions({ agent: agentRefOfAgent(agent) })).entries).toHaveLength(2);
  }, 300_000);

  it("[rpc:EvalCommandController.addCaseFromRun] keeps no case of a conversation that ran no agent", async () => {
    mock.enqueue(anthropicText("Hello."));
    const plain = await turn({ org: tenancy.org, name: uniqueName("ecr-plain"), message: "Say hello." });
    const refused = await expectGrpcCode(
      () => clients.evalCommand.addCaseFromRun({ runId: plain.metadata!.id, caseName: CASE }),
      Code.FailedPrecondition,
      "a case of a conversation with the built-in assistant",
    );
    expect(refused.rawMessage).toBe(EVAL_CASE_NO_AGENT);
  }, 300_000);

  it("[rpc:EvalCommandController.addCaseFromRun] keeps no case of a child organization's conversation with an agent its parent shares", async () => {
    const child = await clients.organizationCommand.create({
      apiVersion: "tenancy.stigmer.ai/v1",
      kind: "Organization",
      metadata: { name: uniqueOrg() },
      spec: { parentOrg: tenancy.org, externalId: uniqueName("cust") },
    });
    const childOrg = child.metadata!.id;
    fixtures.defer(() => clients.organizationCommand.delete({ value: childOrg }).then(() => undefined));
    const agent = await deskAgent(tenancy.org, ApiResourceVisibility.visibility_child_orgs);
    mock.enqueue(anthropicText(FIRST_REPLY));
    const inChild = await turn({ org: childOrg, name: uniqueName("ecr-child"), agentRef: agentRefOf(agent), message: FIRST_REQUEST });
    const refused = await expectGrpcCode(
      () => clients.evalCommand.addCaseFromRun({ runId: inChild.metadata!.id, caseName: CASE }),
      Code.FailedPrecondition,
      "a case of a child organization's conversation with its parent's agent",
    );
    expect(refused.rawMessage).toBe(EVAL_CASE_OTHER_ORGANIZATION);
    await expectGrpcCode(() => clients.evalQuery.getByAgent(agentEvalsAt(agent)), Code.NotFound, "the parent's agent kept no case");
  }, 300_000);

  it("[rpc:EvalCommandController.addCaseFromRun] [rpc:EvalRunCommandController.create] a turn sent a file that wrote its report, added to an agent with no evals with a PASS sentence, makes the agent's evals, its try may write too, and its failing try says why", async () => {
    const agent = await createAgentWith(clients, fixtures, tenancy.org, [], {
      name: uniqueName("ecr-agent"),
      instructions: "Write the variance report from the ledger.",
    });
    const ledger = await clients.fileCommand.upload({
      org: tenancy.org,
      filename: "ledger.csv",
      source: { case: "data", value: new TextEncoder().encode("account,budget,actual\nrent,1000,1200\n") },
    });
    fixtures.defer(() => clients.fileCommand.delete({ value: ledger.metadata!.id }).then(() => undefined));
    mock.enqueue(anthropicToolUse("call_write", "write_file", { file_path: REPORT_PATH, content: "rent is 20% over\n" }));
    mock.enqueue(anthropicText("I wrote the report."));
    const sent = await turn({
      org: tenancy.org,
      name: uniqueName("ecr-file"),
      agentRef: agentRefOf(agent),
      message: "Write the variance report.",
      fileIds: [ledger.metadata!.id],
    });

    const passWhen = "names rent as 20% over budget";
    const made = await clients.evalCommand.addCaseFromRun({ runId: sent.metadata!.id, caseName: "variance", passWhen });
    expect(made.spec?.agentId).toBe(agent.metadata!.id);
    expect(made.status?.cases.map((c) => c.caseName)).toEqual(["variance"]);
    const files = caseArchiveText((await clients.evalQuery.download(agentEvalsAt(agent))).artifact);
    expect(files["variance/files/ledger.csv"]).toBe("account,budget,actual\nrent,1000,1200\n");
    expect(files["variance/case.yaml"]).toContain("add_dirs:");
    expect(files["variance/prompt.md"], "the tools the answer used, and Read for the files").toBe(
      "---\nallowed_tools: [Write, Read]\n---\nWrite the variance report.\n",
    );
    expect(files["variance/graders/criteria.md"]).toBe(`---\ntype: llm\n---\n\nPASS if the response does this: ${passWhen}.\n`);
    expect(files["variance/graders/file-written-1.md"], "the report the answer wrote").toBe(`---\ntype: file_exists\npath: '${REPORT_PATH}'\n---\n`);

    mock.reset();
    mock.enqueue(anthropicToolUse("call_try_write", "write_file", { file_path: REPORT_PATH, content: "rent is fine\n" }));
    mock.enqueue(anthropicText("Rent is fine."));
    mock.enqueue(vote("failed"));
    mock.enqueue(vote("failed"));
    mock.enqueue(vote("failed"));
    const evalRun = await clients.evalRunCommand.create(
      makeEvalRun({ org: tenancy.org, agentId: agent.metadata!.id, agentEvals: [{}], caseGlob: "variance", ablation: EvalRunAblation.none }),
    );
    fixtures.defer(() => cancelAndDeleteEvalRun(clients, evalRun.metadata!.id));
    const ended = await awaitEvalRunEnd(clients, evalRun.metadata!.id, 300_000);
    const attempt = ended.status?.evals[0]?.cases[0]?.targets[0]?.withPlugin?.tries[0];
    const why = `state ${EvalRunTryState[attempt?.state ?? 0]} error "${attempt?.error ?? ""}" reason "${attempt?.notGradedReason ?? ""}"`;
    expect([attempt?.state, attempt?.score], `the file check passes, the rubric fails: ${why}`).toEqual([EvalRunTryState.graded, 0.5]);
    expect(attempt?.failure).toMatch(/^criteria: .*The judge's failed vote\.$/);
    // No allow_tools on the eval run: the case's own list grants Write, as
    // its creator may edit the agent's evals, and the case's notes say so.
    expect(ended.status?.evals[0]?.caseToolsGranted, "the eval run's creator may edit the agent's evals").toBe(true);
    expect(ended.status?.evals[0]?.cases[0]?.notes).toContain("Write granted by the case: the eval run's creator may edit this eval");
    const tryRun = await clients.agentExecutionQuery.get({ value: attempt?.runId ?? "" });
    expect(tryRun.spec?.tools, "the try is granted the tools its case lists").toEqual(expect.arrayContaining(["Write", "Read"]));
    const written = mock.scriptedRequests().flatMap((request) => toolResultsOf(request.body)).find((result) => result.tool_use_id === "call_try_write");
    expect(written, "the try's write is answered").toBeDefined();
    expect(written?.is_error ?? false, `the try's write succeeds: ${JSON.stringify(written?.content)}`).toBe(false);
    const bodies = mock.scriptedRequests().map((request) => JSON.stringify(request.body));
    expect(bodies.some((body) => body.includes("inputs/files/ledger.csv")), "the try is told of the file the case brings").toBe(true);
    expect(bodies.some((body) => body.includes(passWhen)), "the judge reads the PASS sentence").toBe(true);
  }, 480_000);
});
