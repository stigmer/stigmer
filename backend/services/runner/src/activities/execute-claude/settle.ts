/**
 * The Claude harness's settle: from an invocation's end to a `TurnOutcome`.
 *
 * In order: the gate's unattended skips folded onto their rows (the shared
 * fold, `shared/unattended-skips.ts`, the one row this settle AMENDS by
 * identity; its evidence, the gate's registry, exists only in the harness);
 * on a stop, every sub-agent still running marked cancelled through the
 * shared act and `interrupted`; the engine's structured output folded onto
 * the rows; then the outcome the engine's result names: `awaiting_approval`
 * when the engine stopped at a call the gate deferred, whose WAITING row the
 * turn already proposed (`turn.ts`).
 *
 * A finished turn whose last reply held nothing, no text and no tool call,
 * gets a note, so the person is told that an answer may be missing
 * (`shared/reply-ending.ts`, stigmer/stigmer#4047). Measured on SDK 0.3.311:
 * the engine itself has by then asked the model once more, and a reply cut at
 * its output limit is a failure of the engine's own, never a finished turn.
 *
 * Failures, by who can fix them: the engine's own failed result is the
 * `engine` surface, its words the result's, and its kind the SDK's typed
 * error read through `shared/stop-kind.ts` (the platform's own token refused
 * on a proxied call is `internal`); a conversation the store lost
 * part of is `internal`, naming the lost history, because the next turn
 * would resume from a transcript with a hole; an engine that ended with no
 * result is `internal`, and so is one that could not resume an answered
 * call because its tool was gone (`tool_deferred_unavailable`). A refused turn (a feature this harness does not run
 * yet) never reaches here: `turn.ts` refuses it before the engine starts.
 *
 * What this never does: write a phase, a terminal copy or `completedAt`
 * (the runtime's), settle a SKIP or REJECT row (the runtime's), capture file
 * changes (the runtime's), or create a row (the builder's).
 */

import type { JsonObject } from "@bufbuild/protobuf";
import type { SDKAssistantMessageError, SDKResultMessage } from "@anthropic-ai/claude-agent-sdk";

import type { TurnOutcome, TurnSink } from "../../harness/types.js";
import { EMPTY_REPLY_NOTE } from "../../shared/reply-ending.js";
import { modelStopOfClaude, withModel } from "../../shared/stop-kind.js";
import { cancelInProgressSubAgentProtos } from "../../shared/subagent-rows.js";
import { reconcileUnattendedSkips } from "../../shared/unattended-skips.js";

/** How an invocation's engine run ended, as the turn loop observed it. */
export interface InvocationEnd {
  /** The runtime stopped the turn, or it yielded at its boundary. */
  readonly stopped: boolean;
  /** The engine's last result; undefined when none arrived. */
  readonly result: SDKResultMessage | undefined;
  /**
   * Whether the main thread's last reply held neither text nor a tool call,
   * by the events its rows are made of. The result's own text cannot tell: it
   * is that reply's last block alone, empty when more thinking follows the
   * answer.
   */
  readonly endedEmpty: boolean;
  /** The typed error of the main thread's last failed model call, when one carried it. */
  readonly assistantError?: SDKAssistantMessageError;
  /** The store's report of a batch it could not keep; undefined when none was lost. */
  readonly mirrorError: string | undefined;
  /** The gate's unattended skips. */
  readonly unattendedSkips: ReadonlyMap<string, string | null>;
  /** Whether the turn asked for structured output. */
  readonly structuredOutput: boolean;
  /** Whether the engine stopped at a deferred call and the turn proposed its row. */
  readonly awaitingApproval: boolean;
}

/** What a result says when the engine could not resume an answered call. */
export const DEFERRED_UNAVAILABLE_MESSAGE = "The call waiting for approval could not resume: its tool is no longer available in this conversation.";

/** The model call a turn made: which model, and whether through the platform's proxy. */
export interface ClaudeCall {
  readonly model: string;
  readonly proxyMode: boolean;
}

/** The outcome of an invocation (the header). */
export function settleClaudeTurn(sink: TurnSink, end: InvocationEnd, call?: ClaudeCall): TurnOutcome {
  const { rows } = sink;
  reconcileUnattendedSkips(rows, end.unattendedSkips);

  if (end.mirrorError !== undefined) {
    return {
      kind: "failed",
      surface: "internal",
      message: `Claude's conversation could not be saved (${end.mirrorError}), so the next turn would resume without part of it.`,
    };
  }
  if (end.stopped) {
    cancelInProgressSubAgentProtos(rows.subAgentRuns);
    return { kind: "interrupted" };
  }
  const result = end.result;
  if (result === undefined) return { kind: "failed", surface: "internal", message: "The Claude Agent SDK ended without a result." };
  if (result.subtype !== "success") {
    const detail = result.errors.length > 0 ? result.errors.join("; ") : result.subtype;
    return engineFailure(`The Claude Agent SDK failed: ${detail}`, end, call);
  }
  if (result.terminal_reason === "tool_deferred_unavailable") return { kind: "failed", surface: "internal", message: DEFERRED_UNAVAILABLE_MESSAGE };
  if (result.is_error) return engineFailure(result.result || "The Claude Agent SDK failed.", end, call);
  if (end.awaitingApproval) return { kind: "awaiting_approval" };
  if (end.structuredOutput) foldStructuredOutput(sink, result);
  else if (end.endedEmpty) noteEmptyReply(sink, result);
  return { kind: "completed" };
}

/** Tell the person that the model ended with nothing (the header), and leave why it stopped in the log. */
function noteEmptyReply(sink: TurnSink, result: SDKResultMessage): void {
  console.warn(`[claude-settle] the turn ended on an empty reply: stop_reason=${result.stop_reason ?? "none"}`);
  sink.transcript.apply({ kind: "system_note", text: EMPTY_REPLY_NOTE });
}

/**
 * The engine's own failure, its kind named from the SDK's typed error and
 * the result's HTTP status (`shared/stop-kind.ts`): a provider's failure on
 * the `engine` surface, the platform's own token refused on `internal`. With
 * neither (an engine that failed for its own reason), the engine surface
 * with no kind, as before.
 */
function engineFailure(message: string, end: InvocationEnd, call: ClaudeCall | undefined): TurnOutcome {
  const result = end.result;
  const stop = modelStopOfClaude({
    ...(end.assistantError !== undefined ? { sdkError: end.assistantError } : {}),
    apiErrorStatus: result !== undefined && result.subtype === "success" ? (result.api_error_status ?? null) : null,
    text: message,
    proxyMode: call?.proxyMode ?? false,
  });
  if (stop === undefined) return { kind: "failed", surface: "engine", message };
  const stopDetail = stop.kind === "internal" ? { kind: stop.kind } : withModel(stop.kind, call?.model);
  return { kind: "failed", surface: stop.surface, message, stopDetail };
}

/** The engine's structured output onto the rows, when it is an object. */
function foldStructuredOutput(sink: TurnSink, result: SDKResultMessage): void {
  const output = (result as { structured_output?: unknown }).structured_output;
  if (output !== null && typeof output === "object" && !Array.isArray(output)) {
    sink.rows.structuredOutput = output as JsonObject;
  } else if (output !== undefined) {
    console.warn(`[claude-settle] the engine's structured output is not an object: type=${typeof output}`);
  }
}
