"use client";

// The kit's one way a form says its save landed. Save reads "Saving…" and
// stays held until the write answers; then a check and "Saved" stand where
// the button was for a few seconds, in a status region a screen reader
// reads out, and the button comes back. A refusal is the form's own error
// line, in words, and stays until the person saves again. The note under a
// rated answer, the AI judge's settings and Make a test case share it, so
// each says the same thing the same way (stigmer/stigmer#3668).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@stigmer/design-tokens";
import { Button } from "../../button/Button.js";
import type { ButtonSize, ButtonVariant } from "../../button/buttonClasses.js";

/** How long "Saved" stands where the button was. */
export const SAVED_NOTICE_MS = 3000;

/** Return value of {@link useSavedNotice}. */
export interface UseSavedNoticeReturn {
  /** `true` for {@link SAVED_NOTICE_MS} after {@link UseSavedNoticeReturn.showSaved}. */
  readonly saved: boolean;
  /** Call once the write has answered with success. */
  readonly showSaved: () => void;
  /** Take "Saved" away at once (the person changed something). */
  readonly clearSaved: () => void;
}

/** The few seconds "Saved" stands after a write lands; unmount-safe. */
export function useSavedNotice(): UseSavedNoticeReturn {
  const [saved, setSaved] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  const showSaved = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    setSaved(true);
    timer.current = setTimeout(() => setSaved(false), SAVED_NOTICE_MS);
  }, []);
  const clearSaved = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    setSaved(false);
  }, []);
  return useMemo(() => ({ saved, showSaved, clearSaved }), [saved, showSaved, clearSaved]);
}

/** Props for {@link SaveButton}. */
export interface SaveButtonProps {
  /** The write is in flight: the button reads "Saving…" and is held. */
  readonly saving: boolean;
  /** The write landed a moment ago: "Saved" stands in the button's place. */
  readonly saved: boolean;
  /** Holds the button (nothing changed, a field is invalid). */
  readonly disabled?: boolean;
  /** Its click, when it isn't the form's submit. */
  readonly onClick?: () => void;
  /** `submit` (the default) submits the enclosing form. */
  readonly type?: "submit" | "button";
  /** The act's words. @default "Save" */
  readonly label?: string;
  readonly size?: ButtonSize;
  readonly variant?: Extract<ButtonVariant, "primary" | "outline">;
  readonly className?: string;
}

/** Save, "Saving…" while it writes, then "Saved" for a few seconds. */
export function SaveButton({
  saving,
  saved,
  disabled,
  onClick,
  type = "submit",
  label = "Save",
  size,
  variant = "primary",
  className,
}: SaveButtonProps) {
  // The status region stays mounted, so the words that appear in it are
  // read out; the button and the notice take turns beside it.
  return (
    <span className={cn("stg:inline-flex stg:items-center", className)}>
      {!saved && (
        <Button
          type={type}
          variant={variant}
          size={size}
          onClick={onClick}
          disabled={disabled === true || saving}
          aria-busy={saving}
        >
          {saving ? "Saving…" : label}
        </Button>
      )}
      <SavedNotice saved={saved} />
    </span>
  );
}

/**
 * "Saved" with its check while `saved`, in a status region that stays
 * mounted so a screen reader reads the words out; for a form whose Save
 * has gone by the time the write lands (it closed on success).
 */
export function SavedNotice({ saved, className }: { readonly saved: boolean; readonly className?: string }) {
  return (
    <span
      role="status"
      className={cn("stg:inline-flex stg:items-center stg:gap-1.5 stg:text-xs stg:text-foreground", className)}
    >
      {saved && (
        <>
          <SavedCheck />
          Saved
        </>
      )}
    </span>
  );
}

function SavedCheck() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 12.5 10 17.5 19 7" />
    </svg>
  );
}
