"use client";

/**
 * The agent's instructions editor: a pop-up over the agent page, nearly its
 * full width and the whole screen on a phone, with two steps.
 *
 * Edit instructions: the kit's brief surface (`BriefEditor`: a "## " line
 * drawn as a heading), the sections it holds listed beside it (a picker on
 * a phone) to jump to, and under it whether it is edited and how long it
 * is. Cancel and Review change stay in view in the bar.
 *
 * Review the change: the instructions the agent holds against the draft,
 * line by line, and how many lines each way, and an optional note of what
 * changed, kept as the version's message (`metadata.version.message`),
 * before Save makes a new version; Back to editing keeps the draft. When someone else saved while
 * this was open (the save answered `ETAG_MISMATCH`, and the page read the
 * agent again), it opens here against their version, says who, and keeps
 * the draft, so a line of theirs the draft lacks shows as removed. A save
 * that kept meeting other writes offers Try again; a refused one says why
 * under the change.
 *
 * Versions are not numbered on the wire yet, so the words name "a new
 * version" and "the current version" where the drawing has numbers.
 *
 * Closed, it draws nothing inside its shell, its title included: the
 * title names the agent, and the agent page holds its heading once.
 *
 * Pinned by `__tests__/InstructionsEditor.test.tsx`.
 */

import { useEffect, useId, useMemo, useState } from "react";
import { computeDiff } from "@stigmer/react-core";
import { cn } from "@stigmer/design-tokens";
import { Button } from "../../button/Button.js";
import {
  DialogBody,
  DialogHeader,
  DialogShell,
} from "../../internal/DialogShell.js";
import {
  Field,
  FieldError,
  Select,
  TextInput,
} from "../../internal/form/index.js";
import { Notice } from "../../internal/surface/Notice.js";
import { SpinnerIcon } from "../../internal/SpinnerIcon.js";
import { BriefEditor } from "../brief/BriefEditor.js";
import { SAVING_LINE, type SaveTrouble } from "./EditorFoot.js";

/** Props for {@link InstructionsEditor}. */
export interface InstructionsEditorProps {
  readonly open: boolean;
  readonly agentName: string;
  /** The instructions the agent holds now (read again after a stale save). */
  readonly stored: string;
  /** Who saved the version the agent holds now, for the stale notice. */
  readonly savedBy: string;
  /**
   * How many versions the agent has, and whether the current one is the
   * newest: the save then reads "Save as version 9", and the review "from
   * version 8 to 9". Absent, it reads "a new version".
   */
  readonly versions?: { readonly count: number; readonly currentIsNewest: boolean };
  readonly busy: boolean;
  readonly trouble?: SaveTrouble | null;
  /** Saves the draft with its note (empty when none was written); resolves `true` when it saved. */
  readonly onSave: (text: string, note: string) => Promise<boolean>;
  readonly onClose: () => void;
}

/** A "## " line of the draft: a section, with the line it starts on. */
interface Section {
  readonly title: string;
  readonly line: number;
}

/** The draft's sections, in order. */
export function sectionsOf(text: string): Section[] {
  return text
    .split("\n")
    .flatMap((line, index) =>
      /^## \S/.test(line) ? [{ title: line.slice(3).trim(), line: index }] : [],
    );
}

/** The whole draft against what the agent holds, as lines: one hunk with every line in it. */
export function changeLines(stored: string, draft: string) {
  const ending = (text: string) =>
    text === "" || text.endsWith("\n") ? text : `${text}\n`;
  const hunks = computeDiff(
    ending(stored),
    ending(draft),
    Number.MAX_SAFE_INTEGER,
  );
  const lines = hunks.flatMap((hunk) => hunk.lines);
  return {
    lines,
    added: lines.filter((line) => line.type === "added").length,
    removed: lines.filter((line) => line.type === "removed").length,
  };
}

const plural = (n: number, word: string) =>
  `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`;

/** The instructions pop-up. */
export function InstructionsEditor({
  open,
  agentName,
  stored,
  savedBy,
  versions,
  busy,
  trouble,
  onSave,
  onClose,
}: InstructionsEditorProps) {
  const [draft, setDraft] = useState(stored);
  const [reviewing, setReviewing] = useState(false);
  const [note, setNote] = useState("");
  const [reveal, setReveal] = useState<
    { line: number; turn: number } | undefined
  >(undefined);
  const titleId = useId();
  const draftLabelId = useId();
  const stale = trouble?.kind === "stale";

  // A fresh draft each time it opens.
  useEffect(() => {
    if (open) {
      setDraft(stored);
      setNote("");
      setReviewing(false);
    }
    // The stored text when it opens; a re-read while open keeps the draft.
  }, [open]);
  // A stale save opens the review against the version read again.
  useEffect(() => {
    if (stale) setReviewing(true);
  }, [stale]);

  const sections = useMemo(() => sectionsOf(draft), [draft]);
  const edited = draft !== stored;
  const jump = (line: number) =>
    setReveal((r) => ({ line, turn: (r?.turn ?? 0) + 1 }));
  const save = async () => {
    if (await onSave(draft, note.trim())) onClose();
  };

  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => !next && !busy && onClose()}
      width="4xl"
      aria-labelledby={titleId}
      className="stg:h-dvh stg:max-h-dvh stg:max-w-none stg:rounded-none stg:sm:h-[90vh] stg:sm:max-w-6xl stg:sm:rounded-xl"
    >
      {open && (
        <>
          <DialogHeader
            id={titleId}
            title={
              <>
                <span className="stg:block stg:text-xs stg:font-normal stg:text-muted-foreground">
                  {agentName}
                </span>
                {reviewing ? "Review the change" : "Edit instructions"}
              </>
            }
            hideClose
            actions={
              reviewing ? (
                <>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => setReviewing(false)}
                    disabled={busy}
                  >
                    Back to editing
                  </Button>
                  <Button
                    size="xs"
                    onClick={() => void save()}
                    disabled={busy || !edited}
                    icon={busy ? <SpinnerIcon size={14} /> : undefined}
                  >
                    {trouble?.kind === "conflict"
                      ? "Try again"
                      : versions !== undefined
                        ? `Save as version ${versions.count + 1}`
                        : "Save as a new version"}
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={onClose}
                    disabled={busy}
                  >
                    Cancel
                  </Button>
                  <Button
                    size="xs"
                    onClick={() => setReviewing(true)}
                    disabled={!edited}
                  >
                    Review change
                  </Button>
                </>
              )
            }
            className="stg:border-b stg:border-border stg:pb-4"
          />
          <DialogBody className="stg:min-h-0 stg:flex-1 stg:pb-6">
            {reviewing ? (
              <Review
                stored={stored}
                draft={draft}
                note={note}
                onNote={setNote}
                stale={stale}
                savedBy={savedBy}
                {...(versions !== undefined ? { versions } : {})}
                busy={busy}
                trouble={trouble}
              />
            ) : (
              <div className="stg:flex stg:min-h-0 stg:flex-1 stg:flex-col stg:gap-4 stg:sm:flex-row stg:sm:gap-6">
                <Outline sections={sections} onJump={jump} />
                <div className="stg:flex stg:min-h-0 stg:min-w-0 stg:flex-1 stg:flex-col stg:gap-2">
                  {sections.length === 0 && (
                    <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
                      Write it as you would brief a new colleague: their job,
                      how they work, the rules, and when to ask first.
                    </p>
                  )}
                  <span id={draftLabelId} className="stg:sr-only">
                    Instructions draft
                  </span>
                  <BriefEditor
                    value={draft}
                    onChange={setDraft}
                    labelledBy={draftLabelId}
                    reveal={reveal}
                    className="stg:min-h-60 stg:flex-1"
                  />
                  <p
                    className="stg:m-0 stg:text-xs stg:text-muted-foreground"
                    aria-live="polite"
                  >
                    {`${edited ? "Edited, not saved" : "Not changed yet"} · ${plural(draft.length, "character")}`}
                  </p>
                </div>
              </div>
            )}
          </DialogBody>
        </>
      )}
    </DialogShell>
  );
}

/** The sections, beside the text on a wide screen and a picker on a phone. */
function Outline({
  sections,
  onJump,
}: {
  readonly sections: readonly Section[];
  readonly onJump: (line: number) => void;
}) {
  return (
    <>
      {sections.length > 0 && (
        <div className="stg:sm:hidden">
          <Select
            aria-label="Sections"
            value=""
            onChange={(event) =>
              event.target.value !== "" && onJump(Number(event.target.value))
            }
            size="sm"
          >
            <option value="">Sections</option>
            {sections.map((section) => (
              <option key={section.line} value={section.line}>
                {section.title}
              </option>
            ))}
          </Select>
        </div>
      )}
      <nav
        aria-label="Sections"
        className="stg:hidden stg:w-48 stg:shrink-0 stg:flex-col stg:gap-2 stg:sm:flex"
      >
        <span className="stg:text-xs stg:font-medium stg:text-muted-foreground">
          Sections
        </span>
        {sections.length === 0 ? (
          <span className="stg:text-xs stg:text-muted-foreground">
            No sections yet. A line that starts with ## starts one.
          </span>
        ) : (
          <ul className="stg:m-0 stg:flex stg:list-none stg:flex-col stg:gap-0.5 stg:p-0">
            {sections.map((section) => (
              <li key={section.line}>
                <button
                  type="button"
                  onClick={() => onJump(section.line)}
                  className="stg:w-full stg:cursor-pointer stg:rounded-md stg:px-2 stg:py-1 stg:text-left stg:text-sm stg:text-foreground stg:hover:bg-muted-subtle stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
                >
                  {section.title}
                </button>
              </li>
            ))}
          </ul>
        )}
      </nav>
    </>
  );
}

/** The draft against what the agent holds, line by line. */
function Review({
  stored,
  draft,
  note,
  onNote,
  stale,
  savedBy,
  versions,
  busy,
  trouble,
}: {
  readonly stored: string;
  readonly draft: string;
  readonly note: string;
  readonly onNote: (note: string) => void;
  readonly stale: boolean;
  readonly savedBy: string;
  readonly versions?: { readonly count: number; readonly currentIsNewest: boolean };
  readonly busy: boolean;
  readonly trouble?: SaveTrouble | null;
}) {
  const { lines, added, removed } = useMemo(
    () => changeLines(stored, draft),
    [stored, draft],
  );
  // The current version's number, when it is the newest; the count alone
  // doesn't say which an older current version is.
  const numbered = versions !== undefined && versions.currentIsNewest ? versions.count : undefined;
  const who = savedBy !== "" ? savedBy : "Someone";
  const theirs = savedBy !== "" ? `${savedBy}'s` : "their";
  return (
    <div className="stg:flex stg:w-full stg:max-w-3xl stg:flex-col stg:gap-3">
      {stale && (
        <Notice
          tone="failed"
          headline={`${who} saved a new version while you were editing.`}
        >
          <p className="stg:m-0">
            {`Nothing of yours was saved, and your draft is still here. Below, your draft against ${theirs} version: a line marked − is in theirs and not in yours, so saving would remove it. To keep it, go back to editing and add it.`}
          </p>
        </Notice>
      )}
      {trouble?.kind === "conflict" && (
        <Notice
          tone="failed"
          headline="Not saved: this agent kept changing while your edit was saved."
        >
          <p className="stg:m-0">
            Your draft is still here. Try again saves it.
          </p>
        </Notice>
      )}
      <p className="stg:m-0 stg:text-sm">
        <span className="stg:font-medium stg:text-foreground">
          {numbered !== undefined
            ? `What changes from version ${numbered} to ${numbered + 1}:`
            : "What changes:"}
        </span>{" "}
        <span className="stg:text-muted-foreground">{`${plural(added, "line")} added, ${plural(removed, "line")} removed. ${numbered !== undefined ? `Version ${numbered}` : "The current version"} stays under Versions.`}</span>
      </p>
      <Field label="What did you change?" optional>
        <TextInput
          value={note}
          onChange={(event) => onNote(event.target.value)}
          disabled={busy}
        />
      </Field>
      <div
        className="stg:flex stg:flex-col stg:py-2 stg:text-sm"
        role="list"
        aria-label="The change, line by line"
      >
        {lines.map((line, index) => (
          <div
            key={index}
            role="listitem"
            className={cn(
              "stg:flex stg:gap-3 stg:rounded-sm stg:px-2 stg:py-0.5",
              line.type === "added" && "stg:bg-diff-added-bg",
              line.type === "removed" && "stg:bg-diff-removed-bg",
            )}
          >
            <span
              aria-hidden
              className="stg:w-3 stg:shrink-0 stg:select-none stg:font-mono stg:text-muted-foreground"
            >
              {line.type === "added" ? "+" : line.type === "removed" ? "−" : ""}
            </span>
            <span className="stg:sr-only">
              {line.type === "added"
                ? "Added: "
                : line.type === "removed"
                  ? "Removed: "
                  : ""}
            </span>
            <span className="stg:min-w-0 stg:whitespace-pre-wrap stg:break-words">
              {line.content === "" ? " " : line.content}
            </span>
          </div>
        ))}
      </div>
      {busy && (
        <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
          {SAVING_LINE}
        </p>
      )}
      {trouble?.kind === "refused" && (
        <FieldError>{trouble.message}</FieldError>
      )}
    </div>
  );
}
