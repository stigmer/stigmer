/**
 * Hermetic arm: a SUB-AGENT's gated call pauses the turn and resumes on the
 * person's approval, through the real turn stream, on the durable (sqlite)
 * checkpointer.
 *
 * The sub-agent carries the parent's gate (`subagent-transformer.ts`), so its
 * `execute` waits for a person like the root's would; the interrupt is raised
 * inside the parent's `task`-tool task, and `hitl.ts` resumes it by the
 * interrupt's own id (`subagent-approval-propagation.test.ts` proves that on
 * the bare graph). This arm pins what the user sees across the round trip:
 *
 *  - turn one pauses WAITING_FOR_APPROVAL with the sub-agent's call as the one
 *    waiting row, nothing run, and the delegation still open (the `task` row
 *    running, the sub-agent row running), never failed by the pause;
 *  - turn two resumes inside the gate: the command runs exactly once, the
 *    sub-agent and its `task` row close COMPLETED, and the turn completes.
 *
 * It is also the stream the LangChain upgrades record for a paused sub-agent
 * (`translator.ts`'s header: streams recorded on both versions and compared),
 * the case no golden holds.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { ToolMessage } from "@langchain/core/messages";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { AgentSchema } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";

vi.mock("../../../../shared/model-client.js", async () =>
  (await import("../../__test-utils__/scripted-model-module.js")).scriptedModelClientModule(),
);
vi.mock("../../../../client/stigmer-client.js", async () =>
  (await import("../../../../__test-utils__/hermetic-activity.js")).hermeticStigmerClientModule(),
);

import {
  ScriptedClock,
  createHermeticEnvironment,
  type HermeticEnvironment,
} from "../../../../__test-utils__/hermetic-activity.js";
import { stubRegistryFetch } from "../../../../__test-utils__/model-registry-fixture.js";
import {
  beginDeepAgentScenario,
  deepAgentExecutionRecord,
  runDeepAgentTurn,
  sessionWorkspaceDir,
} from "../../__test-utils__/hermetic-deep-agent.js";
import type { ScriptedToolCall } from "../../__test-utils__/scripted-model.js";
import { ApprovalAction, SubAgentStatus, ToolCallStatus } from "../../../../gen/turn/ai/stigmer/runner/turn/v1/enum_pb.js";

const HELPER_INSTRUCTIONS = "You are the hermetic helper. Run what you are asked to.";
const TASK_CALL_ID = "call-hermetic-task-0001";
const SUB_CALL: ScriptedToolCall = { id: "call-hermetic-sub-exec-0001", name: "execute", args: { command: "echo ran >> ran-sub.log" } };
const HELPER_ANSWER = "The command ran.";
const ROOT_CLOSING = "The helper ran the command.";
const DECIDED_AT = "2026-01-01T00:00:30.000Z";

describe("ExecuteDeepAgent hermetic — a sub-agent's gated call (sqlite)", () => {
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

  it("pauses on the sub-agent's gate, then the approval runs its call once and completes", async () => {
    // ── Arrange ──────────────────────────────────────────────────────────────
    const helper = create(AgentSchema, {
      metadata: { id: "agt_helper", name: "helper", slug: "helper" },
      spec: { description: "Runs commands.", instructions: HELPER_INSTRUCTIONS },
      status: { versionHash: "e".repeat(64) },
    });
    const record = deepAgentExecutionRecord({ message: "Have the helper run the command.", subagents: [helper] });
    const scenario = beginDeepAgentScenario({
      env,
      clock,
      record,
      checkpointer: "sqlite",
      clientOverrides: { getAgentByReference: vi.fn(async () => helper) },
      script: (_tools, context) =>
        context.systemPrompt.includes(HELPER_INSTRUCTIONS)
          ? (transcript) =>
              transcript.some((m) => ToolMessage.isInstance(m))
                ? { text: HELPER_ANSWER, usage: { inputTokens: 700, outputTokens: 10 } }
                : { text: "Running it.", toolCalls: [SUB_CALL], usage: { inputTokens: 600, outputTokens: 20 } }
          : (transcript) =>
              transcript.some((m) => ToolMessage.isInstance(m))
                ? { text: ROOT_CLOSING, usage: { inputTokens: 1_800, outputTokens: 30 } }
                : {
                    text: "Delegating to the helper.",
                    toolCalls: [{ id: TASK_CALL_ID, name: "task", args: { description: "Run the command.", subagent_type: "helper" } }],
                    usage: { inputTokens: 1_500, outputTokens: 60 },
                  },
    });
    const ranLines = (): number => {
      const path = join(sessionWorkspaceDir(env), "ran-sub.log");
      return existsSync(path) ? readFileSync(path, "utf8").trim().split("\n").filter(Boolean).length : 0;
    };

    // ── Turn 1: the sub-agent's gate pauses the turn ─────────────────────────
    const turn1 = await runDeepAgentTurn(scenario, { turnSeq: 0 });
    expect(turn1.outcome.kind).toBe("returned");
    expect((turn1.outcome as { value: Record<string, unknown> }).value.phase).toBe("RUN_WAITING_FOR_APPROVAL");
    expect(record.waitingToolCalls().map((tc) => tc.id)).toEqual([SUB_CALL.id]);
    expect(ranLines(), "nothing runs before a decision").toBe(0);
    const paused = record.rowsOf(record.lastFullStatus!);
    const pausedTask = paused.messages.flatMap((m) => m.toolCalls).find((tc) => tc.id === TASK_CALL_ID);
    expect(pausedTask?.status, "the delegation is waiting, not failed").toBe(ToolCallStatus.TOOL_CALL_RUNNING);
    expect(pausedTask?.error ?? "").toBe("");
    expect(paused.subAgentRuns.map((s) => [s.id, s.status])).toEqual([[TASK_CALL_ID, SubAgentStatus.SUB_AGENT_IN_PROGRESS]]);

    // ── Between turns: the person approves ───────────────────────────────────
    expect(record.decideWaitingToolCalls(ApprovalAction.APPROVE, DECIDED_AT)).toBe(1);

    // ── Turn 2: the resume reaches the sub-agent's gate ──────────────────────
    const turn2 = await runDeepAgentTurn(scenario, { turnSeq: 1 });
    expect(turn2.outcome.kind).toBe("returned");
    expect((turn2.outcome as { value: Record<string, unknown> }).value.phase).toBe("RUN_COMPLETED");
    expect(record.persistedPhases.at(-1)).toBe(RunPhase.RUN_COMPLETED);
    expect(ranLines(), "the approved call ran exactly once").toBe(1);

    const final = record.rowsOf(record.lastFullStatus!);
    expect(final.messages.flatMap((m) => m.toolCalls).find((tc) => tc.id === TASK_CALL_ID)?.status).toBe(ToolCallStatus.TOOL_CALL_COMPLETED);
    expect(final.subAgentRuns.map((s) => [s.id, s.status])).toEqual([[TASK_CALL_ID, SubAgentStatus.SUB_AGENT_COMPLETED]]);
    const subRows = final.subAgentRuns[0]!.messages.flatMap((m) => m.toolCalls).filter((tc) => tc.id === SUB_CALL.id);
    expect(subRows, "one row for the sub-agent's call").toHaveLength(1);
    expect(subRows[0]!.status).toBe(ToolCallStatus.TOOL_CALL_COMPLETED);
    expect(final.messages.at(-1)?.content).toBe(ROOT_CLOSING);
    expect(registry.urls.every((u) => u.includes("/model-registry"))).toBe(true);
  });
});
