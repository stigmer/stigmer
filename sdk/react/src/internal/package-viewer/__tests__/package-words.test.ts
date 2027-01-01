/**
 * Pins what a package viewer says: a file's kind and facts, a package's size
 * line, the folders it counts, and the matches find and search all files
 * count, with their case and whole-word rules.
 */
import { describe, it, expect } from "vitest";
import {
  baseName,
  fileFacts,
  fileKindWord,
  findMatches,
  foldersOf,
  headingsOf,
  lineCount,
  linesWords,
  matchPattern,
  packageFacts,
} from "../package-words";

describe("a file's words", () => {
  it("names a path's last part, a folder's without its slash", () => {
    expect(baseName("references/accounts.csv")).toBe("accounts.csv");
    expect(baseName("SKILL.md")).toBe("SKILL.md");
    expect(baseName("assets/")).toBe("assets");
  });

  it("names a kind from the extension, upper case for one it doesn't know, Text for none", () => {
    expect(fileKindWord("SKILL.md")).toBe("Markdown");
    expect(fileKindWord("scripts/lookup_account.py")).toBe("Python");
    expect(fileKindWord("data.parquet")).toBe("PARQUET");
    expect(fileKindWord("Makefile")).toBe("Text");
    expect(fileKindWord(".env")).toBe("Text");
  });

  it("counts lines, a last newline not making one more, and a CSV's rows without its header", () => {
    expect(lineCount("")).toBe(0);
    expect(lineCount("a\nb\n")).toBe(2);
    expect(fileFacts("SKILL.md", "# One")).toBe("1 line · Markdown");
    expect(fileFacts("SKILL.md", "a\nb\nc")).toBe("3 lines · Markdown");
    expect(fileFacts("a.csv", "h\n1\n2")).toBe("2 rows · CSV");
    expect(fileFacts("a.csv", "h")).toBe("0 rows · CSV");
    expect(fileFacts("b.csv", "")).toBe("0 rows · CSV");
  });

  it("names a picked run", () => {
    expect(linesWords(4, 4)).toBe("Line 4");
    expect(linesWords(2, 3)).toBe("Lines 2 to 3");
  });
});

describe("a package's words", () => {
  const FILES = [
    { path: "SKILL.md", sizeBytes: 2048 },
    { path: "references/accounts.csv", sizeBytes: 60 * 1024 },
    { path: "references/examples.md", sizeBytes: 20 * 1024 },
    { path: "scripts/lookup_account.py", sizeBytes: 4 * 1024 },
  ];

  it("counts every folder that holds a file, nested ones included", () => {
    expect(foldersOf(FILES)).toEqual(["references/", "scripts/"]);
    expect(foldersOf([{ path: "a/b/c.md", sizeBytes: 1 }])).toEqual(["a/", "a/b/"]);
  });

  it("says its files, folders and size", () => {
    expect(packageFacts(FILES)).toBe("4 files in 2 folders · 86 KB");
    expect(packageFacts([{ path: "SKILL.md", sizeBytes: 1200 }])).toBe("1 file · 1.2 KB");
    expect(packageFacts([{ path: "SKILL.md", sizeBytes: 0 }])).toBe("1 file");
  });
});

describe("matching", () => {
  const TEXT = "Travel: 6410\nmeals 6420, travel again\nTRAVELLER";

  it("has no pattern for nothing typed", () => {
    expect(matchPattern("")).toBeNull();
    expect(findMatches(TEXT, "")).toEqual([]);
  });

  it("finds every match by line, case ignored unless asked, whole words when asked", () => {
    expect(findMatches(TEXT, "travel").map((match) => [match.line, match.start])).toEqual([
      [1, 0],
      [2, 12],
      [3, 0],
    ]);
    expect(findMatches(TEXT, "travel", { matchCase: true }).map((match) => match.line)).toEqual([2]);
    expect(findMatches(TEXT, "travel", { wholeWord: true }).map((match) => match.line)).toEqual([1, 2]);
    expect(findMatches("a.b axb", "a.b")).toHaveLength(1);
    expect(findMatches(TEXT, "6410")[0]).toEqual({ line: 1, start: 8, end: 12, text: "Travel: 6410" });
  });

  it("lists a Markdown file's headings with their lines, leaving out those inside a fence", () => {
    expect(headingsOf("# Title\ntext\n```\n# not one\n```\n## Finding an account\n#nospace")).toEqual([
      { line: 1, text: "# Title" },
      { line: 6, text: "## Finding an account" },
    ]);
  });
});
