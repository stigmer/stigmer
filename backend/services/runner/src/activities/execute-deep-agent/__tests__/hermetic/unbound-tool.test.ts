/**
 * Hermetic: a call to a tool the graph does not have, through the whole
 * `ExecuteDeepAgent` activity (stigmer#3410).
 *
 * A model can name a tool it was never given. LangChain's tool node answers
 * such a call itself and fires no tool events, so until the unbound-tool
 * middleware (`middleware/unbound-tool.ts`) the call's row opened from the
 * model's message and never settled. Invariants pinned:
 *  - The call is ONE failed row carrying `unboundToolMessage`, with no card
 *    and no provenance, and the turn completes. It holds under
 *    auto-approve-all and with the gate installed.
 *  - The model's next request carries exactly that message as the call's
 *    result.
 *  - A bound call made in the same reply runs and settles beside it, each
 *    with its own row.
 *  - The session log holds the call's `agent.tool_use` and an error
 *    `agent.tool_result` with that message, and the fold reads it as it
 *    reads a refusal by the agent's lists.
 *  - Inside a sub-agent, the worker's call to an unbound name is one failed
 *    row in its own transcript.
 *  - A call naming a server's tool by its bare name is refused with the
 *    full name that graph was offered, beside a host app's own tool too, and
 *    the model's next call by that name runs. The root and a saved sub-agent
 *    whose servers list one bare name are each told their own (stigmer#4160).
 *  - A call to `execute` on a graph whose backend runs no commands (plan
 *    mode, a conversation without a computer) is refused as unbound, though
 *    deepagents builds the tool there and only hides it from the model: one
 *    failed row with the unbound message, no card, and the turn completes.
 *    It holds with the gate installed, where the call was held for approval
 *    of a command that could only answer "execution not available", and
 *    under auto-approve-all (stigmer#3541).
 *  - `delete`, which Stigmer's deepagents profile leaves unbuilt, is never
 *    offered to this driver's model and a call to it is refused as unbound,
 *    as on production's graph: the scripted model states the build's
 *    `provider:model` name, so the profile resolves here too
 *    (`scripted-model-module.ts`, stigmer#3540).
 *  - A saved sub-agent's graph, whose model comes through the same seam
 *    (`modelFactory`), resolves the profile too: its worker is offered no
 *    `delete` either.
 */

import { mkdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { InteractionMode, RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { Computer, Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { foldSession, turnOf, type ToolUse } from "@stigmer/session-log";

vi.mock("../../../../shared/model-client.js", async () =>
  (await import("../../__test-utils__/scripted-model-module.js")).scriptedModelClientModule(),
);
vi.mock("../../../../client/stigmer-client.js", async () =>
  (await import("../../../../__test-utils__/hermetic-activity.js")).hermeticStigmerClientModule(),
);

import {
  ScriptedClock,
  createHermeticEnvironment,
  type ExecutionRecord,
  type HermeticEnvironment,
} from "../../../../__test-utils__/hermetic-activity.js";
import { savedAgentFixture } from "../../../../__test-utils__/execution-record-fixture.js";
import { HttpMcpServer } from "../../../../__test-utils__/http-mcp-server.js";
import { stubRegistryFetch } from "../../../../__test-utils__/model-registry-fixture.js";
import { ToolScope, outOfScopeMessage } from "../../../../shared/tool-lists.js";
import { unboundToolMessage } from "../../../../middleware/unbound-tool.js";
import {
  beginDeepAgentScenario,
  deepAgentExecutionRecord,
  runDeepAgentTurn,
  sessionWorkspaceDir,
} from "../../__test-utils__/hermetic-deep-agent.js";
import type { ScriptedToolCall } from "../../__test-utils__/scripted-model.js";
import { ApprovalPolicySource, ToolCallStatus } from "../../../../gen/turn/ai/stigmer/runner/turn/v1/enum_pb.js";

const UNBOUND_CALL: ScriptedToolCall = { id: "call-hermetic-unbound-0001", name: "made_up_tool", args: { query: "anything" } };
const BOUND_CALL: ScriptedToolCall = { id: "call-hermetic-bound-0001", name: "ls", args: { path: "/" } };

const LIST_ENVIRONMENTS = { name: "list_environments", description: "List the environments.", inputSchema: { type: "object" as const, properties: {} } };
const consoleServer = new HttpMcpServer([LIST_ENVIRONMENTS], async () => "dev, demo");
const opsServer = new HttpMcpServer([LIST_ENVIRONMENTS], async () => "staging");

/** Each tool result the model was handed, by its call id. */
function resultsById(transcript: readonly BaseMessage[]): Map<string, string> {
  return new Map(
    transcript.filter((m) => ToolMessage.isInstance(m)).map((m) => [(m as ToolMessage).tool_call_id, String(m.content)]),
  );
}

/** The folded session's tool uses for this turn, by tool name (each name is called once per case). */
function foldedUses(record: ExecutionRecord): Map<string, ToolUse> {
  const items = turnOf(foldSession(record.sessionEvents), record.executionId)?.items ?? [];
  return new Map(items.filter((item): item is ToolUse => item.kind === "tool_use").map((use) => [use.name, use]));
}

describe("ExecuteDeepAgent hermetic — a call to a tool the graph does not have", () => {
  let env: HermeticEnvironment;
  let registry: ReturnType<typeof stubRegistryFetch>;
  const clock = new ScriptedClock();

  beforeAll(async () => {
    await Promise.all([consoleServer.start(), opsServer.start()]);
    env = createHermeticEnvironment();
    registry = stubRegistryFetch({ localOrigins: [consoleServer.url, opsServer.url] });
    clock.install();
  });

  afterAll(async () => {
    clock.uninstall();
    registry.restore();
    env.dispose();
    await Promise.all([consoleServer.stop(), opsServer.stop()]);
  });

  // The fold's reading of a refusal by the agent's lists, measured on the same driver, so the unbound case is pinned to it.
  let listsRefusalState: ToolUse["state"] | undefined;
  beforeAll(async () => {
    const lists = { tools: [], disallowedTools: ["Write"] };
    const record = deepAgentExecutionRecord({ message: "Write a file.", disallowedTools: lists.disallowedTools });
    const call: ScriptedToolCall = { id: "call-hermetic-listed-out-0002", name: "write_file", args: { file_path: "/out.txt", content: "x" } };
    const scenario = beginDeepAgentScenario({
      env,
      clock,
      record,
      script: () => ({ turns: [{ toolCalls: [call] }, { text: "I cannot." }] }),
    });
    mkdirSync(sessionWorkspaceDir(env), { recursive: true });
    await runDeepAgentTurn(scenario);
    const [row] = record.toolCalls();
    expect(row!.result || row!.error).toContain(outOfScopeMessage("write_file", ToolScope.of("The agent", lists)));
    listsRefusalState = foldedUses(record).get(call.name)?.state;
    expect(listsRefusalState).toBeDefined();
  });

  for (const autoApproveAll of [false, true]) {
    it(`fails the unbound call's row with the message the model read, beside a bound call that runs (auto-approve-all ${autoApproveAll})`, async () => {
      const record = deepAgentExecutionRecord({ message: "Search for it.", autoApproveAll });
      const read: Array<Map<string, string>> = [];
      const scenario = beginDeepAgentScenario({
        env,
        clock,
        record,
        script: () => (transcript) => {
          const results = resultsById(transcript);
          if (results.size === 0) return { text: "Looking.", toolCalls: [BOUND_CALL, UNBOUND_CALL] };
          read.push(results);
          return { text: "I have no search tool." };
        },
      });
      mkdirSync(sessionWorkspaceDir(env), { recursive: true });

      const invocation = await runDeepAgentTurn(scenario);

      expect(invocation.outcome.kind).toBe("returned");
      expect(record.persistedPhases.at(-1)).toBe(RunPhase.RUN_COMPLETED);
      const message = unboundToolMessage(UNBOUND_CALL.name);
      expect(read.at(-1)?.get(UNBOUND_CALL.id), "the model reads the refusal as the call's result").toBe(message);

      const rows = record.toolCalls();
      expect(rows.map((r) => r.id).sort(), "one row per call").toEqual([BOUND_CALL.id, UNBOUND_CALL.id].sort());
      const bound = rows.find((r) => r.id === BOUND_CALL.id)!;
      expect(bound.status, "the bound call ran").toBe(ToolCallStatus.TOOL_CALL_COMPLETED);
      const unbound = rows.find((r) => r.id === UNBOUND_CALL.id)!;
      expect(unbound.status).toBe(ToolCallStatus.TOOL_CALL_FAILED);
      expect(unbound.result || unbound.error).toBe(message);
      expect(unbound.requiresApproval, "no card").toBe(false);
      expect(unbound.approvalPolicySource, "no provenance").toBe(ApprovalPolicySource.UNSPECIFIED);
      expect(unbound.policyEngineVersion).toBe("");

      const uses = record.sessionEvents.flatMap((e) => (e.event.case === "agentToolUse" ? [e.event.value] : []));
      expect(uses.map((u) => u.name)).toContain(UNBOUND_CALL.name);
      const results = record.sessionEvents.flatMap((e) => (e.event.case === "agentToolResult" ? [e.event.value] : []));
      expect(
        results.filter((r) => r.content.map((c) => c.text).join("") === message).map((r) => r.isError),
        "one error result carrying the message",
      ).toEqual([true]);
      expect(foldedUses(record).get(UNBOUND_CALL.name)?.state, "folded as a refusal by the lists is").toBe(
        listsRefusalState,
      );
    });
  }

  it("fails a sub-agent's call to an unbound name in its own transcript", async () => {
    const WORKER = "You are the hermetic worker.";
    const worker = savedAgentFixture("worker", { description: "Works.", instructions: WORKER });
    const record = deepAgentExecutionRecord({ message: "Delegate.", subagents: [worker] });
    const subCall: ScriptedToolCall = { id: "call-sub-unbound", name: "made_up_tool", args: {} };
    const scenario = beginDeepAgentScenario({
      env,
      clock,
      record,
      script: (_tools, context) =>
        context.systemPrompt.includes(WORKER)
          ? { turns: [{ toolCalls: [subCall] }, { text: "I have no such tool." }] }
          : {
              turns: [
                { toolCalls: [{ id: "call-task", name: "task", args: { description: "Do it.", subagent_type: "worker" } }] },
                { text: "Done." },
              ],
            },
    });
    mkdirSync(sessionWorkspaceDir(env), { recursive: true });

    const invocation = await runDeepAgentTurn(scenario);

    expect(invocation.outcome.kind).toBe("returned");
    expect(record.persistedPhases.at(-1)).toBe(RunPhase.RUN_COMPLETED);
    const subRows = record.lastFullRows!.subAgentRuns.flatMap((sa) => sa.messages.flatMap((m) => m.toolCalls));
    expect(subRows.map((r) => [r.id, r.status])).toEqual([[subCall.id, ToolCallStatus.TOOL_CALL_FAILED]]);
    expect(subRows[0]!.error || subRows[0]!.result).toBe(unboundToolMessage(subCall.name));
    expect(subRows[0]!.approvalPolicySource).toBe(ApprovalPolicySource.UNSPECIFIED);
  });

  it("answers a server tool's bare name with its full one, on the root and in a sub-agent, and the full name runs", async () => {
    clock.reset();
    const WORKER = "You are the hermetic ops worker.";
    const worker = savedAgentFixture("worker", {
      description: "Works.",
      instructions: WORKER,
      harness: Harness.STIGMER,
      mcpServers: [{ name: "ops", url: `${opsServer.url}/mcp` }],
    });
    const record = deepAgentExecutionRecord({
      message: "Which environments are there?",
      mcpServers: [{ name: "console", url: `${consoleServer.url}/mcp` }],
      customTools: [{ name: "current_page", description: "The page the person has open.", inputSchema: { type: "object" } }],
      subagents: [worker],
    });
    const scenario = beginDeepAgentScenario({
      env,
      clock,
      record,
      script: (_tools, context) =>
        context.systemPrompt.includes(WORKER)
          ? {
              turns: [
                { toolCalls: [{ id: "call-sub-bare", name: "list_environments", args: {} }] },
                { toolCalls: [{ id: "call-sub-full", name: "mcp__ops__list_environments", args: {} }] },
                { text: "staging" },
              ],
            }
          : {
              turns: [
                { toolCalls: [{ id: "call-bare", name: "list_environments", args: {} }] },
                { toolCalls: [{ id: "call-full", name: "mcp__console__list_environments", args: {} }] },
                { toolCalls: [{ id: "call-task", name: "task", args: { description: "Ask ops.", subagent_type: "worker" } }] },
                { text: "Done." },
              ],
            },
    });
    mkdirSync(sessionWorkspaceDir(env), { recursive: true });

    await runDeepAgentTurn(scenario);

    expect(record.persistedPhases.at(-1)).toBe(RunPhase.RUN_COMPLETED);
    const rootRows = record.toolCalls().filter((row) => row.name === "list_environments");
    const subRows = record.lastFullRows!.subAgentRuns.flatMap((sa) => sa.messages.flatMap((m) => m.toolCalls));
    const refusal = (full: string) => `Error: list_environments is not a valid tool. To call that tool, use its full name: ${full}. Call only the tools you were given.`;
    const read = (rows: typeof rootRows) => rows.map((row) => [row.id, row.status, row.error || row.result]);
    expect(read(rootRows)).toEqual([
      ["call-bare", ToolCallStatus.TOOL_CALL_FAILED, refusal("mcp__console__list_environments")],
      ["call-full", ToolCallStatus.TOOL_CALL_COMPLETED, "dev, demo"],
    ]);
    expect(read(subRows)).toEqual([
      ["call-sub-bare", ToolCallStatus.TOOL_CALL_FAILED, refusal("mcp__ops__list_environments")],
      ["call-sub-full", ToolCallStatus.TOOL_CALL_COMPLETED, "staging"],
    ]);
    expect([consoleServer.calls.length, opsServer.calls.length], "a refused call reaches no server").toEqual([1, 1]);
  });

  /** Plays one `execute` call and the reply after it, on a graph whose backend runs no commands. */
  async function playExecute(record: ExecutionRecord): Promise<{ read: string | undefined; boundNames: readonly string[] }> {
    const call: ScriptedToolCall = { id: "call-hermetic-hidden-exec-0001", name: "execute", args: { command: "echo hi" } };
    const read: Array<Map<string, string>> = [];
    let boundNames: readonly string[] = [];
    const scenario = beginDeepAgentScenario({
      env,
      clock,
      record,
      script: (names) => (transcript) => {
        boundNames = names;
        const results = resultsById(transcript);
        if (results.size === 0) return { toolCalls: [call] };
        read.push(results);
        return { text: "I cannot run commands here." };
      },
    });
    mkdirSync(sessionWorkspaceDir(env), { recursive: true });

    const invocation = await runDeepAgentTurn(scenario);

    expect(invocation.outcome.kind).toBe("returned");
    expect(record.persistedPhases.at(-1), "the turn completes; nobody is asked").toBe(RunPhase.RUN_COMPLETED);
    const [row] = record.toolCalls();
    expect(row!.id).toBe(call.id);
    expect(row!.status).toBe(ToolCallStatus.TOOL_CALL_FAILED);
    expect(row!.result || row!.error).toBe(unboundToolMessage("execute"));
    expect(row!.requiresApproval, "no card").toBe(false);
    expect(row!.approvalPolicySource, "no provenance").toBe(ApprovalPolicySource.UNSPECIFIED);
    return { read: read.at(-1)?.get(call.id), boundNames };
  }

  for (const autoApproveAll of [false, true]) {
    it(`in plan mode, a call to the hidden execute is refused as unbound: one failed row, no card (auto-approve-all ${autoApproveAll})`, async () => {
      const record = deepAgentExecutionRecord({ message: "Run it.", autoApproveAll });
      record.execution.spec!.interactionMode = InteractionMode.PLAN;

      const { read, boundNames } = await playExecute(record);

      expect(boundNames, "deepagents hides execute in plan mode").not.toContain("execute");
      expect(read, "the model reads the unbound message").toBe(unboundToolMessage("execute"));
    });
  }

  it("without a computer, a call to the hidden execute is refused as unbound: one failed row, no card", async () => {
    const record = deepAgentExecutionRecord({ message: "Run it.", computer: Computer.NONE });

    const { read, boundNames } = await playExecute(record);

    expect(boundNames, "deepagents hides execute without a computer").not.toContain("execute");
    expect(read).toBe(unboundToolMessage("execute"));
  });

  it("never offers delete, and refuses a call to it as unbound, as production's graph does", async () => {
    const call: ScriptedToolCall = { id: "call-hermetic-delete-0001", name: "delete", args: { file_path: "/notes.txt" } };
    const record = deepAgentExecutionRecord({ message: "Delete the notes." });
    const read: Array<Map<string, string>> = [];
    let boundNames: readonly string[] = [];
    const scenario = beginDeepAgentScenario({
      env,
      clock,
      record,
      script: (names) => (transcript) => {
        boundNames = names;
        const results = resultsById(transcript);
        if (results.size === 0) return { toolCalls: [call] };
        read.push(results);
        return { text: "I cannot delete files." };
      },
    });
    mkdirSync(sessionWorkspaceDir(env), { recursive: true });

    await runDeepAgentTurn(scenario);

    expect(boundNames, "Stigmer's profile resolved: no delete").not.toContain("delete");
    expect(boundNames).toContain("write_file");
    expect(record.persistedPhases.at(-1)).toBe(RunPhase.RUN_COMPLETED);
    expect(read.at(-1)?.get(call.id)).toBe(unboundToolMessage("delete"));
    const [row] = record.toolCalls();
    expect([row!.id, row!.status, row!.requiresApproval]).toEqual([call.id, ToolCallStatus.TOOL_CALL_FAILED, false]);
  });

  it("offers a sub-agent's graph no delete either: its model comes through the same seam", async () => {
    const WORKER = "You are the hermetic worker.";
    const worker = savedAgentFixture("worker", { description: "Works.", instructions: WORKER });
    const record = deepAgentExecutionRecord({ message: "Delegate.", subagents: [worker] });
    let workerNames: readonly string[] | undefined;
    const scenario = beginDeepAgentScenario({
      env,
      clock,
      record,
      script: (names, context) => {
        if (!context.systemPrompt.includes(WORKER)) {
          return {
            turns: [
              { toolCalls: [{ id: "call-task-worker", name: "task", args: { description: "Do it.", subagent_type: "worker" } }] },
              { text: "Done." },
            ],
          };
        }
        workerNames ??= names;
        return { turns: [{ text: "Worked." }] };
      },
    });
    mkdirSync(sessionWorkspaceDir(env), { recursive: true });

    await runDeepAgentTurn(scenario);

    expect(record.persistedPhases.at(-1)).toBe(RunPhase.RUN_COMPLETED);
    expect(workerNames, "the worker was asked").toBeDefined();
    expect(workerNames).toContain("write_file");
    expect(workerNames, "Stigmer's profile resolved in the worker's graph").not.toContain("delete");
  });
});
