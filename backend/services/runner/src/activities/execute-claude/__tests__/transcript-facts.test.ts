/**
 * Pins what a Claude session's saved transcript is read to say
 * (`transcript-facts.ts`): whether it exists, which message ids it took
 * (as a user entry's own id, or as an absorbed mid-turn message's
 * `source_uuid`), whether the engine had finished the run, and the call the
 * main thread left pending (where a deferral leaves the transcript).
 *
 * Why it matters: these facts decide whether an invocation hands the engine
 * the task again. Each unknown or missing field must read "not taken" and
 * "not finished", the safe direction, so a changed transcript format makes
 * the engine ask again rather than silently skip work. A run whose last
 * reply is thinking alone reads "not finished" too, so it is asked again
 * rather than settled with no answer (stigmer/stigmer#4047).
 */

import { describe, it, expect } from "vitest";
import type { SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";

import { transcriptFactsOf } from "../transcript-facts.js";

function user(uuid: string, extra: Partial<SessionStoreEntry> = {}): SessionStoreEntry {
  return { type: "user", uuid, message: { role: "user", content: "task" }, ...extra };
}

function assistant(uuid: string, content: readonly unknown[], extra: Partial<SessionStoreEntry> = {}): SessionStoreEntry {
  return { type: "assistant", uuid, message: { role: "assistant", content }, ...extra };
}

function absorbed(sourceUuid: unknown): SessionStoreEntry {
  return { type: "attachment", uuid: "att-1", attachment: { type: "queued_command", source_uuid: sourceUuid } };
}

describe("transcriptFactsOf", () => {
  it("reads a never-written transcript as absent, nothing taken, not finished", () => {
    const facts = transcriptFactsOf(null);
    expect(facts.exists).toBe(false);
    expect([...facts.taken]).toEqual([]);
    expect(facts.finished).toBe(false);
  });

  it("reads a run whose last entry is the engine's record of a failed model call as not finished", () => {
    const refused = assistant("a-err", [{ type: "text", text: "Invalid API key · Fix external API key" }], { isApiErrorMessage: true } as Partial<SessionStoreEntry>);
    expect(transcriptFactsOf([user("u-1"), refused]).finished).toBe(false);
    const synthetic = { type: "assistant", uuid: "a-syn", message: { role: "assistant", model: "<synthetic>", content: [{ type: "text", text: "API Error: 529" }] } } as SessionStoreEntry;
    expect(transcriptFactsOf([user("u-1"), synthetic]).finished).toBe(false);
    expect(transcriptFactsOf([user("u-1"), assistant("a-1", [{ type: "text", text: "done" }])]).finished).toBe(true);
  });

  it("reads an empty transcript as existing but unfinished", () => {
    expect(transcriptFactsOf([])).toEqual({ exists: true, taken: new Set(), finished: false, pendingCall: undefined });
  });

  it("takes every user entry's own id", () => {
    const facts = transcriptFactsOf([user("u-1"), assistant("a-1", [{ type: "text", text: "ok" }]), user("u-2")]);
    expect([...facts.taken]).toEqual(["u-1", "u-2"]);
  });

  it("takes an absorbed mid-turn message by its source id", () => {
    const facts = transcriptFactsOf([user("u-1"), absorbed("sent-1")]);
    expect(facts.taken.has("sent-1")).toBe(true);
    expect(facts.taken.has("att-1")).toBe(false);
  });

  it("takes nothing from an attachment without a string source id, nor from a source id on another entry type", () => {
    const facts = transcriptFactsOf([
      absorbed(7),
      { type: "attachment", uuid: "att-2" },
      { type: "system", uuid: "s-1", attachment: { source_uuid: "not-an-attachment" } },
    ]);
    expect([...facts.taken]).toEqual([]);
  });

  it("takes no user entry without a string id", () => {
    const facts = transcriptFactsOf([{ type: "user", message: { role: "user", content: "x" } }]);
    expect([...facts.taken]).toEqual([]);
  });

  it("reads a run as finished when the main thread's last word is the model's with no tool call", () => {
    expect(transcriptFactsOf([user("u-1"), assistant("a-1", [{ type: "text", text: "done" }])]).finished).toBe(true);
  });

  it("reads a run whose last reply is thinking alone as not finished, its text read from every entry of that reply and of no other", () => {
    const block = (uuid: string, id: string, content: object) => assistant(uuid, [], { message: { id, role: "assistant", content: [content] } });
    const text = { type: "text", text: "done" };
    const thinking = { type: "thinking", thinking: "The numbers do not add up." };
    const finished = (...entries: SessionStoreEntry[]) => transcriptFactsOf([user("u-1"), ...entries]).finished;
    expect(finished(block("a-1", "msg_1", thinking))).toBe(false);
    expect(finished(block("a-1", "msg_1", thinking), block("a-2", "msg_1", { type: "text", text: "\n" }))).toBe(false);
    expect(finished(block("a-1", "msg_1", text), user("u-2"), block("a-2", "msg_2", thinking))).toBe(false);
    expect(finished(block("a-1", "msg_1", text), block("a-2", "msg_1", thinking))).toBe(true);
  });

  it("reads a run as unfinished when the model's last word calls a tool", () => {
    const entries = [user("u-1"), assistant("a-1", [{ type: "text", text: "running" }, { type: "tool_use", id: "toolu_1", name: "Bash", input: {} }])];
    expect(transcriptFactsOf(entries).finished).toBe(false);
  });

  it("reads a run as unfinished when the main thread's last word is a user entry (a tool result)", () => {
    const entries = [user("u-1"), assistant("a-1", [{ type: "tool_use", id: "toolu_1", name: "Bash", input: {} }]), user("u-2")];
    expect(transcriptFactsOf(entries).finished).toBe(false);
  });

  it("ignores a sub-agent's sidechain when judging the main thread's last word", () => {
    const entries = [
      user("u-1"),
      assistant("a-1", [{ type: "text", text: "done" }]),
      user("side-u", { isSidechain: true }),
      assistant("side-a", [{ type: "tool_use", id: "toolu_side", name: "Read", input: {} }], { isSidechain: true }),
    ];
    expect(transcriptFactsOf(entries).finished).toBe(true);
  });

  it("ignores entries that are neither user nor assistant when judging the last word", () => {
    const entries = [user("u-1"), assistant("a-1", [{ type: "text", text: "done" }]), { type: "summary", uuid: "s-1" }, absorbed("sent-9")];
    expect(transcriptFactsOf(entries).finished).toBe(true);
  });

  it("reads an assistant entry whose content is not a block list as calling no tool", () => {
    expect(transcriptFactsOf([user("u-1"), { type: "assistant", uuid: "a-1", message: { role: "assistant", content: "plain" } }]).finished).toBe(true);
    expect(transcriptFactsOf([user("u-1"), { type: "assistant", uuid: "a-2" }]).finished).toBe(true);
  });

  it("names the main thread's last call with no result: a deferral's, after a batch's read that ran", () => {
    const deferred = [
      user("u-1"),
      assistant("a-1", [{ type: "tool_use", id: "toolu_read", name: "Read", input: {} }]),
      assistant("a-2", [{ type: "tool_use", id: "toolu_write", name: "Write", input: {} }]),
      user("u-2", { message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_read", content: "x" }] } }),
      { type: "attachment", uuid: "att-d", attachment: { type: "hook_deferred_tool", toolUseID: "toolu_write" } },
    ];
    expect(transcriptFactsOf(deferred).pendingCall).toBe("toolu_write");
  });

  it("names no pending call when every call has its result, and ignores a sub-agent's", () => {
    const entries = [
      user("u-1"),
      assistant("a-1", [{ type: "tool_use", id: "toolu_1", name: "Bash", input: {} }]),
      user("u-2", { message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok" }] } }),
      assistant("side-a", [{ type: "tool_use", id: "toolu_side", name: "Read", input: {} }], { isSidechain: true }),
      assistant("a-2", [{ type: "text", text: "done" }]),
    ];
    expect(transcriptFactsOf(entries).pendingCall).toBeUndefined();
    expect(transcriptFactsOf(null).pendingCall).toBeUndefined();
  });
});
