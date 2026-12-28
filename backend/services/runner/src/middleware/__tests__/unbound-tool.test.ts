/**
 * Pins the unbound-tool middleware (`unbound-tool.ts`) on its own, in the
 * root stack, and on a real deepagents graph:
 *  - a call whose tool LangChain resolved passes to its handler untouched;
 *  - a call with no tool is answered with an error `ToolMessage` carrying
 *    `unboundToolMessage`, its refusal written once to the custom stream with
 *    the call's id, name and input, and its handler never runs;
 *  - a call naming an MCP tool by its bare name is refused with the full
 *    name of each tool of the graph that has it and that the scope admits
 *    (stigmer#4160);
 *  - on the root stack it sits inside tool truncation and tool images and
 *    ahead of the tool scope, the custom-tool gate and the approval gate (no
 *    other test pins the middle of that stack);
 *  - `delete`, which Stigmer's deepagents profile leaves unbuilt, is
 *    refused here rather than by deepagents' exclusion middleware, which
 *    writes no event, and the model is never offered it. The profile is
 *    resolved from the model's class, so the scripted model masquerades as
 *    ChatAnthropic, production's class path (`shell-binding.test.ts` does
 *    the same);
 *  - the `execute` deepagents builds on every graph and hides where the
 *    backend runs no commands is refused here as unbound when the graph's
 *    `runsCommands` is false, before the approval gate holds it, so no card
 *    is raised; over a backend that runs commands the same call reaches the
 *    gate as before (stigmer#3541).
 * The row, what the model reads and the session log are the hermetic
 * `execute-deep-agent/__tests__/hermetic/unbound-tool.test.ts`'s.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HumanMessage, ToolMessage, isToolMessage } from "@langchain/core/messages";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemorySaver } from "@langchain/langgraph";
import { createDeepAgent, isSandboxBackend } from "deepagents";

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
import { ScriptedModel, readPendingInterrupts } from "../../activities/execute-deep-agent/__test-utils__/scripted-model.js";
import { createCasCaptureBackend } from "../../activities/execute-deep-agent/cas-capture-backend.js";
import { CasCaptureObserver } from "../../shared/filereview/cas-capture-observer.js";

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
  const wrap = createUnboundToolMiddleware({ runsCommands: true }).wrapToolCall!;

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

  it("refuses the hidden execute, though its tool resolved, when the graph runs no commands", async () => {
    const writer = vi.fn();
    const handler = vi.fn();
    const execute = { id: "call_exec", name: "execute", args: { command: "echo hi" } };
    const hidden = createUnboundToolMiddleware({ runsCommands: false }).wrapToolCall!;
    const answer = (await hidden({ toolCall: execute, tool: { name: "execute" }, state: {}, runtime: { writer } }, handler)) as ToolMessage;
    const message = unboundToolMessage("execute");
    expect([answer.content, answer.status, answer.tool_call_id, answer.name]).toEqual([message, "error", execute.id, "execute"]);
    expect(writer.mock.calls).toEqual([[{ name: TOOL_REFUSED_EVENT, tool_call_id: execute.id, tool_name: "execute", input: execute.args, message }]]);
    expect(handler).not.toHaveBeenCalled();
  });

  it("passes execute where the graph runs commands, and every other resolved tool where it runs none", async () => {
    const handler = vi.fn(async () => new ToolMessage({ content: "ran", tool_call_id: "x" }));
    const execute = { id: "call_exec", name: "execute", args: { command: "echo hi" } };
    await wrap({ toolCall: execute, tool: { name: "execute" }, state: {}, runtime: { writer: vi.fn() } }, handler);
    const hidden = createUnboundToolMiddleware({ runsCommands: false }).wrapToolCall!;
    await hidden(request({ name: CALL.name }), handler);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("keeps LangChain's own first sentence and names no tools", () => {
    expect(unboundToolMessage("search_web")).toBe("Error: search_web is not a valid tool. Call only the tools you were given.");
  });
});

describe("a call naming an MCP tool by its bare name", () => {
  const LONG_TOOL = "list_every_environment_of_the_organization_with_its_variables";
  const mcpIndex = McpToolIndex.of([
    { slug: "console", tools: ["list_environments", "search", LONG_TOOL] },
    { slug: "docs", tools: ["search"] },
  ]);
  const everyName = [...mcpIndex.engineNames()];

  /** What a call of `name` reads on a graph that binds `toolNames` under `lists`. */
  async function refusalOf(name: string, toolNames: readonly string[] = everyName, disallowedTools: string[] = []): Promise<unknown> {
    const wrap = createUnboundToolMiddleware({
      runsCommands: true,
      offered: {
        toolNames,
        scope: {
          scope: ToolScope.of("The agent", { tools: [], disallowedTools }),
          mcpIndex,
          platformServerSlugs: new Set(),
          admitsRoutedRead: async () => false,
          readsSkillContent: async () => false,
        },
      },
    }).wrapToolCall!;
    const handler = vi.fn();
    const writer = vi.fn();
    const answer = (await wrap({ toolCall: { id: "call_bare", name, args: {} }, tool: undefined, state: {}, runtime: { writer } }, handler)) as ToolMessage;
    expect(handler, "the call never runs under the other name").not.toHaveBeenCalled();
    expect(writer.mock.calls.map(([event]) => (event as ToolRefusedPayload).message), "the row says what the model read").toEqual([answer.content]);
    return answer.content;
  }

  it("is told the full name of the one tool that has it", async () => {
    expect(await refusalOf("list_environments")).toBe(
      "Error: list_environments is not a valid tool. To call that tool, use its full name: mcp__console__list_environments. Call only the tools you were given.",
    );
  });

  it("is told every full name when several servers have a tool of that name", async () => {
    expect(await refusalOf("search")).toBe(
      "Error: search is not a valid tool. 2 tools have that name. Call the one you mean by its full name: mcp__console__search, mcp__docs__search. Call only the tools you were given.",
    );
  });

  it("is told the fitted name of a tool whose full name is past the providers' limit", async () => {
    const fitted = mcpIndex.engineName("console", LONG_TOOL)!;
    expect(fitted).not.toContain(LONG_TOOL);
    expect(await refusalOf(LONG_TOOL)).toContain(`use its full name: ${fitted}.`);
  });

  it("is told only the tools this graph binds", async () => {
    expect(await refusalOf("search", ["mcp__docs__search"])).toContain("use its full name: mcp__docs__search.");
    expect(await refusalOf("list_environments", ["mcp__docs__search"])).toBe(unboundToolMessage("list_environments"));
  });

  it("is never told a tool the agent's lists exclude", async () => {
    expect(await refusalOf("list_environments", everyName, ["mcp__console__list_environments"])).toBe(unboundToolMessage("list_environments"));
    expect(await refusalOf("search", everyName, ["mcp__docs"])).toContain("use its full name: mcp__console__search.");
  });

  it("is told none for a name no server listed", async () => {
    expect(await refusalOf("made_up_tool")).toBe(unboundToolMessage("made_up_tool"));
  });
});

describe("its place on the root stack", () => {
  it("sits inside truncation and tool images, ahead of the tool scope, the custom-tool gate and the approval gate", () => {
    const { middleware } = buildMiddlewareStack({
      runsCommands: false,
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
    expect(names.slice(at - 2, at + 4)).toEqual([
      "ToolTruncationMiddleware",
      "ToolImagesMiddleware",
      "UnboundToolMiddleware",
      "ToolScopeMiddleware",
      "CustomToolGateMiddleware",
      "ApprovalGateMiddleware",
    ]);
  });

  it("is installed with no scope, no custom tools and no gate", () => {
    expect(buildMiddlewareStack({ runsCommands: true }).middleware.map((m) => m.name)).toContain("UnboundToolMiddleware");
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
      middleware: [createUnboundToolMiddleware({ runsCommands: false })],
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

describe("execute on a real graph, by whether its backend runs commands", () => {
  const GATE = { mcpDefault: { destructive: new Set<string>(), unlisted: new Set<string>(), leasedServers: new Set<string>() }, mcpIndex: McpToolIndex.EMPTY };
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "unbound-execute-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  /** One turn whose model calls `execute` over production's workspace backend, with or without a shell, under the approval gate. */
  async function run(shell: boolean) {
    const call = { id: "call_exec", name: "execute", args: { command: "echo hi" } };
    const observer = new CasCaptureObserver({ rootDir: root, isIgnored: async () => false });
    const backend = await createCasCaptureBackend({ rootDir: root, observer, ...(shell ? { shellEnv: {} } : {}) });
    const offered: string[][] = [];
    const { middleware } = buildMiddlewareStack({ runsCommands: isSandboxBackend(backend), approvalGate: GATE });
    const graph = await createDeepAgent({
      model: new ScriptedModel((names) => {
        offered.push([...names]);
        return { toolCalls: [call], done: "done" };
      }),
      checkpointer: new MemorySaver() as never,
      backend,
      systemPrompt: "work",
      middleware,
    } as unknown as Parameters<typeof createDeepAgent>[0]);
    const config = { configurable: { thread_id: `unbound-execute-${shell}` }, recursionLimit: 20 };
    const custom: unknown[] = [];
    let messages: unknown[] = [];
    const stream = await graph.stream({ messages: [new HumanMessage({ content: "Run it." })] }, { ...config, streamMode: ["custom", "values"] });
    for await (const [mode, chunk] of stream as AsyncIterable<[string, unknown]>) {
      if (mode === "custom") custom.push(chunk);
      else messages = (chunk as { messages?: unknown[] }).messages ?? messages;
    }
    const pending = readPendingInterrupts((await graph.getState(config)) as never);
    const results = messages.filter((m): m is ToolMessage => isToolMessage(m as ToolMessage));
    return { call, offered: offered[0] ?? [], custom, pending: pending.length, results };
  }

  it("a filesystem-only backend: execute is never offered, and a call to it is refused before the gate raises a card", async () => {
    const { call, offered, custom, pending, results } = await run(false);
    expect(offered, "deepagents hides execute").not.toContain("execute");
    expect(pending, "no card").toBe(0);
    expect(results.map((m) => [m.tool_call_id, m.content, m.status])).toEqual([[call.id, unboundToolMessage("execute"), "error"]]);
    expect(custom).toEqual([
      { name: TOOL_REFUSED_EVENT, tool_call_id: call.id, tool_name: "execute", input: call.args, message: unboundToolMessage("execute") },
    ]);
  });

  it("a backend that runs commands: execute is offered and the call reaches the gate, which holds it", async () => {
    const { offered, custom, pending } = await run(true);
    expect(offered).toContain("execute");
    expect(pending, "the gate's card").toBe(1);
    expect(custom).toEqual([]);
  });
});
