"use client";

import { cn } from "@stigmer/design-tokens";
import type { ReactNode } from "react";
import { FIELD_LABEL_CLASSES, TextArea } from "./form/index.js";

/**
 * Both `OrganizationPreferences.standing_context` and
 * `IdentityAccountPreferences.standing_context` pin `max_len = 2000`
 * (buf.validate, spec.proto in each package).
 */
export const STANDING_CONTEXT_MAX_LEN = 2000;
/** Show the remaining-characters counter once within this margin. */
const COUNTER_THRESHOLD = 200;

/** Props for {@link StandingContextField}. */
export interface StandingContextFieldProps {
  /** DOM id for the textarea (label association). */
  readonly id: string;
  /** Current field value. */
  readonly value: string;
  /** Fired with the new value on every edit. */
  readonly onChange: (value: string) => void;
  /** Disables editing while a save is in flight. */
  readonly disabled?: boolean;
  /**
   * Renders the field as read-only (still selectable/copyable) for
   * viewers without edit permission.
   */
  readonly readOnly?: boolean;
  /** Example text shown when the field is empty. */
  readonly placeholder?: string;
  /** Helper line rendered under the textarea. */
  readonly helperText?: ReactNode;
}

/**
 * Shared textarea for declared-preference standing context — the one
 * free-text field both the organization and account preference editors
 * render. Owns the proto length cap and the remaining-characters
 * counter; the parent panel owns label, load/save, and dirty state.
 *
 * Internal to `@stigmer/react-sdk` — the public surface is the panels.
 */
export function StandingContextField({
  id,
  value,
  onChange,
  disabled,
  readOnly,
  placeholder,
  helperText,
}: StandingContextFieldProps) {
  const remaining = STANDING_CONTEXT_MAX_LEN - value.length;

  return (
    <div className="stg:flex stg:flex-col stg:gap-1">
      <label htmlFor={id} className={FIELD_LABEL_CLASSES}>
        Standing context
      </label>
      <TextArea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={STANDING_CONTEXT_MAX_LEN}
        rows={6}
        disabled={disabled}
        readOnly={readOnly}
        placeholder={readOnly ? undefined : placeholder}
        className={cn(
          "stg:w-full stg:resize-y",
          readOnly && "stg:bg-muted-subtle stg:text-muted-foreground",
        )}
      />
      {helperText && (
        <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">{helperText}</p>
      )}
      {!readOnly && remaining <= COUNTER_THRESHOLD && (
        <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
          {remaining} characters left
        </p>
      )}
    </div>
  );
}
