/**
 * A reply as OpenAI's Chat Completions API streams it, written frame by
 * frame: what a test of the OpenAI client's reading of a stream answers
 * with. `writeOpenAiSse` (`@stigmer/test-support/llm-wire`) writes a reply
 * of text alone; this one also carries tool calls.
 */

import type { ServerResponse } from "node:http";
import { openAiText, writeSseFrame } from "@stigmer/test-support/llm-wire";

/** A tool call of a streamed reply. */
export interface StreamedCall {
  readonly id: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
}

/**
 * Streams `parts` in the order given, a string as text and anything else as
 * a tool call: the role, then each text in two pieces and each call under
 * OpenAI's number for it (the calls counted from zero; its id and name
 * first, its arguments in two pieces after), the finish reason, the usage.
 */
export function writeOpenAiStream(res: ServerResponse, parts: readonly (string | StreamedCall)[]): void {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const body = openAiText("");
  // An id of its own: a conversation keeps one message per id, and `writeOpenAiSse` answers under the body's.
  const id = `${body.id}-stream`;
  const frame = (choices: object[], more: object = {}) =>
    writeSseFrame(res, { id, object: "chat.completion.chunk", created: body.created, model: body.model, choices, ...more });
  const delta = (fields: object) => frame([{ index: 0, delta: fields, finish_reason: null }]);
  const halves = (whole: string) => [whole.slice(0, Math.ceil(whole.length / 2)), whole.slice(Math.ceil(whole.length / 2))];

  delta({ role: "assistant", content: "" });
  let calls = 0;
  for (const part of parts) {
    if (typeof part === "string") {
      for (const piece of halves(part)) delta({ content: piece });
      continue;
    }
    const index = calls++;
    delta({ tool_calls: [{ index, id: part.id, type: "function", function: { name: part.name, arguments: "" } }] });
    for (const piece of halves(JSON.stringify(part.args))) delta({ tool_calls: [{ index, function: { arguments: piece } }] });
  }
  frame([{ index: 0, delta: {}, finish_reason: calls > 0 ? "tool_calls" : "stop" }]);
  frame([], { usage: body.usage });
  writeSseFrame(res, "[DONE]");
  res.end();
}
