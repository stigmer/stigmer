/**
 * How a model's reply ended (`reply-ending.ts`, stigmer/stigmer#4047):
 *
 *  - the finish reason is found wherever a client left it, the provider's own
 *    word before LangChain's, and a reply without one says so;
 *  - a reply is empty by what it holds, whatever its reason: thinking, a
 *    blank text or a tool call nobody can read is nothing to act on;
 *  - a reply is cut by its reason alone, whatever it holds;
 *  - the person is told of the cut first, since a cut reply is often an
 *    empty one too, and is told nothing of an answer or a tool call.
 *
 * The replies are LangChain's own messages, so what the engine reads as text
 * and as tool calls is what these cases read.
 */

import { describe, expect, it } from "vitest";
import { AIMessage, type AIMessageFields } from "@langchain/core/messages";

import { CUT_REPLY_NOTE, EMPTY_REPLY_NOTE, finishReasonOf, isCutReply, isEmptyReply, unansweredNoteOf } from "../reply-ending.js";

const THINKING = { type: "thinking", thinking: "The numbers do not add up." };
const TOOL_CALL = { id: "call_1", name: "ls", args: { path: "/" }, type: "tool_call" as const };
const HALF_A_CALL = { id: "call_1", name: "write_file", args: '{"file_path":"/report.md","content":"# Var', type: "invalid_tool_call" as const };

const reply = (fields: AIMessageFields) => new AIMessage(fields);
const stoppedBy = (reason: unknown, fields: AIMessageFields = { content: "" }) => reply({ ...fields, response_metadata: { finish_reason: reason } });

describe("finishReasonOf", () => {
  it.each<[string, AIMessageFields]>([
    ["Anthropic's own", { content: "", response_metadata: { stop_reason: "end_turn" } }],
    ["OpenAI's own", { content: "", response_metadata: { finish_reason: "end_turn" } }],
    ["LangChain's, the only one on a streamed Anthropic or Gemini reply", { content: "", response_metadata: { normalized_finish_reason: "end_turn" } }],
    ["Gemini's own, on a reply streamed in chunks", { content: "", additional_kwargs: { finishReason: "end_turn" } }],
    ["one among the additional kwargs", { content: "", additional_kwargs: { stop_reason: "end_turn" } }],
  ])("reads %s", (_where, fields) => {
    expect(finishReasonOf(reply(fields))).toBe("end_turn");
  });

  it("takes the provider's own word before LangChain's", () => {
    expect(finishReasonOf(reply({ content: "", response_metadata: { normalized_finish_reason: "tool_call", stop_reason: "tool_use" } }))).toBe("tool_use");
  });

  it("passes over a blank or unreadable field for one that says something", () => {
    expect(finishReasonOf(reply({ content: "", response_metadata: { stop_reason: null, finish_reason: "" }, additional_kwargs: { finish_reason: "stop" } }))).toBe("stop");
  });

  it("has nothing to say of a reply that gives no reason", () => {
    expect(finishReasonOf(reply({ content: "" }))).toBeUndefined();
    expect(finishReasonOf({})).toBeUndefined();
  });
});

describe("isEmptyReply", () => {
  it.each<[string, AIMessageFields]>([
    ["nothing at all", { content: [] }],
    ["thinking alone", { content: [THINKING] }],
    ["blank text beside its thinking", { content: [THINKING, { type: "text", text: "\n" }] }],
    ["a tool call whose arguments cannot be read", { content: "", invalid_tool_calls: [HALF_A_CALL] }],
  ])("is empty with %s", (_what, fields) => {
    expect(isEmptyReply(reply(fields))).toBe(true);
  });

  it.each<[string, AIMessageFields]>([
    ["text", { content: "Done." }],
    ["text before more thinking", { content: [{ type: "text", text: "Done." }, THINKING] }],
    ["a tool call and no text", { content: [THINKING], tool_calls: [TOOL_CALL] }],
  ])("is not empty with %s", (_what, fields) => {
    expect(isEmptyReply(reply(fields))).toBe(false);
  });

  it("is told by what the reply holds, not by its reason", () => {
    expect(isEmptyReply(stoppedBy("stop"))).toBe(true);
    expect(isEmptyReply(stoppedBy("content_filter"))).toBe(true);
    expect(isEmptyReply(stoppedBy("length", { content: "Half of it" }))).toBe(false);
  });
});

describe("isCutReply", () => {
  it.each(["length", "max_tokens", "MAX_TOKENS"])("is cut when the model stopped by %s, whatever it wrote", (reason) => {
    expect(isCutReply(stoppedBy(reason))).toBe(true);
    expect(isCutReply(stoppedBy(reason, { content: "Half of it" }))).toBe(true);
  });

  it.each(["stop", "end_turn", "tool_use", "content_filter", undefined])("is whole when it stopped by %s", (reason) => {
    expect(isCutReply(stoppedBy(reason))).toBe(false);
  });
});

describe("unansweredNoteOf", () => {
  it("tells of an empty reply, and of a cut one first", () => {
    expect(unansweredNoteOf(stoppedBy("stop", { content: [THINKING] }))).toBe(EMPTY_REPLY_NOTE);
    expect(unansweredNoteOf(stoppedBy("length", { content: [THINKING] }))).toBe(CUT_REPLY_NOTE);
    expect(unansweredNoteOf(stoppedBy("length", { content: "Writing it.", invalid_tool_calls: [HALF_A_CALL] }))).toBe(CUT_REPLY_NOTE);
  });

  it("says nothing of an answer or of a tool call", () => {
    expect(unansweredNoteOf(stoppedBy("stop", { content: "Done." }))).toBeUndefined();
    expect(unansweredNoteOf(stoppedBy("tool_calls", { content: "", tool_calls: [TOOL_CALL] }))).toBeUndefined();
  });
});
