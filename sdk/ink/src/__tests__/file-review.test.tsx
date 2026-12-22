// Pins the terminal's changed-file surfaces on folded session events: the
// newest turn's list (each file once with the web's words, line counts and
// state; the pick, `u` and `U` bound to the digests shown; a refused undo
// tried again; the picked file's diff from the run's captured bytes), the
// words an undo leaves on an edit's row and a group's line, the thread's
// record, the shared line stats, and the whole-file diff body.
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render } from "ink-testing-library";
import { Box, Text, renderToString } from "ink";
import { create } from "@bufbuild/protobuf";
import { FileReviewContext } from "@stigmer/react-core";
import { samples } from "@stigmer/react-sdk/test";
import {
  FileContentSchema,
  ToolCallOutputRefSchema,
} from "@stigmer/apis/ai/stigmer/agentic/run/v1/message_pb";
import type { FileContent } from "@stigmer/apis/ai/stigmer/agentic/run/v1/message_pb";
import {
  CapturedFileChangeSchema,
  FileChangeSetSchema,
} from "@stigmer/apis/ai/stigmer/agentic/run/v1/filereview_pb";
import { FileChangeKind } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import type { FileReviewSet, ToolUse, Turn } from "@stigmer/client";
import { ToolCallItem } from "../components/ToolCallItem.js";
import { ToolCallGroup } from "../components/ToolCallGroup.js";
import { FileReviewPrompt } from "../components/FileReviewPrompt.js";
import { FileReviewRecord } from "../components/FileReviewRecord.js";
import { FileDiffBody } from "../components/FileDiffBody.js";
import { renderOnTerminal, settle as settleTerminal } from "./fake-terminal.js";
import { MessageThread } from "../components/MessageThread.js";
import { FileLineStats } from "../components/FileReviewAtoms.js";
import { CHANGE_WORDS, changeSetLineStats, changeWords, editedPath } from "../file-review.js";
import { fakeClient, renderWithClient } from "./test-support.js";
import { RUN_ID, reviewEvents, reviewSet, turnOf, type ReviewFileInit } from "./session-events.js";

// --- fixtures -------------------------------------------------------------

/** An edit of `path` by the demo run, returned. */
function editOf(path: string, name = "write_file"): ToolUse {
  return samples.toolUse(name, "ok", { id: `${RUN_ID}.edit-${path}`, input: { path } });
}

function renderRow(toolUse: ToolUse, sets: readonly FileReviewSet[]) {
  return render(
    <FileReviewContext.Provider
      value={{ fileReviewByRunId: new Map([[RUN_ID, sets]]), changeSetsById: new Map() }}
    >
      <ToolCallItem toolUse={toolUse} />
    </FileReviewContext.Provider>,
  );
}

const TWO_FILES: readonly ReviewFileInit[] = [
  { id: "a", path: "one.ts" },
  { id: "b", path: "two.ts" },
];

const REVIEW_WORDS = /awaiting|approve|reject|keep|kept|discard|review/i;

const UP = "\u001b[A";
const DOWN = "\u001b[B";

/** Let ink/React flush a state transition between keystrokes. */
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

// --- FileReviewPrompt -----------------------------------------------------

describe("FileReviewPrompt — the list", () => {
  it("lists each file once with its change word and line counts, and asks for no decision", () => {
    const set = reviewSet([
      { id: "a", path: "src/edit.ts", linesAdded: 12, linesRemoved: 4 },
      { id: "b", path: "src/new.ts", change: "added", linesAdded: 30 },
      { id: "c", path: "src/gone.ts", change: "deleted", linesRemoved: 7 },
      { id: "d", path: "src/after.ts", previousPath: "lib/before.ts", change: "renamed" },
      { id: "e", path: "logo.png", reviewable: "binary" },
    ]);
    const out = render(<FileReviewPrompt fileReviewSets={[set]} onSubmit={() => {}} isActive={false} />).lastFrame() ?? "";
    expect(out).toContain("✎ 5 files changed +42 -11");
    expect(out).toMatch(/src\/edit\.ts \+12 -4 +│/);
    expect(out).toContain("src/new.ts New +30 -0");
    expect(out).toContain("src/gone.ts Deleted +0 -7");
    expect(out).toContain("src/after.ts Renamed from before.ts");
    expect(out).toContain("logo.png Binary");
    expect(out.split("src/new.ts")).toHaveLength(2);
    expect(out).not.toMatch(REVIEW_WORDS);
  });

  it("shortens a long path from its start, keeping its name, words, counts and state whole", () => {
    const set = reviewSet([
      {
        id: "a",
        path: "backend/services/billing/src/domain/invoices/rounding-helper.ts",
        previousPath: "backend/old-rounding-helper.ts",
        change: "renamed",
        linesAdded: 120,
        linesRemoved: 14,
      },
    ]);
    const out = renderToString(
      <FileReviewPrompt fileReviewSets={[set]} onSubmit={() => {}} decisionErrors={new Map([["cs-1:a", new Error("offline")]])} />,
      { columns: 100 },
    );
    expect(out).toMatch(/▸ ….*\/rounding-helper\.ts Renamed from old-rounding-helper\.ts \+120 -14 Couldn't undo/);
  });

  it("shows five of many files, following the pick, and never clears a small screen as the draft is typed", async () => {
    const many = reviewSet(Array.from({ length: 60 }, (_, index) => ({ id: `f${index}`, path: `file-${index}.ts`, linesAdded: 1 })));
    const { stdin, lastFrame } = render(<FileReviewPrompt fileReviewSets={[many]} onSubmit={() => {}} />);
    expect(lastFrame()).toContain("60 files changed +60 -0");
    expect(lastFrame()).toMatch(/▸ file-0\.ts[^]*file-4\.ts/);
    expect(lastFrame()).not.toContain("file-5.ts");
    expect(lastFrame()).toContain("… and 55 more");
    stdin.write(UP);
    await tick();
    expect(lastFrame()).toMatch(/file-55\.ts[^]*▸ file-59\.ts/);

    const view = (draft: string) => (
      <Box flexDirection="column">
        <FileReviewPrompt fileReviewSets={[many]} onSubmit={() => {}} isActive={false} />
        <Text>{draft}</Text>
      </Box>
    );
    const { instance, stdout } = renderOnTerminal(view(""), 80, 24);
    await settleTerminal();
    const before = stdout.output().length;
    instance.rerender(view("hello"));
    await settleTerminal();
    const typed = stdout.output().slice(before);
    instance.unmount();
    expect(typed).toContain("hello");
    expect(typed).not.toMatch(/\u001b\[[23]J/);
  });

  it("shows all of five files", () => {
    const five = reviewSet(Array.from({ length: 5 }, (_, index) => ({ id: `f${index}`, path: `file-${index}.ts` })));
    const out = render(<FileReviewPrompt fileReviewSets={[five]} onSubmit={() => {}} isActive={false} />).lastFrame() ?? "";
    expect(out).toContain("file-4.ts");
    expect(out).not.toContain("more");
  });

  it("counts one file in the singular and shows no line counts when there are none", () => {
    const out = render(<FileReviewPrompt fileReviewSets={[reviewSet([{ id: "a", path: "one.ts" }])]} onSubmit={() => {}} />).lastFrame() ?? "";
    expect(out).toContain("1 file changed");
    expect(out).not.toContain("+");
  });

  it("says a state only for an undo: under way, done, or failed", () => {
    const set = reviewSet(
      [...TWO_FILES, { id: "c", path: "three.ts" }, { id: "d", path: "four.ts" }, { id: "e", path: "five.ts" }],
      [
        { id: "d1", action: "keep", fileChangeId: "a" },
        { id: "d2", action: "undo", fileChangeId: "b" },
        { id: "d3", action: "undo", fileChangeId: "c", reconciled: true },
        { id: "d4", action: "undo", fileChangeId: "d", reconciled: false },
      ],
    );
    const out = render(<FileReviewPrompt fileReviewSets={[set]} onSubmit={() => {}} isActive={false} />).lastFrame() ?? "";
    expect(out).toMatch(/one\.ts +│/);
    expect(out).toContain("two.ts Undoing…");
    expect(out).toContain("three.ts Undone");
    expect(out).toContain("four.ts Couldn't undo");
    expect(out).toMatch(/five\.ts +│/);
    expect(out).not.toMatch(REVIEW_WORDS);
  });

  it("reads no keys and names none while another surface has the keyboard", () => {
    const onSubmit = vi.fn();
    const { stdin, lastFrame } = render(<FileReviewPrompt fileReviewSets={[reviewSet(TWO_FILES)]} onSubmit={onSubmit} isActive={false} />);
    stdin.write("u");
    stdin.write("U");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(lastFrame()).not.toMatch(/▸|\[u\]|\[U\]|pick|No diff/);
  });
});

describe("FileReviewPrompt — undo", () => {
  it("undoes the picked file against its own digest, moving the pick both ways", async () => {
    const onSubmit = vi.fn();
    const { stdin, lastFrame } = render(
      <FileReviewPrompt fileReviewSets={[reviewSet(TWO_FILES)]} onSubmit={onSubmit} escapeHint="back to message" />,
    );
    expect(lastFrame()).toContain("↑/↓ pick · [u] undo · [U] undo all · [esc] back to message");
    expect(lastFrame()).toMatch(/▸ one\.ts/);
    stdin.write(UP);
    await tick();
    expect(lastFrame()).toMatch(/▸ two\.ts/);
    stdin.write(DOWN);
    await tick();
    expect(lastFrame()).toMatch(/▸ one\.ts/);
    stdin.write(DOWN);
    await tick();
    stdin.write("u");
    expect(onSubmit.mock.calls).toEqual([["cs-1", "undo", { scope: "file", fileChangeId: "b", expectedDigest: "fd-b" }]]);
  });

  it("undoes a set nobody decided in one decision, from U or a terminal's Shift+u", () => {
    for (const key of ["U", "\u001b[117;2u"]) {
      const onSubmit = vi.fn();
      const { stdin } = render(<FileReviewPrompt fileReviewSets={[reviewSet(TWO_FILES)]} onSubmit={onSubmit} />);
      stdin.write(key);
      expect(onSubmit.mock.calls).toEqual([["cs-1", "undo", { scope: "change_set", expectedDigest: "agg-1" }]]);
    }
  });

  it("undoes only what is left of a partly decided set, and every set of the turn", () => {
    const partly = reviewSet([...TWO_FILES, { id: "c", path: "three.ts" }], [{ id: "d1", action: "undo", fileChangeId: "a", reconciled: true }]);
    const second = { ...reviewSet([{ id: "z", path: "later.ts" }]), changeSetId: "cs-2", aggregateDigest: "agg-2" };
    const onSubmit = vi.fn();
    const { stdin, lastFrame } = render(<FileReviewPrompt fileReviewSets={[partly, second]} onSubmit={onSubmit} />);
    expect(lastFrame()).toContain("4 files changed");
    stdin.write("U");
    expect(onSubmit.mock.calls).toEqual([
      ["cs-1", "undo", { scope: "file", fileChangeId: "b", expectedDigest: "fd-b" }],
      ["cs-1", "undo", { scope: "file", fileChangeId: "c", expectedDigest: "fd-c" }],
      ["cs-2", "undo", { scope: "change_set", expectedDigest: "agg-2" }],
    ]);
  });

  it("offers undo all only with two or more files left to undo", () => {
    const onSubmit = vi.fn();
    const oneLeft = reviewSet(TWO_FILES, [{ id: "d1", action: "undo", fileChangeId: "a", reconciled: true }]);
    const { stdin, lastFrame } = render(<FileReviewPrompt fileReviewSets={[oneLeft]} onSubmit={onSubmit} />);
    expect(lastFrame()).toMatch(/▸ two\.ts/);
    expect(lastFrame()).toContain("[u] undo");
    expect(lastFrame()).not.toContain("[U]");
    stdin.write("U");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("keeps the pick on the file just undone, so a second press undoes nothing else", async () => {
    const onSubmit = vi.fn();
    const props = { fileReviewSets: [reviewSet(TWO_FILES)], onSubmit };
    const { stdin, lastFrame, rerender } = render(<FileReviewPrompt {...props} />);
    stdin.write("u");
    rerender(<FileReviewPrompt {...props} submittingDecisionKeys={new Set(["other", "cs-1:a"])} />);
    await tick();
    expect(lastFrame()).toMatch(/▸ one\.ts Undoing…/);
    expect(lastFrame()).not.toMatch(/\[u\]|\[U\]/);
    stdin.write("u");
    stdin.write("U");
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("says Undoing… on every file left while the whole set is sent", () => {
    const out = render(
      <FileReviewPrompt fileReviewSets={[reviewSet(TWO_FILES)]} onSubmit={() => {}} submittingDecisionKeys={new Set(["cs-1"])} />,
    ).lastFrame() ?? "";
    expect(out).toContain("one.ts Undoing…");
    expect(out).toContain("two.ts Undoing…");
  });

  it("says Couldn't undo on a file whose undo was refused, with the reason, and tries it again", async () => {
    const onSubmit = vi.fn();
    const { stdin, lastFrame } = render(
      <FileReviewPrompt
        fileReviewSets={[reviewSet(TWO_FILES)]}
        onSubmit={onSubmit}
        decisionErrors={new Map([
          ["other", new Error("not ours")],
          ["cs-1:b", new Error("digest mismatch")],
        ])}
      />,
    );
    expect(lastFrame()).toMatch(/one\.ts +│/);
    expect(lastFrame()).toContain("two.ts Couldn't undo");
    expect(lastFrame()).toContain("Couldn't undo: digest mismatch");
    expect(lastFrame()).not.toContain("not ours");
    expect(lastFrame()).toContain("[U] undo all");
    stdin.write(DOWN);
    await tick();
    stdin.write("u");
    expect(onSubmit).toHaveBeenCalledWith("cs-1", "undo", { scope: "file", fileChangeId: "b", expectedDigest: "fd-b" });
  });

  it("marks every file of a refused undo of the whole set, which U sends again", () => {
    const onSubmit = vi.fn();
    const { stdin, lastFrame } = render(
      <FileReviewPrompt fileReviewSets={[reviewSet(TWO_FILES)]} onSubmit={onSubmit} decisionErrors={new Map([["cs-1", new Error("offline")]])} />,
    );
    expect(lastFrame()).toContain("one.ts Couldn't undo");
    expect(lastFrame()).toContain("two.ts Couldn't undo");
    stdin.write("U");
    expect(onSubmit).toHaveBeenCalledWith("cs-1", "undo", { scope: "change_set", expectedDigest: "agg-1" });
  });

  it("offers no second undo of a file that is kept, undone, or whose undo was recorded and failed", async () => {
    const onSubmit = vi.fn();
    const set = reviewSet(
      [...TWO_FILES, { id: "c", path: "three.ts" }, { id: "d", path: "four.ts" }],
      [
        { id: "d1", action: "keep", fileChangeId: "a" },
        { id: "d2", action: "undo", fileChangeId: "b", reconciled: true },
        { id: "d3", action: "undo", fileChangeId: "c", reconciled: false },
      ],
    );
    const { stdin, lastFrame } = render(<FileReviewPrompt fileReviewSets={[set]} onSubmit={onSubmit} />);
    expect(lastFrame()).toMatch(/▸ four\.ts/);
    for (const name of [/▸ three\.ts/, /▸ two\.ts/, /▸ one\.ts/]) {
      stdin.write(UP);
      await tick();
      expect(lastFrame()).toMatch(name);
      expect(lastFrame()).not.toContain("[u]");
      stdin.write("u");
    }
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("leaves Ctrl and Alt chords and every other letter alone", () => {
    const onSubmit = vi.fn();
    const { stdin } = render(<FileReviewPrompt fileReviewSets={[reviewSet(TWO_FILES)]} onSubmit={onSubmit} />);
    for (const key of ["\u0015", "\u001bu", "a", "r", "f", "k", "d"]) stdin.write(key);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("does nothing for a set that holds no files", () => {
    const onSubmit = vi.fn();
    const { stdin, lastFrame } = render(<FileReviewPrompt fileReviewSets={[reviewSet([])]} onSubmit={onSubmit} />);
    for (const key of [UP, DOWN, "u", "U"]) stdin.write(key);
    expect(lastFrame()).toContain("0 files changed");
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

// --- Row badges -----------------------------------------------------------

describe("ToolCallItem — file-review badge", () => {
  it("says nothing for an edit nobody decided, or one that was kept", () => {
    const files = [{ id: "a", path: "notes.md" }];
    const unreviewed = renderRow(editOf("notes.md"), []).lastFrame();
    expect(renderRow(editOf("notes.md"), [reviewSet(files)]).lastFrame()).toBe(unreviewed);
    const kept = reviewSet(files, [{ id: "d", action: "keep", fileChangeId: "a" }]);
    expect(renderRow(editOf("notes.md"), [kept]).lastFrame()).toBe(unreviewed);
  });

  it("badges a file undone, or being undone, as 'Undone', a failed undo as 'Couldn't undo'", () => {
    const files = [{ id: "a", path: "notes.md" }];
    const undone = reviewSet(files, [{ id: "d", action: "undo", fileChangeId: "a", reconciled: true }]);
    expect(renderRow(editOf("notes.md"), [undone]).lastFrame()).toMatch(/ Undone$/);
    const undoing = reviewSet(files, [{ id: "d", action: "undo", fileChangeId: "a" }]);
    expect(renderRow(editOf("notes.md"), [undoing]).lastFrame()).toMatch(/ Undone$/);
    const failed = reviewSet(files, [{ id: "d", action: "undo", reconciled: false }]);
    expect(renderRow(editOf("notes.md"), [failed]).lastFrame()).toMatch(/ Couldn't undo$/);
  });

  it("matches an absolute row path to its workspace-relative file", () => {
    const set = reviewSet([{ id: "a", path: "src/notes.md" }], [{ id: "d", action: "undo", reconciled: true }]);
    expect(renderRow(editOf("/home/daytona/workspace/src/notes.md"), [set]).lastFrame() ?? "").toContain("Undone");
  });

  it("shows no badge for a row that edits no file, or a turn with no review", () => {
    const set = reviewSet([{ id: "a", path: "notes.md" }], [{ id: "d", action: "undo", reconciled: true }]);
    const read = samples.toolUse("read_file", "x", { input: { path: "notes.md" } });
    expect(renderRow(read, [set]).lastFrame() ?? "").not.toContain("Undone");
    expect(renderRow(editOf("notes.md"), []).lastFrame() ?? "").not.toContain("Undone");
  });

  it("shows no badge when the edited path is absent from the review", () => {
    const undone = reviewSet([{ id: "a", path: "other.md" }], [{ id: "d", action: "undo", reconciled: true }]);
    expect(renderRow(editOf("notes.md"), [undone]).lastFrame() ?? "").not.toContain("Undone");
  });
});

describe("editedPath", () => {
  it("names the file a write, edit or delete changed, and nothing for another tool", () => {
    expect(editedPath(editOf("a.ts", "write_file"))).toBe("a.ts");
    expect(editedPath(editOf("b.ts", "edit_file"))).toBe("b.ts");
    expect(editedPath(editOf("c.ts", "delete_file"))).toBe("c.ts");
    expect(editedPath(samples.toolUse("read_file", "x", { input: { path: "d.ts" } }))).toBeNull();
  });
});

// --- Collapsed-group aggregate cue ---------------------------------------

describe("ToolCallGroup — aggregate review cue", () => {
  function renderGroup(toolUses: readonly ToolUse[], sets: readonly FileReviewSet[]) {
    return render(
      <FileReviewContext.Provider value={{ fileReviewByRunId: new Map([[RUN_ID, sets]]), changeSetsById: new Map() }}>
        <ToolCallGroup toolUses={toolUses} />
      </FileReviewContext.Provider>,
    ).lastFrame() ?? "";
  }

  it("says nothing on the collapsed summary for edits nobody decided, or that were kept", () => {
    const files = [{ id: "a", path: "a.md" }, { id: "b", path: "b.md" }];
    const edits = [editOf("a.md"), editOf("b.md")];
    const unreviewed = renderGroup(edits, []);
    expect(renderGroup(edits, [reviewSet(files)])).toBe(unreviewed);
    expect(renderGroup(edits, [reviewSet(files, [{ id: "d", action: "keep", fileChangeId: "a" }])])).toBe(unreviewed);
  });

  it("counts the undone edits, or only the failed undos when a group has both", () => {
    const files = [{ id: "a", path: "a.md" }, { id: "b", path: "b.md" }, { id: "c", path: "c.md" }];
    const edits = files.map(({ path }) => editOf(path));
    const undo = (id: string, reconciled: boolean) => ({ id: `d-${id}`, action: "undo" as const, fileChangeId: id, reconciled });
    const kept = { id: "d-b", action: "keep" as const, fileChangeId: "b" };
    expect(renderGroup(edits, [reviewSet(files, [undo("a", true), kept])])).toMatch(/3 tool calls · 1 undone$/);
    expect(renderGroup(edits, [reviewSet(files, [undo("a", true), undo("c", true)])])).toMatch(/ · 2 undone$/);
    expect(renderGroup(edits, [reviewSet(files, [undo("a", true), kept, undo("c", false)])])).toMatch(/ · 1 couldn't undo$/);
  });

  it("shows no cue when no row edited a reviewed file", () => {
    const out = render(<ToolCallGroup toolUses={[samples.toolUse("read_file", "x")]} />).lastFrame() ?? "";
    expect(out).not.toContain("·");
  });
});

// --- The thread's record --------------------------------------------------

describe("FileReviewRecord", () => {
  it("lists the files in the list's words, with a state only for an undo", () => {
    const set = reviewSet(
      [
        { id: "a", path: "one.ts", linesAdded: 9, linesRemoved: 2 },
        { id: "b", path: "two.ts", change: "added", linesAdded: 3, linesRemoved: 1 },
        { id: "c", path: "three.ts" },
      ],
      [
        { id: "d1", action: "keep", fileChangeId: "a" },
        { id: "d2", action: "undo", fileChangeId: "b", reconciled: true },
        { id: "d3", action: "undo", fileChangeId: "c", reconciled: false },
      ],
    );
    const out = render(<FileReviewRecord fileReviewSet={set} />).lastFrame() ?? "";
    expect(out).toContain("✎ 3 files changed +12 -3");
    expect(out).toMatch(/one\.ts \+9 -2$/m);
    expect(out).toContain("two.ts New +3 -1 Undone");
    expect(out).toContain("three.ts Couldn't undo");
    expect(out).not.toMatch(REVIEW_WORDS);
  });

  it("shows five of many files while they are being undone, and every one once they are", () => {
    const files = Array.from({ length: 60 }, (_, index) => ({ id: `f${index}`, path: `file-${index}.ts` }));
    const undoing = reviewSet(files, files.map(({ id }) => ({ id: `d-${id}`, action: "undo" as const, fileChangeId: id })));
    const undone = reviewSet(files, files.map(({ id }) => ({ id: `d-${id}`, action: "undo" as const, fileChangeId: id, reconciled: true })));
    const during = render(<FileReviewRecord fileReviewSet={undoing} />).lastFrame() ?? "";
    expect(during).toContain("60 files changed");
    expect(during).toContain("file-4.ts Undoing…");
    expect(during).not.toContain("file-5.ts");
    expect(during).toContain("… and 55 more");
    const after = render(<FileReviewRecord fileReviewSet={undone} />).lastFrame() ?? "";
    expect(after).toContain("file-59.ts Undone");
    expect(after).not.toContain("more");
  });

  it("lists a set nobody decided as it is, and names an earlier turn's", () => {
    const out = render(<FileReviewRecord fileReviewSet={reviewSet(TWO_FILES)} earlier />).lastFrame() ?? "";
    expect(out).toContain("✎ 2 files changed in an earlier turn");
    expect(out).toMatch(/one\.ts$/m);
    expect(out).not.toContain("+");
  });
});

describe("the words of a changed file", () => {
  it("are the web's: New, Deleted, Renamed from the old name, nothing for an edit", () => {
    expect(changeWords({ change: "added", previousPath: "" })).toBe("New");
    expect(changeWords({ change: "deleted", previousPath: "" })).toBe("Deleted");
    expect(changeWords({ change: "renamed", previousPath: "src/billing/round.ts" })).toBe("Renamed from round.ts");
    expect(changeWords({ change: "renamed", previousPath: "" })).toBe("Renamed");
    expect(changeWords({ change: "modified", previousPath: "" })).toBe("");
    expect(CHANGE_WORDS).toEqual({ undoing: "Undoing…", undone: "Undone", undoFailed: "Couldn't undo", binary: "Binary" });
  });
});

// --- MessageThread integration -------------------------------------------

describe("MessageThread — file-review integration", () => {
  function turnWithEdit(phase: "completed" | "running", decided: boolean, action: "keep" | "undo" = "keep") {
    return turnOf([
      ...samples.turnEvents({
        message: "Edit the notes",
        tools: [{ name: "write_file", input: { path: "notes.md" }, result: "ok" }],
        reply: "Edited.",
        phase,
      }),
      ...reviewEvents(
        [{ id: "a", path: "notes.md" }],
        decided ? [{ id: "d", action, fileChangeId: "a", ...(action === "undo" ? { reconciled: true } : {}) }] : [],
      ),
    ]);
  }

  it("badges a settled row and appends a settled record for an ended turn", () => {
    // Off a live screen the thread is one frame, so its rows badge.
    const out = render(
      <MessageThread turns={[turnWithEdit("completed", true, "undo")]} showFileReviewRecords expandToolCalls live={false} />,
    ).lastFrame() ?? "";
    expect(out).toMatch(/Write Undone$/m); // per-row badge
    expect(out).toContain("1 file changed"); // the turn's record
  });

  it("writes a row to the history without a badge, and the decided set's record once", async () => {
    const turn = turnWithEdit("completed", true, "undo");
    const { instance, stdout } = renderOnTerminal(<MessageThread turns={[turn]} showFileReviewRecords expandToolCalls />);
    await settleTerminal();
    instance.rerender(<MessageThread turns={[{ ...turn }]} showFileReviewRecords expandToolCalls />);
    await settleTerminal();
    instance.unmount();
    const out = stdout.output();
    expect(out).toContain("Write");
    expect(out).not.toMatch(/Write Undone|1 undone/);
    expect(out.split("1 file changed")).toHaveLength(2);
  });

  it("lists an older turn's files above the next message, once, though nobody decided them", async () => {
    const next = samples.turn({ runId: "run-next", message: "Now the README", reply: "", phase: "running" });
    const thread = (decided: boolean, turns: readonly Turn[] = [next]) => (
      <MessageThread turns={[turnWithEdit("completed", decided), ...turns]} showFileReviewRecords />
    );
    const { instance, stdout } = renderOnTerminal(thread(false, []));
    await settleTerminal();
    expect(stdout.output()).not.toContain("1 file changed");
    instance.rerender(thread(false));
    await settleTerminal();
    instance.rerender(thread(true));
    await settleTerminal();
    instance.unmount();
    const out = stdout.output();
    expect(out.split("1 file changed")).toHaveLength(2);
    expect(out).not.toContain("in an earlier turn");
    expect(out.indexOf("1 file changed")).toBeLessThan(out.indexOf("Now the README"));
  });

  it("does not record the newest turn's files while they can be undone (the docked list has them)", () => {
    for (const phase of ["running", "completed"] as const) {
      const out = render(
        <MessageThread turns={[turnWithEdit(phase, false)]} showFileReviewRecords expandToolCalls live={false} />,
      ).lastFrame() ?? "";
      expect(out).toMatch(/Write$/m); // the row says nothing of an edit that is in place
      expect(out).not.toContain("file changed");
    }
  });

  it("renders the diff of a write from its run's captured bytes", () => {
    const turn = turnWithEdit("running", false);
    const run = samples.run({ phase: undefined });
    run.status!.fileChanges = [
      create(FileChangeSetSchema, {
        id: "cs-1",
        changes: [
          create(CapturedFileChangeSchema, {
            id: "a",
            pathAfter: "notes.md",
            pathBefore: "notes.md",
            kind: FileChangeKind.MODIFY,
            diffComplete: true,
            before: create(FileContentSchema, { body: { case: "inline", value: "old\n" } }),
            after: create(FileContentSchema, { body: { case: "inline", value: "new\n" } }),
          }),
        ],
      }),
    ];
    const prompt = renderWithClient(
      <FileReviewPrompt
        fileReviewSets={turn.fileReview}
        captures={new Map([["cs-1", run.status!.fileChanges[0]!]])}
        onSubmit={() => {}}
      />,
    );
    expect(prompt.lastFrame() ?? "").toContain("+new");
    // The thread's context carries the same bytes for its rows.
    expect(render(<MessageThread turns={[turn]} runs={[run]} />).lastFrame()).toContain("Edited.");
  });
});

// --- FileLineStats (shared atom) -----------------------------------------

describe("FileLineStats", () => {
  it("renders nothing when both counts are zero (never +0 -0)", () => {
    const { lastFrame } = render(<FileLineStats linesAdded={0} linesRemoved={0} />);
    expect((lastFrame() ?? "").trim()).toBe("");
  });

  it("renders +N -M when counts exist", () => {
    const out = render(<FileLineStats linesAdded={7} linesRemoved={3} />).lastFrame() ?? "";
    expect(out).toContain("+7");
    expect(out).toContain("-3");
  });

  it("renders a one-sided stat (added only) without hiding it", () => {
    const out = render(<FileLineStats linesAdded={5} linesRemoved={0} />).lastFrame() ?? "";
    expect(out).toContain("+5");
    expect(out).toContain("-0"); // both sides always shown once any count exists
  });
});

// --- changeSetLineStats (pure helper) ------------------------------------

describe("changeSetLineStats", () => {
  it("sums per-file counts across the set", () => {
    const set = reviewSet([
      { id: "a", path: "one.ts", linesAdded: 10, linesRemoved: 2 },
      { id: "b", path: "two.ts", linesAdded: 5, linesRemoved: 3 },
    ]);
    expect(changeSetLineStats(set)).toEqual({ linesAdded: 15, linesRemoved: 5 });
  });

  it("is zero for a set whose files carry no counts (stat then hidden by the atom)", () => {
    expect(changeSetLineStats(reviewSet([{ id: "a", path: "one.ts" }]))).toEqual({ linesAdded: 0, linesRemoved: 0 });
  });
});

// --- Line stats on the review surfaces -----------------------------------

describe("FileReviewPrompt — line stats", () => {
  it("shows the set aggregate +N -M on the header", () => {
    const set = reviewSet([
      { id: "a", path: "one.ts", linesAdded: 12, linesRemoved: 3 },
      { id: "b", path: "two.ts", linesAdded: 4, linesRemoved: 1 },
    ]);
    const out = render(<FileReviewPrompt fileReviewSets={[set]} onSubmit={() => {}} />).lastFrame() ?? "";
    expect(out).toContain("2 files changed");
    expect(out).toContain("+16");
    expect(out).toContain("-4");
  });

  it("hides the header aggregate when no file has counts (never +0 -0)", () => {
    const out = render(
      <FileReviewPrompt fileReviewSets={[reviewSet([{ id: "a", path: "one.ts" }])]} onSubmit={() => {}} />,
    ).lastFrame() ?? "";
    expect(out).not.toContain("+");
  });
});

describe("FileReviewRecord — line stats", () => {
  it("shows the set aggregate and per-file +N -M", () => {
    const set = reviewSet(
      [
        { id: "a", path: "one.ts", linesAdded: 9, linesRemoved: 2 },
        { id: "b", path: "two.ts", linesAdded: 3, linesRemoved: 1 },
      ],
      [{ id: "d", action: "keep" }],
    );
    const out = render(<FileReviewRecord fileReviewSet={set} />).lastFrame() ?? "";
    expect(out).toContain("+12"); // aggregate 9+3
    expect(out).toContain("+9"); // per-file
    expect(out).toContain("+3"); // per-file
  });

  it("renders no stat when the set carries no counts", () => {
    expect(
      render(<FileReviewRecord fileReviewSet={reviewSet([{ id: "a", path: "one.ts" }])} />).lastFrame() ?? "",
    ).not.toContain("+");
  });
});

// --- FileDiffBody ---------------------------------------------------------
//
// An artifact fetch resolves on its own schedule (and a truncated side chains a
// second download-url fetch), so the cases that read a fetched side wait, with
// `vi.waitFor`, until the frame holds what they check; any fixed delay raced
// green locally but timed out under CI load.

function inlineSide(text: string): FileContent {
  return create(FileContentSchema, { body: { case: "inline", value: text } });
}

function offloadedSide(storageKey: string, contentHash = "h"): FileContent {
  return create(FileContentSchema, {
    body: {
      case: "ref",
      value: create(ToolCallOutputRefSchema, { storageKey, contentHash }),
    },
  });
}

function changeWith(opts: {
  id: string;
  kind?: FileChangeKind;
  before?: FileContent;
  after?: FileContent;
}) {
  return create(CapturedFileChangeSchema, {
    id: opts.id,
    pathAfter: "file.ts",
    pathBefore: "file.ts",
    kind: opts.kind ?? FileChangeKind.MODIFY,
    fileDigest: `fd-${opts.id}`,
    before: opts.before,
    after: opts.after,
  });
}

describe("FileDiffBody", () => {
  it("renders +/- lines for an inline whole-file diff (computeDiff parity)", () => {
    const change = changeWith({
      id: "m",
      before: inlineSide("keep\nold\ntail\n"),
      after: inlineSide("keep\nnew\ntail\n"),
    });
    const out = renderWithClient(<FileDiffBody change={change} />).lastFrame() ?? "";
    expect(out).toContain("-old"); // removed, red
    expect(out).toContain("+new"); // added, green
    expect(out).toContain("keep"); // context retained
  });

  it("shows 'Binary file changed.' for a binary side", () => {
    const change = create(CapturedFileChangeSchema, {
      id: "bin",
      pathAfter: "logo.png",
      pathBefore: "logo.png",
      kind: FileChangeKind.BINARY_CHANGE,
      before: create(FileContentSchema, { isBinary: true }),
      after: create(FileContentSchema, { isBinary: true }),
    });
    const out = renderWithClient(<FileDiffBody change={change} />).lastFrame() ?? "";
    expect(out).toContain("Binary file changed.");
  });

  it("labels a genuinely empty new file (CREATE with no content)", () => {
    const change = changeWith({ id: "new", kind: FileChangeKind.ADD, after: inlineSide("") });
    const out = renderWithClient(<FileDiffBody change={change} />).lastFrame() ?? "";
    expect(out).toContain("Empty new file.");
  });

  it("falls back to 'No preview available.' for a MODIFY with no renderable diff", () => {
    const change = changeWith({ id: "np" }); // no before/after content
    const out = renderWithClient(<FileDiffBody change={change} />).lastFrame() ?? "";
    expect(out).toContain("No preview available.");
  });

  it("shows a loading notice while an offloaded side is in flight", () => {
    const change = changeWith({ id: "load", after: offloadedSide("artifacts/run_1/after") });
    const client = fakeClient({
      run: { getArtifactContent: () => new Promise(() => {}) },
    });
    const out = renderWithClient(<FileDiffBody change={change} />, client).lastFrame() ?? "";
    expect(out).toContain("Loading diff");
  });

  it("reports a server-truncated offloaded side as un-diffable inline", async () => {
    const change = changeWith({ id: "trunc", after: offloadedSide("artifacts/run_1/after") });
    const client = fakeClient({
      run: {
        getArtifactContent: async () => ({
          content: new TextEncoder().encode("way too big"),
          contentType: "text/plain",
          truncated: true,
        }),
        // A truncated side activates useArtifactDownloadUrl (the notice offers a
        // full-file download). Stub it so the fetch resolves instead of throwing
        // on an undefined method — an unstubbed throw unmounts the ink tree and
        // blanks the frame, which raced green locally but failed under CI load.
        getArtifactDownloadUrl: async () => ({ downloadUrl: "https://example.test/full" }),
      },
    });
    const { lastFrame } = renderWithClient(<FileDiffBody change={change} />, client);
    await vi.waitFor(
      () => expect(lastFrame() ?? "").toContain("too large to diff inline"),
      { timeout: 2000 },
    );
  });

  it("surfaces a fetch failure as an honest error notice", async () => {
    const change = changeWith({ id: "err", after: offloadedSide("artifacts/run_1/after") });
    const client = fakeClient({
      run: {
        getArtifactContent: async () => {
          throw new Error("boom");
        },
      },
    });
    const { lastFrame } = renderWithClient(<FileDiffBody change={change} />, client);
    await vi.waitFor(
      () => expect(lastFrame() ?? "").toContain("Could not load this file's contents."),
      { timeout: 2000 },
    );
  });

  it("caps an oversized diff and reports the overflow", () => {
    const many = Array.from({ length: 250 }, (_, i) => `line ${i}`).join("\n");
    const change = changeWith({ id: "big", before: inlineSide(""), after: inlineSide(`${many}\n`) });
    const out = renderWithClient(<FileDiffBody change={change} />).lastFrame() ?? "";
    expect(out).toMatch(/… \d+ more lines/);
  });
});

describe("FileReviewPrompt — inline diff (master-detail)", () => {
  it("says so when the run's captured bytes are not held", () => {
    expect(render(<FileReviewPrompt fileReviewSets={[reviewSet(TWO_FILES)]} onSubmit={() => {}} />).lastFrame()).toContain("No diff available.");
  });

  it("shows only the selected file's diff and follows the selection", async () => {
    const set = reviewSet([
      { id: "a", path: "file.ts" },
      { id: "b", path: "file.ts" },
    ]);
    const capture = create(FileChangeSetSchema, {
      id: "cs-1",
      changes: [
        changeWith({ id: "a", before: inlineSide("alpha\n"), after: inlineSide("ALPHA\n") }),
        changeWith({ id: "b", before: inlineSide("bravo\n"), after: inlineSide("BRAVO\n") }),
      ],
    });
    const { stdin, lastFrame } = renderWithClient(
      <FileReviewPrompt fileReviewSets={[set]} captures={new Map([["cs-1", capture]])} onSubmit={() => {}} />,
    );
    const first = lastFrame() ?? "";
    expect(first).toContain("+ALPHA"); // selected file's diff
    expect(first).not.toContain("+BRAVO"); // the other file's diff is not mounted

    stdin.write("\u001B[B"); // down → select the second file
    await tick();
    const second = lastFrame() ?? "";
    expect(second).toContain("+BRAVO");
    expect(second).not.toContain("+ALPHA");
  });
});
