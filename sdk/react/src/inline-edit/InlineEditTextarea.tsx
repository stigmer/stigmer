"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@stigmer/design-tokens";
import type { InlineEditBaseProps } from "./types.js";
import { useInlineDraft } from "./useInlineDraft.js";
import { Button } from "../button/Button.js";
import { FieldError, TextArea } from "../internal/form/index.js";
import { isImeComposition } from "../internal/ime.js";
import { CodeBlock } from "../internal/CodeBlock.js";
import { BoundedContent } from "../internal/BoundedContent.js";

/** Props for {@link InlineEditTextarea}. */
export interface InlineEditTextareaProps extends InlineEditBaseProps {
  /** Current field value. */
  readonly value: string;
  /** Called with the new value when the user confirms. */
  readonly onSave: (newValue: string) => Promise<boolean>;
  /** Placeholder shown when value is empty. */
  readonly placeholder?: string;
  /** Optional client-side validation. */
  readonly validate?: (value: string) => string | null;
  /** Minimum rows for the textarea. @default 3 */
  readonly minRows?: number;
  /**
   * A Tailwind `max-h-*` class that bounds the read view: text taller than it
   * fades out at the bottom with "Show more" under it, and opens in place.
   * The fade ends in the card colour, so pass it where the field sits on a
   * card. Editing is never bounded: the editor grows with the draft.
   * Omit it to show the whole value. The kit's stylesheet ships the heights
   * the kit itself uses (`stg:max-h-20`, `stg:max-h-48`, `stg:max-h-80`);
   * any other class must come from the host's own Tailwind build.
   */
  readonly collapsedHeight?: string;
  /**
   * Open in the editor when it mounts, for a field whose own pencil sits
   * elsewhere (the agent's overview mounts the editor in place of the read
   * view it draws). Pair it with `onClose`.
   */
  readonly startOpen?: boolean;
  /** Called when the editor closes: after a save, a confirm with nothing changed, or Cancel. */
  readonly onClose?: () => void;
}

/**
 * Click-to-edit multiline text field.
 *
 * In read mode, renders the value as preformatted text; with
 * `collapsedHeight`, long text is bounded with a fade and "Show more" /
 * "Show less" (the toggle sits beside the field, never inside it). On click,
 * opens a textarea with confirm/cancel. Ctrl+Enter confirms.
 *
 * The draft is seeded from `value` when editing opens. While the editor is
 * open, a draft the user has edited keeps their text if `value` changes, and
 * an untouched draft follows the new `value`.
 */
export function InlineEditTextarea({
  value,
  onSave,
  placeholder = "Click to edit",
  validate,
  minRows = 3,
  collapsedHeight,
  startOpen = false,
  onClose,
  disabled,
  isSaving,
  error,
  className,
}: InlineEditTextareaProps) {
  const [localError, setLocalError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const { isEditing, setIsEditing, draft, setDraft, startEditing } =
    useInlineDraft(value, textareaRef, { caretAtEnd: true });

  const handleEdit = useCallback(() => {
    setLocalError(null);
    startEditing();
  }, [startEditing]);

  // Opened by a pencil outside the field: open once, on mount.
  const [opened, setOpened] = useState(false);
  if (startOpen && !opened) {
    setOpened(true);
    startEditing();
  }

  // Auto-resize textarea
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${ta.scrollHeight}px`;
  }, [draft, isEditing]);

  const handleConfirm = useCallback(async () => {
    if (draft === value) {
      setIsEditing(false);
      onClose?.();
      return;
    }
    if (validate) {
      const err = validate(draft);
      if (err) {
        setLocalError(err);
        return;
      }
    }
    const ok = await onSave(draft);
    if (ok) {
      setIsEditing(false);
      onClose?.();
    }
  }, [draft, value, validate, onSave, setIsEditing, onClose]);

  const handleCancel = useCallback(() => {
    setIsEditing(false);
    setDraft(value);
    setLocalError(null);
    onClose?.();
  }, [value, setIsEditing, setDraft, onClose]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      // Ctrl/Cmd+Enter that accepts an input-method candidate belongs to the
      // input method (stigmer/stigmer#4478).
      if (isImeComposition(e)) return;
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        handleConfirm();
      } else if (e.key === "Escape") {
        handleCancel();
      }
    },
    [handleConfirm, handleCancel],
  );

  const displayError = localError || error;

  if (disabled || !isEditing) {
    const display = (
      <button
        type="button"
        onClick={() => { if (!disabled) handleEdit(); }}
        disabled={disabled}
        className={cn(
          "stg:w-full stg:rounded-md stg:px-2 stg:py-1.5 stg:text-left stg:transition-colors",
          !disabled && "stg:hover:bg-accent-hover stg:cursor-pointer",
          disabled && "stg:cursor-default",
          "stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-inset stg:focus-visible:ring-ring",
        )}
      >
        <div className="stg:flex stg:items-start stg:justify-between stg:gap-2">
          <CodeBlock
            size="sm"
         
            wrap
            className={cn("stg:min-w-0", !value && "stg:text-muted-foreground stg:italic stg:font-sans")}
          >
            {value || placeholder}
          </CodeBlock>
          {!disabled && (
            <PencilIcon className="stg:mt-0.5 stg:size-3 stg:shrink-0 stg:text-muted-foreground stg:opacity-0 stg:transition-opacity stg:group-hover/inline-edit:opacity-100" />
          )}
        </div>
      </button>
    );
    return (
      <div className={cn("stg:group/inline-edit", className)}>
        {collapsedHeight === undefined ? (
          display
        ) : (
          <BoundedContent maxHeightClass={collapsedHeight} surface="card">
            {display}
          </BoundedContent>
        )}
      </div>
    );
  }

  return (
    <div className={cn("stg:flex stg:flex-col stg:gap-1.5", className)}>
      <TextArea
        size="xs"
        ref={textareaRef}
        value={draft}
        onChange={(e) => { setDraft(e.target.value); setLocalError(null); }}
        onKeyDown={handleKeyDown}
        disabled={isSaving}
        placeholder={placeholder}
        rows={minRows}
        className="stg:w-full stg:resize-y stg:font-mono"
        invalid={Boolean(displayError)}
      />
      <div className="stg:flex stg:items-center stg:justify-between">
        <span className="stg:text-2xs stg:text-muted-foreground">
          {isSaving ? "Saving…" : "Ctrl+Enter to save, Escape to cancel"}
        </span>
        <div className="stg:flex stg:items-center stg:gap-1.5">
          <Button variant="outline" size="xs" onClick={handleCancel} disabled={isSaving}>
            Cancel
          </Button>
          <Button size="xs" onClick={handleConfirm} disabled={isSaving} icon={isSaving ? <Spinner /> : undefined}>
            Save
          </Button>
        </div>
      </div>
      {displayError && (
        <FieldError className="stg:px-1">{displayError}</FieldError>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Icons
// ---------------------------------------------------------------------------

function PencilIcon({ className }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11.5 1.5a2.121 2.121 0 0 1 3 3L5 14l-4 1 1-4Z" />
    </svg>
  );
}

function Spinner() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="stg:animate-spin" aria-hidden="true">
      <path d="M8 2a6 6 0 1 0 6 6" />
    </svg>
  );
}
