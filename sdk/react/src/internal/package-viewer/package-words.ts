// What a package viewer says about a package and its files: the bar's
// "4 files in 2 folders · 86 KB", a file header's "45 lines · Markdown" or
// "212 rows · CSV", and the matches that find and search all files count.
// Pure, so the viewer's words are pinned without drawing it.

import { sizeWords } from "../size-words.js";

/** One file of a package, as a lister names it. */
export interface PackageFile {
  /** Path inside the package, forward slashes, no leading slash. */
  readonly path: string;
  /** Size in bytes. */
  readonly sizeBytes: number;
  /** Whether a command may run it directly. */
  readonly executable?: boolean;
}

/** One match of a search in a file's text: its line (from 1) and where on it. */
export interface TextMatch {
  readonly line: number;
  readonly start: number;
  readonly end: number;
  /** The whole line the match is on. */
  readonly text: string;
}

/** How a search matches: case as typed, whole words only. */
export interface MatchRule {
  readonly matchCase?: boolean;
  readonly wholeWord?: boolean;
}

const KIND_WORDS: Record<string, string> = {
  md: "Markdown",
  mdx: "Markdown",
  csv: "CSV",
  py: "Python",
  ts: "TypeScript",
  tsx: "TypeScript",
  js: "JavaScript",
  jsx: "JavaScript",
  mjs: "JavaScript",
  cjs: "JavaScript",
  go: "Go",
  rs: "Rust",
  java: "Java",
  sh: "Shell",
  bash: "Shell",
  zsh: "Shell",
  sql: "SQL",
  json: "JSON",
  yaml: "YAML",
  yml: "YAML",
  html: "HTML",
  css: "CSS",
  xml: "XML",
  txt: "Text",
};

/** The last part of a path: `references/accounts.csv` → `accounts.csv`. */
export function baseName(path: string): string {
  const trimmed = path.endsWith("/") ? path.slice(0, -1) : path;
  return trimmed.slice(trimmed.lastIndexOf("/") + 1);
}

/** A file's kind in a person's words, from its extension: "Markdown", "CSV", "Python"; "Text" with none known. */
export function fileKindWord(path: string): string {
  const name = baseName(path);
  const at = name.lastIndexOf(".");
  if (at <= 0) return "Text";
  const extension = name.slice(at + 1).toLowerCase();
  return KIND_WORDS[extension] ?? extension.toUpperCase();
}

/** How many lines a text has, a trailing newline not counting as one more. */
export function lineCount(text: string): number {
  if (text === "") return 0;
  return text.replace(/\n$/, "").split("\n").length;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** A file header's facts: "45 lines · Markdown", "212 rows · CSV" (a CSV's header row is not a row). */
export function fileFacts(path: string, text: string): string {
  const kind = fileKindWord(path);
  const lines = lineCount(text);
  if (kind === "CSV") return `${plural(Math.max(lines - 1, 0), "row", "rows")} \u00B7 ${kind}`;
  return `${plural(lines, "line", "lines")} \u00B7 ${kind}`;
}

/** The folders that hold files, each once: `references/`, `scripts/`, nested ones included. */
export function foldersOf(files: readonly PackageFile[]): string[] {
  const folders = new Set<string>();
  for (const file of files) {
    const parts = file.path.split("/");
    for (let i = 1; i < parts.length; i++) folders.add(`${parts.slice(0, i).join("/")}/`);
  }
  return [...folders].sort((a, b) => a.localeCompare(b));
}

/** A package's size line: "1 file · 1.2 KB", "4 files in 2 folders · 86 KB". */
export function packageFacts(files: readonly PackageFile[]): string {
  const folders = foldersOf(files).length;
  const count = folders === 0 ? plural(files.length, "file", "files") : `${plural(files.length, "file", "files")} in ${plural(folders, "folder", "folders")}`;
  const size = sizeWords(files.reduce((total, file) => total + file.sizeBytes, 0));
  return size === "" ? count : `${count} \u00B7 ${size}`;
}

function escapeForRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A search's pattern, or `null` for an empty query. */
export function matchPattern(query: string, rule: MatchRule = {}): RegExp | null {
  if (query === "") return null;
  const body = escapeForRegExp(query);
  return new RegExp(rule.wholeWord ? `\\b${body}\\b` : body, rule.matchCase ? "g" : "gi");
}

/** Every match of `query` in `text`, line by line, in order. */
export function findMatches(text: string, query: string, rule: MatchRule = {}): TextMatch[] {
  const pattern = matchPattern(query, rule);
  if (pattern === null) return [];
  const matches: TextMatch[] = [];
  text.split("\n").forEach((line, index) => {
    for (const found of line.matchAll(pattern)) {
      const start = found.index ?? 0;
      matches.push({ line: index + 1, start, end: start + found[0].length, text: line });
    }
  });
  return matches;
}

/** A Markdown file's headings, with their lines: "## Finding an account" at 12. */
export function headingsOf(text: string): { readonly line: number; readonly text: string }[] {
  const headings: { line: number; text: string }[] = [];
  let fenced = false;
  text.split("\n").forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (!fenced && /^#{1,6}\s+\S/.test(line)) headings.push({ line: index + 1, text: line.trim() });
  });
  return headings;
}

/** "Line 4", "Lines 2 to 3": a picked run, as the popover names it. */
export function linesWords(from: number, to: number): string {
  return from === to ? `Line ${from}` : `Lines ${from} to ${to}`;
}
