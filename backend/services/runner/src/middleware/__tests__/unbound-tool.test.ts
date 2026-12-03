/**
 * Pins the unbound-tool middleware (`unbound-tool.ts`) on its own, in the
 * root stack, and on a real deepagents graph:
 *  - a call whose tool LangChain resolved passes to its handler untouched;
 *  - a call with no tool is answered with an error `ToolMessage` carrying
 *    `unboundToolMessage`, its refusal written once to the custom stream with
 *    the call's id, name and input, and its handler never runs;
 *  - on the root stack it sits right after tool truncation and ahead of the
 *    tool scope, the custom-tool gate and the approval gate (no other test
 *    pins the middle of that stack);
 *  - `delete`, which Stigmer's deepagents profile leaves unbuilt, is
 *    refused here rather than by deepagents' exclusion middleware, which
 *    writes no event, and the model is never offered it. The profile is
 *    resolved from the model's class, so the scripted model masquerades as
 *    ChatAnthropic (`shell-binding.test.ts` does the same); the hermetic
 *    driver's model does not, which is why `delete` is pinned here.
 * The row, what the model reads and the session log are the hermetic
 * `execute-deep-agent/__tests__/hermetic/unbound-tool.test.ts`'s.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HumanMessage, ToolMessage, isToolMessage } from "@langchain/core/messages";
import { createDeepAgent } from "deepagents";

import { buildMiddlewareStack } from "../index.js";
import { TOOL_REFUSED_EVENT, type ToolRefusedPayload } from "../tool-scope.js";
import { createUnboundToolMiddleware, unboundToolMessage } from "../unbound-tool.js";
import type { ToolCallRequest } from "../types.js";
import { ToolScope } from "../../shared/tool-lists.js";
import { McpToolIndex } from "../../shared/mcp-tool-names.js";
import {
  registerStigmerDeepagentsProfiles,
  resetStigmerDeepagentsProfilesForTests,
} from "../../activities/execute-deep-agent/deepagents-profiles.js";
import { ScriptedModel } from "../../activities/execute-deep-agent/__test-utils__/scripted-model.js";

class ScriptedAnthropicModel extends ScriptedModel {
  static override lc_name(): string {
    return "ChatAnthropic";
  }
}

const CALL = { id: "call_1", name: "made_up_tool", args: { query: "anything" } };

function request(tool: unknown, writer = vi.fn()): ToolCallRequest {
  return { toolCall: CALL, tool, state: {}, runtime: { writer } };
}

describe("the unbound-tool middleware", () => {
  const wrap = createUnboundToolMiddleware().wrapToolCall!;

  it("passes a call whose tool was resolved to its handler untouched", async () => {
    const writer = vi.fn();
    const handler = vi.fn(async () => new ToolMessage({ content: "ran", tool_call_id: CALL.id }));
    const call = request({ name: CALL.name }, writer);
    expect(await wrap(call, handler)).toMatchObject({ content: "ran" });
    expect(handler).toHaveBeenCalledWith(call);
    expect(writer).not.toHaveBeenCalled();
  });

  it("refuses a call with no tool: an error message, one refusal written, the handler never runs", async () => {
    const writer = vi.fn();
    const handler = vi.fn();
    const answer = (await wrap(request(undefined, writer), handler)) as ToolMessage;
    const message = unboundToolMessage(CALL.name);
    expect([answer.content, answer.status, answer.tool_call_id, answer.name]).toEqual([message, "error", CALL.id, CALL.name]);
    const refusal: ToolRefusedPayload = { name: TOOL_REFUSED_EVENT, tool_call_id: CALL.id, tool_name: CALL.name, input: CALL.args, message };
    expect(writer.mock.calls).toEqual([[refusal]]);
    expect(handler).not.toHaveBeenCalled();
  });

  it("keeps LangChain's own first sentence and names no tools", () => {
    expect(unboundToolMessage("search_web")).toBe("Error: search_web is not a valid tool. Call only the tools you were given.");
  });
});

describe("its place on the root stack", () => {
  it("sits right after truncation, ahead of the tool scope, the custom-tool gate and the approval gate", () => {
    const { middleware } = buildMiddlewareStack({
      toolScope: {
        scope: ToolScope.of("The agent", { tools: [], disallowedTools: ["Write"] }),
        mcpIndex: McpToolIndex.EMPTY,
        platformServerSlugs: new Set(),
        admitsRoutedRead: async () => false,
        readsSkillContent: async () => false,
      },
      customTools: { tools: [{ name: "show_form", description: "Open the form.", inputSchema: { type: "object" } }] },
      approvalGate: { mcpDefault: { destructive: new Set(), unlisted: new Set<string>(), leasedServers: new Set() }, mcpIndex: McpToolIndex.EMPTY },
    });
    const names = middleware.map((m) => m.name);
    const at = names.indexOf("UnboundToolMiddleware");
    expect(names.slice(at - 1, at + 4)).toEqual([
      "ToolTruncationMiddleware",
      "UnboundToolMiddleware",
      "ToolScopeMiddleware",
      "CustomToolGateMiddleware",
      "ApprovalGateMiddleware",
    ]);
  });

  it("is installed with no scope, no custom tools and no gate", () => {
    expect(buildMiddlewareStack().middleware.map((m) => m.name)).toContain("UnboundToolMiddleware");
  });
});

describe("delete on a real graph under Stigmer's profile", () => {
  beforeEach(() => {
    resetStigmerDeepagentsProfilesForTests();
    registerStigmerDeepagentsProfiles();
  });

  afterEach(() => {
    resetStigmerDeepagentsProfilesForTests();
  });

  it("is never offered, and a call to it is refused here with its refusal on the custom stream", async () => {
    const bound: unknown[] = [];
    const call = { id: "call_delete", name: "delete", args: { file_path: "/notes.txt" } };
    const graph = await createDeepAgent({
      model: new ScriptedAnthropicModel(() => ({ toolCalls: [call], done: "I cannot delete files." }), bound),
      systemPrompt: "work",
      middleware: [createUnboundToolMiddleware()],
    } as Parameters<typeof createDeepAgent>[0]);

    const custom: unknown[] = [];
    let messages: unknown[] = [];
    const stream = await graph.stream(
      { messages: [new HumanMessage({ content: "Delete the notes." })] },
      { configurable: { thread_id: "unbound-delete" }, recursionLimit: 20, streamMode: ["custom", "values"] },
    );
    for await (const [mode, chunk] of stream as AsyncIterable<[string, unknown]>) {
      if (mode === "custom") custom.push(chunk);
      else messages = (chunk as { messages: unknown[] }).messages;
    }

    expect(bound.map((t) => (t as { name?: unknown }).name), "the model is never offered delete").not.toContain("delete");
    const results = messages.filter((m): m is ToolMessage => isToolMessage(m as ToolMessage));
    expect(results.map((m) => [m.tool_call_id, m.content, m.status])).toEqual([[call.id, unboundToolMessage("delete"), "error"]]);
    expect(custom).toEqual([
      { name: TOOL_REFUSED_EVENT, tool_call_id: call.id, tool_name: "delete", input: call.args, message: unboundToolMessage("delete") },
    ]);
  });
});
