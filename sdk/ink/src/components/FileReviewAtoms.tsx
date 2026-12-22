import React from "react";
import { Box, Text } from "ink";
import type { FileReviewFile } from "@stigmer/client";
import { CHANGE_WORDS, changeWords, fileDisplayPath } from "../file-review.js";
import { useRoles } from "../theme.js";

/**
 * Shared presentational atoms for the terminal's changed-file surfaces — the
 * single source for a changed file's row and the `+N −M` line stat, so the
 * docked list, the record in the thread, and the mid-run progress bar can never
 * drift in how they render a file. The terminal analogue of
 * `@stigmer/react-sdk`'s `FileReviewAtoms`.
 */

/**
 * The `+N −M` stat for one file (or a whole set), in the diff colour vocabulary.
 * Renders nothing when both counts are zero — the honest signal that no count
 * exists (binary or secret-withheld changes, or records captured before the
 * counts were stamped) — rather than a misleading `+0 -0`, matching the web
 * `FileLineStats` contract.
 */
export function FileLineStats({
  linesAdded,
  linesRemoved,
}: {
  readonly linesAdded: number;
  readonly linesRemoved: number;
}) {
  const role = useRoles();
  if (linesAdded === 0 && linesRemoved === 0) return null;
  return (
    <Text>
      <Text {...role.success}>+{linesAdded}</Text>
      <Text {...role.danger}> -{linesRemoved}</Text>
    </Text>
  );
}

export const VISIBLE_FILES = 5;

export type ChangedFileState = FileReviewFile["state"] | "refused";

export function ChangedFileRow({
  file,
  state = file.state,
  picked,
  dim = false,
}: {
  readonly file: FileReviewFile;
  readonly state?: ChangedFileState;
  readonly picked?: boolean;
  readonly dim?: boolean;
}) {
  const role = useRoles();
  const words = changeWords(file);
  const undone = state === "undone";
  const nameStyle = picked ? role.accent : { dimColor: dim || undone };
  return (
    <Box>
      {picked !== undefined && (
        <Box flexShrink={0}>
          <Text {...(picked ? role.accent : {})}>{picked ? "▸ " : "  "}</Text>
        </Box>
      )}
      <Text wrap="truncate-start">
        <Text {...nameStyle} strikethrough={undone}>
          {fileDisplayPath(file)}
        </Text>
        {words !== "" && <Text dimColor>{` ${words}`}</Text>}
      </Text>
      <Box flexShrink={0} marginLeft={1} gap={1}>
        {file.reviewable === "binary" ? (
          <Text dimColor>{CHANGE_WORDS.binary}</Text>
        ) : (
          <FileLineStats linesAdded={file.linesAdded} linesRemoved={file.linesRemoved} />
        )}
        {state === "undoing" && <Text dimColor>{CHANGE_WORDS.undoing}</Text>}
        {undone && <Text dimColor>{CHANGE_WORDS.undone}</Text>}
        {(state === "undo_failed" || state === "refused") && <Text {...role.danger}>{CHANGE_WORDS.undoFailed}</Text>}
      </Box>
    </Box>
  );
}
