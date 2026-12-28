/**
 * The Stigmer harness's translator's own arms (`execute-deep-agent/translator.ts`): one
 * raw LangGraph v3 protocol event in, the `TranscriptEvent`s out. Two layers,
 * tested apart: `normalize`, the stateless core that reads the wire's shape
 * (root-scoped, unattributed), and `DeepAgentTranslator`, which lays scope
 * and the gate's answers on top and speaks a sub-agent's lifecycle.
 * Beside them, what `usageOf` reads off the same wire for the loop, and the
 * model it names for each call (stigmer#1121).
 * The events the wire carries and the transcript does not
 * (`lifecycle`, `provider`, the standalone `usage`) are pinned as producing
 * NOTHING, so a member cannot creep back into the union unnoticed.
 */

import { describe, it, expect, beforeEach } from "vitest";
import { DeepAgentTranslator, normalize, usageOf } from "../translator.js";
import { TOOL_REFUSED_EVENT } from "../../../middleware/tool-scope.js";
import { TOOL_POLICY_EVENT } from "../../../middleware/approval-gate.js";
import { CONTEXT_COMPACTED_EVENT } from "../../../middleware/compaction.js";
import { BACKGROUND_REMINDER_EVENT, BACKGROUND_WAIT_EVENT } from "../../../middleware/background-commands.js";
import {
  resetSeq,
  makeModelCalls,
  makeProtocolEvent,
  makeMessageStart,
  makeMessageFinish,
  makeTextDelta,
  makeReasoningDelta,
  makeToolCallArgDelta,
  makeToolStarted,
  makeToolFinished,
  makeToolError,
  makeToolOutputDelta,
  makeUsageEvent,
  makeProviderEvent,
  makeLifecycleRunning,
  makeLifecycleCompleted,
  makeContentBlockStartText,
  makeContentBlockFinish,
  makeCheckpointEvent,
  makeTasksEvent,
  makeValuesEvent,
  makeUpdatesEvent,
} from "../__test-utils__/v3-event-fixtures.js";
import { McpToolIndex } from "../../../shared/mcp-tool-names.js";

beforeEach(() => resetSeq());

describe("V3ProtocolNormalizer", () => {

  // ── Message channel ──────────────────────────────────────────────

  describe("messages channel", () => {
    it("normalizes message-start to the run id alone (the wire's message id is not a transcript fact)", () => {
      const result = normalize(makeMessageStart("run-1", { messageId: "msg_abc" }));
      expect(result).toHaveLength(1);
      expect(result[0]).toEqual({ kind: "message_start", runId: "run-1" });
    });

    it("normalizes text-delta", () => {
      const result = normalize(makeTextDelta("run-1", "Hello "));
      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        kind: "text_delta",
        runId: "run-1",
        text: "Hello ",
      });
    });

    it("normalizes reasoning-delta", () => {
      const result = normalize(makeReasoningDelta("run-1", "Let me think..."));
      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        kind: "reasoning_delta",
        runId: "run-1",
        text: "Let me think...",
      });
    });

    it("normalizes tool_call_chunk via block-delta", () => {
      const result = normalize(makeToolCallArgDelta("run-1", "toolu_123", '{"path":'));
      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        kind: "tool_arg_delta",
        callId: "toolu_123",
        argsChunk: '{"path":',
      });
    });

    it("normalizes message-finish to the run id alone — its usage and reason are the loop's, not the transcript's", () => {
      const result = normalize(makeMessageFinish("run-1", {
        reason: "end_turn",
        usage: { input_tokens: 100, output_tokens: 20, total_tokens: 120 },
      }));
      expect(result).toHaveLength(1);
      expect(result[0]).toEqual({ kind: "message_finish", runId: "run-1" });
    });

    it("emits nothing for the standalone usage event", () => {
      expect(normalize(makeUsageEvent("run-1", { input_tokens: 50, output_tokens: 10 }))).toHaveLength(0);
    });

    it("emits nothing for the provider event", () => {
      expect(normalize(makeProviderEvent("run-1", "anthropic", "claude-sonnet-4-6"))).toHaveLength(0);
    });

    it("returns empty for content-block-start", () => {
      const result = normalize(makeContentBlockStartText("run-1"));
      expect(result).toHaveLength(0);
    });

    it("returns empty for content-block-finish", () => {
      const result = normalize(makeContentBlockFinish("run-1"));
      expect(result).toHaveLength(0);
    });

    it("ignores empty text-delta", () => {
      const result = normalize(makeTextDelta("run-1", ""));
      expect(result).toHaveLength(0);
    });

    it("ignores empty reasoning-delta", () => {
      const result = normalize(makeReasoningDelta("run-1", ""));
      expect(result).toHaveLength(0);
    });
  });

  // ── Tools channel ────────────────────────────────────────────────

  describe("tools channel", () => {
    it("normalizes tool-started with snake_case fields", () => {
      const result = normalize(makeToolStarted("toolu_abc", "read_file", '{"path":"/src/main.ts"}'));
      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        kind: "tool_started",
        callId: "toolu_abc",
        name: "read_file",
        input: { path: "/src/main.ts" },
      });
    });

    it("normalizes tool-started with camelCase fields", () => {
      const event = makeProtocolEvent("tools", {
        event: "tool-started",
        toolCallId: "toolu_abc",
        toolName: "read_file",
        input: { path: "/src/main.ts" },
      }, { namespace: ["tools:toolu_abc"] });
      const result = normalize(event);
      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        kind: "tool_started",
        callId: "toolu_abc",
        name: "read_file",
      });
    });

    it("normalizes tool-finished to the row's result string", () => {
      const result = normalize(makeToolFinished("toolu_abc", "file content here"));
      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        kind: "tool_finished",
        callId: "toolu_abc",
        result: "file content here",
      });
    });

    it("normalizes tool-error", () => {
      const result = normalize(makeToolError("toolu_abc", "permission denied"));
      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        kind: "tool_error",
        callId: "toolu_abc",
        message: "permission denied",
      });
    });

    it("normalizes tool-output-delta", () => {
      const result = normalize(makeToolOutputDelta("toolu_abc", "partial output"));
      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        kind: "tool_output_delta",
        callId: "toolu_abc",
        delta: "partial output",
      });
    });

    it("parses string JSON input into object", () => {
      const result = normalize(makeToolStarted("toolu_abc", "think", '{"thought":"test"}'));
      expect(result[0]).toMatchObject({
        kind: "tool_started",
        input: { thought: "test" },
      });
    });

    it("handles malformed JSON input gracefully", () => {
      const result = normalize(makeToolStarted("toolu_abc", "think", "not json"));
      expect(result[0]).toMatchObject({
        kind: "tool_started",
        input: {},
      });
    });
  });

  // ── The tool result: the engine's envelope, rendered here ──

  describe("tool-finished output → result string", () => {
    // Image/mixed content blocks (e.g. a computer-use screenshot). The result
    // must be the BLOCKS ARRAY serialized — not the LangChain envelope around
    // it — so the persist-time offload can detect the image and lift it into
    // a renderable ToolCallOutputRef.
    const imageBlock = { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } };
    const resultOf = (output: unknown): string => {
      const [event] = normalize(makeToolFinished("toolu_x", output));
      if (event?.kind !== "tool_finished") throw new Error("expected one tool_finished");
      return event.result;
    };
    const envelope = (content: unknown) => ({
      lc: 1,
      type: "constructor",
      id: ["langchain_core", "messages", "ToolMessage"],
      kwargs: { status: "success", content },
    });

    it("passes a plain string output through unchanged", () => {
      expect(resultOf("just text")).toBe("just text");
    });

    it("unwraps a ToolMessage envelope to its text content", () => {
      expect(resultOf(envelope("hello"))).toBe("hello");
    });

    it("serializes the blocks array (not the envelope) when the content is an array", () => {
      const result = resultOf(envelope([{ type: "text", text: "shot" }, imageBlock]));
      expect(JSON.parse(result)).toEqual([{ type: "text", text: "shot" }, imageBlock]);
      expect(result).not.toContain("constructor");
      expect(result).not.toContain("langchain_core");
    });

    it("serializes the blocks array on a live ToolMessage-shaped object (obj.content)", () => {
      expect(JSON.parse(resultOf({ content: [imageBlock] }))).toEqual([imageBlock]);
    });

    it("falls back to JSON.stringify for unrecognized shapes", () => {
      expect(resultOf({ foo: "bar" })).toBe(JSON.stringify({ foo: "bar" }));
    });

    // Since #1097: a state-mutating tool (deepagents' write_todos,
    // task) returns a LangGraph Command with its ToolMessage nested in the
    // update; the row shows that message's content, never the whole Command.
    it("unwraps a LangGraph Command to its ToolMessage's content", () => {
      const command = {
        lg_name: "Command",
        update: {
          todos: [{ content: "Read the fixture", status: "pending" }],
          messages: [envelope("Updated todo list to [...]")],
        },
        goto: [],
      };
      expect(resultOf(command)).toBe("Updated todo list to [...]");
    });

    it("unwraps a Command whose ToolMessage carries a blocks array to the array (the task tool's shape)", () => {
      const command = { lg_name: "Command", update: { files: {}, messages: [envelope([{ type: "text", text: "forty-two" }])] }, goto: [] };
      expect(JSON.parse(resultOf(command))).toEqual([{ type: "text", text: "forty-two" }]);
    });

    it("reads the LAST message of a Command that carries several, and serializes a Command with none as it came", () => {
      const several = { lg_name: "Command", update: { messages: [envelope("first"), envelope("the tool's reply")] } };
      expect(resultOf(several)).toBe("the tool's reply");
      const none = { lg_name: "Command", update: { todos: [] }, goto: [] };
      expect(resultOf(none)).toBe(JSON.stringify(none));
    });
  });

  // ── Usage, read beside the transcript ────────────────────────────

  describe("usageOf — what the loop reads off the wire", () => {
    const calls = makeModelCalls({ "run-1": "claude-haiku-4.5", "sub-run": "claude-opus-4.6" });

    it("reads a message-finish's usage, the cache buckets included, and the model its run is on record for", () => {
      expect(usageOf(makeMessageFinish("run-1", {
        usage: { input_tokens: 100, output_tokens: 20, total_tokens: 120, input_token_details: { cache_creation: 40, cache_read: 5 } },
      }), calls)).toEqual({
        model: "claude-haiku-4.5",
        input_tokens: 100,
        output_tokens: 20,
        total_tokens: 120,
        input_token_details: { cache_creation: 40, cache_read: 5 },
      });
    });

    it("is undefined for a message-finish without usage", () => {
      expect(usageOf(makeMessageFinish("run-1"), calls)).toBeUndefined();
    });

    it("ignores the standalone usage event — v3 emits both for one turn, and reading both would double-count", () => {
      expect(usageOf(makeUsageEvent("run-1", { input_tokens: 50, output_tokens: 10 }), calls)).toBeUndefined();
    });

    it("reads a sub-agent's finish too — its spend is the execution's — with the sub-agent's own model", () => {
      expect(usageOf(makeMessageFinish("sub-run", {
        namespace: ["tools:task-1", "model_request:sub-run"],
        usage: { input_tokens: 600, output_tokens: 12 },
      }), calls)).toMatchObject({ model: "claude-opus-4.6", input_tokens: 600, output_tokens: 12 });
    });

    it("names no model for a run nobody recorded, whose usage still counts", () => {
      const read = usageOf(makeMessageFinish("run-unknown", { usage: { input_tokens: 600, output_tokens: 12 } }), calls);
      expect(read).toMatchObject({ input_tokens: 600, output_tokens: 12 });
      expect(read?.model).toBeUndefined();
    });

    it("is undefined for every other channel", () => {
      expect(usageOf(makeTextDelta("run-1", "hi"), calls)).toBeUndefined();
      expect(usageOf(makeToolFinished("toolu_abc", "ok"), calls)).toBeUndefined();
      expect(usageOf(makeLifecycleCompleted("root"), calls)).toBeUndefined();
    });
  });

  // ── Lifecycle channel: carried by the wire, not the transcript ───

  describe("lifecycle channel", () => {
    it("emits nothing for running", () => {
      expect(normalize(makeLifecycleRunning("root"))).toHaveLength(0);
    });

    it("emits nothing for completed", () => {
      expect(normalize(makeLifecycleCompleted("model_request", ["model_request:abc"]))).toHaveLength(0);
    });
  });

  // ── Ignored channels ─────────────────────────────────────────────

  describe("ignored channels", () => {
    it("returns empty for checkpoints", () => {
      expect(normalize(makeCheckpointEvent())).toHaveLength(0);
    });

    it("returns empty for tasks", () => {
      expect(normalize(makeTasksEvent())).toHaveLength(0);
    });

    it("returns empty for values", () => {
      expect(normalize(makeValuesEvent())).toHaveLength(0);
    });

    it("returns empty for updates", () => {
      expect(normalize(makeUpdatesEvent())).toHaveLength(0);
    });
  });

  // ── Edge cases ───────────────────────────────────────────────────

  describe("edge cases", () => {
    it("returns empty for unknown method", () => {
      const event = makeProtocolEvent("input", { event: "something" });
      expect(normalize(event)).toHaveLength(0);
    });

    it("returns empty for missing data", () => {
      const event = makeProtocolEvent("messages", undefined);
      expect(normalize(event)).toHaveLength(0);
    });

    it("returns empty for unknown message event type", () => {
      const event = makeProtocolEvent("messages", { event: "brand-new-thing", run_id: "r" });
      expect(normalize(event)).toHaveLength(0);
    });

    it("carries no namespace and no scope — the core is root-scoped; scope is the translator's", () => {
      const result = normalize(makeTextDelta("run-1", "hi", { namespace: ["tools:x", "model_request:y"] }));
      expect(result[0]).not.toHaveProperty("namespace");
      expect(result[0]).not.toHaveProperty("subAgentId");
    });

    it("carries neither seq nor node — the recorder keeps them on the raw event; no handler reads them", () => {
      const event = makeTextDelta("run-1", "hi");
      const result = normalize(event);
      expect(result[0]).not.toHaveProperty("seq");
      expect(result[0]).not.toHaveProperty("node");
    });

    it("handles delta with no type gracefully", () => {
      const event = makeProtocolEvent("messages", {
        event: "content-block-delta",
        index: 0,
        delta: {},
        run_id: "run-1",
      });
      expect(normalize(event)).toHaveLength(0);
    });

    it("handles missing tool_call_id in tool-started", () => {
      const event = makeProtocolEvent("tools", {
        event: "tool-started",
        tool_name: "read_file",
      }, { namespace: ["tools:abc"] });
      const result = normalize(event);
      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({ kind: "tool_started", callId: "" });
    });
  });

  // ── Scope and the sub-agent lifecycle: the translator over the core ──

  describe("DeepAgentTranslator — scope by LangGraph namespace, a sub-agent per task call", () => {
    const TASK_NS = ["tools:pregel-1"];
    const CHILD_NS = ["tools:pregel-1", "model_request:inner-1"];
    const CHILD_TOOL_NS = ["tools:pregel-1", "tools:inner-tool"];

    function translator(): DeepAgentTranslator {
      return new DeepAgentTranslator(null);
    }

    it("a root event carries no subAgentId", () => {
      const [event] = translator().translate(makeTextDelta("run-1", "hi"));
      expect(event).toEqual({ kind: "text_delta", runId: "run-1", text: "hi" });
    });

    it("a task start at depth 1 opens a sub-agent BEFORE its own row, keyed by the call id, named from its args", () => {
      const events = translator().translate(
        makeToolStarted("task-1", "task", { subagent_type: "helper", description: "Look it up." }, { namespace: TASK_NS }),
      );
      expect(events.map((e) => e.kind)).toEqual(["sub_agent_started", "tool_started"]);
      expect(events[0]).toEqual({
        kind: "sub_agent_started",
        subAgentId: "task-1",
        name: "helper",
        subject: "Look it up.",
        input: "Look it up.",
      });
      expect(events[1]).toMatchObject({ kind: "tool_started", callId: "task-1", name: "task" });
      expect(events[1]).not.toHaveProperty("subAgentId");
    });

    it("a task start with no subagent_type is named after the tool", () => {
      const [opened] = translator().translate(makeToolStarted("task-2", "task", {}, { namespace: TASK_NS }));
      expect(opened).toMatchObject({ kind: "sub_agent_started", name: "task", subject: "", input: "" });
    });

    it("events under a registered prefix, two or more segments deep, are the sub-agent's", () => {
      const t = translator();
      t.translate(makeToolStarted("task-1", "task", { subagent_type: "helper" }, { namespace: TASK_NS }));
      const [text] = t.translate(makeTextDelta("inner-1", "Working.", { namespace: CHILD_NS }));
      expect(text).toEqual({ kind: "text_delta", runId: "inner-1", text: "Working.", subAgentId: "task-1" });
      const [tool] = t.translate(makeToolStarted("inner-tool", "grep", { pattern: "x" }, { namespace: CHILD_TOOL_NS }));
      expect(tool).toMatchObject({ kind: "tool_started", callId: "inner-tool", subAgentId: "task-1", mcpServerSlug: "" });
    });

    it("a task start INSIDE a sub-agent is an ordinary row of that sub-agent — one level of delegation is tracked", () => {
      const t = translator();
      t.translate(makeToolStarted("task-1", "task", { subagent_type: "helper" }, { namespace: TASK_NS }));
      const events = t.translate(makeToolStarted("nested", "task", { subagent_type: "deeper" }, { namespace: CHILD_TOOL_NS }));
      expect(events.map((e) => e.kind)).toEqual(["tool_started"]);
      expect(events[0]).toMatchObject({ subAgentId: "task-1" });
    });

    it("a nested namespace whose prefix nobody registered folds into the root", () => {
      const [event] = translator().translate(makeTextDelta("r", "hi", { namespace: ["tools:unknown", "model_request:x"] }));
      expect(event).not.toHaveProperty("subAgentId");
    });

    it("a one-segment event under a registered prefix is the ROOT's — the task row's own lifecycle", () => {
      const t = translator();
      t.translate(makeToolStarted("task-1", "task", { subagent_type: "helper" }, { namespace: TASK_NS }));
      const [finished] = t.translate(makeToolOutputDelta("task-1", "…", { namespace: TASK_NS }));
      expect(finished).not.toHaveProperty("subAgentId");
    });

    it("the task's finish closes the sub-agent AFTER the row's own finish, with the same result as its output", () => {
      const t = translator();
      t.translate(makeToolStarted("task-1", "task", { subagent_type: "helper" }, { namespace: TASK_NS }));
      const events = t.translate(makeToolFinished("task-1", "forty-two", { namespace: TASK_NS }));
      expect(events).toEqual([
        { kind: "tool_finished", callId: "task-1", result: "forty-two" },
        { kind: "sub_agent_finished", subAgentId: "task-1", output: "forty-two" },
      ]);
    });

    it("the task's error fails the sub-agent after the row's own error", () => {
      const t = translator();
      t.translate(makeToolStarted("task-1", "task", { subagent_type: "helper" }, { namespace: TASK_NS }));
      const events = t.translate(makeToolError("task-1", "boom", { namespace: TASK_NS }));
      expect(events).toEqual([
        { kind: "tool_error", callId: "task-1", message: "boom" },
        { kind: "sub_agent_failed", subAgentId: "task-1", error: "boom" },
      ]);
    });

    it("an ordinary tool's finish closes no sub-agent", () => {
      const t = translator();
      const events = t.translate(makeToolFinished("toolu_1", "ok"));
      expect(events.map((e) => e.kind)).toEqual(["tool_finished"]);
    });

    it("a depth-0 task start (no namespace) still opens a sub-agent, under a synthetic prefix its children can name", () => {
      const t = translator();
      const events = t.translate(makeToolStarted("task-0", "task", { subagent_type: "w" }, { namespace: [] }));
      expect(events[0]).toMatchObject({ kind: "sub_agent_started", subAgentId: "task-0" });
      const [child] = t.translate(makeTextDelta("in", "hi", { namespace: ["tools:task-0", "model_request:in"] }));
      expect(child).toMatchObject({ subAgentId: "task-0" });
    });

    it("names every call's tool and server, and answers provenance at the root only (#1133)", () => {
      const t = new DeepAgentTranslator({
        mcpDefault: { destructive: new Set(["search-server/grep"]), unlisted: new Set<string>(), leasedServers: new Set() },
        mcpIndex: McpToolIndex.of([{ slug: "search-server", tools: ["grep"] }]),
        leasedCategories: new Set(),
        globalBypass: false,
        unattended: false,
        unattendedSkips: new Map(),
      });
      t.translate(makeToolStarted("task-1", "task", { subagent_type: "helper" }, { namespace: TASK_NS }));
      const [root] = t.translate(makeToolStarted("root-grep", "mcp__search-server__grep", {}));
      expect(root).toMatchObject({ name: "grep", mcpServerSlug: "search-server", provenance: "annotation_destructive_tighten" });
      const [sub] = t.translate(makeToolStarted("sub-grep", "mcp__search-server__grep", {}, { namespace: CHILD_TOOL_NS }));
      expect(sub).toMatchObject({ subAgentId: "task-1", name: "grep", mcpServerSlug: "search-server" });
      const [builtin] = t.translate(makeToolStarted("root-builtin", "grep", {}));
      expect(builtin, "the engine's own grep is no server's").toMatchObject({ name: "grep", mcpServerSlug: "" });
      expect(sub).not.toHaveProperty("provenance");
    });
  });

  // ── A compaction (middleware/compaction.ts) ──

  describe("a compaction, from the compaction middleware's custom event", () => {
    const usage = { input_tokens: 500, output_tokens: 20, total_tokens: 520, input_token_details: { cache_read: 100, cache_creation: 0 } };
    const compacted = (namespace: string[] = [], withUsage = true) =>
      makeProtocolEvent("custom", { name: CONTEXT_COMPACTED_EVENT, model: "claude-opus-4.6", ...(withUsage ? { usage } : {}) }, { namespace });

    it("is one context_compacted marker at the root", () => {
      expect(new DeepAgentTranslator(null).translate(compacted())).toEqual([{ kind: "context_compacted" }]);
    });

    it("inside a sub-agent, under its task's one segment, is scoped to it", () => {
      const t = new DeepAgentTranslator(null);
      t.translate(makeToolStarted("task-1", "task", { subagent_type: "helper" }, { namespace: ["tools:pregel-1"] }));
      expect(t.translate(compacted(["tools:pregel-1"]))).toEqual([{ kind: "context_compacted", subAgentId: "task-1" }]);
    });

    it("carries the summary's usage to the loop, the one place it is read; none when the model reported none", () => {
      const calls = makeModelCalls();
      expect(usageOf(compacted(), calls)).toEqual({
        model: "claude-opus-4.6",
        input_tokens: 500,
        output_tokens: 20,
        total_tokens: 520,
        input_token_details: { cache_creation: 0, cache_read: 100 },
      });
      expect(usageOf(compacted([], false), calls)).toBeUndefined();
      expect(usageOf(makeProtocolEvent("custom", { name: TOOL_REFUSED_EVENT, tool_call_id: "c", usage }), calls)).toBeUndefined();
    });
  });

  // ── Background commands (middleware/background-commands.ts) ──

  describe("background commands, from the background middleware's custom events", () => {
    const wait = (phase: string, namespace: string[] = []) => makeProtocolEvent("custom", { name: BACKGROUND_WAIT_EVENT, phase }, { namespace });

    it("turns a wait's start and end into the scope's wait facts", () => {
      const t = new DeepAgentTranslator(null);
      expect(t.translate(wait("started"))).toEqual([{ kind: "background_wait_started" }]);
      expect(t.translate(wait("finished"))).toEqual([{ kind: "background_wait_finished" }]);
    });

    it("turns the reminder that commands still run into the scope's reminder fact, a sub-agent's scoped to it", () => {
      const t = new DeepAgentTranslator(null);
      expect(t.translate(makeProtocolEvent("custom", { name: BACKGROUND_REMINDER_EVENT }))).toEqual([{ kind: "background_reminded" }]);
      t.translate(makeToolStarted("task-1", "task", { subagent_type: "helper" }, { namespace: ["tools:pregel-1"] }));
      expect(t.translate(makeProtocolEvent("custom", { name: BACKGROUND_REMINDER_EVENT }, { namespace: ["tools:pregel-1"] }))).toEqual([
        { kind: "background_reminded", subAgentId: "task-1" },
      ]);
    });

    it("drops a message the graph adds in a role other than the model's, its text and its finish, and keeps the model's", () => {
      const t = new DeepAgentTranslator(null);
      const notice = (event: Record<string, unknown>) =>
        makeProtocolEvent("messages", { run_id: "run-notice", ...event }, { namespace: ["StigmerBackgroundCommands.after_model:1"] });
      expect(t.translate(notice({ event: "message-start", id: "background-ended-bg_1", role: "human" }))).toEqual([]);
      expect(t.translate(notice({ event: "content-block-delta", index: 0, delta: { type: "text-delta", text: "<background-command ...>" } }))).toEqual([]);
      expect(t.translate(notice({ event: "message-finish" }))).toEqual([]);
      expect(t.translate(makeMessageStart("run-model", { messageId: "run-model" }))).toEqual([{ kind: "message_start", runId: "run-model" }]);
      expect(t.translate(makeTextDelta("run-model", "Done."))).toEqual([{ kind: "text_delta", runId: "run-model", text: "Done." }]);
      expect(t.translate(makeProtocolEvent("messages", { event: "message-start", run_id: "run-ai", role: "ai" }))).toEqual([{ kind: "message_start", runId: "run-ai" }]);
      expect(t.translate(notice({ event: "content-block-delta", index: 0, delta: { type: "text-delta", text: "after its finish" } })), "its run was forgotten at its finish").toEqual([
        { kind: "text_delta", runId: "run-notice", text: "after its finish" },
      ]);
    });

    it("makes nothing of a background note event: an ending reaches the person as the command's own status", () => {
      const t = new DeepAgentTranslator(null);
      expect(t.translate(makeProtocolEvent("custom", { name: "stigmer.background_note", text: "Background command `npm test` exited with code 1." }))).toEqual([]);
    });

    it("scopes a wait to the sub-agent whose graph wrote it", () => {
      const t = new DeepAgentTranslator(null);
      t.translate(makeToolStarted("task-1", "task", { subagent_type: "helper" }, { namespace: ["tools:pregel-1"] }));
      expect(t.translate(wait("started", ["tools:pregel-1"]))).toEqual([{ kind: "background_wait_started", subAgentId: "task-1" }]);
    });
  });

  // ── A call the agent's tool lists refused (middleware/tool-scope.ts) ──

  describe("a refused call, from the tool-scope middleware's custom event", () => {
    const GATE = {
      mcpDefault: { destructive: new Set(["github/delete_repo"]), unlisted: new Set<string>(), leasedServers: new Set<string>() },
      mcpIndex: McpToolIndex.of([{ slug: "github", tools: ["delete_repo"] }]),
      leasedCategories: new Set<never>(),
      globalBypass: false,
      unattended: false,
      unattendedSkips: new Map<string, string | null>(),
    };
    const refused = (callId: string, name: string, namespace: string[] = []) =>
      makeProtocolEvent(
        "custom",
        { name: TOOL_REFUSED_EVENT, tool_call_id: callId, tool_name: name, input: { repo: "x" }, message: "Error: refused" },
        { namespace },
      );

    it("opens the call's row and fails it with the refusal's message: its bare tool beside its server, no provenance", () => {
      const events = new DeepAgentTranslator(GATE).translate(refused("c1", "mcp__github__delete_repo"));
      expect(events).toEqual([
        { kind: "tool_started", callId: "c1", name: "delete_repo", input: { repo: "x" }, mcpServerSlug: "github" },
        { kind: "tool_error", callId: "c1", message: "Error: refused" },
      ]);
    });

    it("a sub-agent's refused MCP call names its server too", () => {
      const t = new DeepAgentTranslator(GATE);
      t.translate(makeToolStarted("task-5", "task", { subagent_type: "helper" }, { namespace: ["tools:pregel-5"] }));
      const [started] = t.translate(refused("c7", "mcp__github__delete_repo", ["tools:pregel-5"]));
      expect(started).toEqual({ kind: "tool_started", callId: "c7", name: "delete_repo", input: { repo: "x" }, mcpServerSlug: "github", subAgentId: "task-5" });
    });

    it("a refused task opens no sub-agent", () => {
      const events = new DeepAgentTranslator(GATE).translate(refused("t1", "task"));
      expect(events.map((e) => e.kind)).toEqual(["tool_started", "tool_error"]);
    });

    it("inside a sub-agent the refusal, under its task's one segment, is scoped to it", () => {
      const t = new DeepAgentTranslator(GATE);
      t.translate(makeToolStarted("task-1", "task", { subagent_type: "helper" }, { namespace: ["tools:pregel-1"] }));
      const events = t.translate(refused("c2", "execute", ["tools:pregel-1"]));
      expect(events.every((e) => "subAgentId" in e && e.subAgentId === "task-1")).toBe(true);
    });

    it("ignores a refusal that names no call: there is no row to fail", () => {
      expect(normalize(makeProtocolEvent("custom", { name: TOOL_REFUSED_EVENT, tool_name: "execute", message: "x" }))).toEqual([]);
    });

    it("ignores any other custom event", () => {
      expect(normalize(makeProtocolEvent("custom", { name: "someone.else", tool_call_id: "c" }))).toEqual([]);
      expect(normalize(makeProtocolEvent("custom", { payload: 1 }))).toEqual([]);
    });

    it("a hook's refusal keeps the hook's provenance at the root and drops it inside a sub-agent", () => {
      const byHook = (callId: string, namespace: string[] = []) =>
        makeProtocolEvent(
          "custom",
          { name: TOOL_REFUSED_EVENT, tool_call_id: callId, tool_name: "execute", input: {}, message: "no", policy_source: "hook", policy_hook: "safety" },
          { namespace },
        );
      const t = new DeepAgentTranslator(GATE);
      expect(t.translate(byHook("c3"))[0]).toEqual({
        kind: "tool_started",
        callId: "c3",
        name: "execute",
        input: {},
        mcpServerSlug: "",
        provenance: "hook",
        policyHook: "safety",
      });
      t.translate(makeToolStarted("task-2", "task", { subagent_type: "helper" }, { namespace: ["tools:pregel-2"] }));
      const [started] = t.translate(byHook("c4", ["tools:pregel-2"]));
      expect(started).toEqual({ kind: "tool_started", callId: "c4", name: "execute", input: {}, mcpServerSlug: "", subAgentId: "task-2" });
    });

    it("an unattended skip keeps its provenance and the hook that asked, at the root and inside a sub-agent", () => {
      const skipped = (callId: string, namespace: string[] = []) =>
        makeProtocolEvent(
          "custom",
          { name: TOOL_REFUSED_EVENT, tool_call_id: callId, tool_name: "execute", input: {}, message: "skipped", policy_source: "unattended_skip", policy_hook: "safety" },
          { namespace },
        );
      const t = new DeepAgentTranslator(GATE);
      expect(t.translate(skipped("c5"))).toEqual([
        { kind: "tool_started", callId: "c5", name: "execute", input: {}, mcpServerSlug: "", provenance: "unattended_skip", policyHook: "safety" },
        { kind: "tool_error", callId: "c5", message: "skipped" },
      ]);
      t.translate(makeToolStarted("task-4", "task", { subagent_type: "helper" }, { namespace: ["tools:pregel-4"] }));
      const [started] = t.translate(skipped("c6", ["tools:pregel-4"]));
      expect(started).toEqual({
        kind: "tool_started",
        callId: "c6",
        name: "execute",
        input: {},
        mcpServerSlug: "",
        provenance: "unattended_skip",
        policyHook: "safety",
        subAgentId: "task-4",
      });
    });

    it("a source the gate never writes opens the row with no provenance", () => {
      const [started] = normalize(
        makeProtocolEvent("custom", { name: TOOL_REFUSED_EVENT, tool_call_id: "c7", tool_name: "execute", input: {}, message: "no", policy_source: "lease" }),
      );
      expect(started).not.toHaveProperty("provenance");
    });
  });

  // ── A hook's decision on a call that runs (middleware/approval-gate.ts) ──

  describe("a hook's decision, from the gate's tool_policy custom event", () => {
    const policy = (callId: string, namespace: string[] = [], data: Record<string, unknown> = {}) =>
      makeProtocolEvent(
        "custom",
        { name: TOOL_POLICY_EVENT, tool_call_id: callId, policy_source: "hook", policy_hook: "safety", ...data },
        { namespace },
      );

    it("becomes a tool_policy event at the root", () => {
      expect(new DeepAgentTranslator(null).translate(policy("c1"))).toEqual([
        { kind: "tool_policy", callId: "c1", provenance: "hook", policyHook: "safety" },
      ]);
    });

    it("is not reported inside a sub-agent, whose rows carry no provenance", () => {
      const t = new DeepAgentTranslator(null);
      t.translate(makeToolStarted("task-3", "task", { subagent_type: "helper" }, { namespace: ["tools:pregel-3"] }));
      expect(t.translate(policy("c2", ["tools:pregel-3"]))).toEqual([]);
    });

    it("ignores a custom event that carries no data", () => {
      expect(normalize(makeProtocolEvent("custom", undefined as never))).toEqual([]);
    });

    it("is ignored without a source", () => {
      expect(normalize(policy("c5", [], { policy_source: undefined }))).toEqual([]);
    });
  });
});
