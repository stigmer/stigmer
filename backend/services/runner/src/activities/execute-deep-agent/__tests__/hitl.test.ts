import { describe, it, expect } from "vitest";
import { Command } from "@langchain/langgraph";
import { detectPendingInterrupts, resolveResumeInput, reconcileUnattendedSkips } from "../hitl.js";
import { approvalsOf, refusalsOf } from "../turn-setup.js";
import { create } from "@bufbuild/protobuf";
import type { GraphStateSnapshot } from "../hitl.js";
import { AgentMessageSchema, ToolCallSchema, TurnRowsSchema } from "../../../gen/turn/ai/stigmer/runner/turn/v1/rows_pb.js";
import { ApprovalAction, ApprovalPolicySource, ToolCallStatus } from "../../../gen/turn/ai/stigmer/runner/turn/v1/enum_pb.js";

/** The runtime's reading of the answers onto the WAITING rows (`harness/approval-answers.ts`): a decision per WAITING tool-call id. */
function makeDecisions(
  toolCalls: Array<{ id: string; status: ToolCallStatus; approvalAction: ApprovalAction }>,
): ReadonlyMap<string, ApprovalAction> {
  const decisions = new Map<string, ApprovalAction>();
  for (const tc of toolCalls) {
    if (tc.status === ToolCallStatus.TOOL_CALL_WAITING_APPROVAL && tc.approvalAction !== ApprovalAction.UNSPECIFIED) {
      decisions.set(tc.id, tc.approvalAction);
    }
  }
  return decisions;
}

function makeGraphState(
  interrupts: Array<{ taskId: string; toolCallId: string; hasResume?: boolean }>,
): GraphStateSnapshot {
  return {
    values: {},
    next: [],
    tasks: interrupts.map(i => ({
      id: i.taskId,
      interrupts: [{
        value: { tool_call_id: i.toolCallId, message: "Approval needed" },
        ...(i.hasResume ? { resumeValue: { action: "approve" } } : {}),
      }],
    })),
  };
}

describe("resolveResumeInput", () => {
  it("names on each answer the tool call it was given for, so the gate can hold it to that call", () => {
    const state: GraphStateSnapshot = {
      values: {},
      next: [],
      tasks: [
        { id: "task-a", interrupts: [{ id: "intr-a", value: { tool_call_id: "call-a", message: "m" } }] },
        { id: "task-b", interrupts: [{ id: "intr-b", value: { tool_call_id: "call-b", message: "m" } }] },
      ],
    };
    const decisions = makeDecisions([
      { id: "call-a", status: ToolCallStatus.TOOL_CALL_WAITING_APPROVAL, approvalAction: ApprovalAction.APPROVE },
      { id: "call-b", status: ToolCallStatus.TOOL_CALL_WAITING_APPROVAL, approvalAction: ApprovalAction.SKIP },
    ]);

    const result = resolveResumeInput(decisions, state);

    if (!result.isResumeFromApproval) throw new Error("expected an approval resume");
    expect(result.graphInput.resume).toEqual({
      "intr-a": { action: "approve", tool_call_id: "call-a" },
      "intr-b": { action: "skip", tool_call_id: "call-b" },
    });
  });

  it("resumes a call of the host app's own tools on the host's answer alone, with no verdict", () => {
    const state: GraphStateSnapshot = {
      values: {},
      next: [],
      tasks: [
        { id: "task-c", interrupts: [{ id: "intr-c", value: { tool_call_id: "call-c", tool_name: "show_form", custom_tool: true } }] },
        { id: "task-d", interrupts: [{ id: "intr-d", value: { tool_call_id: "call-d", tool_name: "show_form", custom_tool: true } }] },
      ],
    };
    const answers = new Map([["call-c", { text: "done", isError: false }]]);

    const result = resolveResumeInput(new Map(), state, new Map(), answers);

    expect(result.isResumeFromApproval).toBe(true);
    if (!result.isResumeFromApproval) return;
    expect(result.graphInput.resume, "the unanswered call stays pending").toEqual({ "intr-c": { action: "answer" } });
  });

  it("never resumes a custom call on an approval decision for its id", () => {
    const state: GraphStateSnapshot = {
      values: {},
      next: [],
      tasks: [{ id: "task-c", interrupts: [{ id: "intr-c", value: { tool_call_id: "call-c", tool_name: "show_form", custom_tool: true } }] }],
    };
    const decisions = makeDecisions([{ id: "call-c", status: ToolCallStatus.TOOL_CALL_WAITING_APPROVAL, approvalAction: ApprovalAction.APPROVE }]);

    expect(resolveResumeInput(decisions, state).isResumeFromApproval).toBe(false);
  });

  it("reports not-a-resume when no interrupts exist (the caller sends the turn's user message)", () => {
    const decisions = makeDecisions([]);
    const state: GraphStateSnapshot = { values: {}, tasks: [], next: [] };

    const result = resolveResumeInput(decisions, state);

    expect(result.isResumeFromApproval).toBe(false);
    // No graphInput on this branch — the turn's user message has exactly ONE
    // construction site (the caller's), never a second copy here.
    expect("graphInput" in result).toBe(false);
  });

  it("reports not-a-resume when interrupts exist but no decisions", () => {
    const decisions = makeDecisions([]);
    const state = makeGraphState([{ taskId: "task-1", toolCallId: "call-1" }]);

    const result = resolveResumeInput(decisions, state);

    expect(result.isResumeFromApproval).toBe(false);
  });

  it("builds Command(resume) when interrupts match decisions", () => {
    const decisions = makeDecisions([{
      id: "call-1",
      status: ToolCallStatus.TOOL_CALL_WAITING_APPROVAL,
      approvalAction: ApprovalAction.APPROVE,
    }]);

    const state = makeGraphState([{ taskId: "task-1", toolCallId: "call-1" }]);

    const result = resolveResumeInput(decisions, state);

    if (!result.isResumeFromApproval) throw new Error("expected an approval resume");
    expect(result.graphInput).toBeInstanceOf(Command);
  });

  it("builds a resume Command for a REJECT decision (denies the tool, does not fail the run)", () => {
    const decisions = makeDecisions([{
      id: "call-1",
      status: ToolCallStatus.TOOL_CALL_WAITING_APPROVAL,
      approvalAction: ApprovalAction.REJECT,
    }]);

    const state = makeGraphState([{ taskId: "task-1", toolCallId: "call-1" }]);

    const result = resolveResumeInput(decisions, state);

    // REJECT resumes the gate like any other decision — the gate returns a
    // denial ToolMessage and the run continues. There is no execution-level
    // "rejection" flag any more; the terminal tool status is set by
    // reconcileNonExecutingDecisions.
    if (!result.isResumeFromApproval) throw new Error("expected an approval resume");
    expect(result.graphInput).toBeInstanceOf(Command);
  });

  it("carries a deny's reason on the resume value as its comment, and none on a deny without one", () => {
    const decisions = new Map([
      ["call-1", ApprovalAction.REJECT],
      ["call-2", ApprovalAction.REJECT],
    ]);
    const state = makeGraphState([
      { taskId: "task-1", toolCallId: "call-1" },
      { taskId: "task-2", toolCallId: "call-2" },
    ]);

    const result = resolveResumeInput(decisions, state, new Map([["call-1", "use make clean instead"]]));

    if (!result.isResumeFromApproval) throw new Error("expected an approval resume");
    expect(result.graphInput.resume).toEqual({
      "task-1": { action: "reject", tool_call_id: "call-1", comment: "use make clean instead" },
      "task-2": { action: "reject", tool_call_id: "call-2" },
    });
  });

  it("carries back the arguments a card showed, on a parent's and a nested sub-agent's interrupt, and none where the card showed the model's", () => {
    const rewritten = { command: "git push --dry-run" };
    const state: GraphStateSnapshot = {
      values: {},
      next: [],
      tasks: [
        { id: "task-1", interrupts: [{ value: { tool_call_id: "call-1", message: "m", args: rewritten } }] },
        // A sub-agent's interrupt surfaces under the parent task that ran `task`, keyed by its own id.
        { id: "task-2", interrupts: [{ id: "intr-nested", value: { tool_call_id: "call-2", message: "m", args: rewritten } }] },
        { id: "task-3", interrupts: [{ value: { tool_call_id: "call-3", message: "m" } }] },
        { id: "task-4", interrupts: [{ value: { tool_call_id: "call-4", message: "m", args: "not an object" } }] },
      ],
    };
    const decisions = new Map([
      ["call-1", ApprovalAction.APPROVE],
      ["call-2", ApprovalAction.APPROVE_ALL],
      ["call-3", ApprovalAction.APPROVE],
      ["call-4", ApprovalAction.APPROVE],
    ]);

    const result = resolveResumeInput(decisions, state);

    if (!result.isResumeFromApproval) throw new Error("expected an approval resume");
    expect(result.graphInput.resume).toEqual({
      "task-1": { action: "approve", tool_call_id: "call-1", args: rewritten },
      "intr-nested": { action: "approve", tool_call_id: "call-2", args: rewritten },
      "task-3": { action: "approve", tool_call_id: "call-3" },
      "task-4": { action: "approve", tool_call_id: "call-4" },
    });
  });

  it("handles multiple interrupts with mixed decisions", () => {
    const decisions = makeDecisions([
      {
        id: "call-1",
        status: ToolCallStatus.TOOL_CALL_WAITING_APPROVAL,
        approvalAction: ApprovalAction.APPROVE,
      },
      {
        id: "call-2",
        status: ToolCallStatus.TOOL_CALL_WAITING_APPROVAL,
        approvalAction: ApprovalAction.SKIP,
      },
    ]);

    const state = makeGraphState([
      { taskId: "task-1", toolCallId: "call-1" },
      { taskId: "task-2", toolCallId: "call-2" },
    ]);

    const result = resolveResumeInput(decisions, state);

    expect(result.isResumeFromApproval).toBe(true);
  });

  it("skips already-resumed interrupts", () => {
    const decisions = makeDecisions([{
      id: "call-1",
      status: ToolCallStatus.TOOL_CALL_WAITING_APPROVAL,
      approvalAction: ApprovalAction.APPROVE,
    }]);

    const state = makeGraphState([
      { taskId: "task-1", toolCallId: "call-1", hasResume: true },
    ]);

    const result = resolveResumeInput(decisions, state);

    expect(result.isResumeFromApproval).toBe(false);
  });
});

describe("detectPendingInterrupts", () => {
  it("normalizes each un-resumed interrupt into a pending approval and skips resumed ones", () => {
    const state: GraphStateSnapshot = {
      values: {},
      next: [],
      tasks: [
        {
          id: "task-1",
          interrupts: [{
            value: { tool_call_id: "call-1", tool_name: "shell", mcp_server_slug: "", message: "Run it?", policy_source: "builtin_category" },
          }],
        },
        {
          id: "task-2",
          interrupts: [{ value: { tool_call_id: "call-2", tool_name: "write_file", message: "Write?" }, resumeValue: { action: "approve" } }],
        },
      ],
    };

    expect(detectPendingInterrupts(state)).toEqual([
      { toolCallId: "call-1", toolName: "shell", mcpServerSlug: "", message: "Run it?", policySource: "builtin_category", policyHook: undefined, args: undefined, customTool: false },
    ]);
  });

  it("marks a call of the host app's own tools as the host's", () => {
    const state: GraphStateSnapshot = {
      values: {},
      next: [],
      tasks: [{ id: "task-1", interrupts: [{ value: { tool_call_id: "call-c", tool_name: "show_form", mcp_server_slug: "", message: "Waiting for the app's answer.", custom_tool: true } }] }],
    };
    expect(detectPendingInterrupts(state)).toEqual([
      { toolCallId: "call-c", toolName: "show_form", mcpServerSlug: "", message: "Waiting for the app's answer.", policySource: undefined, policyHook: undefined, args: undefined, customTool: true },
    ]);
  });

  it("reads the asking hook and a hook's rewritten arguments", () => {
    const state: GraphStateSnapshot = {
      values: {},
      next: [],
      tasks: [{
        id: "task-1",
        interrupts: [{
          value: {
            tool_call_id: "call-1",
            tool_name: "execute",
            message: "pushing needs a person",
            policy_source: "hook",
            policy_hook: "safety",
            args: { command: "git push --dry-run" },
          },
        }],
      }],
    };
    expect(detectPendingInterrupts(state)[0]).toMatchObject({
      policySource: "hook",
      policyHook: "safety",
      args: { command: "git push --dry-run" },
    });
  });

  it("reads an absent policy source as undefined", () => {
    const state: GraphStateSnapshot = {
      values: {},
      next: [],
      tasks: [{ id: "task-1", interrupts: [{ value: { tool_call_id: "call-1", tool_name: "shell", message: "Run it?" } }] }],
    };
    expect(detectPendingInterrupts(state)[0].policySource).toBeUndefined();
  });
});

describe("reconcileUnattendedSkips", () => {
  function statusWithCalls(
    toolCalls: Array<{ id: string; status: ToolCallStatus; result?: string }>,
  ) {
    return create(TurnRowsSchema, {
      messages: [
        create(AgentMessageSchema, {
          toolCalls: toolCalls.map(tc =>
            create(ToolCallSchema, {
              id: tc.id,
              name: "gated_tool",
              status: tc.status,
              result: tc.result ?? "",
            }),
          ),
        }),
      ],
    });
  }

  it("terminalizes a registry-recorded call to SKIPPED with UNATTENDED_SKIP provenance", () => {
    // The stream saw the gate's skip ToolMessage as a normal tool result and
    // marked the call COMPLETED — the reconciler owns the honest terminal shape.
    const status = statusWithCalls([
      { id: "call-1", status: ToolCallStatus.TOOL_CALL_COMPLETED, result: "was skipped" },
    ]);

    reconcileUnattendedSkips(status, new Map([["call-1", null]]));

    const tc = status.messages[0].toolCalls[0];
    expect(tc.status).toBe(ToolCallStatus.TOOL_CALL_SKIPPED);
    expect(tc.approvalPolicySource).toBe(ApprovalPolicySource.UNATTENDED_SKIP);
    expect(tc.policyEngineVersion).not.toBe("");
    // Server-owned human-decision fields stay untouched.
    expect(tc.approvalAction).toBe(ApprovalAction.UNSPECIFIED);
    expect(tc.approvedBy).toBe("");
  });

  it("settles the row the gate's refusal event failed: a skip with the skip message as its result and no error", () => {
    const status = statusWithCalls([{ id: "call-1", status: ToolCallStatus.TOOL_CALL_FAILED }]);
    status.messages[0].toolCalls[0].error = "the skip message the stream carried";

    reconcileUnattendedSkips(status, new Map([["call-1", null]]));

    const tc = status.messages[0].toolCalls[0];
    expect(tc.status).toBe(ToolCallStatus.TOOL_CALL_SKIPPED);
    expect(tc.error).toBe("");
    expect(tc.result).toContain("skipped automatically");
  });

  it("backfills the skip result on a row whose tool events never fired", () => {
    const status = statusWithCalls([
      { id: "call-1", status: ToolCallStatus.TOOL_CALL_RUNNING },
    ]);

    reconcileUnattendedSkips(status, new Map([["call-1", null]]));

    const tc = status.messages[0].toolCalls[0];
    expect(tc.status).toBe(ToolCallStatus.TOOL_CALL_SKIPPED);
    expect(tc.result).toContain("skipped automatically");
  });

  it("touches only registry entries and no-ops on an empty/absent registry", () => {
    const status = statusWithCalls([
      { id: "call-1", status: ToolCallStatus.TOOL_CALL_COMPLETED, result: "real result" },
    ]);

    reconcileUnattendedSkips(status, new Map([["other-call", null]]));
    reconcileUnattendedSkips(status, new Map());
    reconcileUnattendedSkips(status, undefined);

    const tc = status.messages[0].toolCalls[0];
    expect(tc.status).toBe(ToolCallStatus.TOOL_CALL_COMPLETED);
    expect(tc.result).toBe("real result");
    expect(tc.approvalPolicySource).toBe(ApprovalPolicySource.UNSPECIFIED);
  });

  it("covers sub-agent transcripts (sub-agent gates share the parent registry)", () => {
    const status = create(TurnRowsSchema, {
      messages: [],
      subAgentRuns: [{
        messages: [
          create(AgentMessageSchema, {
            toolCalls: [create(ToolCallSchema, {
              id: "sub-call-1",
              name: "gated_tool",
              status: ToolCallStatus.TOOL_CALL_COMPLETED,
            })],
          }),
        ],
      }],
    });

    reconcileUnattendedSkips(status, new Map([["sub-call-1", null]]));

    const tc = status.subAgentRuns[0].messages[0].toolCalls[0];
    expect(tc.status).toBe(ToolCallStatus.TOOL_CALL_SKIPPED);
    expect(tc.approvalPolicySource).toBe(ApprovalPolicySource.UNATTENDED_SKIP);
  });

  it("is idempotent", () => {
    const status = statusWithCalls([
      { id: "call-1", status: ToolCallStatus.TOOL_CALL_COMPLETED },
    ]);

    reconcileUnattendedSkips(status, new Map([["call-1", null]]));
    const after = JSON.stringify(status.messages[0].toolCalls[0]);
    reconcileUnattendedSkips(status, new Map([["call-1", null]]));

    expect(JSON.stringify(status.messages[0].toolCalls[0])).toBe(after);
  });
});

describe("reconcileUnattendedSkips — a hook's ask", () => {
  it("names the hook whose ask was skipped, and no hook when the default asked", () => {
    const status = create(TurnRowsSchema, {
      messages: [create(AgentMessageSchema, {
        toolCalls: [
          create(ToolCallSchema, { id: "call-h", name: "execute", status: ToolCallStatus.TOOL_CALL_RUNNING }),
          create(ToolCallSchema, { id: "call-d", name: "execute", status: ToolCallStatus.TOOL_CALL_RUNNING }),
        ],
      })],
    });
    reconcileUnattendedSkips(status, new Map([["call-h", "safety"], ["call-d", null]]));
    const [hooked, defaulted] = status.messages[0]!.toolCalls;
    expect(hooked).toMatchObject({ approvalPolicySource: ApprovalPolicySource.UNATTENDED_SKIP, approvalPolicyHook: "safety" });
    expect(defaulted).toMatchObject({ approvalPolicySource: ApprovalPolicySource.UNATTENDED_SKIP, approvalPolicyHook: "" });
  });
});

describe("refusalsOf", () => {
  it("holds each refused call with the reason given, and nothing allowed", () => {
    const refused = refusalsOf(
      new Map([
        ["call-1", ApprovalAction.REJECT],
        ["call-2", ApprovalAction.SKIP],
        ["call-3", ApprovalAction.APPROVE],
      ]),
      new Map([["call-1", "use make clean instead"]]),
    );
    expect([...refused.entries()]).toEqual([
      ["call-1", { action: "reject", comment: "use make clean instead" }],
      ["call-2", { action: "skip", comment: "" }],
    ]);
  });
});

describe("approvalsOf", () => {
  it("holds each call a person approved or approved all of, and nothing refused", () => {
    const approved = approvalsOf(
      new Map([
        ["call-1", ApprovalAction.APPROVE],
        ["call-2", ApprovalAction.APPROVE_ALL],
        ["call-3", ApprovalAction.SKIP],
        ["call-4", ApprovalAction.REJECT],
      ]),
    );
    expect([...approved]).toEqual(["call-1", "call-2"]);
  });
});
