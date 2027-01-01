// Two versions' file lists set side by side: every path in either, in path
// order, said added, removed, changed or unchanged by its SHA-256 alone (a
// size or the executable bit never decides), and what reading the changed
// ones costs; and the diff layout remembered in this browser, any storage
// failure reading as one column; and a rendered block's mark.

import { afterEach, describe, expect, it, vi } from "vitest";
import { changedFiles, compareFiles, type ListedFile } from "../compare-files.js";
import { blockMark } from "../../../version-history/MarkdownDiff.js";
import { DIFF_LAYOUT_STORAGE_KEY, readRememberedLayout, rememberLayout } from "../remembered-layout.js";

const file = (path: string, sha256: string, sizeBytes = 10, executable = false): ListedFile => ({ path, sha256, sizeBytes, executable });

describe("compareFiles", () => {
  it("says what became of each file, in path order", () => {
    const files = compareFiles(
      [file("SKILL.md", "a", 100), file("references/old.md", "b", 40), file("scripts/run.py", "c", 20)],
      [file("SKILL.md", "a2", 120), file("references/new.md", "d", 30), file("scripts/run.py", "c", 20, true)],
    );
    expect(files.map(({ path, change }) => [path, change])).toEqual([
      ["SKILL.md", "modified"],
      ["references/new.md", "added"],
      ["references/old.md", "removed"],
      ["scripts/run.py", "unchanged"],
    ]);
  });

  it("sizes each file by the second version, a removed one by the first, and costs both", () => {
    const [changed, added, removed] = compareFiles([file("a", "1", 100), file("c", "3", 40)], [file("a", "2", 120, true), file("b", "4", 30)]);
    expect(changed).toMatchObject({ path: "a", sizeBytes: 120, bytesBoth: 220, executable: true });
    expect(added).toMatchObject({ path: "b", change: "added", sizeBytes: 30, bytesBoth: 30 });
    expect(removed).toMatchObject({ path: "c", change: "removed", sizeBytes: 40, bytesBoth: 40 });
  });

  it("keeps only the files that differ, with what reading them costs", () => {
    const files = compareFiles([file("a", "1", 100), file("b", "2", 5)], [file("a", "9", 120), file("b", "2", 5), file("c", "3", 7)]);
    const { files: changed, bytes } = changedFiles(files);
    expect(changed.map((one) => one.path)).toEqual(["a", "c"]);
    expect(bytes).toBe(227);
  });
});

describe("the remembered diff layout", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("reads one column until side by side is chosen, then side by side", () => {
    expect(readRememberedLayout()).toBe("unified");
    rememberLayout("split");
    expect(window.localStorage.getItem(DIFF_LAYOUT_STORAGE_KEY)).toBe("split");
    expect(readRememberedLayout()).toBe("split");
  });

  it("reads anything else another version wrote as one column", () => {
    window.localStorage.setItem(DIFF_LAYOUT_STORAGE_KEY, "sideways");
    expect(readRememberedLayout()).toBe("unified");
  });

  it("reads one column and writes nothing when storage is refused", () => {
    vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readRememberedLayout()).toBe("unified");
    expect(() => rememberLayout("split")).not.toThrow();
  });
});

describe("a Markdown block's mark", () => {
  it("marks nothing for a block with no place in the text", () => {
    expect(blockMark(new Map([[1, "ins"]]), undefined, undefined)).toBeUndefined();
    expect(blockMark(new Map([[1, "ins"]]), 1, undefined)).toBe("ins");
  });
});
