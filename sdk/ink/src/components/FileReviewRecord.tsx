// A turn's changed files as the thread records them, read-only: what the turn
// changed and what was undone, read from the session's fold (`FileReviewSet`).
import React from "react";
import { Box, Text } from "ink";
import type { FileReviewSet } from "@stigmer/client";
import { changeSetLineStats, filesChangedWords } from "../file-review.js";
import { ChangedFileRow, FileLineStats, VISIBLE_FILES } from "./FileReviewAtoms.js";

/** Props for {@link FileReviewRecord}. */
export interface FileReviewRecordProps {
  /** A set with nothing left to undo: every file decided, or its turn no longer the newest. */
  readonly fileReviewSet: FileReviewSet;
  /** The record is written below a later turn, so it names itself an earlier turn's. */
  readonly earlier?: boolean;
  /** List every file even while an undo is under way: for a frame written once. Defaults to `false`. */
  readonly showAll?: boolean;
}

/**
 * A read-only record of a turn's changed files, listed once in the thread
 * when nothing is left to undo: each file with its change word, its line
 * counts and, when its undo has something to say, its state. While an undo
 * is under way it is redrawn, so it shows five files and counts the rest
 * unless `showAll` is set.
 *
 * It is the only trace in the thread of a change made by a shell command,
 * which has no edit row.
 */
export function FileReviewRecord({ fileReviewSet, earlier = false, showAll = false }: FileReviewRecordProps) {
  const { files } = fileReviewSet;
  const lineStats = changeSetLineStats(fileReviewSet);
  const shown = !showAll && files.some((file) => file.state === "undoing") ? files.slice(0, VISIBLE_FILES) : files;
  const hidden = files.length - shown.length;

  return (
    <Box flexDirection="column" paddingLeft={2}>
      <Box gap={1}>
        <Text dimColor>
          ✎ {filesChangedWords(files.length)}
          {earlier && " in an earlier turn"}
        </Text>
        <FileLineStats
          linesAdded={lineStats.linesAdded}
          linesRemoved={lineStats.linesRemoved}
        />
      </Box>
      {shown.map((file) => (
        <Box key={file.fileChangeId} paddingLeft={2}>
          <ChangedFileRow file={file} dim />
        </Box>
      ))}
      {hidden > 0 && (
        <Box paddingLeft={2}>
          <Text dimColor>… and {hidden} more</Text>
        </Box>
      )}
    </Box>
  );
}
