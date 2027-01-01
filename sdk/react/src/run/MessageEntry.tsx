"use client";

import { memo, useId, useMemo, useState, type ReactNode } from "react";
import { Streamdown } from "streamdown";
import type { InteractionMode } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import type { ThreadMessage } from "@stigmer/react-core";
import type { Turn } from "@stigmer/client";
import { CodeBlock } from "../internal/CodeBlock.js";
import { highlightToReact } from "../internal/code-highlight.js";
import { cn } from "@stigmer/design-tokens";
import { QUIET_ROW_GROUP, QUIET_ROW_REVEAL } from "../internal/quiet-reveal.js";
import { InQuietRowContext } from "../internal/quiet-row-context.js";
import {
  MARKDOWN_COMPONENTS,
  unwrapEnclosingMarkdownFence,
} from "../internal/markdown-components.js";
import { InteractionModeBadge } from "./InteractionModeBadge.js";
import {
  MessageFiles,
  type MessageFileView,
} from "./MessageFiles.js";
import { PlanDocumentMessage } from "./PlanDocumentMessage.js";
import { useRenderTracer } from "../internal/dev/index.js";
import { IconButton } from "../button/IconButton.js";
import { SpinnerIcon } from "../internal/SpinnerIcon.js";
import { ThreadCardBody, ThreadCardHeader, ThreadCardShell } from "../internal/thread-card/ThreadCardShell.js";
import { useCopyFeedback } from "../internal/useCopyFeedback.js";
import { MessageActionBar } from "./MessageActionBar.js";
import type { MessageAction, MessageInfo } from "./message-actions.js";

export type { ThreadMessage, UserMessageItem } from "@stigmer/react-core";

/** Props for {@link MessageEntry}. */
export interface MessageEntryProps {
  /** The message to render. */
  readonly message: ThreadMessage;
  /** Validated data for a finished turn's final answer, when requested by
   * the app. Rendered as JSON rather than interpreting its strings as Markdown:
   * in place of the message when its text is only that data, under it otherwise. */
  readonly structuredOutput?: Turn["structuredOutput"];
  /** Additional CSS class names for the root container. */
  readonly className?: string;
  /**
   * When provided on a person's message, a hover-revealed "Edit" button
   * appears on the bubble. Clicking it invokes this callback — the session
   * chat uses it to stop the in-flight turn and pre-fill the composer with
   * this message for editing. Ignored for other messages.
   */
  readonly onEdit?: () => void;
  /**
   * Renders an agent message as a first-class plan document
   * ({@link PlanDocumentMessage}) instead of a chat bubble. Set by the thread
   * builder only on the NO-PLAN-FILE fallback path: a completed Plan turn that
   * never published `plan.md` (older runs, failed upload) keeps its
   * plan inline — the message is the only copy of the plan. A turn that
   * returned the plan File collapses the message into the compact plan card
   * instead (the document lives in the panel's plan tab). Ignored for other
   * messages.
   */
  readonly isPlanDocument?: boolean;
  /**
   * The turn's interaction mode, stamped by the thread builder on the
   * person's message. Renders the {@link InteractionModeBadge} for
   * non-default modes (a "Plan" pill), so the transcript reads unambiguously
   * after mode switches. Ignored for other messages.
   */
  readonly interactionMode?: InteractionMode;
  /**
   * The files sent with the turn's message, stamped by the thread builder on a
   * person's message from the run's `status.messageFiles` (or the pending
   * submit context). Renders as a {@link MessageFiles} row above the
   * prose. Ignored for other messages.
   *
   * A `MessageEntry` slot override that delegates to the built-in inherits
   * file rendering; one that ignores this prop renders text only.
   */
  readonly files?: readonly MessageFileView[];
  /**
   * The run the files were sent with — enables their byte-backed
   * affordances (image previews, document downloads), each link minted
   * from the File when it is needed.
   * Absent on the optimistic pending bubble, where the files render as
   * inert chips until the real run record replaces it.
   */
  readonly runId?: string;
  /**
   * Extra controls for an agent message's quiet actions row, rendered
   * beside copy once the message settles. The thread passes a completed
   * run's `RunScores` here on its final answer. Ignored for other
   * message types.
   */
  readonly actions?: ReactNode;
  /**
   * What the thread knows about this message: whose it is, whether it is
   * its turn's final answer, its run and session. Set on a person's
   * message in the session's log and on every settled agent message; absent
   * on thinking, notes, a plan document, a message still streaming, and a
   * message not in the log yet (queued, sending or unsent). A slot that
   * draws its own bubble reads it, for example to build its own right-click
   * menu.
   */
  readonly messageInfo?: MessageInfo;
  /**
   * The host's actions for this message (`messageActions` on the thread),
   * as data. The built-in entry draws them after Copy (and the scores, and
   * Edit); a slot that wraps the built-in passes them on, and one that
   * draws its own bubble draws them its own way.
   */
  readonly messageActions?: readonly MessageAction[];
}

/**
 * Renders a single message in the conversation thread.
 *
 * - `user` — a person's message: plain text with muted background
 * - `message` — an agent message, markdown-rendered via Streamdown with
 *   block-level memoization and streaming-aware incomplete-syntax healing
 *   while it is still being written (`live`)
 * - `thinking` — collapsible thinking block with subdued styling,
 *   collapsed by default showing a brief summary
 * - `note` — a line the platform added in its own voice: small muted text
 *
 * Wrapped in `React.memo` — the session fold keeps an unchanged message's
 * reference, so completed messages skip re-renders entirely during
 * streaming.
 *
 * Purely presentational — no data fetching, no state.
 * All visual properties flow through `--stgm-*` tokens.
 *
 * @example
 * ```tsx
 * function Message({ message }: { message: ThreadMessage }) {
 *   return <MessageEntry message={message} />;
 * }
 * ```
 */
export const MessageEntry = memo(function MessageEntry({
  message,
  structuredOutput,
  className,
  onEdit,
  isPlanDocument,
  interactionMode,
  files,
  runId: executionId,
  actions,
  messageActions = NO_ACTIONS,
}: MessageEntryProps) {
  useRenderTracer("MessageEntry", {
    messageType: message.kind,
    contentLength: message.text.length,
    isStreaming: message.kind !== "user" && message.kind !== "note" && message.live,
  });

  switch (message.kind) {
    case "user":
      return (
        <HumanMessage
          content={message.text}
          className={className}
          onEdit={onEdit}
          interactionMode={interactionMode}
          files={files}
          executionId={executionId}
          messageActions={messageActions}
        />
      );
    case "message":
      // A completed Plan turn's plan is a document, not a bubble. The flag is
      // only ever set on a settled message, so the streaming path is untouched.
      if (isPlanDocument) {
        return (
          <PlanDocumentMessage content={message.text} className={className} />
        );
      }
      return (
        <AiMessage
          content={message.text}
          structuredOutput={structuredOutput}
          isStreaming={message.live}
          className={className}
          actions={actions}
          messageActions={messageActions}
        />
      );
    case "thinking":
      return (
        <ThinkingMessage
          content={message.text}
          isStreaming={message.live}
          className={className}
        />
      );
    case "note":
      return <SystemMessage content={message.text} className={className} />;
  }
});

function HumanMessage({
  content,
  className,
  onEdit,
  interactionMode,
  files,
  executionId,
  messageActions,
}: {
  content: string;
  className?: string;
  onEdit?: () => void;
  interactionMode?: InteractionMode;
  files?: readonly MessageFileView[];
  executionId?: string;
  messageActions: readonly MessageAction[];
}) {
  return (
    <div
      role="article"
      aria-label="User message"
      className={cn(
        "stg:group stg:relative stg:ms-auto stg:w-fit stg:max-w-[80%] stg:rounded-lg stg:bg-muted-subtle stg:px-4 stg:py-3",
        className,
      )}
    >
      {/* The evidence a file rode with this turn (#372) — above the prose,
          mirroring the composer's chips-above-input layout. */}
      {files && files.length > 0 && (
        <MessageFiles
          files={files}
          runId={executionId}
          className="stg:mb-2"
        />
      )}
      <p className="stg:text-sm stg:text-foreground stg:whitespace-pre-wrap">
        {/* The mode's tag leads the message's first line, and only for a
            non-default mode (a "Plan" tag), so ordinary Agent turns carry
            no extra chrome. */}
        {interactionMode !== undefined && <InteractionModeBadge mode={interactionMode} />}
        {content}
      </p>
      {/* The hover-revealed action cluster on the bubble's shoulder: copy is
          always offered (the message text is the content), edit only when the
          host wired the callback, then the host's own actions. */}
      <div className="stg:absolute stg:-top-2.5 stg:-right-2.5 stg:flex stg:gap-1">
        <CopyMessageButton text={content} variant="bubble" />
        {onEdit && (
          <IconButton
            variant="outline"
            size="xs"
            label="Edit message"
            icon={<EditIcon />}
            onClick={onEdit}
            className={BUBBLE_ACTION_CLASSES}
          />
        )}
        <MessageActionBar actions={messageActions} variant="bubble" controlClassName={BUBBLE_ACTION_CLASSES} />
      </div>
    </div>
  );
}

/**
 * The Build-from-plan turn's user entry: a compact pill in the user-turn
 * position (right-aligned, like the prompt bubble it replaces) carrying the
 * plan glyph and the turn's short label. Deliberately not editable — the
 * label is not user prose to rephrase; refining the plan happens in the plan
 * document, and the build is re-triggered from its card.
 */
function EditIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

function AiMessage({
  content,
  structuredOutput,
  isStreaming,
  className,
  actions,
  messageActions,
}: {
  content: string;
  structuredOutput?: Turn["structuredOutput"];
  isStreaming: boolean;
  className?: string;
  actions?: ReactNode;
  messageActions: readonly MessageAction[];
}) {
  useRenderTracer("AiMessage", { contentLength: content.length, isStreaming });

  // A model that wraps its whole reply in a ```markdown fence (Plan-mode plans
  // most often) would otherwise render as one flat code block. Unwrap it here,
  // at the render seam, so the transcript stays faithful to what the agent sent.
  // A message that is only the structured output is drawn once, as the JSON
  // block; any other text stays, with the block under it.
  const prose = useMemo(
    () => (structuredOutput !== undefined && isOnlyJson(content, structuredOutput) ? "" : unwrapEnclosingMarkdownFence(content)),
    [content, structuredOutput],
  );
  const json = useMemo(
    () => (structuredOutput === undefined ? undefined : JSON.stringify(structuredOutput, null, 2)),
    [structuredOutput],
  );
  // What the reader sees, for Copy: under prose the JSON is fenced, so the
  // whole stays valid Markdown.
  const shown = json === undefined ? prose : prose === "" ? json : `${prose}\n\n\`\`\`json\n${json}\n\`\`\``;

  return (
    <div
      role="article"
      aria-label="AI response"
      aria-busy={isStreaming}
      className={cn("stg:group stg:relative stg:pt-3 stg:pb-4", className)}
    >
      {(json === undefined || prose !== "") && (
        <div className="stgm-prose">
          <Streamdown
            components={MARKDOWN_COMPONENTS}
            isAnimating={isStreaming}
            caret="block"
          >
            {prose}
          </Streamdown>
        </div>
      )}
      {json !== undefined && <StructuredAnswer json={json} className={prose !== "" ? "stg:mt-3" : undefined} />}
      {/* The quiet per-message actions (issue #278), at the answer's foot in
          the room the answer's own bottom padding and the thread's gap
          already leave, so they reserve no row and the next part sits where
          the drawing puts it. The room, from the answer's last line down:
          its 16px bottom padding and the thread's 16px gap (MessageThread's
          `gap-4`) hold the 24px row 12px below the answer's edge
          (`-bottom-3`), so 4px stays clear above the row and 4px below it,
          the kit's smallest gap between separate things: an answer that
          ends in a table's border, and a tool card's border after it, sit
          clear of the row (stigmer/stigmer#3579). A change to the padding,
          the gap, the offset or the row's 24px moves that room. Each
          control in the row is the row's 24px, never taller (an `xs` icon
          button is 28px), so none reaches past it. Shown on hover or keyboard focus, and always
          where there is no hover (a touch screen). They appear only once the
          message settles — a streaming message's text is still changing, so
          a copy would race the content. Copies the display markdown
          (fence-unwrapped) and the structured output, i.e. what the reader
          sees. The host's own actions follow Copy and the scores; while one
          of the row's menus is open (its trigger marked open), the row stays
          shown, since the menu takes the focus out of the row. */}
      {!isStreaming && shown.trim().length > 0 && (
        <div className={QUIET_ROW_CLASSES}>
          <CopyMessageButton text={shown} variant="quiet" />
          <InQuietRowContext.Provider value={true}>{actions}</InQuietRowContext.Provider>
          <MessageActionBar actions={messageActions} variant="quiet" controlClassName={QUIET_ACTION_CLASSES} />
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Per-message copy affordance (issue #278)
// ---------------------------------------------------------------------------

/** No host actions: one shared empty list, so an entry without them keeps its memo. */
const NO_ACTIONS: readonly MessageAction[] = [];

// The agent message's quiet row: revealed on hover, on keyboard focus, while
// one of its menus is open, and always where there is no hover. While the
// host's actions have something open under them (marked `data-disclosed`,
// as RunScores marks its details), the row leaves its floating strip: it
// takes real room under the answer, so what opened pushes the next message
// down instead of covering it, and stays shown while it is read. A line
// kept under the answer at rest (marked `data-noted`: the viewer's saved
// note, the test made from the answer) takes the same real room. Taking
// room, the row wraps: its first line stays Copy, the scores' chips and the
// host's actions, and what opened or rests under them takes the next line,
// from the answer's left edge across its width (stigmer/stigmer#3741), as
// RunScores hands its block to the row (internal/quiet-row-context.ts).
// The states it shows in, and its parts with it, are internal/quiet-reveal.ts's.
const QUIET_ROW_CLASSES = cn(
  QUIET_ROW_GROUP,
  "stg:absolute stg:-bottom-3 stg:left-0 stg:flex stg:h-6 stg:items-center stg:gap-1 stg:transition-opacity",
  QUIET_ROW_REVEAL,
  "stg:has-[[data-disclosed]]:static stg:has-[[data-disclosed]]:h-auto stg:has-[[data-disclosed]]:flex-wrap stg:has-[[data-disclosed]]:gap-y-2",
  "stg:has-[[data-noted]]:static stg:has-[[data-noted]]:h-auto stg:has-[[data-noted]]:flex-wrap stg:has-[[data-noted]]:gap-y-2",
);

// The floating circular action on a human bubble's shoulder — shared by the
// copy and edit buttons and the host's actions so the cluster reads as one
// control family. An outlined IconButton, round and lifted, revealed on
// hover or focus, and while the cluster's menu is open.
const BUBBLE_ACTION_CLASSES = cn(
  "stg:rounded-full stg:text-muted-foreground stg:shadow-sm stg:transition",
  "stg:hover:text-foreground",
  "stg:opacity-0 stg:group-hover:opacity-100 stg:focus-visible:opacity-100 stg:group-has-[[data-popup-open]]:opacity-100",
);

// The quiet in-flow variant for AI prose: a ghost IconButton one contrast
// step below the reading text (`muted-foreground-subtle`, rising to
// `muted-foreground` on hover) — findable when wanted, invisible while
// reading. The same hover/focus reveal keeps both variants keyboard-reachable.
// Revealed with the row it sits in (the answer's acts), not on its own.
// The row's own controls (Copy, the host's actions and their menu) take the
// row's 24px, the size the scores' buttons are (RunScores.tsx), so none
// reaches past the row into the room kept clear above and below it.
const QUIET_ACTION_CLASSES = cn("stg:size-6 stg:text-muted-foreground-subtle stg:transition", "stg:hover:text-muted-foreground");

/** A whole message that is one fenced block, whatever its language tag; group 2 is the body. */
const ONLY_FENCE_RE = /^(`{3,})[^`\n]*\n([\s\S]*?)\n\1$/;

/** Whether a message's text is nothing but `value` as JSON, bare or in one fence. */
function isOnlyJson(text: string, value: unknown): boolean {
  const trimmed = text.trim();
  try {
    return sameJson(JSON.parse(ONLY_FENCE_RE.exec(trimmed)?.[2] ?? trimmed), value);
  } catch {
    return false;
  }
}

/** Equal as JSON values: the order of an object's keys does not matter, a list's order does. */
function sameJson(a: unknown, b: unknown): boolean {
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = Object.entries(a);
  const right = new Map<string, unknown>(Object.entries(b));
  return left.length === right.size && left.every(([key, item]) => right.has(key) && sameJson(item, right.get(key)));
}

/** The structured output as a block that folds. `json` is the turn's data
 * written out with an indent, not the agent's own text, and is never read as
 * Markdown; the kit's highlighter and keyboard-scrollable block draw it. */
function StructuredAnswer({ json, className }: { readonly json: string; readonly className?: string }) {
  const [open, setOpen] = useState(true);
  const regionId = useId();
  const highlighted = useMemo(() => highlightToReact(json, "json") ?? json, [json]);
  return (
    <div className={cn("stg:overflow-hidden stg:rounded-lg stg:border stg:border-border stg:bg-card", className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={regionId}
        onClick={() => setOpen((was) => !was)}
        className="stg:flex stg:w-full stg:items-center stg:gap-2 stg:px-3 stg:py-2 stg:text-left stg:text-sm stg:hover:bg-muted-subtle stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-inset stg:focus-visible:ring-ring"
      >
        <svg aria-hidden="true" viewBox="0 0 16 16" className={cn("stg:h-3 stg:w-3 stg:shrink-0 stg:text-muted-foreground stg:transition-transform", open && "stg:rotate-90")}>
          <path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Structured output
      </button>
      <div id={regionId} hidden={!open}>
        <CodeBlock label="Structured output JSON" className="stg:max-h-96 stg:overflow-y-auto stg:border-t stg:border-border-muted stg:px-3 stg:py-2">
          {highlighted}
        </CodeBlock>
      </div>
    </div>
  );
}

/**
 * The per-message copy control: writes the message's text to the clipboard
 * and flips to a check for the feedback window. `variant` selects the visual
 * home — `"bubble"` joins the human bubble's floating action cluster,
 * `"quiet"` sits in the agent message's reserved actions row.
 */
function CopyMessageButton({
  text,
  variant,
}: {
  text: string;
  variant: "bubble" | "quiet";
}) {
  const { copy, copied } = useCopyFeedback();
  return (
    <IconButton
      variant={variant === "bubble" ? "outline" : "ghost"}
      size="xs"
      label={copied ? "Copied" : "Copy message"}
      icon={copied ? <CheckIcon /> : <CopyMessageIcon />}
      onClick={() => void copy(text)}
      className={variant === "bubble" ? BUBBLE_ACTION_CLASSES : QUIET_ACTION_CLASSES}
    />
  );
}

function CopyMessageIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

/**
 * A thought, as a quiet step line: "Thinking" (a 12px spinner, the live
 * sweep) while the stream holds it open, "Thought" once it is stored, and
 * the whole thought on the line's rail when opened. No duration: a thought
 * records one time only, so its length would be a guess.
 */
function ThinkingMessage({
  content,
  isStreaming,
  className,
}: {
  content: string;
  isStreaming: boolean;
  className?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const hasContent = content.trim().length > 0;

  if (!hasContent && !isStreaming) return null;

  const label = isStreaming ? "Thinking" : "Thought";

  return (
    <div role="article" aria-label="Model thinking" className={className}>
      <ThreadCardShell variant="quiet">
        {/* A quiet line, led by its chevron; while it streams its spinner
            leads in the chevron's place. */}
        <ThreadCardHeader
          gesture={hasContent ? { kind: "expand", expanded, onToggle: () => setExpanded((v) => !v), label } : { kind: "none" }}
          chevron={isStreaming ? "none" : "lead"}
        >
          {isStreaming && <SpinnerIcon size={12} className="stg:shrink-0 stg:text-muted-foreground stg:motion-reduce:animate-none" />}
          {/* Live reasoning carries the ambient-liveness sweep (stigmer#277):
              the words themselves signal activity, not just the spinner. */}
          <span className={cn("stg:min-w-0 stg:flex-1 stg:truncate stg:text-muted-foreground", isStreaming && "stgm-shimmer-label")}>{label}</span>
        </ThreadCardHeader>
        {expanded && hasContent && (
          <ThreadCardBody rail>
            <p className="stg:m-0 stg:whitespace-pre-wrap stg:text-sm stg:text-muted-foreground">
              {content}
              {isStreaming && (
                <span
                  className="stg:ml-0.5 stg:inline-block stg:h-[0.8em] stg:w-[2px] stg:animate-pulse stg:bg-muted-foreground stg:align-text-bottom"
                  aria-hidden="true"
                />
              )}
            </p>
          </ThreadCardBody>
        )}
      </ThreadCardShell>
    </div>
  );
}

function SystemMessage({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  return (
    <div
      role="article"
      aria-label="System message"
      className={cn("stg:py-2", className)}
    >
      <p className="stg:text-xs stg:text-muted-foreground stg:italic">{content}</p>
    </div>
  );
}

