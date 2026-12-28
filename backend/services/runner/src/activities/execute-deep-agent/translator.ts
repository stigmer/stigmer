/**
 * DeepAgentTranslator — the Stigmer harness's translator: LangGraph's v3
 * protocol events in, the canonical `TranscriptEvent` union out
 * (`harness/transcript/events.ts`).
 *
 * The one module that knows LangGraph's wire shape:
 * the shared builder folds what comes out of here and nothing of the engine
 * reaches it otherwise. Every engine fact the builder needs is answered on
 * this side (#1097):
 *
 *   - the tool's result, rendered to the string the row carries — the
 *     LangChain ToolMessage envelope and the LangGraph Command unwrapped;
 *   - the tool's name and attribution: the model calls an MCP tool as
 *     `mcp__<server>__<tool>` (`shared/mcp-tool-names.ts`), and every
 *     tool start, the root's, a sub-agent's and a refused call's alike,
 *     leaves here as the bare tool beside its server (`mcpServerSlug`),
 *     read from the turn's index ({@link DeepAgentTranslator.resolve}), as
 *     the Claude engine's translator does, so the engine name never
 *     reaches a row;
 *   - the authorization provenance, from the gate's posture
 *     (`resolveApprovalProvenance`, the gate's read-side twin);
 *   - a call the agent's tool lists refused, from the tool-scope
 *     middleware's custom-stream event (`normalizeCustom`): a failure with
 *     no provenance, since the call never started; and a call a hook
 *     refused, from the same event written by the approval gate, a failure
 *     whose provenance names the hook;
 *   - which streamed messages are the agent's words: LangGraph's messages
 *     channel also streams a message a middleware adds to the thread (the
 *     background middleware's reminder and ending notices, the turn-input
 *     middleware's delivery of a person's message), marked by its
 *     `message-start`'s `role` (`human`); the model's own messages carry
 *     none, or `ai`. A message in any other role is the agent's input, so
 *     every event of its run is dropped here, and it never reaches the
 *     transcript, the log or a client as the agent's text;
 *   - which hook decided a call that runs, from the gate's `tool_policy`
 *     custom-stream event: a hook is a process, so its answer is the
 *     gate's to report and never re-derived here; the builder stamps it on
 *     the row in either order of arrival;
 *   - the SCOPE of every event — the root's transcript or one sub-agent's —
 *     from LangGraph's namespace grammar, and the sub-agent's own lifecycle
 *     (`sub_agent_started/finished/failed`) from deepagents' `task` tool
 *     Until #1097 the builder read the namespace and the
 *     tool's name itself, and kept a second copy of every handler for the
 *     sub-agents' transcripts.
 *
 * What this translator deliberately does NOT answer: whether the gate holds
 * a call. On the Stigmer harness it never has to. LangGraph's `interrupt()` runs inside
 * the gate middleware BEFORE the tool handler, so a held call emits no
 * `tool-started` at all; the `tool-started` that does arrive is the engine's
 * own word that the call was authorized — capture mode let the file write
 * flow, a lease or the default cleared it, or the user approved it on a
 * resume. The gate's decision has arms this side cannot evaluate (capture
 * mode asks the workspace's git state, asynchronously;
 * `middleware/approval-gate.ts`), and duplicating them would be a second copy
 * of the decision — exactly the drift one writer per fact exists to end. So
 * the held call reaches the transcript as `approval_proposed` from the
 * post-stream seed, the one writer of a row's approval fields. Until #1097 the builder carried a
 * copy of the decision that gated MCP tools only, a path production never
 * took.
 *
 * Provenance is answered for ROOT-scope calls only: a sub-agent's rows
 * carry none on either harness today (#1133), and one handler set would
 * otherwise stamp them as a side effect. Attribution is every call's.
 *
 * The scope, in LangGraph's v3 grammar (read at @langchain/langgraph 1.3.2,
 * and unchanged at 1.4.18 and at 1.8.0 — the delegation, to-do, tool-call,
 * structured-output and approval-resume streams were recorded on each and
 * compared, and at 1.8.0 a sub-agent's approval paused and resumed too
 * (`__tests__/hermetic/sub-agent-approval.test.ts`): 1.8.0 drops the paused
 * `task` tool's `tool-error`, and core's bridge models stream a call's
 * arguments as `tool-call-delta`, which this drops;
 * deepagents' own `createSubagentTransformer`, which this once mirrored, left
 * with deepagents 1.14 and langchain's `createAgent` registers its
 * successor): the root's model events arrive under
 * `["model_request:<uuid>"]` and its tool events under `["tools:<uuid>"]`
 * (one segment); a `task` tool start at that depth opens a sub-agent, and
 * the segment it arrived under is the prefix every event of that sub-agent's
 * graph carries first (`["tools:<uuid>", "model_request:<inner>"]`, two or
 * more segments). An event with a REGISTERED first segment and two or more
 * segments is the sub-agent's; everything else is the root's — including a
 * nested namespace whose prefix nobody registered, which folds into the
 * root as it always did (a sub-agent resumed inside its own gate
 * with no re-emitted `task` start is the production case). A `task` inside
 * a sub-agent is an ordinary row of that sub-agent's transcript: one level
 * of delegation is tracked, as before.
 *
 * Beside the transcript, {@link usageOf} answers the loop's one
 * non-transcript question about the wire — the usage a
 * `message-finish` carries, and the model it is priced at — so the loop never
 * parses a raw event itself.
 * What the wire carries that the transcript does not: `lifecycle` and
 * `provider` events, the standalone `usage` event, each event's `seq` and
 * `node`. None of it was ever folded; the recorder keeps the raw event for
 * a replay.
 *
 * The file was `v3-protocol-normalizer.ts` (a stateless `normalize`) until
 * #1097 made it stateful — the same word as `execute-claude/translator.ts`,
 * so another harness's author finds one shape in both.
 *
 * Defensive parsing: handles both snake_case and camelCase field names
 * for tool IDs/names (protocol spec uses camelCase but recordings show
 * snake_case). Uses `data.event` as canonical discriminator, with
 * `data.type` as fallback.
 */

import type { V3ProtocolEvent } from "./v3-event-recorder.js";
import type { StreamFact, ToolStartedEvent } from "../../harness/transcript/events.js";
import { resolveApprovalProvenance, type PolicySource } from "../../shared/approval-policy.js";
import type { DeepAgentGateState } from "./turn-setup.js";
import type { ModelCalls } from "./model-calls.js";
import { TOOL_REFUSED_EVENT } from "../../middleware/tool-scope.js";
import { TOOL_POLICY_EVENT } from "../../middleware/approval-gate.js";
import { CONTEXT_COMPACTED_EVENT } from "../../middleware/compaction.js";
import { BACKGROUND_REMINDER_EVENT, BACKGROUND_WAIT_EVENT } from "../../middleware/background-commands.js";

const loggedUnknowns = new Set<string>();

/** deepagents' delegation tool: the one tool name this translator knows, because its start opens a sub-agent. */
const TASK_TOOL = "task";

// ── The translator ────────────────────────────────────────────────

export class DeepAgentTranslator {
  /** First namespace segment → the sub-agent (its `task` call id) whose graph runs under it. */
  private readonly subAgentByPrefix = new Map<string, string>();
  /** The `task` call ids whose completion closes a sub-agent. */
  private readonly taskCalls = new Set<string>();
  /** The streamed message runs that are not the model's (the header): their events are dropped. */
  private readonly inputRuns = new Set<string>();

  /**
   * @param gate the turn's gate posture, for attribution and provenance;
   *   `null` where a turn runs with none (the unit arms that drive the
   *   builder bare), and then every call is unattributed.
   */
  constructor(private readonly gate: DeepAgentGateState | null) {}

  /**
   * Whether a messages-channel event belongs to a message the graph added in
   * a role other than the model's (the header): its `message-start` names
   * the role, and the run it opens is remembered until its `message-finish`.
   */
  private isAgentInput(raw: V3ProtocolEvent): boolean {
    if (raw.method !== "messages") return false;
    const data = raw.params.data as Record<string, unknown> | undefined;
    const runId = typeof data?.run_id === "string" ? data.run_id : "";
    const eventType = data === undefined ? "" : readEventType(data);
    if (eventType === "message-start" && typeof data?.role === "string" && data.role !== "ai") {
      this.inputRuns.add(runId);
      return true;
    }
    if (!this.inputRuns.has(runId)) return false;
    if (eventType === "message-finish") this.inputRuns.delete(runId);
    return true;
  }

  /** One raw event to its canonical events — `translate(raw)` is the one signature every harness's translator shares. */
  translate(raw: V3ProtocolEvent): StreamFact[] {
    if (this.isAgentInput(raw)) return [];
    const namespace = raw.params.namespace;
    if (raw.method === "custom") return this.custom(normalize(raw), this.customScopeOf(namespace));
    const subAgentId = this.scopeOf(namespace);
    const out: StreamFact[] = [];
    for (const event of normalize(raw)) {
      if (subAgentId !== undefined) {
        out.push({ ...(event.kind === "tool_started" ? this.resolve(event) : event), subAgentId });
        continue;
      }
      switch (event.kind) {
        case "tool_started":
          if (event.name === TASK_TOOL && namespace.length <= 1) {
            out.push(this.openSubAgent(event, namespace));
          }
          out.push(this.attribute(event));
          break;
        case "tool_finished":
          out.push(event);
          if (this.taskCalls.has(event.callId)) {
            out.push({ kind: "sub_agent_finished", subAgentId: event.callId, output: event.result });
          }
          break;
        case "tool_error":
          out.push(event);
          if (this.taskCalls.has(event.callId)) {
            out.push({ kind: "sub_agent_failed", subAgentId: event.callId, error: event.message });
          }
          break;
        default:
          out.push(event);
      }
    }
    return out;
  }

  /** The sub-agent an event belongs to, or `undefined` for the root (see the header for the grammar). */
  private scopeOf(namespace: readonly string[]): string | undefined {
    if (namespace.length < 2) return undefined;
    return this.subAgentByPrefix.get(namespace[0]);
  }

  /**
   * A `task` start at the root opens a sub-agent keyed by the call id, with
   * the segment it arrived under as the routing prefix (a depth-0 start —
   * tests — gets a synthetic one so its children can still name it).
   */
  private openSubAgent(event: ToolStartedEvent, namespace: readonly string[]): StreamFact {
    const prefix = namespace[0] ?? `tools:${event.callId}`;
    this.subAgentByPrefix.set(prefix, event.callId);
    this.taskCalls.add(event.callId);
    const description = stringArg(event.input, "description");
    return {
      kind: "sub_agent_started",
      subAgentId: event.callId,
      name: stringArg(event.input, "subagent_type") || TASK_TOOL,
      subject: description,
      input: description,
    };
  }

  /**
   * The sub-agent a custom-stream event belongs to. A graph's custom writer
   * stamps the namespace of the graph that streams, not of the node that
   * wrote: the root's events arrive under `[]`, and a sub-agent's under the
   * one segment its `task` call registered (read at @langchain/langgraph
   * 1.4.18, `__tests__/hermetic/tool-lists.test.ts` pins both).
   */
  private customScopeOf(namespace: readonly string[]): string | undefined {
    return namespace.length === 0 ? undefined : this.subAgentByPrefix.get(namespace[0]);
  }

  /**
   * A custom-stream event's transcript events (`normalizeCustom`), scoped
   * like any other. A refused call never opens a sub-agent (the `task` call
   * never ran); in either scope it gets its name and server, and at the
   * root it keeps the provenance the gate's refusal carries. Inside a sub-agent no row
   * carries provenance (#1133), so a refusal drops it and a hook's
   * `tool_policy` is not reported; an unattended skip keeps it, the
   * provenance `reconcileUnattendedSkips` stamps on the sub-agent's row
   * after the stream, so the row's use is written as the skip it is.
   */
  private custom(events: readonly StreamFact[], subAgentId: string | undefined): StreamFact[] {
    return events.flatMap((event): StreamFact[] => {
      if (subAgentId !== undefined) {
        if (event.kind === "tool_policy") return [];
        if (event.kind !== "tool_started") return [{ ...event, subAgentId }];
        if (event.provenance === "unattended_skip") return [{ ...this.resolve(event), subAgentId }];
        const { provenance: _provenance, policyHook: _policyHook, ...unattributed } = this.resolve(event);
        return [{ ...unattributed, subAgentId }];
      }
      if (event.kind !== "tool_started") return [event];
      return [this.resolve(event)];
    });
  }

  /**
   * A tool start as everything outside the engine names it: an MCP tool's
   * engine name becomes its bare tool beside its server, from the turn's
   * index; a built-in keeps its own name, with no server.
   */
  private resolve(event: ToolStartedEvent): ToolStartedEvent {
    const owner = this.gate?.mcpIndex.ownerOf(event.name);
    return owner === undefined ? event : { ...event, name: owner.tool, mcpServerSlug: owner.slug };
  }

  /** The name, attribution and provenance for one root-scope tool start. */
  private attribute(event: ToolStartedEvent): ToolStartedEvent {
    const gate = this.gate;
    if (!gate) return event;
    const resolved = this.resolve(event);
    const provenance: PolicySource | undefined = resolveApprovalProvenance(
      resolved.name,
      resolved.mcpServerSlug,
      gate.mcpDefault,
      gate.leasedCategories,
      gate.globalBypass,
    );
    return {
      ...resolved,
      ...(provenance !== undefined ? { provenance } : {}),
    };
  }
}

function stringArg(input: Record<string, unknown>, key: string): string {
  const value = input[key];
  return typeof value === "string" ? value : "";
}

// ── The wire, event by event ──────────────────────────────────────

/**
 * The stateless core: one raw event to its canonical events, root-scoped
 * (no `subAgentId`) and unattributed (`mcpServerSlug: ""`, no provenance, no
 * gate). The translator layers scope and the gate's answers on top; the arms
 * that pin the wire's shape read this directly.
 */
export function normalize(event: V3ProtocolEvent): StreamFact[] {
  const method = event.method;

  switch (method) {
    case "messages": return normalizeMessage(event);
    case "tools": return normalizeTool(event);
    case "custom": return normalizeCustom(event);
    default:
      return [];
  }
}

// ── Custom Channel ────────────────────────────────────────────────

/**
 * The custom-stream events this harness reads.
 *
 *  - A refusal (`TOOL_REFUSED_EVENT`): the tool-scope middleware's of a call
 *    the agent's tool lists exclude (`middleware/tool-scope.ts`), the
 *    unbound-tool middleware's of a call naming a tool the graph does not
 *    have (`middleware/unbound-tool.ts`), the custom-tool gate's of a host
 *    tool's call whose input does not match (`middleware/custom-tools.ts`),
 *    or the approval gate's of a call a hook denied, an unattended turn skipped, an
 *    approved call that changed, or a secret-like write it blocked.
 *    The call never ran, so the tools channel says nothing of it; its row is
 *    opened here (the event's input: the call as the model made it, or a
 *    blocked secret write's path alone; no approval fields; and the gate's
 *    provenance when a hook refused or the unattended lane skipped) and
 *    fails at once with the refusal's message. A
 *    skipped row settles to SKIPPED after the stream
 *    (`reconcileUnattendedSkips`); its provenance is on the row from the
 *    start, so the session's log reads the skip as the policy's deny.
 *  - A hook's decision on a call that runs (`TOOL_POLICY_EVENT`), as a
 *    `tool_policy` event for the builder to stamp.
 *  - A summary the compaction middleware's summarizer wrote
 *    (`CONTEXT_COMPACTED_EVENT`, `middleware/compaction.ts`), as a
 *    `context_compacted` marker in the scope; its usage is the loop's
 *    ({@link usageOf}).
 *  - The background middleware's wait for its commands at a round's end
 *    (`BACKGROUND_WAIT_EVENT`, `middleware/background-commands.ts`), as
 *    `background_wait_started` and `background_wait_finished` in the scope,
 *    and its reminder that commands still run (`BACKGROUND_REMINDER_EVENT`)
 *    as `background_reminded`.
 *    A background command's own start, output and end are not on the
 *    graph's stream: its registry reports them (`background-facts.ts`).
 *
 * Any other custom event is not this harness's and is ignored.
 */
function normalizeCustom(event: V3ProtocolEvent): StreamFact[] {
  const data = event.params.data as Record<string, unknown> | undefined;
  if (!data) return [];
  if (data.name === CONTEXT_COMPACTED_EVENT) return [{ kind: "context_compacted" as const }];
  if (data.name === BACKGROUND_WAIT_EVENT) {
    return [{ kind: data.phase === "started" ? ("background_wait_started" as const) : ("background_wait_finished" as const) }];
  }
  if (data.name === BACKGROUND_REMINDER_EVENT) return [{ kind: "background_reminded" as const }];
  const callId = typeof data.tool_call_id === "string" ? data.tool_call_id : "";
  if (!callId) return [];
  const policyHook = typeof data.policy_hook === "string" ? data.policy_hook : "";

  if (data.name === TOOL_POLICY_EVENT) {
    const provenance = typeof data.policy_source === "string" ? (data.policy_source as PolicySource) : undefined;
    return provenance === undefined ? [] : [{ kind: "tool_policy" as const, callId, provenance, policyHook }];
  }
  if (data.name !== TOOL_REFUSED_EVENT) return [];
  const name = typeof data.tool_name === "string" ? data.tool_name : "";
  const message = typeof data.message === "string" ? data.message : "";
  const source = data.policy_source;
  const gateSource = source === "hook" || source === "unattended_skip" ? source : undefined;
  return [
    {
      kind: "tool_started" as const,
      callId,
      name,
      input: parseToolInput(data.input),
      mcpServerSlug: "",
      ...(gateSource !== undefined ? { provenance: gateSource, policyHook } : {}),
    },
    { kind: "tool_error" as const, callId, message },
  ];
}

// ── Usage ─────────────────────────────────────────────────────────

/**
 * The token usage as LangChain's v3 protocol delivers it on a
 * `message-finish`, with the model whose call it was. `input_tokens` already
 * INCLUDES the cache buckets (the Anthropic adapter folds them in); the loop
 * prices over the disjoint parts, at that model's rates.
 */
export interface V3UsagePayload {
  /** The registry id of the model that made the call; absent, the call is priced as the turn's own model's. */
  readonly model?: string;
  readonly input_tokens?: number;
  readonly output_tokens?: number;
  readonly total_tokens?: number;
  readonly input_token_details?: {
    readonly cache_creation?: number;
    readonly cache_read?: number;
  };
}

/**
 * The usage one raw event carries, or `undefined`. Read from `message-finish`
 * ONLY — v3 also emits a standalone `usage` event for the same turn, and
 * reading both would double-count — and from a compaction's custom event,
 * which carries the usage of a summary call the stream does not show
 * (`middleware/compaction.ts`). Every namespace's finish counts: a
 * sub-agent's spend is the execution's spend (since #1096), and the cost
 * cap the runtime enforces reads the whole execution.
 *
 * The model that made the call comes with it (stigmer#1121), from whoever
 * knows it: a `message-finish` names only its run, whose model the turn's
 * `calls` recorded (`model-calls.ts`); a compaction's event names the model
 * itself.
 *
 * A loop concern, deliberately NOT a `TranscriptEvent`:
 * usage is neither a row nor a message, and `translate`'s return type stays
 * the one signature every harness's translator shares.
 */
export function usageOf(event: V3ProtocolEvent, calls: ModelCalls): V3UsagePayload | undefined {
  const data = event.params.data as Record<string, unknown> | undefined;
  if (event.method === "custom") {
    if (data?.name !== CONTEXT_COMPACTED_EVENT) return undefined;
    return normalizeUsagePayload(data.usage as Record<string, unknown> | undefined, data.model as string | undefined);
  }
  if (event.method !== "messages") return undefined;
  if (!data || readEventType(data) !== "message-finish") return undefined;
  return normalizeUsagePayload(data.usage as Record<string, unknown> | undefined, calls.modelOf((data.run_id ?? "") as string));
}

// ── Messages Channel ──────────────────────────────────────────────

function normalizeMessage(event: V3ProtocolEvent): StreamFact[] {
  const data = event.params.data as Record<string, unknown> | undefined;
  if (!data) return [];

  const eventType = readEventType(data);
  const runId = (data.run_id ?? "") as string;

  switch (eventType) {
    case "message-start":
      return [{ kind: "message_start" as const, runId }];

    case "content-block-delta":
      return normalizeContentBlockDelta(data, runId);

    case "message-finish":
      return [{ kind: "message_finish" as const, runId }];

    // Carried by the wire, not by the transcript (see the header).
    case "usage":
    case "provider":
    case "content-block-start":
    case "content-block-finish":
      return [];

    default:
      logUnknown("messages", eventType);
      return [];
  }
}

function normalizeContentBlockDelta(
  data: Record<string, unknown>,
  runId: string,
): StreamFact[] {
  const delta = data.delta as Record<string, unknown> | undefined;
  if (!delta) return [];

  const deltaType = delta.type as string | undefined;

  if (deltaType === "text-delta") {
    const text = (delta.text ?? "") as string;
    if (!text) return [];
    return [{ kind: "text_delta" as const, runId, text }];
  }

  if (deltaType === "reasoning-delta") {
    const text = (delta.reasoning ?? "") as string;
    if (!text) return [];
    return [{ kind: "reasoning_delta" as const, runId, text }];
  }

  if (deltaType === "block-delta") {
    const fields = delta.fields as Record<string, unknown> | undefined;
    if (!fields) return [];
    if (fields.type === "tool_call_chunk") {
      const callId = (fields.id ?? "") as string;
      const argsChunk = (fields.args ?? "") as string;
      if (!argsChunk && !callId) return [];
      return [{ kind: "tool_arg_delta" as const, callId, argsChunk }];
    }
  }

  return [];
}

// ── Tools Channel ─────────────────────────────────────────────────

function normalizeTool(event: V3ProtocolEvent): StreamFact[] {
  const data = event.params.data as Record<string, unknown> | undefined;
  if (!data) return [];

  const eventType = readEventType(data);

  switch (eventType) {
    case "tool-started": {
      const callId = readToolCallId(data);
      const name = readToolName(data);
      const input = parseToolInput(data.input);
      return [{ kind: "tool_started" as const, callId, name, input, mcpServerSlug: "" }];
    }

    case "tool-finished": {
      const callId = readToolCallId(data);
      return [{ kind: "tool_finished" as const, callId, result: extractToolResult(data.output) }];
    }

    case "tool-error": {
      const callId = readToolCallId(data);
      const message = (data.message ?? data.error ?? "") as string;
      return [{ kind: "tool_error" as const, callId, message }];
    }

    case "tool-output-delta": {
      const callId = readToolCallId(data);
      const delta = (data.delta ?? "") as string;
      return [{ kind: "tool_output_delta" as const, callId, delta: String(delta) }];
    }

    default:
      logUnknown("tools", eventType);
      return [];
  }
}

// ── Tool Result ───────────────────────────────────────────────────

/**
 * Serialize a LangChain message `content` field into the canonical tool-result
 * string.
 *
 * Text-only content is a plain string and passes through unchanged. Multimodal
 * content (image, or mixed text+image — e.g. a computer-use screenshot) is an
 * array of content blocks; we serialize the blocks array ITSELF, not the
 * surrounding message envelope, so the result lands in the exact top-level-array
 * shape the persist-time offload (`detectImagePayload`/`contentBlocks` in
 * status-offload.ts) consumes to lift the image out into a renderable
 * `ToolCallOutputRef`. Serializing the envelope instead would bury the base64
 * one level deeper and defeat that detection.
 *
 * Returns undefined when `content` is neither a string nor an array, letting the
 * caller fall back to serializing whatever else it holds.
 */
function serializeToolContent(content: unknown): string | undefined {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return JSON.stringify(content);
  return undefined;
}

/**
 * The `result: string` a `tool_finished` carries, from the v3 `tool-finished`
 * output — engine knowledge that stays on this side of the union (it was
 * `extractToolResultV3` in `harness/transcript/tool-result.ts` for a few
 * commits of #1097). v3 wraps a LangChain `ToolMessage` in a constructor
 * envelope, `{ lc, type, id, kwargs: { content, status, ... } }`; the content
 * is what the row shows. Anything else is serialized as it came.
 *
 * A state-mutating tool returns a LangGraph `Command` instead —
 * `{ lg_name: "Command", update: { ..., messages: [ToolMessage] }, goto }` —
 * with its ToolMessage nested in the update (deepagents' `write_todos` and
 * `task` both do). The row shows that ToolMessage's content, not the whole
 * Command (since #1097; until then the row carried the serialized
 * Command, the todos array twice over).
 */
function extractToolResult(output: unknown): string {
  if (typeof output === "string") return output;
  if (typeof output === "object" && output !== null) {
    const obj = output as Record<string, unknown>;
    const commandMessage = toolMessageOfCommand(obj);
    if (commandMessage !== undefined) return extractToolResult(commandMessage);
    const kwargs = obj.kwargs as Record<string, unknown> | undefined;
    if (kwargs) {
      const fromKwargs = serializeToolContent(kwargs.content);
      if (fromKwargs !== undefined) return fromKwargs;
    }
    const fromContent = serializeToolContent(obj.content);
    if (fromContent !== undefined) return fromContent;
  }
  try {
    return JSON.stringify(output);
  } catch {
    return "[serialization error]";
  }
}

/**
 * The ToolMessage a LangGraph `Command` carries in `update.messages`, or
 * `undefined` when the object is not a Command or carries none. The LAST
 * message is the tool's own reply (a Command may prepend others); a Command
 * with no message falls through to plain serialization, so nothing is lost.
 */
function toolMessageOfCommand(obj: Record<string, unknown>): unknown {
  if (obj.lg_name !== "Command") return undefined;
  const update = obj.update as Record<string, unknown> | undefined;
  const messages = update?.messages;
  if (!Array.isArray(messages) || messages.length === 0) return undefined;
  return messages[messages.length - 1];
}

// ── Defensive Field Parsers ───────────────────────────────────────

function readEventType(data: Record<string, unknown>): string {
  return ((data.event ?? data.type) as string) ?? "";
}

function readToolCallId(data: Record<string, unknown>): string {
  return ((data.tool_call_id ?? data.toolCallId) as string) ?? "";
}

function readToolName(data: Record<string, unknown>): string {
  return ((data.tool_name ?? data.toolName ?? data.name) as string) ?? "unknown_tool";
}

function parseToolInput(raw: unknown): Record<string, unknown> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === "string") {
    try { return JSON.parse(raw) as Record<string, unknown>; }
    catch { return {}; }
  }
  return {};
}

function normalizeUsagePayload(raw: Record<string, unknown> | undefined, model: string | undefined): V3UsagePayload | undefined {
  if (!raw) return undefined;
  const details = raw.input_token_details as Record<string, unknown> | undefined;
  return {
    model,
    input_tokens: raw.input_tokens as number | undefined,
    output_tokens: raw.output_tokens as number | undefined,
    total_tokens: raw.total_tokens as number | undefined,
    input_token_details: details ? {
      cache_creation: details.cache_creation as number | undefined,
      cache_read: details.cache_read as number | undefined,
    } : undefined,
  };
}

function logUnknown(method: string, eventType: string): void {
  const key = `${method}:${eventType}`;
  if (loggedUnknowns.has(key)) return;
  loggedUnknowns.add(key);
  console.debug(`[DeepAgentTranslator] Unknown event: method=${method} event=${eventType}`);
}
