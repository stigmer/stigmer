"use client";

/**
 * The pop-up every one of Quality's pop-ups is drawn in: a title, a line
 * under it, a body that scrolls on its own when it is taller than the
 * window (focusable and named, so a keyboard scrolls it too), and the
 * buttons below it, always in view, as the kit's long pop-ups do
 * (`../versions/CompareVersionsDialog.tsx`). Closing is the caller's.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import type { ReactNode } from "react";
import { Button } from "../../button/Button.js";
import { DialogBody, DialogFooter, DialogHeader, DialogShell, type DialogShellWidth } from "../../internal/DialogShell.js";

/** Props for {@link QualityDialog}. */
export interface QualityDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  /** The line under the title. */
  readonly description?: ReactNode;
  /** What the scrolling body is called to a screen reader. */
  readonly bodyLabel: string;
  readonly children: ReactNode;
  /** The buttons below the body; a Close button alone when omitted; `false` for none, when the body holds its own. */
  readonly footer?: ReactNode | false;
  /** Before the buttons, at the left: a quiet act such as Turn it off. */
  readonly footerLeading?: ReactNode;
  /** @default "xl" */
  readonly width?: DialogShellWidth;
}

/** One of Quality's pop-ups (the module header). */
export function QualityDialog({
  open,
  onClose,
  title,
  description,
  bodyLabel,
  children,
  footer,
  footerLeading,
  width = "xl",
}: QualityDialogProps) {
  return (
    <DialogShell open={open} onOpenChange={(next) => !next && onClose()} width={width}>
      <div className="stg:flex stg:max-h-[85vh] stg:flex-col">
        <DialogHeader title={title} description={description} />
        <div
          role="region"
          aria-label={bodyLabel}
          tabIndex={0}
          className="stg:min-h-0 stg:flex-1 stg:overflow-y-auto stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-inset stg:focus-visible:ring-ring"
        >
          <DialogBody>{children}</DialogBody>
        </div>
        {footer !== false && (
          <DialogFooter leading={footerLeading}>
            {footer ?? (
              <Button variant="outline" onClick={onClose}>
                Close
              </Button>
            )}
          </DialogFooter>
        )}
      </div>
    </DialogShell>
  );
}
