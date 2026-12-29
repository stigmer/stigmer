// Pins SessionView's terminal composition over a session conversation: the
// loading and load-failure states, the subject line, the live turn's phase,
// to-dos and answer error, the mid-run live capture strip ("N files
// changing…") whose per-file list rides the same Ctrl+O toggle that expands
// tool calls, exclusive keyboard focus between the changed files and the draft,
// and the Ctrl+T switch between agent and plan mode that the follow-up
// line announces. Off a terminal (INK-04) the view reads no keys, settles
// each ask by `approveDefault` (a deny with the host's `denyReason` when it
// passes one) and says so, and lists the changed files;
// a load failure (INK-05) says what failed, the address and the next step;
// The opt-in terminal bell follows new long turns and approval waits.
// `onTurnEnd` hears each turn end once, marking those the load found ended,
// and may write a note in the thread. The conversation hook is
// replaced by a fixture so each state renders exactly as the hook would
// report it, and the usage widget's hook reports no usage; every
// component below the hooks is the real Ink tree.
import React from "react";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { render, cleanup } from "ink-testing-library";
import { renderToString } from "ink";
import { stripVTControlCharacters } from "node:util";
import { create } from "@bufbuild/protobuf";
import {
  FileChangeProgressSchema,
  FileChangeProgressEntrySchema,
} from "@stigmer/apis/ai/stigmer/agentic/run/v1/filereview_pb";
import { FileChangeKind } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { SessionSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { NO_ONE_COULD_ANSWER, type ToolUse, type Turn, type TurnPhase } from "@stigmer/client";
import type { UseSessionConversationReturn } from "@stigmer/react-core";
import { samples } from "@stigmer/react-sdk/test";
import { SessionView, type TurnEndContext } from "../app/SessionView.js";
import { reviewEvents, reviewSet, turnOf, waitingToolUse } from "./session-events.js";
import { renderOnTerminal } from "./fake-terminal.js";

let conversation: UseSessionConversationReturn;

vi.mock("@stigmer/react-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@stigmer/react-core")>();
  return {
    ...actual,
    useSessionConversation: () => conversation,
    // The view words a failure with the address the client was built with.
    useStigmer: () => ({ baseUrl: "http://localhost:7234" }) as ReturnType<typeof actual.useStigmer>,
    // The usage widget reads the session usage report through the
    // client; with no runs in these fixtures it has nothing to show.
    useSessionUsage: () => ({ hasUsage: false }) as unknown as ReturnType<typeof actual.useSessionUsage>,
  };
});

function makeConversation(overrides: Partial<UseSessionConversationReturn> = {}): UseSessionConversationReturn {
  const base: Partial<UseSessionConversationReturn> = {
    session: create(SessionSchema, { spec: { subject: "Refactor the billing module" } }),
    isLoading: false,
    loadError: null,
    turns: [],
    runs: [],
    activeTurn: null,
    activeRun: null,
    activePhase: null,
    isStreaming: false,
    isConnecting: false,
    isReconnecting: false,
    streamError: null,
    sendFollowUp: async () => {},
    canSendFollowUp: true,
    isSending: false,
    sendError: null,
    pendingUserMessage: null,
    asks: [],
    answerToolUse: async () => {},
    answeringToolUseIds: new Set<string>(),
    answerError: null,
    fileReviewSets: [],
    fileChangeCaptures: new Map(),
    fileChangeProgress: undefined,
    reviewFileChanges: async () => {},
    submittingFileDecisionKeys: new Set<string>(),
    fileDecisionErrors: new Map<string, Error>(),
    fileReviewError: null,
  };
  return { ...base, ...overrides } as UseSessionConversationReturn;
}

const PROGRESS = create(FileChangeProgressSchema, {
  changeSetId: "cs-1",
  filesChanged: 2,
  linesAdded: 12,
  linesRemoved: 3,
  entries: [
    create(FileChangeProgressEntrySchema, { pathAfter: "src/billing/ledger.ts", kind: FileChangeKind.MODIFY, linesAdded: 10 }),
    create(FileChangeProgressEntrySchema, { pathAfter: "src/billing/rates.ts", kind: FileChangeKind.ADD, linesAdded: 2 }),
  ],
  capturedAt: "2026-07-05T00:00:00Z",
});

/** Lets Ink flush a re-render after stdin input. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

afterEach(() => {
  cleanup();
});

describe("SessionView — load states", () => {
  it("shows a spinner line while the session loads", () => {
    conversation = makeConversation({ isLoading: true });
    const { lastFrame } = render(<SessionView sessionId="ses_1" org="acme" />);
    expect(lastFrame()).toContain("Loading session...");
  });

  it("drops the loading indicator when leaving before the session loads", async () => {
    conversation = makeConversation({ isLoading: true });
    const { lastFrame, rerender } = render(<SessionView sessionId="ses_1" org="acme" />);
    expect(lastFrame()).toContain("Loading session...");

    rerender(<SessionView sessionId="ses_1" org="acme" finalizing />);
    await settle();
    expect(lastFrame() ?? "").toBe("");
  });

  it("INK-05 says what failed, the address tried and what to do, keeping the raw message as details", () => {
    conversation = makeConversation({ loadError: new Error("connect ECONNREFUSED 127.0.0.1:7234") });
    const frame = render(<SessionView sessionId="ses_1" org="acme" />).lastFrame() ?? "";
    expect(frame).toContain("Could not load the session from http://localhost:7234.");
    expect(frame).toContain("Unable to connect to the server.");
    expect(frame).toContain("Is the server running? Start one with `stigmer up`, or pass --base-url.");
    expect(frame).toContain("Details: connect ECONNREFUSED 127.0.0.1:7234");
  });

  it("writes a load failure to the final transcript before clearing the live frame", async () => {
    conversation = makeConversation({ loadError: new Error("connect ECONNREFUSED 127.0.0.1:7234") });
    const { instance, stdout } = renderOnTerminal(<SessionView sessionId="ses_1" org="acme" />, 100, 40);
    try {
      await instance.waitUntilRenderFlush();
      const before = stdout.output().length;
      instance.rerender(<SessionView sessionId="ses_1" org="acme" finalizing />);
      await instance.waitUntilRenderFlush();
      instance.clear();

      const final = stripVTControlCharacters(stdout.output().slice(before));
      expect(final).toContain("Could not load the session from http://localhost:7234.");
      expect(final).toContain("Details: connect ECONNREFUSED 127.0.0.1:7234");
    } finally {
      instance.unmount();
      await instance.waitUntilExit();
    }
  });

  it("INK-05 says a dropped stream as a warning, while the conversation stays", () => {
    conversation = makeConversation({ streamError: new Error("fetch failed") });
    const frame = render(<SessionView sessionId="ses_1" org="acme" />).lastFrame() ?? "";
    expect(frame).toContain("Lost the session's stream from http://localhost:7234.");
    expect(frame).toContain("Refactor the billing module");
  });
});

describe("SessionView — a loaded conversation", () => {
  it("shows the subject and the agent-mode follow-up line", () => {
    conversation = makeConversation();
    const { lastFrame } = render(<SessionView sessionId="ses_1" org="acme" />);
    expect(lastFrame()).toContain("Refactor the billing module");
    expect(lastFrame()).toContain("Agent mode — full tool access");
  });

  it("shows the mid-run capture strip, and Ctrl+O reveals its per-file list", async () => {
    conversation = makeConversation({ fileChangeProgress: PROGRESS });
    const { lastFrame, stdin } = render(<SessionView sessionId="ses_1" org="acme" />);
    expect(lastFrame()).toContain("2 files changing…");
    expect(lastFrame()).not.toContain("src/billing/ledger.ts");

    stdin.write("\u000f"); // Ctrl+O
    await settle();
    expect(lastFrame()).toContain("src/billing/ledger.ts");
    expect(lastFrame()).toContain("src/billing/rates.ts");
  });

  it("hides the capture strip when no file has changed yet", () => {
    conversation = makeConversation({
      fileChangeProgress: create(FileChangeProgressSchema, { changeSetId: "cs-1", filesChanged: 0 }),
    });
    const { lastFrame } = render(<SessionView sessionId="ses_1" org="acme" />);
    expect(lastFrame()).not.toContain("changing…");
  });

  it("shows the live turn's phase, its to-dos and an answer error", () => {
    const activeTurn = samples.turn({ phase: "running" });
    conversation = makeConversation({
      activePhase: "running",
      activeTurn: {
        ...activeTurn,
        todos: [{ id: "t1", content: "Read the ledger", status: "in_progress", createdAt: "", updatedAt: "" }],
      },
      answerError: new Error("gate already answered"),
    });
    const frame = render(<SessionView sessionId="ses_1" org="acme" />).lastFrame() ?? "";
    // The working line, just above the composer.
    expect(frame).toMatch(/⠋ Working · [\ddhms ]+\n Agent mode/);
    expect(frame).toContain("Read the ledger");
    expect(frame).toContain("Approval error: gate already answered");
  });

  it("lists the changed files of every set at once, and hides the phase", () => {
    const set = reviewSet([{ id: "a", path: "src/billing/ledger.ts" }]);
    conversation = makeConversation({
      activePhase: "completed",
      fileReviewSets: [set, { ...reviewSet([{ id: "b", path: "src/billing/tax.ts" }]), changeSetId: "cs-2" }],
    });
    const frame = render(<SessionView sessionId="ses_1" org="acme" />).lastFrame() ?? "";
    expect(frame).toContain("2 files changed");
    expect(frame).toContain("src/billing/ledger.ts");
    expect(frame).toContain("src/billing/tax.ts");
    expect(frame).not.toMatch(/awaiting review/);
    expect(frame).not.toContain("Completed");
  });

  it("says why an undo was refused once: on the list, or by itself when the files are no longer listed", () => {
    const set = reviewSet([{ id: "a", path: "one.ts" }]);
    const refused = new Error("the next message kept it");
    conversation = makeConversation({
      fileReviewSets: [set],
      fileDecisionErrors: new Map([["cs-1:a", refused]]),
      fileReviewError: refused,
    });
    const listed = render(<SessionView sessionId="ses_1" org="acme" />).lastFrame() ?? "";
    expect(listed.split("Couldn't undo: the next message kept it")).toHaveLength(2);
    conversation = makeConversation({ fileReviewError: refused });
    const gone = render(<SessionView sessionId="ses_1" org="acme" />).lastFrame() ?? "";
    expect(gone.split("Couldn't undo: the next message kept it")).toHaveLength(2);
  });

  it("writes the last live items, pending review and errors without replaying history when leaving", async () => {
    const set = reviewSet([{ id: "a", path: "src/billing/ledger.ts" }]);
    const reviewFileChanges = vi.fn(async () => {});
    conversation = makeConversation({
      pendingUserMessage: "Follow-up in flight",
      sendError: new Error("send rejected"),
      fileReviewSets: [set],
      fileDecisionErrors: new Map([[set.changeSetId, new Error("digest changed")]]),
      reviewFileChanges,
    });
    const { instance, stdout, stdin } = renderOnTerminal(<SessionView sessionId="ses_1" org="acme" canAnswer />, 100, 40);
    try {
      await instance.waitUntilRenderFlush();
      const before = stdout.output().length;
      instance.rerender(<SessionView sessionId="ses_1" org="acme" canAnswer finalizing />);
      await instance.waitUntilRenderFlush();
      stdin.write("u");
      instance.clear();
      const final = stripVTControlCharacters(stdout.output().slice(before));
      expect(final).toContain("Follow-up in flight");
      expect(final).toContain("1 file changed");
      expect(final).toContain("src/billing/ledger.ts");
      expect(final).toContain("Couldn't undo: digest changed");
      expect(final).toContain("Send error: send rejected");
      expect(final).not.toContain("Refactor the billing module");
      expect(final).not.toContain("Ctrl+C leave");
      expect(reviewFileChanges).not.toHaveBeenCalled();
    } finally {
      instance.unmount();
      await instance.waitUntilExit();
    }
  });

  it.each([
    ["still to undo", false],
    ["being undone", true],
  ])("names every changed file when leaving, past the five it shows while it redraws: files %s", async (_, undoing) => {
    const files = Array.from({ length: 8 }, (_, index) => ({ id: `f${index}`, path: `src/file-${index}.ts` }));
    const decisions = undoing ? files.map(({ id }) => ({ id: `d-${id}`, action: "undo" as const, fileChangeId: id })) : [];
    const turn = turnOf([...samples.turnEvents({ reply: "Edited." }), ...reviewEvents(files, decisions)]);
    conversation = makeConversation({ turns: [turn], fileReviewSets: undoing ? [] : turn.fileReview });
    const { instance, stdout } = renderOnTerminal(<SessionView sessionId="ses_1" org="acme" canAnswer />, 100, 40);
    try {
      await instance.waitUntilRenderFlush();
      const before = stdout.output().length;
      expect(stdout.output()).toContain("… and 3 more");
      instance.rerender(<SessionView sessionId="ses_1" org="acme" canAnswer finalizing />);
      await instance.waitUntilRenderFlush();
      instance.clear();
      const final = stripVTControlCharacters(stdout.output().slice(before));
      for (const { path } of files) expect(final.split(path)).toHaveLength(2);
      expect(final).not.toContain("more");
    } finally {
      instance.unmount();
      await instance.waitUntilExit();
    }
  });

  it("types and sends a whole sentence without deciding any of the offered files", async () => {
    const reviewFileChanges = vi.fn(async () => {});
    const sendFollowUp = vi.fn(async () => {});
    conversation = makeConversation({
      fileReviewSets: [reviewSet([{ id: "a", path: "one.ts" }, { id: "b", path: "two.ts" }])],
      reviewFileChanges,
      sendFollowUp,
    });
    const { stdin, lastFrame } = render(<SessionView sessionId="ses_1" org="acme" />);
    await settle();
    const sentence = "Undo it, use U and fix dark mode.";
    for (const letter of sentence) {
      stdin.write(letter);
      await settle();
    }
    expect(lastFrame()).toContain("❯ " + sentence);
    expect(lastFrame()).toContain("[Ctrl+F] Changed files");
    expect(lastFrame()).not.toContain("[u] undo");
    stdin.write("\r");
    await settle();
    expect(sendFollowUp).toHaveBeenCalledWith(sentence, { interactionMode: "agent" });
    expect(reviewFileChanges).not.toHaveBeenCalled();
  });

  it("gives file review the keys only after Ctrl+F and returns the draft intact", async () => {
    const reviewFileChanges = vi.fn(async () => {});
    const stop = vi.fn(async () => {});
    conversation = makeConversation({
      fileReviewSets: [reviewSet([{ id: "a", path: "one.ts" }, { id: "b", path: "two.ts" }])],
      reviewFileChanges,
      isStoppable: true,
      stop,
    });
    const { stdin, lastFrame } = render(<SessionView sessionId="ses_1" org="acme" />);
    await settle();
    const press = async (key: string) => {
      stdin.write(key);
      await settle();
    };
    await press("men");
    for (const leave of ["\u001b", "\u0003"]) {
      await press("\u0006"); // Ctrl+F
      expect(lastFrame()).toContain("↑/↓ pick · [u] undo · [U] undo all · [esc] back to message");
      expect(lastFrame()).not.toContain("[Ctrl+F]");
      await press("\u001b[B"); // second file
      await press(leave);
      // Ink buffers a lone Esc to distinguish it from the start of a key sequence.
      await vi.waitFor(() => expect(lastFrame()).toContain("[Ctrl+F] Changed files"));
    }
    await press("u");
    expect(lastFrame()).toContain("❯ menu");
    expect(stop).not.toHaveBeenCalled();
    expect(reviewFileChanges).not.toHaveBeenCalled();
  });

  it("undoes files one by one with one Ctrl+F, then returns to the draft after the last", async () => {
    const files = [
      { id: "a", path: "one.ts" },
      { id: "b", path: "two.ts" },
    ];
    const reviewFileChanges = vi.fn(async () => {});
    conversation = makeConversation({ fileReviewSets: [reviewSet(files)], reviewFileChanges });
    const { stdin, lastFrame, rerender } = render(<SessionView sessionId="ses_1" org="acme" />);
    const press = async (key: string) => {
      stdin.write(key);
      await settle();
    };
    await settle();
    await press("men");
    await press("\u0006");
    await press("u");

    // The conversation reports the first undo, then drops the decided set.
    const undone = { id: "d1", action: "undo", fileChangeId: "a", reconciled: true } as const;
    conversation = makeConversation({ fileReviewSets: [reviewSet(files, [undone])], reviewFileChanges });
    rerender(<SessionView sessionId="ses_1" org="acme" />);
    await settle();
    expect(lastFrame()).toContain("one.ts Undone");
    await press("\u001b[B");
    await press("u");
    expect(reviewFileChanges.mock.calls).toEqual([
      ["cs-1", "undo", { scope: "file", fileChangeId: "a", expectedDigest: "fd-a" }],
      ["cs-1", "undo", { scope: "file", fileChangeId: "b", expectedDigest: "fd-b" }],
    ]);

    conversation = makeConversation({ reviewFileChanges });
    rerender(<SessionView sessionId="ses_1" org="acme" />);
    await settle();
    await press("u");
    expect(lastFrame()).toContain("❯ menu");
    expect(reviewFileChanges).toHaveBeenCalledTimes(2);
  });

  it("keeps the keys on the files when undoing them all is refused, so it can be tried again", async () => {
    const reviewFileChanges = vi.fn(async () => {
      throw new Error("offline");
    });
    const fileReviewSets = [reviewSet([{ id: "a", path: "one.ts" }, { id: "b", path: "two.ts" }])];
    conversation = makeConversation({ fileReviewSets, reviewFileChanges });
    const { stdin, lastFrame, rerender } = render(<SessionView sessionId="ses_1" org="acme" />);
    await settle();
    stdin.write("\u0006");
    await settle();
    stdin.write("U");
    await settle();
    conversation = makeConversation({ fileReviewSets, reviewFileChanges, fileDecisionErrors: new Map([["cs-1", new Error("offline")]]) });
    rerender(<SessionView sessionId="ses_1" org="acme" />);
    await settle();
    expect(lastFrame()).toContain("one.ts Couldn't undo");
    stdin.write("U");
    await settle();
    expect(reviewFileChanges.mock.calls).toEqual([
      ["cs-1", "undo", { scope: "change_set", expectedDigest: "agg-1" }],
      ["cs-1", "undo", { scope: "change_set", expectedDigest: "agg-1" }],
    ]);
  });

  it("does not transfer focus to a replacement set", async () => {
    const reviewFileChanges = vi.fn(async () => {});
    const set = reviewSet([{ id: "a", path: "one.ts" }]);
    conversation = makeConversation({ fileReviewSets: [set], reviewFileChanges });
    const { stdin, lastFrame, rerender } = render(<SessionView sessionId="ses_1" org="acme" />);
    await settle();
    stdin.write("\u0006");
    await settle();
    expect(lastFrame()).toContain("[u] undo");
    conversation = makeConversation({ fileReviewSets: [{ ...set, changeSetId: "cs-2" }], reviewFileChanges });
    rerender(<SessionView sessionId="ses_1" org="acme" />);
    await settle();
    stdin.write("u");
    await settle();
    expect(lastFrame()).toContain("❯ u");
    expect(reviewFileChanges).not.toHaveBeenCalled();
  });

  it("keeps history search keys out of file review", async () => {
    const reviewFileChanges = vi.fn(async () => {});
    conversation = makeConversation({
      fileReviewSets: [reviewSet([{ id: "a", path: "one.ts" }])],
      reviewFileChanges,
    });
    const { stdin, lastFrame } = render(<SessionView sessionId="ses_1" org="acme" />);
    await settle();
    for (const key of ["\u0012", "\u0012", "\u0006", "u", "U"]) {
      stdin.write(key);
      await settle();
    }
    expect(lastFrame()).toContain("(reverse search) 'uU'");
    expect(reviewFileChanges).not.toHaveBeenCalled();
    stdin.write("\u0003");
    await settle();
    stdin.write("u");
    await settle();
    expect(lastFrame()).toContain("❯ u");
    expect(reviewFileChanges).not.toHaveBeenCalled();
    stdin.write("\u0006");
    await settle();
    stdin.write("u");
    await settle();
    expect(reviewFileChanges).toHaveBeenCalledWith("cs-1", "undo", expect.objectContaining({ fileChangeId: "a" }));
  });

  it("makes the review prompt yield to a waiting tool use", () => {
    conversation = makeConversation({
      asks: [waitingToolUse("write_file")],
      fileReviewSets: [reviewSet([{ id: "a", path: "one.ts" }])],
    });
    const frame = render(<SessionView sessionId="ses_1" org="acme" />).lastFrame() ?? "";
    expect(frame).toContain("Resolve the pending approval first");
    expect(frame).not.toContain("[Ctrl+F]");
  });

  it("sends a typed follow-up in the active mode", async () => {
    const sent: unknown[][] = [];
    conversation = makeConversation({ sendFollowUp: async (...args: unknown[]) => void sent.push(args) });
    const { stdin } = render(<SessionView sessionId="ses_1" org="acme" />);
    await settle();
    stdin.write("Go on");
    await settle();
    stdin.write("\r");
    await settle();
    expect(sent).toEqual([["Go on", { interactionMode: "agent" }]]);
  });

  it("switches to plan mode on Ctrl+T", async () => {
    conversation = makeConversation();
    const { lastFrame, stdin } = render(<SessionView sessionId="ses_1" org="acme" />);
    stdin.write("\u0014"); // Ctrl+T
    await settle();
    expect(lastFrame()).toContain("Plan mode — read-only analysis, no file mutations");
  });
});

describe("INK-04 SessionView off a terminal", () => {
  it("renders read-only with no TTY stdin, without throwing", () => {
    conversation = makeConversation();
    const frame = stripVTControlCharacters(renderToString(<SessionView sessionId="ses_1" org="acme" />, { columns: 100 }));
    expect(frame).toContain("Refactor the billing module");
    expect(frame).not.toContain("Agent mode — full tool access");
  });

  it("denies an ask by default and says why, once", async () => {
    const answers: unknown[][] = [];
    const ask = waitingToolUse("write_file");
    conversation = makeConversation({
      asks: [ask],
      answerToolUse: async (...args: unknown[]) => {
        answers.push(args);
      },
    });
    const { lastFrame, rerender } = render(<SessionView sessionId="ses_1" org="acme" canAnswer={false} />);
    await settle();
    rerender(<SessionView sessionId="ses_1" org="acme" canAnswer={false} />);
    await settle();
    expect(answers).toEqual([[ask.id, "deny", NO_ONE_COULD_ANSWER]]);
    expect(lastFrame()).toContain('Denied write_file — nobody at a terminal to approve it. Use approveDefault: "approve" to allow.');
    // The same ask in a new list (the conversation re-read) is not settled again.
    conversation = makeConversation({ ...conversation, asks: [ask] });
    rerender(<SessionView sessionId="ses_1" org="acme" canAnswer={false} />);
    await settle();
    expect(answers).toHaveLength(1);
    await expect(stripVTControlCharacters(lastFrame() ?? "")).toMatchFileSnapshot("__goldens__/session-off-terminal-denied.txt");
  });

  it("approves an ask when approveDefault says so, and ignores the default on a terminal", async () => {
    const answers: unknown[][] = [];
    const ask = waitingToolUse("write_file");
    conversation = makeConversation({ asks: [ask], answerToolUse: async (...args: unknown[]) => void answers.push(args) });
    const off = render(<SessionView sessionId="ses_1" org="acme" canAnswer={false} approveDefault="approve" />);
    await settle();
    expect(answers).toEqual([[ask.id, "allow", undefined]]);
    expect(off.lastFrame()).toContain('Approved write_file without asking (approveDefault: "approve").');
    off.unmount();

    answers.length = 0;
    render(<SessionView sessionId="ses_1" org="acme" canAnswer approveDefault="approve" />);
    await settle();
    expect(answers).toEqual([]);
  });

  it("denies with the host's own reason when its setting chose to deny", async () => {
    const answers: unknown[][] = [];
    const ask = waitingToolUse("write_file");
    conversation = makeConversation({ asks: [ask], answerToolUse: async (...args: unknown[]) => void answers.push(args) });
    render(<SessionView sessionId="ses_1" org="acme" canAnswer={false} approveDefault="deny" denyReason="Denied by the host's setting." />);
    await settle();
    expect(answers).toEqual([[ask.id, "deny", "Denied by the host's setting."]]);
  });

  it("settles nothing with approveDefault leave, for a view that only watches", async () => {
    const answers: unknown[][] = [];
    conversation = makeConversation({ asks: [waitingToolUse("write_file")], answerToolUse: async (...args: unknown[]) => void answers.push(args) });
    const { lastFrame } = render(<SessionView sessionId="ses_1" org="acme" canAnswer={false} approveDefault="leave" />);
    await settle();
    expect(answers).toEqual([]);
    expect(lastFrame()).not.toContain("nobody at a terminal");
  });

  it("lists the changed files and says where one can be undone", () => {
    conversation = makeConversation({ fileReviewSets: [reviewSet([{ id: "a", path: "one.ts" }])] });
    const frame = render(<SessionView sessionId="ses_1" org="acme" canAnswer={false} />).lastFrame() ?? "";
    expect(frame).toContain("one.ts");
    expect(frame).toContain("To undo a file, open the session in a terminal.");
    expect(frame).not.toContain("[Ctrl+F]");
  });

  it("names every changed file, past five, since no key can reach the rest", () => {
    const files = Array.from({ length: 8 }, (_, index) => ({ id: `f${index}`, path: `src/file-${index}.ts` }));
    conversation = makeConversation({ fileReviewSets: [reviewSet(files)] });
    const frame = render(<SessionView sessionId="ses_1" org="acme" canAnswer={false} />).lastFrame() ?? "";
    for (const { path } of files) expect(frame).toContain(path);
    expect(frame).not.toContain("more");
  });

  it("reads no keys: Ctrl+T does not switch the mode", async () => {
    conversation = makeConversation();
    const { lastFrame, stdin } = render(<SessionView sessionId="ses_1" org="acme" canAnswer={false} />);
    stdin.write("\u0014");
    await settle();
    expect(lastFrame()).not.toContain("Plan mode");
  });
});

describe("SessionView — onTurnEnd", () => {
  it("hears each turn end once, and a turn still working not at all", async () => {
    const heard: string[] = [];
    const onTurnEnd = (turn: { runId: string }) => void heard.push(turn.runId);
    const done = samples.turn({ runId: "run_a", phase: "completed" });
    const working = samples.turn({ runId: "run_b", phase: "running" });
    conversation = makeConversation({ turns: [done, working] });
    const { rerender } = render(<SessionView sessionId="ses_1" org="acme" onTurnEnd={onTurnEnd} />);
    await settle();
    expect(heard).toEqual(["run_a"]);

    conversation = makeConversation({ turns: [done, samples.turn({ runId: "run_b", phase: "failed" })] });
    rerender(<SessionView sessionId="ses_1" org="acme" onTurnEnd={onTurnEnd} />);
    await settle();
    rerender(<SessionView sessionId="ses_1" org="acme" onTurnEnd={onTurnEnd} />);
    await settle();
    expect(heard).toEqual(["run_a", "run_b"]);
  });

  it("marks the turns the load found ended, and lets the host write a note in the thread", async () => {
    const heard: Array<{ runId: string; atLoad: boolean }> = [];
    const onTurnEnd = (turn: { runId: string }, context: TurnEndContext) => {
      heard.push({ runId: turn.runId, atLoad: context.atLoad });
      if (!context.atLoad) context.note(`Downloaded the outputs of ${turn.runId}`);
    };
    const done = samples.turn({ runId: "run_a", phase: "completed" });
    conversation = makeConversation({ isLoading: true, turns: [] });
    const { rerender, lastFrame } = render(<SessionView sessionId="ses_1" org="acme" onTurnEnd={onTurnEnd} />);
    await settle();
    expect(heard).toEqual([]);

    conversation = makeConversation({ turns: [done, samples.turn({ runId: "run_b", phase: "running" })] });
    rerender(<SessionView sessionId="ses_1" org="acme" onTurnEnd={onTurnEnd} />);
    await settle();
    conversation = makeConversation({ turns: [done, samples.turn({ runId: "run_b", phase: "completed" })] });
    rerender(<SessionView sessionId="ses_1" org="acme" onTurnEnd={onTurnEnd} />);
    await settle();
    expect(heard).toEqual([
      { runId: "run_a", atLoad: true },
      { runId: "run_b", atLoad: false },
    ]);
    expect(lastFrame()).toContain("Downloaded the outputs of run_b");
    expect(lastFrame()).not.toContain("Downloaded the outputs of run_a");
  });
});

describe("SessionView — terminal bell", () => {
  const BELL = "\u0007";
  const START_MS = Date.parse("2026-07-05T00:00:00Z");
  const OPEN_MS = START_MS + 5_000;

  function askAt(name: string, elapsedMs: number): ToolUse {
    const tool = waitingToolUse(name);
    const processedAt = new Date(START_MS + elapsedMs).toISOString();
    return { ...tool, processedAt, ask: { ...tool.ask!, processedAt } };
  }

  const firstAsk = askAt("Write", 12_000);
  const secondAsk = askAt("Edit", 13_000);

  function turn(phase: TurnPhase, elapsedMs: number, runId = "run_bell", startedMs = START_MS): Turn {
    const sample = samples.turn({ runId, phase });
    return {
      ...sample,
      userMessage: { ...sample.userMessage!, processedAt: new Date(startedMs).toISOString() },
      status: { ...sample.status!, processedAt: new Date(startedMs + elapsedMs).toISOString() },
    };
  }

  function showBell({ bell, live, tty = true }: { bell?: boolean; live?: boolean; tty?: boolean } = {}) {
    const view = (sessionId: string) => <SessionView sessionId={sessionId} org="acme" bell={bell} live={live} canAnswer={tty} />;
    const { instance, stdout } = renderOnTerminal(view("ses_1"), 100, 40, tty);
    return {
      bells: () => stdout.chunks.filter((chunk) => chunk.includes(BELL)),
      refresh: async (state: Partial<UseSessionConversationReturn>, sessionId = "ses_1") => {
        conversation = makeConversation(state);
        instance.rerender(view(sessionId));
        await instance.waitUntilRenderFlush();
      },
      close: async () => {
        const exited = instance.waitUntilExit();
        instance.unmount();
        await exited;
      },
    };
  }

  // Set a clock only for elapsed-time reads. Ink still flushes on its real schedule.
  beforeEach(() => {
    vi.stubEnv("CI", "false");
    vi.stubEnv("CONTINUOUS_INTEGRATION", "false");
    vi.stubEnv("TERM", "xterm");
    vi.spyOn(Date, "now").mockReturnValue(OPEN_MS);
    conversation = makeConversation({ isLoading: true });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each(["completed", "failed", "cancelled", "terminated"] as const)(
    "rings once with a single BEL byte when a long turn ends as %s",
    async (phase) => {
      const earlier = turn("completed", 12_000, "run_earlier", START_MS - 10_000);
      const terminal = showBell({ bell: true });
      try {
        await terminal.refresh({ turns: [earlier, turn("running", 0)] });
        expect(terminal.bells()).toEqual([]);
        const ended = { turns: [earlier, turn(phase, 10_001)] };
        await terminal.refresh(ended);
        await terminal.refresh({ turns: [...ended.turns] });
        expect(terminal.bells()).toEqual([BELL]);
      } finally {
        await terminal.close();
      }
    },
  );

  it.each([
    ["short", { bell: true }, 9_999, false],
    ["exactly ten seconds", { bell: true }, 10_000, false],
    ["off by default", {}, 20_000, false],
    ["piped", { bell: true, tty: false }, 20_000, false],
    ["off the live screen", { bell: true, live: false }, 20_000, false],
    ["in CI", { bell: true }, 20_000, true],
  ] as const)("keeps a turn quiet when %s", async (_name, props, elapsedMs, ci) => {
    if (ci) vi.stubEnv("CI", "1");
    const terminal = showBell(props);
    try {
      await terminal.refresh({ turns: [turn("running", 0)] });
      await terminal.refresh({ turns: [turn("completed", elapsedMs)] });
      expect(terminal.bells()).toEqual([]);
    } finally {
      await terminal.close();
    }
  });

  it("keeps loaded approvals quiet and rings for each new wait only once", async () => {
    const terminal = showBell({ bell: true });
    const waiting = (asks: readonly ToolUse[]) => ({
      activeTurn: turn("running", 0),
      asks,
    });
    try {
      const historic = askAt("Read", 3_000);
      await terminal.refresh(waiting([historic]));
      vi.mocked(Date.now).mockReturnValue(START_MS + 20_000);
      await terminal.refresh(waiting([historic, firstAsk]));
      expect(terminal.bells()).toEqual([]);

      await terminal.refresh(waiting([]));
      await terminal.refresh(waiting([firstAsk]));
      expect(terminal.bells()).toEqual([BELL]);
      await terminal.refresh(waiting([firstAsk, secondAsk]));
      await terminal.refresh(waiting([secondAsk]));
      expect(terminal.bells()).toEqual([BELL]);

      await terminal.refresh(waiting([]));
      await terminal.refresh(waiting([secondAsk]));
      expect(terminal.bells()).toEqual([BELL, BELL]);
    } finally {
      await terminal.close();
    }
  });

  it("keeps an approval wait that started early quiet after the threshold passes", async () => {
    const terminal = showBell({ bell: true });
    const activeTurn = turn("running", 0);
    try {
      await terminal.refresh({ activeTurn });
      vi.mocked(Date.now).mockReturnValue(START_MS + 10_000);
      const shortWait = askAt("Write", 10_000);
      await terminal.refresh({ activeTurn, asks: [shortWait] });
      vi.mocked(Date.now).mockReturnValue(START_MS + 15_000);
      await terminal.refresh({ activeTurn, asks: [shortWait, secondAsk] });
      expect(terminal.bells()).toEqual([]);
    } finally {
      await terminal.close();
    }
  });

  it.each([
    ["a new wait", "split", 12_000, [BELL]],
    ["a replayed wait", "split", 3_000, []],
    ["a new wait", "together", 12_000, [BELL]],
    ["a replayed wait", "together", 3_000, []],
  ] as const)("uses the tool event for %s when approval events arrive %s", async (_name, delivery, elapsedMs, expected) => {
    const terminal = showBell({ bell: true });
    const callId = "tool_bell";
    const user = samples.userMessageEvent("Update the ledger", { processedAt: new Date(START_MS).toISOString() });
    const tool = samples.toolUseEvent("Write", {}, {
      id: callId,
      evaluatedPermission: "ask",
      processedAt: new Date(START_MS + elapsedMs).toISOString(),
    });
    const asked = samples.permissionAskedEvent(callId, { processedAt: new Date(START_MS + 13_000).toISOString() });
    try {
      await terminal.refresh({ activeTurn: turnOf([user]) });
      vi.mocked(Date.now).mockReturnValue(START_MS + 20_000);
      if (delivery === "split") {
        const activeTurn = turnOf([user, tool]);
        expect(activeTurn.asks).toHaveLength(1);
        expect(activeTurn.asks[0]?.ask).toBeUndefined();
        await terminal.refresh({ activeTurn, asks: activeTurn.asks });
        expect(terminal.bells()).toEqual(expected);
      }
      const activeTurn = turnOf([user, tool, asked]);
      expect(activeTurn.asks[0]?.ask).toBeDefined();
      await terminal.refresh({ activeTurn, asks: activeTurn.asks });
      expect(terminal.bells()).toEqual(expected);
    } finally {
      await terminal.close();
    }
  });

  it("keeps historical approvals and turn endings quiet across replay batches", async () => {
    vi.mocked(Date.now).mockReturnValue(START_MS + 300_000);
    const terminal = showBell({ bell: true });
    const activeTurn = turn("running", 0);
    try {
      await terminal.refresh({ turns: [activeTurn], activeTurn });
      await terminal.refresh({ turns: [activeTurn], activeTurn, asks: [askAt("Read", 60_000)] });
      await terminal.refresh({ turns: [turn("completed", 120_000)] });
      expect(terminal.bells()).toEqual([]);
    } finally {
      await terminal.close();
    }
  });

  it("uses the time the new session opens when the view changes sessions", async () => {
    const terminal = showBell({ bell: true });
    try {
      await terminal.refresh({ turns: [turn("running", 0)] });
      vi.mocked(Date.now).mockReturnValue(START_MS + 300_000);
      const activeTurn = turn("running", 0, "run_other");
      await terminal.refresh({ isLoading: true }, "ses_2");
      await terminal.refresh({ turns: [activeTurn], activeTurn }, "ses_2");
      await terminal.refresh({ turns: [activeTurn], activeTurn, asks: [askAt("Read", 120_000)] }, "ses_2");
      await terminal.refresh({ turns: [turn("completed", 180_000, "run_other")] }, "ses_2");
      expect(terminal.bells()).toEqual([]);

      const next = turn("running", 0, "run_next", START_MS + 300_000);
      await terminal.refresh({ turns: [next], activeTurn: next }, "ses_2");
      vi.mocked(Date.now).mockReturnValue(START_MS + 320_000);
      await terminal.refresh({ turns: [next], activeTurn: next, asks: [askAt("Edit", 320_000)] }, "ses_2");
      expect(terminal.bells()).toEqual([BELL]);
    } finally {
      await terminal.close();
    }
  });

});
