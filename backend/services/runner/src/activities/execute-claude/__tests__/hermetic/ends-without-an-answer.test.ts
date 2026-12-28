/**
 * Hermetic: a Claude turn whose model stops with nothing to show for it,
 * through the whole `ExecuteClaude` activity on the real engine
 * (stigmer/stigmer#4047).
 *
 * The engine asks its model once more by itself after a reply of thinking
 * alone, and then reports a success with no text. So the harness asks
 * nothing of its own, and its settle tells the person:
 *  - thinking alone, twice: the run completes with the note, and no reply;
 *  - thinking alone, then an answer: the answer, and no note;
 *  - an answer with more thinking after it, which the engine reports as a
 *    success with no text too: the answer, and no note.
 *
 * A runner lost after such an ending, before it was written, leaves a
 * transcript whose last reply is thinking alone. The next runner does not
 * take that for a finished run: it asks the model to continue.
 *
 * The number of model calls is the engine's own doing, measured on SDK
 * 0.3.311: an engine bump that changes it has changed what the note in
 * `settle.ts` stands on, so read that header first.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { RunPhase } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";

vi.mock("../../../../client/stigmer-client.js", async () =>
  (await import("../../../../__test-utils__/hermetic-activity.js")).hermeticStigmerClientModule(),
);

import { ScriptedClock, createHermeticEnvironment } from "../../../../__test-utils__/hermetic-activity.js";
import { MessageType } from "../../../../gen/turn/ai/stigmer/runner/turn/v1/enum_pb.js";
import { EMPTY_REPLY_NOTE } from "../../../../shared/reply-ending.js";
import { anthropicText, type AnthropicMessageBody } from "../../__test-utils__/claude-wire.js";
import { claudeExecutionRecord, claudeScenarioFile } from "../../__test-utils__/hermetic-claude.js";

const THOUGHT = "Calculating account budget variances.";
const ANSWER = "Travel is over budget by 12%.";

const THINKING = { type: "thinking" as const, thinking: THOUGHT };
const SAID = { type: "text" as const, text: ANSWER };

const env = createHermeticEnvironment();
const clock = new ScriptedClock();
const file = claudeScenarioFile(env, clock);

/** A finished reply of these blocks. */
const reply = (...content: AnthropicMessageBody["content"]): AnthropicMessageBody => ({ ...anthropicText(""), content });

describe("ExecuteClaude hermetic — a turn whose model ends without an answer", () => {
  beforeAll(() => file.start());
  afterAll(() => file.stop());

  it.each([
    { ending: "thinking alone, twice", replies: [reply(THINKING), reply(THINKING)], answers: [], told: [EMPTY_REPLY_NOTE] },
    { ending: "thinking alone, then an answer", replies: [reply(THINKING), reply(SAID)], answers: [ANSWER], told: [] },
    { ending: "an answer, then more thinking", replies: [reply(SAID, THINKING)], answers: [ANSWER], told: [] },
  ])("$ending", async ({ replies, answers, told }) => {
    let calls = 0;
    const record = claudeExecutionRecord({ message: "Report the variances." });

    await file.run(record, () => replies[Math.min(calls++, replies.length - 1)]!);

    const rows = record.rowsOf(record.lastFullStatus!).messages;
    const contents = (type: MessageType) => rows.filter((row) => row.type === type).map((row) => row.content);
    expect(record.persistedPhases.at(-1)).toBe(RunPhase.RUN_COMPLETED);
    expect(contents(MessageType.MESSAGE_AI)).toEqual(answers);
    expect(contents(MessageType.MESSAGE_SYSTEM)).toEqual(told);
    expect(calls, "the engine's own asks, and none of the harness's").toBe(replies.length);
  });

  it("thinking alone, twice, on a runner lost before the turn's ending was written: the next one asks the model again", async () => {
    const record = claudeExecutionRecord({ message: "Report the variances." });
    await file.run(record, () => reply(THINKING));
    // The ending never landed: the server still holds the run working.
    Object.assign(record.status!, { phase: RunPhase.RUN_IN_PROGRESS, completedAt: "" });

    let calls = 0;
    await file.resume(record, () => {
      calls += 1;
      return reply(SAID);
    });

    expect(calls).toBe(1);
    expect(record.persistedPhases.at(-1)).toBe(RunPhase.RUN_COMPLETED);
    expect(record.rowsOf(record.lastFullStatus!).messages.filter((row) => row.type === MessageType.MESSAGE_AI).map((row) => row.content)).toEqual([ANSWER]);
  });
});
