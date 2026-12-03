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
 *  - In plan mode `execute` is still bound (deepagents only hides it from
 *    the model), so a call to it runs deepagents' tool and its row settles
 *    with deepagents' own answer; it is not this case. Pinned under
 *    auto-approve-all: with the gate installed the call is held for
 *    approval like any shell call, before the tool would answer.
 *
 * `delete` is pinned on a real graph instead
 * (`middleware/__tests__/unbound-tool.test.ts`): the scripted model here is
 * not one of the provider classes Stigmer's deepagents profile is registered
 * for (`deepagents-profiles.ts`), so this driver's graph still binds the
 * `delete` that production's never builds.
 */

import { mkdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { InteractionMode, RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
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
import { stubRegistryFetch } from "../../../../__test-utils__/model-registry-fixture.js";
import { ToolScope, outOfScopeMessage } from "../../../../shared/tool-lists.js";
import {
  beginDeepAgentScenario,
  deepAgentExecutionRecord,
  runDeepAgentTurn,
  sessionWorkspaceDir,
} from "../../__test-utils__/hermetic-deep-agent.js";
import type { ScriptedToolCall } from "../../__test-utils__/scripted-model.js";
import { ApprovalPolicySource, ToolCallStatus } from "../../../../gen/turn/ai/stigmer/runner/turn/v1/enum_pb.js";

/** What the model reads for an unbound name (the module's message, inline until the module exists). */
function unboundToolMessage(name: string): string {
  return `Error: ${name} is not a valid tool. Call only the tools you were given.`;
}

const UNBOUND_CALL: ScriptedToolCall = { id: "call-hermetic-unbound-0001", name: "made_up_tool", args: { query: "anything" } };
const BOUND_CALL: ScriptedToolCall = { id: "call-hermetic-bound-0001", name: "ls", args: { path: "/" } };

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

  beforeAll(() => {
    env = createHermeticEnvironment();
    registry = stubRegistryFetch();
    clock.install();
  });

  afterAll(() => {
    clock.uninstall();
    registry.restore();
    env.dispose();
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

  it("in plan mode, execute is still bound: deepagents' own tool answers it and its row settles", async () => {
    const call: ScriptedToolCall = { id: "call-hermetic-plan-exec-0001", name: "execute", args: { command: "echo hi" } };
    const record = deepAgentExecutionRecord({ message: "Run it.", autoApproveAll: true });
    record.execution.spec!.interactionMode = InteractionMode.PLAN;
    const read: Array<Map<string, string>> = [];
    const scenario = beginDeepAgentScenario({
      env,
      clock,
      record,
      script: () => (transcript) => {
        const results = resultsById(transcript);
        if (results.size === 0) return { toolCalls: [call] };
        read.push(results);
        return { text: "I cannot run commands while planning." };
      },
    });
    mkdirSync(sessionWorkspaceDir(env), { recursive: true });

    await runDeepAgentTurn(scenario);

    expect(record.persistedPhases.at(-1)).toBe(RunPhase.RUN_COMPLETED);
    const answer = read.at(-1)?.get(call.id) ?? "";
    expect(answer, "deepagents' tool answered, not the unbound check").toContain("Execution not available");
    const [row] = record.toolCalls();
    expect(row!.id).toBe(call.id);
    expect(row!.status, "the tool ran and returned its own answer").toBe(ToolCallStatus.TOOL_CALL_COMPLETED);
    expect(row!.result).toContain("Execution not available");
  });
});
