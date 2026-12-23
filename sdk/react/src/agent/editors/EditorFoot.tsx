"use client";

/**
 * How every editor on the agent's page ends: its acts, the kit's one form
 * ending (`FormFooter`, Cancel then the act), and what its save answered.
 *
 * Every editor saves the same way, so each one reads the same:
 *
 * - While its save runs, the act waits with its words and Cancel waits too;
 *   one line says the rest of the page stays usable.
 * - A save the server refused keeps its sentence under the editor, the
 *   editor open with what was written.
 * - A save refused because the agent changed since the page read it
 *   (`ETAG_MISMATCH`) says so: the page reads the agent again, and the
 *   person picks again. The instructions pop-up answers it its own way,
 *   with Review change against the new version.
 * - A save that met another save landing (`WRITE_CONFLICT`) saved nothing:
 *   the choices stay, and Try again stands in place of the act.
 *
 * Pinned by `__tests__/EditorFoot.test.tsx`.
 */

import type { ReactNode } from "react";
import { FieldError, FormFooter } from "../../internal/form/index.js";
import { Notice } from "../../internal/surface/Notice.js";

/** What a failed save answered, as the page tells it to its editor. */
export interface SaveTrouble {
  /**
   * `stale`: the agent changed since the page read it; `conflict`: another
   * save landed while this one was written; `refused`: anything else the
   * server refused, in its own sentence.
   */
  readonly kind: "refused" | "stale" | "conflict";
  readonly message: string;
}

/** Props for {@link EditorFoot}. */
export interface EditorFootProps {
  /** The act's words: "Save", "Add rule", "Add variable". */
  readonly submitLabel: string;
  readonly onSubmit: () => void;
  readonly onCancel: () => void;
  /** The save is running. */
  readonly busy?: boolean;
  /** Holds the act (a required field is empty, the agent has no computer). */
  readonly submitDisabled?: boolean;
  /** The last save's failure, when it was this editor's. */
  readonly trouble?: SaveTrouble | null;
  /** A line before the acts, while nothing runs. */
  readonly note?: ReactNode;
}

/** The line a running save shows: the page is not held. */
export const SAVING_LINE =
  "Saving. You can keep reading and using the rest of the page.";

/** An editor's acts, with what its save answered above them. */
export function EditorFoot({
  submitLabel,
  onSubmit,
  onCancel,
  busy = false,
  submitDisabled,
  trouble,
  note,
}: EditorFootProps) {
  const conflict = trouble?.kind === "conflict";
  return (
    <div className="stg:flex stg:flex-col stg:gap-2">
      {conflict && (
        <Notice
          tone="failed"
          headline="Not saved: this agent kept changing while your edit was saved."
        >
          <p className="stg:m-0">
            Your choices are still here. Try again saves them.
          </p>
        </Notice>
      )}
      {trouble?.kind === "stale" && (
        <Notice
          tone="failed"
          headline="Not saved: this agent changed since you opened it."
        >
          <p className="stg:m-0">
            It has been read again. Pick again, then save.
          </p>
        </Notice>
      )}
      {busy ? (
        <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
          {SAVING_LINE}
        </p>
      ) : (
        note !== undefined && (
          <div className="stg:text-xs stg:text-muted-foreground">{note}</div>
        )
      )}
      <FormFooter
        submitType="button"
        submitLabel={conflict ? "Try again" : submitLabel}
        onSubmit={onSubmit}
        onCancel={onCancel}
        busy={busy}
        submitDisabled={submitDisabled}
        align="end"
      />
      {trouble?.kind === "refused" && (
        <FieldError>{trouble.message}</FieldError>
      )}
    </div>
  );
}
