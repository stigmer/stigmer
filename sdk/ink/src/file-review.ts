// Pure helpers the terminal's changed-file surfaces share: the words a
// changed file is shown with (the web kit's, in its turn-change-words.ts),
// its path, a set's line stats, and the progress strip's change-kind letter.
// A turn's review — its files and how each was decided — is the session's
// fold (`FileReviewSet`); the mid-run progress strip reads the run's slim
// progress entries.
import type { FileChangeProgressEntry } from "@stigmer/apis/ai/stigmer/agentic/run/v1/filereview_pb";
import { FileChangeKind } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import { extractPrimaryArg } from "@stigmer/react-core";
import { resolveToolKind, type FileReviewFile, type FileReviewSet, type ToolUse } from "@stigmer/client";

/**
 * Single-letter badge for a file change's kind in the mid-run progress
 * strip: `A` added, `M` modified, `D` deleted, `R` renamed. A binary change
 * reads as `M`, not a distinct edit kind.
 */
export function kindLetter(kind: FileChangeKind): string {
  switch (kind) {
    case FileChangeKind.ADD:
      return "A";
    case FileChangeKind.DELETE:
      return "D";
    case FileChangeKind.RENAME:
      return "R";
    default:
      return "M";
  }
}

/**
 * The path to show for a file of a turn's review: where it is now, or where
 * it was for a deletion. A rename's old name is said in words beside it.
 */
export function fileDisplayPath(file: Pick<FileReviewFile, "path" | "previousPath">): string {
  return file.path || file.previousPath;
}

/**
 * The path to show for a mid-run progress entry: the post-edit path, or the
 * pre-edit path for a deletion. A rename shows `before → after` so both sides
 * are visible.
 */
export function progressEntryDisplayPath(entry: FileChangeProgressEntry): string {
  if (entry.kind === FileChangeKind.RENAME && entry.pathBefore && entry.pathAfter) {
    return `${entry.pathBefore} → ${entry.pathAfter}`;
  }
  return entry.pathAfter || entry.pathBefore;
}

/** The aggregate `+N −M` line counts for a set. */
export interface LineStats {
  /** Total lines added across the set's files. */
  readonly linesAdded: number;
  /** Total lines removed across the set's files. */
  readonly linesRemoved: number;
}

/**
 * Sums a set's per-file `linesAdded`/`linesRemoved` into one aggregate, for
 * the set-level `+N −M` beside the changed files' header. Counts every file,
 * undone ones too — it reports what the turn changed. A file with no counts
 * (binary, secret-withheld) contributes zero, so the aggregate honestly
 * understates rather than guessing.
 */
export function changeSetLineStats(set: Pick<FileReviewSet, "files">): LineStats {
  let linesAdded = 0;
  let linesRemoved = 0;
  for (const file of set.files) {
    linesAdded += file.linesAdded;
    linesRemoved += file.linesRemoved;
  }
  return { linesAdded, linesRemoved };
}

export const CHANGE_WORDS = {
  undoing: "Undoing…",
  undone: "Undone",
  undoFailed: "Couldn't undo",
  binary: "Binary",
} as const;

export function changeWords(file: Pick<FileReviewFile, "change" | "previousPath">): string {
  if (file.change === "added") return "New";
  if (file.change === "deleted") return "Deleted";
  if (file.change !== "renamed") return "";
  return file.previousPath === "" ? "Renamed" : `Renamed from ${file.previousPath.slice(file.previousPath.lastIndexOf("/") + 1)}`;
}

export function filesChangedWords(count: number): string {
  return `${count} file${count === 1 ? "" : "s"} changed`;
}

/**
 * The file a tool use edited, when it is a file write, edit or delete: the
 * path its file-review badge is matched by. `null` for any other tool.
 */
export function editedPath(toolUse: ToolUse): string | null {
  switch (resolveToolKind(toolUse)) {
    case "file_write":
    case "file_edit":
    case "file_delete":
      return extractPrimaryArg(toolUse);
    default:
      return null;
  }
}
