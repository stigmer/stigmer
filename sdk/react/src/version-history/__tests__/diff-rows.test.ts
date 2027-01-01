/**
 * Pins the diff's rows: every line numbered on its side, a removed line paired
 * with the added line most like it and its changed words marked, long
 * unchanged runs folded with the context kept, and side by side a changed
 * line beside its partner.
 */
import { describe, it, expect } from "vitest";
import { alike, foldRows, hunkRows, lineCounts, lineRows, rowCounts, splitRows, type DiffRow, type FoldRow } from "../diff-rows";

const BEFORE = ["# Finding an account", "", "1. Look the vendor up.", "2. If two accounts fit equally well, ask; don't guess.", ""].join("\n");
const AFTER = [
  "# Finding an account",
  "",
  "1. Look the vendor up.",
  "2. If the vendor isn't there, run the script",
  "   with a word from the invoice.",
  "3. If two accounts fit equally well, ask; don't guess.",
  "",
].join("\n");

const changed = (row: DiffRow | undefined) =>
  row?.words
    ?.filter((part) => part.changed)
    .map((part) => part.text)
    .join("");

describe("lineRows", () => {
  it("numbers each line on its side and pairs a changed line with the added line most like it", () => {
    const rows = lineRows(BEFORE, AFTER);
    expect(rows.map((row) => [row.kind, row.before, row.after])).toEqual([
      ["context", 1, 1],
      ["context", 2, 2],
      ["context", 3, 3],
      ["removed", 4, undefined],
      ["added", undefined, 4],
      ["added", undefined, 5],
      ["added", undefined, 6],
    ]);
    // The list number alone changed: the words marked are the digits, not the point after them.
    expect(changed(rows[3])).toBe("2");
    expect(changed(rows[6])).toBe("3");
    expect(rows[4]!.words).toBeUndefined();
    expect(rowCounts(rows)).toEqual({ added: 3, removed: 1 });
  });

  it("reads a text with no last newline, and two equal texts as context only", () => {
    expect(lineRows("a\nb", "a\nb").every((row) => row.kind === "context")).toBe(true);
    expect(lineRows("", "one").map((row) => row.kind)).toEqual(["added"]);
  });
});

describe("alike", () => {
  it("is the share of words the two lines hold in common, and nothing for a line without words", () => {
    expect(alike("a b c d", "a b c e")).toBe(0.75);
    expect(alike("", "a")).toBe(0);
    expect(alike("---", "a")).toBe(0);
  });
});

describe("hunkRows", () => {
  it("marks words inside a hunk's lines, numbered as the hunk numbers them", () => {
    const rows = hunkRows([
      { type: "context", content: "keep", oldLineNumber: 7, newLineNumber: 7 },
      { type: "removed", content: "total is 12 items", oldLineNumber: 8 },
      { type: "added", content: "total is 14 items", newLineNumber: 8 },
    ]);
    expect(rows.map((row) => [row.before, row.after])).toEqual([
      [7, 7],
      [8, undefined],
      [undefined, 8],
    ]);
    expect(changed(rows[1])).toBe("12");
    expect(changed(rows[2])).toBe("14");
  });

  it("leaves lines too unlike to pair unmarked", () => {
    const rows = hunkRows([
      { type: "removed", content: "alpha beta", oldLineNumber: 1 },
      { type: "added", content: "gamma delta", newLineNumber: 1 },
    ]);
    expect(rows.every((row) => row.words === undefined)).toBe(true);
  });
});

describe("foldRows", () => {
  it("folds unchanged runs beyond the context on either side of a change", () => {
    const before = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n");
    const after = before.replace("line 10", "line ten");
    const folded = foldRows(lineRows(before, after));
    const folds = folded.filter((row): row is FoldRow => row.kind === "fold");
    expect(folds.map((fold) => fold.rows.length)).toEqual([6, 7]);
    // Three lines of context kept before and after the change.
    const shown = folded.filter((row): row is DiffRow => row.kind !== "fold");
    expect(shown.map((row) => row.before ?? row.after)).toEqual([7, 8, 9, 10, 10, 11, 12, 13]);
  });
});

describe("folding a single line", () => {
  it("draws a lone unchanged line outside the context instead of folding it", () => {
    const before = Array.from({ length: 8 }, (_, i) => `line ${i + 1}`).join("\n");
    const after = before.replace("line 5", "line five");
    expect(foldRows(lineRows(before, after)).some((row) => row.kind === "fold")).toBe(false);
  });
});

describe("pairing changed lines", () => {
  it("looks for a partner only among the next added lines of its stretch", () => {
    // The removed line's twin is the 40th added line: past the window, it isn't paired.
    const added = [...Array.from({ length: 39 }, (_, i) => `unrelated ${i} zzz`), "alpha beta gamma delta epsilon"];
    const rows = lineRows("alpha beta gamma delta", added.join("\n"));
    expect(rows.every((row) => row.words === undefined)).toBe(true);
    const near = lineRows("alpha beta gamma delta", ["unrelated zzz", "alpha beta gamma delta epsilon"].join("\n"));
    expect(near.some((row) => row.words !== undefined)).toBe(true);
  });

  it("counts a file's lines added and removed without pairing them", () => {
    expect(lineCounts("a\nb\nc\n", "a\nB\nc\nd\n")).toEqual({ added: 2, removed: 1 });
    expect(lineCounts("a", "a")).toEqual({ added: 0, removed: 0 });
  });
});

describe("splitRows", () => {
  it("draws a changed line beside its partner, and lines without one beside a filler", () => {
    const pairs = splitRows(lineRows(BEFORE, AFTER));
    const shape = pairs.map((row) => (row.kind === "fold" ? "fold" : [row.left?.before ?? null, row.right?.after ?? null]));
    expect(shape).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
      [null, 4],
      [null, 5],
      [4, 6],
    ]);
  });

  it("keeps a removed line with no partner beside a filler, and a fold as one row", () => {
    const rows: (DiffRow | FoldRow)[] = [
      { kind: "fold", rows: [{ kind: "context", text: "x", before: 1, after: 1 }] },
      { kind: "removed", text: "gone", before: 2 },
      { kind: "removed", text: "total is 12", before: 3, words: [{ text: "12", changed: true }] },
      { kind: "added", text: "total is 14", after: 2, words: [{ text: "14", changed: true }] },
      { kind: "removed", text: "after", before: 4 },
    ];
    const pairs = splitRows(rows);
    expect(pairs.map((row) => (row.kind === "fold" ? "fold" : [row.left?.before ?? null, row.right?.after ?? null]))).toEqual([
      "fold",
      [2, null],
      [3, 2],
      [4, null],
    ]);
  });

  it("draws an added line whose partner is missing beside a filler", () => {
    const pairs = splitRows([{ kind: "added", text: "new", after: 1, words: [{ text: "new", changed: true }] }]);
    expect(pairs).toEqual([{ kind: "pair", right: { kind: "added", text: "new", after: 1, words: [{ text: "new", changed: true }] } }]);
  });
});
