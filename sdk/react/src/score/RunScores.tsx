"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";
import type { Score } from "@stigmer/apis/ai/stigmer/agentic/score/v1/api_pb";
import { cn } from "@stigmer/design-tokens";
import { QUIET_PART_REVEAL, QUIET_TEST_CASE_REVEAL } from "../internal/quiet-reveal.js";
import { useInQuietRow } from "../internal/quiet-row-context.js";
import { UNSTYLED_LIST } from "../internal/element-resets.js";
import { MakeTestCasePanel } from "./MakeTestCasePanel.js";
import { TestLine } from "./TestLine.js";
import { wentWrongOf } from "./test-case-view.js";
import { useRunScoresData } from "./RunScoresContext.js";
import { RATING_COMMENT_MAX_LENGTH } from "./rating-input.js";
import { CriterionResult } from "@stigmer/apis/ai/stigmer/agentic/score/v1/enum_pb";
import {
  evalViewOf,
  judgeViewOf,
  runHealthViewOf,
  thumbsOf,
  viewerFeedbackOf,
  type EvalView,
  type JudgeView,
  type RunHealthView,
} from "./score-view.js";
import { useRateRun } from "./useRateRun.js";
import { RUBRIC_LABELS } from "./rubric-labels.js";
import { Button } from "../button/Button.js";
import { FIELD_LABEL_CLASSES, FieldError, SaveButton, SavedNotice, TextArea, useSavedNotice } from "../internal/form/index.js";

/** Props for {@link RunScores}. */
export interface RunScoresProps {
  /** The completed run whose scores the control shows and rates. */
  readonly runId: string;
  /** Additional CSS class names for the root element. */
  readonly className?: string;
}

/**
 * A completed run's scores under its final answer: thumbs up and down with
 * an optional one-line comment, the run-health chip that opens to the
 * reason for each flag ("the last call to post_adjustment failed (step 7)"),
 * and, where the run's agent has AI grading switched on, the judge chip:
 * "Judge: grading…" while the grade is in progress, then "Judge: passed" or
 * "Judge: 1 of 4 failed", which opens to each rubric's reason and the model
 * that graded it. A try of an eval run carries the eval chip ("Eval:
 * passed", "Eval: 1 of 3 failed"), which opens to each check's verdict and
 * reason. A run the platform could not grade says so quietly, with the
 * reason.
 *
 * What a chip or "Make a test case" opens is drawn under the chip line, in
 * the chips' order, then the note a thumb asks for, then an error: never
 * inside the line, so the chips stay on one line. Several may be open at
 * once. While anything is open the block under the line is marked
 * `data-disclosed`, and the answer's quiet row (MessageEntry.tsx) reads
 * the mark to take real room in the conversation and stay shown, so what
 * opened pushes the next message down instead of covering it.
 *
 * "Make a test case", revealed with the thumbs, opens the panel that turns
 * the run into a case the server builds (MakeTestCasePanel.tsx): downloaded
 * as a case folder, or added to the cases of the agent the conversation
 * ran as a new version. Stigmer never writes into the author's repository; a downloaded
 * case is unzipped there by the author.
 *
 * The answer remembers its test (stigmer/stigmer#3690): once the server
 * lists a test made from this answer (RunScoresContext.tsx), the button
 * reads "Open the test" and opens the panel on that test and its newest
 * run, never a blank form, and while the panel is closed a quiet line
 * rests under the answer with the test's state (TestLine.tsx).
 *
 * Under the answer, everything lines up with it (stigmer/stigmer#3741):
 * inside an answer's quiet row (internal/quiet-row-context.ts) the root is
 * `display: contents`, so the chip line sits in the row after Copy and the
 * block under it (the note line, the test line, then what is open, in that
 * order) takes the row's next line, from the answer's left edge across its
 * width. Alone at a turn's foot the root keeps its own column. On an
 * answer rated down the root carries `data-rated-down`, and Make a test
 * case (or Open the test) shows at rest beside the filled thumb.
 *
 * A rated answer says so at rest (stigmer/stigmer#3668): the root carries
 * `data-rated`, which keeps the answer's quiet row shown with the pointer
 * elsewhere (internal/quiet-reveal.ts), the pressed thumb filled and the
 * other one faint; and the viewer's saved note stands under it as one
 * quiet line with Edit, marked `data-noted` so the row takes real room
 * for it. Saving the note waits for the write ("Saving…"), then the kit's
 * "Saved" (internal/form/SaveButton.tsx); a refusal stays, in words.
 *
 * Reads the thread's scores from `MessageThread`'s provider (enabled by its
 * `runScores` prop), so it renders nothing outside one. Each person rates
 * a run once; a second click changes the rating. The buttons are disabled
 * while a write is in flight, so a double click cannot store two ratings.
 *
 * All visual properties flow through `--stgm-*` tokens.
 */
export function RunScores({ runId, className }: RunScoresProps) {
  const data = useRunScoresData();
  const { rateRun, isRating, error } = useRateRun();
  // The rating this view last wrote: shown until the refetch carries it,
  // and the one that counts when the creator stamp cannot be matched.
  const [written, setWritten] = useState<Score | undefined>(undefined);
  const [commentOpen, setCommentOpen] = useState(false);
  const [comment, setComment] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const { saved, showSaved, clearSaved } = useSavedNotice();
  const [open, setOpen] = useState<ReadonlySet<Detail>>(NOTHING_OPEN);
  const baseId = useId();
  const inRow = useInQuietRow();

  if (data === null) return null;

  const scores = data.scoresOf(runId);
  const mine = written ?? viewerFeedbackOf(scores, data.viewer);
  const thumbs = thumbsOf(mine);
  const health = runHealthViewOf(scores);
  const judge = judgeViewOf(scores);
  const evalView = evalViewOf(scores);
  const org = data.orgOf(runId);
  const request = data.requestOf(runId);
  const test = data.testOf(runId);
  const canTest = request !== "" || test !== undefined;

  const savedNote = mine?.spec?.comment ?? "";

  // Resolves whether the write landed; the hook keeps a refusal's error.
  const rate = async (passed: boolean, note: string): Promise<boolean> => {
    try {
      const stored = await rateRun({ org, runId, passed, comment: note });
      setWritten(stored);
      data.refetch();
      return true;
    } catch {
      // The hook keeps the error; the row shows it below.
      return false;
    }
  };

  const onThumb = (passed: boolean): void => {
    setComment(savedNote);
    setCommentOpen(true);
    clearSaved();
    void rate(passed, savedNote);
  };

  const onEditNote = (): void => {
    setComment(savedNote);
    setCommentOpen(true);
    clearSaved();
  };

  // The note rides the thumb it was opened for; the form renders only
  // once a thumb is set, so it hands that thumb in. The box stays open,
  // "Saving…", until the write answers: closed and "Saved" when it lands,
  // open with the refusal in words when it does not.
  const onSubmitComment = async (
    event: FormEvent<HTMLFormElement>,
    passed: boolean,
  ): Promise<void> => {
    event.preventDefault();
    setSavingNote(true);
    const landed = await rate(passed, comment.trim());
    setSavingNote(false);
    if (landed) {
      setCommentOpen(false);
      showSaved();
    }
  };

  const toggle = (detail: Detail): void => {
    // A test is named after the conversation's title: read it again first
    // if the thread has none yet (a new conversation's is written late).
    if (detail === "case" && !open.has("case")) data.refreshTitle();
    setOpen((was) => {
      const next = new Set(was);
      if (!next.delete(detail)) next.add(detail);
      return next;
    });
  };
  const idOf = (detail: Detail): string => `${baseId}-${detail}`;
  // Each detail that is open and has something to show, in the chips' order.
  const details: { readonly detail: Detail; readonly body: ReactNode }[] = [];
  if (open.has("flags") && health.kind === "flagged") details.push({ detail: "flags", body: <HealthDetail view={health} /> });
  if (open.has("judge") && judge.kind === "graded") details.push({ detail: "judge", body: <JudgeDetail view={judge} /> });
  if (open.has("eval") && evalView.kind === "graded") details.push({ detail: "eval", body: <EvalDetail view={evalView} /> });
  if (open.has("case") && canTest) {
    const wentWrong = wentWrongOf(
      thumbs === undefined ? null : { thumbsDown: thumbs === false, comment: mine?.spec?.comment ?? "" },
      judge.kind === "graded"
        ? judge.criteria.map((criterion) => ({ failed: criterion.result === CriterionResult.failed, reason: criterion.reason }))
        : [],
    );
    details.push({
      detail: "case",
      body: (
        <MakeTestCasePanel
          runId={runId}
          org={org}
          request={request}
          agentId={data.agentIdOf(runId)}
          fileIds={data.fileIdsOf(runId)}
          earlierTurns={data.earlierTurnsOf(runId)}
          wentWrong={wentWrong}
          title={data.title}
          existing={test}
          onSaved={data.refetchTests}
          onStarted={data.refetchTests}
          onOpenEvalRun={data.onOpenEvalRun}
          onNavigateToRun={data.onNavigateToRun}
        />
      ),
    });
  }
  const shown = new Set(details.map((entry) => entry.detail));
  const noteShown = commentOpen && thumbs !== undefined;
  const disclosed = details.length > 0 || noteShown || error !== null;
  // The saved note, at rest: under the answer whenever the form is closed.
  const noteLine = !noteShown && thumbs !== undefined && savedNote !== "";
  // The test at rest, while the panel that shows it whole is closed.
  const testLine = test !== undefined && !shown.has("case");
  const control = (detail: Detail) => ({
    open: open.has(detail),
    controls: shown.has(detail) ? idOf(detail) : undefined,
    onToggle: () => toggle(detail),
  });

  return (
    <div
      data-rated={thumbs === undefined ? undefined : ""}
      data-rated-down={thumbs === false ? "" : undefined}
      className={cn(inRow ? "stg:contents" : "stg:flex stg:min-w-0 stg:flex-col stg:gap-1", className)}
    >
      <div className="stg:flex stg:items-center stg:gap-1">
        <ThumbButton
          up
          pressed={thumbs === true}
          rated={thumbs !== undefined}
          disabled={isRating}
          onClick={() => onThumb(true)}
        />
        <ThumbButton
          up={false}
          pressed={thumbs === false}
          rated={thumbs !== undefined}
          disabled={isRating}
          onClick={() => onThumb(false)}
        />
        <HealthChip view={health} {...control("flags")} />
        <JudgeChip view={judge} {...control("judge")} />
        <EvalChip view={evalView} {...control("eval")} />
        {canTest && <MakeTestCaseButton reopens={test !== undefined} {...control("case")} />}
        {/* Last in the line and always mounted once rated, so "Saved" is
            read out when it appears. */}
        {thumbs !== undefined && <SavedNotice saved={saved} className="stg:ml-1" />}
      </div>
      {(noteLine || testLine || disclosed) && (
        // In the row: its own line, from the answer's left edge across its
        // width (the row wraps it there, run/MessageEntry.tsx).
        <div className={cn("stg:flex stg:min-w-0 stg:flex-col stg:gap-2", inRow && "stg:order-1 stg:basis-full")}>
          {noteLine && (
            <p data-noted="" className="stg:text-xs stg:text-muted-foreground">
              Your note: &ldquo;{savedNote}&rdquo;{" "}
              <button
                type="button"
                onClick={onEditNote}
                className="stg:text-foreground stg:underline stg:underline-offset-2 stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
              >
                Edit
              </button>
            </p>
          )}
          {testLine && (
            <TestLine
              test={test}
              org={org}
              agentId={data.agentIdOf(runId)}
              title={data.title}
              onStarted={data.refetchTests}
              onOpenEvalRun={data.onOpenEvalRun}
            />
          )}
          {disclosed && (
            <div data-disclosed="" className="stg:flex stg:flex-col stg:gap-2">
              {details.map(({ detail, body }) => (
                <div key={detail} id={idOf(detail)}>
                  {body}
                </div>
              ))}
              {noteShown && (
                <form
                  onSubmit={(event) => void onSubmitComment(event, thumbs)}
                  className="stg:flex stg:flex-col stg:gap-2"
                >
                  <label htmlFor={`${baseId}-note`} className={FIELD_LABEL_CLASSES}>
                    {thumbs ? "What made this answer good?" : "What was wrong with this answer?"}
                  </label>
                  <TextArea
                    id={`${baseId}-note`}
                    rows={2}
                    value={comment}
                    onChange={(event) => setComment(event.target.value)}
                    maxLength={RATING_COMMENT_MAX_LENGTH}
                    placeholder="Optional"
                    disabled={savingNote}
                  />
                  <div className="stg:flex stg:items-center stg:gap-2">
                    <SaveButton size="xs" saving={savingNote} saved={false} disabled={isRating} />
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      disabled={savingNote}
                      onClick={() => setCommentOpen(false)}
                    >
                      Cancel
                    </Button>
                  </div>
                </form>
              )}
              {error !== null && (
                <FieldError>
                  {error.message}
                </FieldError>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** What a run's scores can open under their chip line. */
type Detail = "flags" | "judge" | "eval" | "case";

const NOTHING_OPEN: ReadonlySet<Detail> = new Set();

/** A chip's or the test case button's part in what is open: whether its detail is, the id of the detail it shows, and its toggle. */
interface DisclosureProps {
  readonly open: boolean;
  /** The id of the detail it opened, only while that detail is drawn. */
  readonly controls: string | undefined;
  readonly onToggle: () => void;
}

const DETAIL_LIST_CLASSES = "stg:flex stg:flex-col stg:gap-0.5 stg:text-xs stg:text-muted-foreground";

const QUIET_BUTTON_CLASSES = cn(
  "stg:inline-flex stg:h-6 stg:w-6 stg:items-center stg:justify-center stg:rounded-md stg:transition",
  "stg:hover:text-muted-foreground stg:hover:bg-accent-hover",
  "stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring",
  "stg:disabled:cursor-not-allowed",
);

/**
 * A thumb. Pressed, it is filled and always shown; the other thumb of a
 * rated answer stays shown too, faint, so the rating reads as a choice
 * between two; an unrated answer's thumbs show with their row's reveal.
 */
function ThumbButton({
  up,
  pressed,
  rated,
  disabled,
  onClick,
}: {
  readonly up: boolean;
  readonly pressed: boolean;
  readonly rated: boolean;
  readonly disabled: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={up ? "Good answer" : "Bad answer"}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        QUIET_BUTTON_CLASSES,
        pressed
          ? "stg:text-foreground"
          : cn("stg:text-muted-foreground-subtle", !rated && QUIET_PART_REVEAL),
      )}
    >
      <ThumbIcon up={up} filled={pressed} />
    </button>
  );
}

const CHIP_CLASSES = cn(
  "stg:ml-1 stg:inline-flex stg:h-6 stg:items-center stg:rounded-full stg:border stg:border-border stg:px-2 stg:text-xs",
  "stg:hover:bg-accent-hover stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring",
);

function HealthChip({ view, open, controls, onToggle }: { readonly view: RunHealthView } & DisclosureProps) {
  if (view.kind === "pending" || view.kind === "healthy") return null;
  if (view.kind === "not-graded") {
    return (
      <span className="stg:ml-1 stg:text-xs stg:text-muted-foreground">
        Not graded{view.reason !== "" ? `: ${view.reason}` : ""}
      </span>
    );
  }
  // Narrowed to "flagged": a kind added to the union fails to compile here.
  const label = `${view.flags.length} ${view.flags.length === 1 ? "flag" : "flags"}`;
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      className={cn(CHIP_CLASSES, "stg:text-status-degraded")}
    >
      {label}
    </button>
  );
}

/** Each flag's reason (its name where it gave none), opened from the health chip. */
function HealthDetail({ view }: { readonly view: Extract<RunHealthView, { kind: "flagged" }> }) {
  return (
    <ul className={cn(UNSTYLED_LIST, DETAIL_LIST_CLASSES)}>
      {view.flags.map((flag) => (
        <li key={flag.name}>
          {flag.reason !== "" ? flag.reason : flag.name}
        </li>
      ))}
    </ul>
  );
}

const RESULT_LABELS: Readonly<Record<CriterionResult, string>> = {
  [CriterionResult.unspecified]: "",
  [CriterionResult.passed]: "passed",
  [CriterionResult.failed]: "failed",
  [CriterionResult.not_applicable]: "not applicable",
};

function JudgeChip({ view, open, controls, onToggle }: { readonly view: JudgeView } & DisclosureProps) {
  if (view.kind === "none") return null;
  if (view.kind === "grading") {
    return (
      <span
        role="status"
        className="stg:ml-1 stg:text-xs stg:text-muted-foreground"
      >
        Judge: grading…
      </span>
    );
  }
  if (view.kind === "not-graded") {
    return (
      <span className="stg:ml-1 stg:text-xs stg:text-muted-foreground">
        Judge: not graded{view.reason !== "" ? `: ${view.reason}` : ""}
      </span>
    );
  }
  // Narrowed to "graded": a kind added to the union fails to compile here.
  const label = view.passed
    ? "Judge: passed"
    : `Judge: ${view.failed} of ${view.criteria.length} failed`;
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      className={cn(CHIP_CLASSES, view.passed ? "stg:text-muted-foreground" : "stg:text-status-degraded")}
    >
      {label}
    </button>
  );
}

/** Each rubric's verdict and reason, and the model that graded them, opened from the judge chip. */
function JudgeDetail({ view }: { readonly view: Extract<JudgeView, { kind: "graded" }> }) {
  return (
    <ul className={cn(UNSTYLED_LIST, DETAIL_LIST_CLASSES)}>
      {view.criteria.map((criterion) => (
        <li key={criterion.name}>
          {RUBRIC_LABELS[criterion.name] ?? criterion.name}:{" "}
          {RESULT_LABELS[criterion.result]}
          {criterion.reason !== "" ? ` — ${criterion.reason}` : ""}
        </li>
      ))}
      {view.model !== "" && (
        <li className="stg:text-muted-foreground">
          Graded by {view.model}
        </li>
      )}
    </ul>
  );
}

function EvalChip({ view, open, controls, onToggle }: { readonly view: EvalView } & DisclosureProps) {
  if (view.kind === "none") return null;
  if (view.kind === "not-graded") {
    return (
      <span className="stg:ml-1 stg:text-xs stg:text-muted-foreground">
        Eval: not graded{view.reason !== "" ? `: ${view.reason}` : ""}
      </span>
    );
  }
  // Narrowed to "graded": a kind added to the union fails to compile here.
  const label = view.passed
    ? "Eval: passed"
    : `Eval: ${view.failed} of ${view.criteria.length} failed`;
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      className={cn(CHIP_CLASSES, view.passed ? "stg:text-muted-foreground" : "stg:text-status-degraded")}
    >
      {label}
    </button>
  );
}

/** Each check's verdict and reason, opened from the eval chip. */
function EvalDetail({ view }: { readonly view: Extract<EvalView, { kind: "graded" }> }) {
  return (
    <ul className={cn(UNSTYLED_LIST, DETAIL_LIST_CLASSES)}>
      {view.criteria.map((criterion) => (
        <li key={criterion.name}>
          {criterion.name}: {RESULT_LABELS[criterion.result]}
          {criterion.reason !== "" ? ` — ${criterion.reason}` : ""}
        </li>
      ))}
    </ul>
  );
}

/**
 * Opens and closes the run's "Make a test case" panel, read "Open the test"
 * once a test was made from the answer, and then shown at rest beside the
 * test's line. Its label is a line a person reads,
 * so it takes the muted text tone held to 4.5:1, never the subtle caption
 * tone the thumbs' icons use: shown with the row, at rest on an answer
 * rated down, and always on a touch screen, it has to read in both themes.
 */
function MakeTestCaseButton({ open, controls, onToggle, reopens }: DisclosureProps & { readonly reopens: boolean }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      className={cn(
        "stg:ml-1 stg:inline-flex stg:h-6 stg:items-center stg:rounded-md stg:px-2 stg:text-xs stg:transition",
        "stg:hover:bg-accent-hover stg:hover:text-foreground",
        "stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring stg:text-muted-foreground",
        // A test made from the answer is a state at rest, as its line under
        // the answer is: "Open the test" shows with it.
        !open && !reopens && QUIET_TEST_CASE_REVEAL,
      )}
    >
      {reopens ? "Open the test" : "Make a test case"}
    </button>
  );
}

function ThumbIcon({ up, filled }: { readonly up: boolean; readonly filled: boolean }) {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={up ? undefined : "stg:rotate-180"}
    >
      <path d="M7 10v12" />
      <path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z" />
    </svg>
  );
}
