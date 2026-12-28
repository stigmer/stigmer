/**
 * The sub-agent middleware stack: its order (the model retry last, the empty
 * reply outside everything that prices, spans or retries a call), the
 * parent's cost advisory view it shares, the periodic budget (advisories
 * every 30 model calls, never a stop), a fresh loop detector per stack, and
 * how the approval gate is inherited or stripped of its CAS routing. The
 * periodic advisory is pinned as a user-role message on the 31st call: until
 * stigmer/stigmer#1354 it was a system message, so every sub-agent on an
 * Anthropic model failed there.
 */

import { describe, it, expect, vi } from "vitest";
import { AIMessage, HumanMessage, SystemMessage } from "@langchain/core/messages";
import { buildSubAgentMiddleware } from "../subagent-wiring.js";
import { createCostAdvisoryMiddleware } from "../../../middleware/cost-advisory.js";
import { ADVISORY_LEAD_IN } from "../../../middleware/advisory-message.js";
import type { ModelCallRequest } from "../../../middleware/types.js";
import * as approvalGateModule from "../../../middleware/approval-gate.js";
import { McpToolIndex } from "../../../shared/mcp-tool-names.js";
import { ToolScope } from "../../../shared/tool-lists.js";

describe("buildSubAgentMiddleware", () => {
  it("returns the correct middleware order without a cost advisory", () => {
    const stack = buildSubAgentMiddleware({ runsCommands: false });

    expect(stack).toHaveLength(10);
    expect(stack[0].name).toBe("LoopDetectionMiddleware");
    expect(stack[1].name).toBe("ExecutionBudgetMiddleware");
    expect(stack[2].name).toBe("StigmerToolIntentMiddleware");
    expect(stack[3].name).toBe("ToolTruncationMiddleware");
    expect(stack[4].name, "right inside truncation, which measures the pointer to an image").toBe("ToolImagesMiddleware");
    expect(stack[5].name, "always, right after them").toBe("UnboundToolMiddleware");
    expect(stack[6].name, "always: an empty reply is asked once here too").toBe("EmptyReplyMiddleware");
    expect(stack[7].name).toBe("ErrorHintsMiddleware");
    expect(stack[8].name).toBe("OtelSpansMiddleware");
    expect(stack[9].name, "last, so a retried reply re-runs no bookkeeping").toBe("ModelRetryMiddleware");
  });

  it("includes the parent's cost advisory view when one is provided", () => {
    const parentCostAdvisory = createCostAdvisoryMiddleware({
      maxCostUsd: 10,
      pricingOf: () => ({
        model: "test-model",
        displayName: "Test Model",
        costTier: "standard",
        inputPricePerMillion: 3,
        outputPricePerMillion: 15,
        cacheWritePricePerMillion: 3,
        cacheReadPricePerMillion: 0.3,
      }),
      warningPct: 80,
    });

    const stack = buildSubAgentMiddleware({ runsCommands: false, costAdvisory: parentCostAdvisory });

    expect(stack).toHaveLength(11);
    expect(stack[6].name).toBe("EmptyReplyMiddleware");
    expect(stack[7].name).toBe("CostAdvisorySubAgentView");
    expect(stack[8].name).toBe("ErrorHintsMiddleware");
    expect(stack[9].name).toBe("OtelSpansMiddleware");
    expect(stack[10].name).toBe("ModelRetryMiddleware");
  });

  it("the sub-agent advisory view shares the parent's running total and has no tool hook", () => {
    const parentCostAdvisory = createCostAdvisoryMiddleware({
      maxCostUsd: 1,
      pricingOf: () => ({
        model: "test-model",
        displayName: "Test Model",
        costTier: "standard",
        inputPricePerMillion: 3,
        outputPricePerMillion: 15,
        cacheWritePricePerMillion: 3,
        cacheReadPricePerMillion: 0.3,
      }),
      warningPct: 80,
    });

    const stack = buildSubAgentMiddleware({ runsCommands: false, costAdvisory: parentCostAdvisory });

    expect(parentCostAdvisory.runningCost).toBe(0);

    const subView = stack[7];
    expect(subView.wrapModelCall, "the view prices each call as the model answers").toBeDefined();
    expect(subView.afterModel, "no hook writes the sub-agent's state").toBeUndefined();
    expect(subView.wrapToolCall, "the advisory never blocks a tool; the runtime enforces the cap").toBeUndefined();
    subView.beforeAgent!({}, {});
    expect(parentCostAdvisory.runningCost, "a sub-agent starting never resets the shared total").toBe(0);
  });

  it("execution budget uses periodic mode (interval=30, max=4)", () => {
    const stack = buildSubAgentMiddleware({ runsCommands: false });
    const budgetMiddleware = stack[1];

    expect(budgetMiddleware.name).toBe("ExecutionBudgetMiddleware");
    expect(budgetMiddleware.wrapModelCall).toBeDefined();
  });

  it("advises a sub-agent's 31st model call with a user-role message, not a system message (stigmer/stigmer#1354)", async () => {
    const budgetMiddleware = buildSubAgentMiddleware({ runsCommands: false })[1];
    const history = [new HumanMessage("delegated task")];
    const request: ModelCallRequest = { model: {}, messages: history, state: { messages: history }, runtime: {} };
    const seen: ModelCallRequest[] = [];
    for (let call = 0; call < 31; call++) {
      await budgetMiddleware.wrapModelCall!(request, async (handed) => {
        seen.push(handed);
        return new AIMessage({ content: `call ${call}` });
      });
    }

    expect(seen.slice(0, 30).every((handed) => handed === request), "the first 30 calls are handed on untouched").toBe(true);
    const advisory = seen[30].messages[history.length];
    expect(seen[30].messages).toHaveLength(history.length + 1);
    expect(HumanMessage.isInstance(advisory)).toBe(true);
    expect(SystemMessage.isInstance(advisory)).toBe(false);
    expect(String((advisory as HumanMessage).content).startsWith(ADVISORY_LEAD_IN)).toBe(true);
  });

  it("loop detection is independent per sub-agent call", () => {
    const stack1 = buildSubAgentMiddleware({ runsCommands: false });
    const stack2 = buildSubAgentMiddleware({ runsCommands: false });

    expect(stack1[0]).not.toBe(stack2[0]);
  });

  it("accepts custom tool truncation config", () => {
    const stack = buildSubAgentMiddleware({
      runsCommands: false,
      toolTruncation: { maxChars: 5000 },
    });

    expect(stack[3].name).toBe("ToolTruncationMiddleware");
  });

  it("installs the approval gate when an approvalGate config is provided", () => {
    const stack = buildSubAgentMiddleware({
      runsCommands: false,
      approvalGate: { mcpDefault: { destructive: new Set(), unlisted: new Set<string>(), leasedServers: new Set() }, mcpIndex: McpToolIndex.EMPTY },
    });

    // loop, budget, tool intent, truncation, tool images, unbound tool, approval gate, empty reply, error hints, spans, model retry
    expect(stack).toHaveLength(11);
    expect(stack[6].name).toBe("ApprovalGateMiddleware");
    expect(stack[6].wrapToolCall).toBeDefined();
  });

  it("puts the unbound-tool check inside truncation and tool images, ahead of the scope and the gate, as on the parent", () => {
    const stack = buildSubAgentMiddleware({
      runsCommands: false,
      toolScope: {
        scope: ToolScope.of("The agent", { tools: [], disallowedTools: ["Write"] }),
        mcpIndex: McpToolIndex.EMPTY,
        platformServerSlugs: new Set(),
        admitsRoutedRead: async () => false,
        readsSkillContent: async () => false,
      },
      approvalGate: { mcpDefault: { destructive: new Set(), unlisted: new Set<string>(), leasedServers: new Set() }, mcpIndex: McpToolIndex.EMPTY },
    });

    expect(stack.slice(3, 8).map((m) => m.name)).toEqual([
      "ToolTruncationMiddleware",
      "ToolImagesMiddleware",
      "UnboundToolMiddleware",
      "ToolScopeMiddleware",
      "ApprovalGateMiddleware",
    ]);
  });

  it("omits the approval gate when approvalGate is null (auto-approve-all parity)", () => {
    const stack = buildSubAgentMiddleware({ runsCommands: false, approvalGate: null });

    expect(stack).toHaveLength(10);
    expect(stack.some((m) => m.name === "ApprovalGateMiddleware")).toBe(false);
  });

  it("orders the gate before the cost-cap view", () => {
    const parentCostAdvisory = createCostAdvisoryMiddleware({
      maxCostUsd: 10,
      pricingOf: () => ({
        model: "test-model",
        displayName: "Test Model",
        costTier: "standard",
        inputPricePerMillion: 3,
        outputPricePerMillion: 15,
        cacheWritePricePerMillion: 3,
        cacheReadPricePerMillion: 0.3,
      }),
      warningPct: 80,
    });

    const stack = buildSubAgentMiddleware({
      runsCommands: false,
      costAdvisory: parentCostAdvisory,
      approvalGate: { mcpDefault: { destructive: new Set(), unlisted: new Set<string>(), leasedServers: new Set() }, mcpIndex: McpToolIndex.EMPTY },
    });

    // loop, budget, tool intent, truncation, tool images, unbound tool,
    // approval gate, empty reply, cost advisory view, error hints. Hints AFTER
    // the gate matches the parent nesting: the gate's HITL interrupt stays
    // outside the hints' try/catch (issue #255). The empty reply sits outside
    // the view, so each of its two calls is priced.
    expect(stack).toHaveLength(12);
    expect(stack[6].name).toBe("ApprovalGateMiddleware");
    expect(stack[7].name).toBe("EmptyReplyMiddleware");
    expect(stack[8].name).toBe("CostAdvisorySubAgentView");
    expect(stack[9].name).toBe("ErrorHintsMiddleware");
    expect(stack[10].name).toBe("OtelSpansMiddleware");
    expect(stack[11].name).toBe("ModelRetryMiddleware");
  });

  // captureIgnored is the structural coupling that makes sub-agent gitignored
  // capture safe: the gate flows gitignored writes into CAS iff a CAS
  // observer backs the sub-agent's backend (compileSubagents passes !!casObserver).
  describe("captureIgnored (sub-agent CAS routing)", () => {
    it("captureIgnored:true inherits the parent gate verbatim (CAS routing + secret sink preserved)", () => {
      const recordBlockedSecret = vi.fn();
      const parentGate = {
        mcpDefault: { destructive: new Set<string>(), unlisted: new Set<string>(), leasedServers: new Set<string>() },
        mcpIndex: McpToolIndex.EMPTY,
        captureIgnored: true,
        recordBlockedSecret,
      };
      const spy = vi.spyOn(approvalGateModule, "createApprovalGateMiddleware");

      buildSubAgentMiddleware({ runsCommands: false, approvalGate: parentGate, captureIgnored: true });

      const cfg = spy.mock.calls[0]![0];
      expect(cfg.captureIgnored).toBe(true);
      expect(cfg.recordBlockedSecret).toBe(recordBlockedSecret);
      spy.mockRestore();
    });

    it("regression lock: without captureIgnored, CAS routing is forced OFF and the secret sink dropped even if the parent gate had them", () => {
      const recordBlockedSecret = vi.fn();
      // A parent gate that DOES route gitignored writes into CAS — the sub-agent
      // must not inherit that unless a CAS observer explicitly backs it, else it
      // would apply unobserved, unreviewable bytes.
      const parentGate = {
        mcpDefault: { destructive: new Set<string>(), unlisted: new Set<string>(), leasedServers: new Set<string>() },
        mcpIndex: McpToolIndex.EMPTY,
        captureIgnored: true,
        recordBlockedSecret,
      };
      const spy = vi.spyOn(approvalGateModule, "createApprovalGateMiddleware");

      buildSubAgentMiddleware({ runsCommands: false, approvalGate: parentGate });

      const cfg = spy.mock.calls[0]![0];
      expect(cfg.captureIgnored).toBe(false);
      expect(cfg.recordBlockedSecret).toBeUndefined();
      spy.mockRestore();
    });
  });
});
