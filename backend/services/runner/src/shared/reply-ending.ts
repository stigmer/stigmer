/**
 * How a model's reply ended, read in one place for both engines: why the
 * model stopped, whether the reply holds anything, and what the person is
 * told when a turn ends on one that is no answer (stigmer/stigmer#4047).
 *
 * An engine ends its turn on any reply that calls no tool, whatever the
 * reply holds. A reply of thinking alone, or a file write cut at the output
 * limit, left a run that said "Completed" with no answer, no file and no
 * word why.
 *
 * What a reply holds decides whether it is empty, never its finish reason: a
 * reply may carry none, and Gemini's client reports an ordinary stop for a
 * stream that just closed and for a function call it could not read. The
 * reason decides one thing only, that the reply was cut.
 *
 * Read by shape: a middleware or a settle holds its own engine's types, and
 * nothing here loads an engine.
 */

/** What is read of a model's reply: LangChain's `AIMessage`, structurally. */
export interface ModelReply extends FinishMetadata {
  readonly text: string;
  readonly tool_calls?: readonly unknown[];
}

/** Where LangChain's clients put why the model stopped. */
export interface FinishMetadata {
  readonly response_metadata?: Readonly<Record<string, unknown>>;
  readonly additional_kwargs?: Readonly<Record<string, unknown>>;
}

/**
 * The fields a finish reason is read from, in order: the provider's own word
 * where its client keeps it (Anthropic's, OpenAI's, then Gemini's on a reply
 * streamed in chunks), else the one LangChain's own vocabulary gives it, which
 * is all that Anthropic's and Gemini's clients leave on a reply streamed as
 * events, the way the agent loop streams.
 */
const FINISH_REASON_FIELDS = ["stop_reason", "finish_reason", "finishReason", "normalized_finish_reason"] as const;

/** The finish reasons of a reply cut at its output limit, in lower case: LangChain's and OpenAI's word, and Anthropic's, which Gemini writes in capitals. */
const CUT_REASONS: ReadonlySet<string> = new Set(["length", "max_tokens"]);

/**
 * The note of a turn that ended on a reply with nothing in it. An earlier
 * reply of the turn may have shown the person part of the answer, or all of
 * it, beside a tool call, so the note says no more than it knows.
 */
export const EMPTY_REPLY_NOTE = "The model ended with an empty reply, so its answer may be missing or unfinished. Send another message to ask it to continue.";

/** The note of a turn that ended on a reply cut at its output limit, whatever it had written by then. */
export const CUT_REPLY_NOTE =
  "The model reached its output token limit before it finished, so its last reply is incomplete. Send another message to ask it to continue.";

/** Why the model stopped, or undefined when the reply does not say. */
export function finishReasonOf(reply: FinishMetadata): string | undefined {
  for (const metadata of [reply.response_metadata, reply.additional_kwargs]) {
    for (const field of FINISH_REASON_FIELDS) {
      const reason = metadata?.[field];
      if (typeof reason === "string" && reason !== "") return reason;
    }
  }
  return undefined;
}

/** Whether the reply holds nothing to act on or to read: no tool call the engine can run, and no text beside its thinking. */
export function isEmptyReply(reply: ModelReply): boolean {
  return (reply.tool_calls?.length ?? 0) === 0 && reply.text.trim() === "";
}

/** Whether the provider cut the reply at its output limit. */
export function isCutReply(reply: FinishMetadata): boolean {
  const reason = finishReasonOf(reply)?.toLowerCase();
  return reason !== undefined && CUT_REASONS.has(reason);
}

/** What the person is told when a turn ends on this reply, or undefined when it is an answer. */
export function unansweredNoteOf(reply: ModelReply): string | undefined {
  if (isCutReply(reply)) return CUT_REPLY_NOTE;
  return isEmptyReply(reply) ? EMPTY_REPLY_NOTE : undefined;
}
