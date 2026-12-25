"use client";

import { useCallback } from "react";
import { Button } from "../button/Button.js";
import { ErrorMessage, canTryAgain } from "../error/ErrorMessage.js";
import { DialogBody, DialogFooter, DialogHeader, DialogShell } from "../internal/DialogShell.js";
import { SpinnerIcon } from "../internal/SpinnerIcon.js";
import { Notice } from "../internal/surface/Notice.js";
import type { ConfirmState } from "./types.js";

export interface ConfirmDialogProps {
  /** Pending confirmation state from {@link useConfirmAction}. */
  readonly state: ConfirmState | null;
  /** Accept the pending confirmation. */
  readonly onConfirm: () => void;
  /** Dismiss the pending confirmation. */
  readonly onCancel: () => void;
}

/**
 * Accessible confirmation dialog for destructive actions.
 *
 * Renders on {@link DialogShell} (native `<dialog>` + `showModal()` — focus
 * trapping, Escape, token backdrop). Styled via `--stgm-*` design tokens.
 *
 * Pairs with {@link useConfirmAction} which manages the imperative
 * `confirm()` → Promise pattern. A confirmation given its `action` does
 * the act from the dialog: while it runs, the confirm button waits with a
 * spinner and Cancel, the close button and Escape are held; a failure is
 * said in the dialog (the kit's `ErrorMessage`, with `failureComfort`
 * under it when given) with the confirm button reading "Try again"; the
 * dialog closes once the act succeeds. A failure the confirmation's
 * `refusal` names is said as that answer instead (its title, sentence and
 * content), with Close as the only act. A confirmation given `refused`
 * keeps its question: the refusal is a failed notice under the sentence
 * (its title as the headline, its sentence and content under it), and the
 * confirm button is held beside Cancel, since nothing was tried. A
 * confirmation's `content` is drawn under its sentence (and under the
 * notice).
 *
 * @example
 * ```tsx
 * function DeleteWithConfirm({ onDelete, onDeleted }: { onDelete: () => Promise<void>; onDeleted: () => void }) {
 *   const { confirmState, confirm, handleConfirm, handleCancel } = useConfirmAction();
 *   const remove = async () => {
 *     // The dialog deletes: it waits while onDelete runs and says a failure in place.
 *     const deleted = await confirm({
 *       title: "Delete agent?",
 *       description: "This cannot be undone.",
 *       confirmLabel: "Delete",
 *       variant: "destructive",
 *       action: onDelete,
 *       failureTitle: "Couldn't delete the agent.",
 *     });
 *     if (deleted) onDeleted();
 *   };
 *   return (
 *     <>
 *       <button onClick={remove}>Delete</button>
 *       <ConfirmDialog state={confirmState} onConfirm={handleConfirm} onCancel={handleCancel} />
 *     </>
 *   );
 * }
 * ```
 */
export function ConfirmDialog({
  state,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const busy = state?.busy === true;
  const handleOpenChange = useCallback(
    (open: boolean) => {
      // Escape while the act runs is held, as Cancel is.
      if (!open && !busy) onCancel();
    },
    [onCancel, busy],
  );

  if (!state) return null;

  const isDestructive = state.variant === "destructive";
  const failure = !busy && state.error ? state.error : null;
  // Tried and refused: the answer replaces the question.
  const refusal = failure && state.refusal ? state.refusal(failure) : null;
  // Known before trying: the question stays, and says why it can't go ahead.
  const refused = refusal === null ? (state.refused ?? null) : null;

  if (refusal) {
    return (
      <DialogShell open onOpenChange={handleOpenChange} width="sm">
        <DialogHeader title={refusal.title} description={refusal.description} onClose={onCancel} />
        {refusal.content != null && <DialogBody>{refusal.content}</DialogBody>}
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} data-autofocus="">
            Close
          </Button>
        </DialogFooter>
      </DialogShell>
    );
  }

  return (
    <DialogShell open onOpenChange={handleOpenChange} width="sm">
      <DialogHeader title={state.title} description={state.description} onClose={onCancel} closeDisabled={busy} />
      {(failure || refused || state.content != null) && (
        <DialogBody className="stg:flex stg:flex-col stg:gap-3">
          {refused && (
            <Notice tone="failed" role="alert" headline={refused.title}>
              <p className="stg:m-0">{refused.description}</p>
              {refused.content}
            </Notice>
          )}
          {state.content}
          {failure && <ErrorMessage error={failure} title={state.failureTitle} comfort={state.failureComfort} />}
        </DialogBody>
      )}
      <DialogFooter>
        {/* Focus starts on Cancel: Enter or Space on opening never confirms. */}
        <Button variant="ghost" onClick={onCancel} disabled={busy} data-autofocus="">
          {state.cancelLabel ?? "Cancel"}
        </Button>
        <Button
          variant={isDestructive ? "destructive" : "primary"}
          onClick={onConfirm}
          disabled={busy || refused !== null}
          aria-busy={busy || undefined}
          icon={busy ? <SpinnerIcon size={14} /> : undefined}
        >
          {/* Try again only where trying again can help; a refusal keeps the act's own word. */}
          {failure && canTryAgain(failure) ? "Try again" : (state.confirmLabel ?? "Confirm")}
        </Button>
      </DialogFooter>
    </DialogShell>
  );
}
