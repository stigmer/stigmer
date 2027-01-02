/**
 * A diff as rows a reader follows: every line of two texts in order, each
 * removed line paired with the added line most like it (its changed words
 * marked), long unchanged runs folded into one row that says how many, and
 * the same rows aligned side by side. Pure: the diff block draws from it.
 */
import { diffLines, diffWordsWithSpace } from "diff";
import type { DiffLine } from "@stigmer/react-core";

/** A stretch of a line's text, marked when it is what changed. */
export interface WordPart {
  readonly text: string;
  readonly changed: boolean;
}

/** One line of a diff, numbered in the text or texts it belongs to. */
export interface DiffRow {
  readonly kind: "context" | "added" | "removed";
  readonly text: string;
  /** Its number in the first text; absent on an added line. */
  readonly before?: number;
  /** Its number in the second text; absent on a removed line. */
  readonly after?: number;
  /** The line split at its changed words, when it has a partner. */
  readonly words?: readonly WordPart[];
}

/** A run of unchanged lines drawn as one row that says how many. */
export interface FoldRow<T = DiffRow> {
  readonly kind: "fold";
  /** The lines it holds, drawn when it is opened. */
  readonly rows: readonly T[];
}

/** One row of a side-by-side diff: a line on either side, or a filler where a side has none. */
export interface SplitRow {
  readonly kind: "pair";
  readonly left?: DiffRow;
  readonly right?: DiffRow;
}

/** How many lines of context stay drawn on either side of a change. */
export const DIFF_CONTEXT = 3;

/** How alike two lines must be, by their words, to be drawn as one line changed rather than one removed and one added. */
const ALIKE = 0.5;

/**
 * How many of a stretch's next added lines a removed line is weighed
 * against: a rewrite of thousands of lines would otherwise weigh every pair
 * (a rewritten 4,000-line file took seconds), and a line's partner sits near
 * it in every change a reader follows.
 */
const PAIR_WINDOW = 32;

function splitLines(value: string): string[] {
  const lines = value.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Every line of two texts in order: unchanged, removed or added, numbered on its side. */
export function lineRows(before: string, after: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let b = 1;
  let a = 1;
  for (const change of diffLines(before, after)) {
    for (const text of splitLines(change.value)) {
      if (change.added) rows.push({ kind: "added", text, after: a++ });
      else if (change.removed) rows.push({ kind: "removed", text, before: b++ });
      else rows.push({ kind: "context", text, before: b++, after: a++ });
    }
  }
  return markWords(rows);
}

/** How many lines two texts' diff adds and removes, without pairing them: what a file's counts need. */
export function lineCounts(before: string, after: string): { readonly added: number; readonly removed: number } {
  let added = 0;
  let removed = 0;
  for (const change of diffLines(before, after)) {
    const lines = splitLines(change.value).length;
    if (change.added) added += lines;
    else if (change.removed) removed += lines;
  }
  return { added, removed };
}

/** The rows of a diff's hunks, numbered as the hunk numbers them. */
export function hunkRows(lines: readonly DiffLine[]): DiffRow[] {
  return markWords(
    lines.map((line) =>
      line.type === "added"
        ? { kind: "added", text: line.content, after: line.newLineNumber }
        : line.type === "removed"
          ? { kind: "removed", text: line.content, before: line.oldLineNumber }
          : { kind: "context", text: line.content, before: line.oldLineNumber, after: line.newLineNumber },
    ),
  );
}

function wordsOf(text: string): string[] {
  return text.split(/\W+/).filter((word) => word !== "");
}

/** How alike two lines are: the share of the longer one's words the other also holds. */
export function alike(one: string, other: string): number {
  return likeness(new Set(wordsOf(one)), wordsOf(other));
}

function likeness(mine: ReadonlySet<string>, theirs: readonly string[]): number {
  if (mine.size === 0 || theirs.length === 0) return 0;
  return theirs.filter((word) => mine.has(word)).length / Math.max(mine.size, theirs.length);
}

function wordParts(removed: string, added: string): readonly [readonly WordPart[], readonly WordPart[]] {
  const gone: WordPart[] = [];
  const come: WordPart[] = [];
  for (const part of diffWordsWithSpace(removed, added)) {
    if (!part.added) gone.push({ text: part.value, changed: part.removed === true });
    if (!part.removed) come.push({ text: part.value, changed: part.added === true });
  }
  return [gone, come];
}

/** Partner of each paired row, by index: a removed line and the added line most like it in its stretch, in order. */
function partners(rows: readonly DiffRow[]): Map<number, number> {
  const mates = new Map<number, number>();
  let at = 0;
  while (at < rows.length) {
    if (rows[at]!.kind === "context") {
      at += 1;
      continue;
    }
    const removed: number[] = [];
    const added: number[] = [];
    while (at < rows.length && rows[at]!.kind !== "context") {
      (rows[at]!.kind === "removed" ? removed : added).push(at);
      at += 1;
    }
    // Each line's words are read once, not once per pair weighed.
    const addedWords = added.map((index) => wordsOf(rows[index]!.text));
    let from = 0;
    for (const gone of removed) {
      let best = -1;
      let score = ALIKE;
      const mine = new Set(wordsOf(rows[gone]!.text));
      for (let k = from; k < Math.min(added.length, from + PAIR_WINDOW); k++) {
        const it = likeness(mine, addedWords[k]!);
        if (it > score) {
          score = it;
          best = k;
        }
      }
      if (best >= 0) {
        mates.set(gone, added[best]!);
        mates.set(added[best]!, gone);
        from = best + 1;
      }
    }
  }
  return mates;
}

/** The rows with each paired line's changed words marked. */
export function markWords(rows: readonly DiffRow[]): DiffRow[] {
  const mates = partners(rows);
  return rows.map((row, index) => {
    const mate = mates.get(index);
    if (mate === undefined) return row;
    const [gone, come] =
      row.kind === "removed" ? wordParts(row.text, rows[mate]!.text) : wordParts(rows[mate]!.text, row.text);
    return { ...row, words: row.kind === "removed" ? gone : come };
  });
}

/** The rows with each unchanged run beyond the context folded, keeping the context beside each change; a run of one line is drawn, as its fold would take the same room. */
export function foldRows<T extends { readonly kind: string } = DiffRow>(
  rows: readonly T[],
  context = DIFF_CONTEXT,
): (T | FoldRow<T>)[] {
  const near = rows.map((_, index) => {
    for (let k = Math.max(0, index - context); k <= Math.min(rows.length - 1, index + context); k++) {
      if (rows[k]!.kind !== "context") return true;
    }
    return false;
  });
  const out: (T | FoldRow<T>)[] = [];
  let run: T[] = [];
  rows.forEach((row, index) => {
    if (near[index]) {
      out.push(...folded(run));
      run = [];
      out.push(row);
    } else {
      run.push(row);
    }
  });
  out.push(...folded(run));
  return out;
}

function folded<T>(run: readonly T[]): (T | FoldRow<T>)[] {
  return run.length > 1 ? [{ kind: "fold", rows: run }] : [...run];
}

/** Side by side: unchanged lines on both sides, a changed line beside its partner, the rest beside a filler. */
export function splitRows(rows: readonly (DiffRow | FoldRow)[]): (SplitRow | FoldRow)[] {
  const out: (SplitRow | FoldRow)[] = [];
  let at = 0;
  while (at < rows.length) {
    const row = rows[at]!;
    if (row.kind === "fold" || row.kind === "context") {
      out.push(row.kind === "fold" ? row : { kind: "pair", left: row, right: row });
      at += 1;
      continue;
    }
    const removed: DiffRow[] = [];
    const added: DiffRow[] = [];
    while (at < rows.length) {
      const next = rows[at]!;
      if (next.kind === "removed") removed.push(next);
      else if (next.kind === "added") added.push(next);
      else break;
      at += 1;
    }
    let gone = 0;
    for (const come of added) {
      if (come.words !== undefined && gone < removed.length) {
        // Its partner is the next removed line that carries words; those before it stand alone.
        let mate = gone;
        while (mate < removed.length && removed[mate]!.words === undefined) mate += 1;
        if (mate < removed.length) {
          while (gone < mate) out.push({ kind: "pair", left: removed[gone++] });
          out.push({ kind: "pair", left: removed[gone++], right: come });
          continue;
        }
      }
      out.push({ kind: "pair", right: come });
    }
    while (gone < removed.length) out.push({ kind: "pair", left: removed[gone++] });
  }
  return out;
}

/** The counts a change reads with: lines added and removed. */
export function rowCounts(rows: readonly DiffRow[]): { readonly added: number; readonly removed: number } {
  let added = 0;
  let removed = 0;
  for (const row of rows) {
    if (row.kind === "added") added += 1;
    else if (row.kind === "removed") removed += 1;
  }
  return { added, removed };
}

/** Past this many changed rows, a file's changes open at their first ones, whatever its kind. */
export const LONG_CHANGES = 20;

/** How many changed rows a long file's changes open with. */
export const FIRST_CHANGES = 10;

/**
 * A long file's changes cut after its first {@link FIRST_CHANGES} changed
 * rows (a removed row kept with the added row after it), and how many changed
 * rows the rest holds. Every row, and none left, when it has
 * {@link LONG_CHANGES} changes or fewer, or when `open`. Folds count as no
 * change: the unchanged runs stay folded.
 */
export function firstChanges<T extends { readonly kind: string }>(
  rows: readonly T[],
  open: boolean,
): { readonly rows: readonly T[]; readonly shown: number; readonly rest: number } {
  const isChange = (row: T | undefined) => row !== undefined && (row.kind === "added" || row.kind === "removed");
  const total = rows.filter(isChange).length;
  if (open || total <= LONG_CHANGES) return { rows, shown: total, rest: 0 };
  let seen = 0;
  let cut = rows.length;
  for (let at = 0; at < rows.length; at++) {
    if (!isChange(rows[at])) continue;
    seen += 1;
    if (seen === FIRST_CHANGES) {
      cut = at + 1;
      break;
    }
  }
  // A removed row and the added row that replaces it stay together.
  if (rows[cut - 1]?.kind === "removed" && rows[cut]?.kind === "added") {
    cut += 1;
    seen += 1;
  }
  return { rows: rows.slice(0, cut), shown: seen, rest: total - seen };
}
