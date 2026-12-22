// The newest turn's changed files, listed once with Undo. The edits are
// already in place and stay unless undone (the next message keeps what is
// still undecided), so nothing here asks to approve them. A file's state
// comes from the session's fold (`FileReviewSet`) and the undo in flight;
// each undo is bound to the digest of what was shown. The picked file's diff
// renders from the run's captured bytes when the caller holds them.
import React, { useState } from "react";
import { Box, Text, useInput } from "ink";
import type { FileChangeSet } from "@stigmer/apis/ai/stigmer/agentic/run/v1/filereview_pb";
import type { FileReviewFile, FileReviewSet } from "@stigmer/client";
import { fileDecisionKey, type FileReviewAction, type ReviewFileChangesOptions } from "@stigmer/react-core";
import { CHANGE_WORDS, changeSetLineStats, filesChangedWords } from "../file-review.js";
import { useKeyClaimWithAvailability } from "../app/key-owner.js";
import { ChangedFileRow, FileLineStats, VISIBLE_FILES, type ChangedFileState } from "./FileReviewAtoms.js";
import { FileDiffBody } from "./FileDiffBody.js";
import { visibleWindow } from "./ResourcePicker.js";
import { useInkTheme, useRoles } from "../theme.js";

/** Props for {@link FileReviewPrompt}. */
export interface FileReviewPromptProps {
  /**
   * The newest turn's sets with files still undecided
   * (`useSessionConversation().fileReviewSets`), listed as one.
   */
  readonly fileReviewSets: readonly FileReviewSet[];
  /**
   * The sets' captured bytes by change set id, when the caller holds them
   * (`useSessionConversation().fileChangeCaptures`): the picked file's diff
   * renders from them.
   */
  readonly captures?: ReadonlyMap<string, FileChangeSet>;
  /**
   * Submit an undo of one file, or of a whole set nobody decided yet, bound
   * to the session by the caller (`useSessionConversation().reviewFileChanges`).
   * The action is always `"undo"`.
   */
  readonly onSubmit: (
    changeSetId: string,
    action: FileReviewAction,
    options: ReviewFileChangesOptions,
  ) => void;
  /** Keys (via `fileDecisionKey`) currently being submitted: their files say Undoing…. */
  readonly submittingDecisionKeys?: ReadonlySet<string>;
  /** Refused undos, keyed via `fileDecisionKey`: their files say Couldn't undo and can be tried again. */
  readonly decisionErrors?: ReadonlyMap<string, Error>;
  /**
   * Whether this list owns the keyboard. Defaults to `true`. When `false`,
   * it ignores input and shows the files without a pick, a diff or the keys.
   */
  readonly isActive?: boolean;
  /**
   * What Esc does in the host, for the keys' line: "back to message" in
   * `SessionView`. The host handles Esc; omitted, the line does not name it.
   */
  readonly escapeHint?: string;
  /**
   * List every file rather than five at a time: for a frame written once, or
   * one no key can move through. Defaults to `false`.
   */
  readonly showAll?: boolean;
}

interface ChangedFile {
  readonly key: string;
  readonly set: FileReviewSet;
  readonly file: FileReviewFile;
  readonly state: ChangedFileState;
}

const NO_KEYS: ReadonlySet<string> = new Set();
const NO_ERRORS: ReadonlyMap<string, Error> = new Map();

function shownState(
  set: FileReviewSet,
  file: FileReviewFile,
  submitting: ReadonlySet<string>,
  errors: ReadonlyMap<string, Error>,
): ChangedFileState {
  if (file.state !== "undecided") return file.state;
  const key = fileDecisionKey(set.changeSetId, file.fileChangeId);
  if (submitting.has(key) || submitting.has(set.changeSetId)) return "undoing";
  if (errors.has(key) || errors.has(set.changeSetId)) return "refused";
  return "undecided";
}

function canUndo({ state }: ChangedFile): boolean {
  return state === "undecided" || state === "refused";
}

/**
 * The newest turn's changed files, with Undo: the terminal's counterpart of
 * the web kit's Changed list under a turn's answer.
 *
 * Shows how many files changed with their line counts, then each file with
 * what happened to it (New, Deleted, Renamed from …; nothing for an edit),
 * its line counts, and a state only when there is one to say (Undoing…,
 * Undone, Couldn't undo). Past five files, as on the web, it shows five and
 * counts the rest, and picking moves through them all; `showAll` lists every
 * one. Nothing asks to approve: the edits are in place, and the next message
 * keeps whatever was not undone.
 *
 * When active, ↑/↓ pick a file and show its diff, `u` undoes the picked file
 * and `U` undoes every file left, with two or more left to undo. A refused
 * undo stays on its file, which can be tried again.
 *
 * In `SessionView`, press Ctrl+F to give the list the keyboard. Esc or Ctrl+C
 * returns to the draft, and so does undoing the last file.
 */
export function FileReviewPrompt({
  fileReviewSets,
  captures,
  onSubmit,
  submittingDecisionKeys = NO_KEYS,
  decisionErrors = NO_ERRORS,
  isActive = true,
  escapeHint,
  showAll = false,
}: FileReviewPromptProps) {
  const theme = useInkTheme();
  const role = useRoles();
  const keysAvailable = useKeyClaimWithAvailability(isActive);
  const [pickedKey, setPickedKey] = useState<string>();

  const changed: readonly ChangedFile[] = fileReviewSets.flatMap((set) =>
    set.files.map((file) => ({
      key: fileDecisionKey(set.changeSetId, file.fileChangeId),
      set,
      file,
      state: shownState(set, file, submittingDecisionKeys, decisionErrors),
    })),
  );
  const left = changed.filter(canUndo);
  const picked = changed.find(({ key }) => key === pickedKey) ?? left[0] ?? changed[0];
  const canUndoAll = left.length >= 2 && !changed.some(({ state }) => state === "undoing");
  const lineStats = changeSetLineStats({ files: changed.map(({ file }) => file) });
  const refusal = changed
    .filter(({ state }) => state === "refused")
    .map(({ key, set }) => decisionErrors.get(key) ?? decisionErrors.get(set.changeSetId))[0];

  const move = (step: number) => {
    if (picked === undefined) return;
    setPickedKey(changed[(changed.indexOf(picked) + step + changed.length) % changed.length]!.key);
  };

  const undoFile = ({ set, file }: ChangedFile) => {
    onSubmit(set.changeSetId, "undo", {
      scope: "file",
      fileChangeId: file.fileChangeId,
      expectedDigest: file.digest,
    });
  };

  const undoAll = () => {
    for (const set of fileReviewSets) {
      const ofSet = left.filter((entry) => entry.set === set);
      if (ofSet.length > 0 && ofSet.length === set.files.length) {
        onSubmit(set.changeSetId, "undo", { scope: "change_set", expectedDigest: set.aggregateDigest });
      } else {
        ofSet.forEach(undoFile);
      }
    }
  };

  useInput(
    (input, key) => {
      if (!keysAvailable || key.ctrl || key.meta || key.super || key.hyper || key.eventType === "release") return;
      if (key.upArrow) move(-1);
      else if (key.downArrow) move(1);
      else if (input === "U" || (input === "u" && key.shift)) {
        if (canUndoAll) undoAll();
      } else if (input === "u" && picked !== undefined && canUndo(picked)) {
        setPickedKey(picked.key);
        undoFile(picked);
      }
    },
    { isActive },
  );

  const [start, end] = visibleWindow(isActive && picked !== undefined ? changed.indexOf(picked) : 0, changed.length, showAll ? changed.length : VISIBLE_FILES);
  const hidden = changed.length - (end - start);
  const hints = [
    ...(changed.length > 1 ? ["↑/↓ pick"] : []),
    ...(picked !== undefined && canUndo(picked) ? ["[u] undo"] : []),
    ...(canUndoAll ? ["[U] undo all"] : []),
    ...(escapeHint === undefined ? [] : [`[esc] ${escapeHint}`]),
  ];
  const pickedChange =
    picked && captures?.get(picked.set.changeSetId)?.changes.find((change) => change.id === picked.file.fileChangeId);

  return (
    <Box
      flexDirection="column"
      paddingLeft={2}
      paddingTop={1}
      paddingBottom={1}
      borderStyle="round"
      borderColor={theme.accent}
    >
      <Box gap={1}>
        <Text {...role.accent} bold>
          ✎ {filesChangedWords(changed.length)}
        </Text>
        <FileLineStats
          linesAdded={lineStats.linesAdded}
          linesRemoved={lineStats.linesRemoved}
        />
      </Box>

      <Box flexDirection="column" paddingLeft={2}>
        {changed.slice(start, end).map((entry) => (
          <ChangedFileRow
            key={entry.key}
            file={entry.file}
            state={entry.state}
            picked={isActive ? entry === picked : undefined}
          />
        ))}
        {hidden > 0 && <Text dimColor>… and {hidden} more</Text>}
      </Box>

      {refusal && (
        <Box paddingLeft={2} marginTop={1}>
          <Text {...role.danger}>
            {CHANGE_WORDS.undoFailed}: {refusal.message}
          </Text>
        </Box>
      )}

      {isActive && (
        <Box flexDirection="column" paddingLeft={2} marginTop={1}>
          <Text dimColor>{hints.join(" · ")}</Text>
          {pickedChange ? (
            <FileDiffBody key={picked.key} change={pickedChange} />
          ) : (
            picked && (
              <Box marginTop={1}>
                <Text dimColor>No diff available.</Text>
              </Box>
            )
          )}
        </Box>
      )}
    </Box>
  );
}
