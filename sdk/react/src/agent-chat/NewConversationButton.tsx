"use client";

// The chat's "New conversation" button, one component for the three frames:
// the panel's and popup's header, and the page, which hands it to the
// conversation view's own header row (`SessionViewer`'s `headerActions`).

import { SquarePen } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "../internal/tooltip.js";

/** A frame's icon button: the header's New conversation and Close. */
export const FRAME_ICON_BUTTON =
  "stg:flex stg:size-10 stg:shrink-0 stg:items-center stg:justify-center stg:rounded-md stg:text-muted-foreground stg:transition-colors stg:hover:bg-muted stg:hover:text-foreground stg:disabled:pointer-events-none stg:disabled:opacity-40 stg:focus-visible:outline-2 stg:focus-visible:outline-ring";

/** Props for {@link NewConversationButton}. */
export interface NewConversationButtonProps {
  /** Starts a new conversation; `undefined` when there is none to leave, which disables the button. */
  readonly onClick: (() => void) | undefined;
}

/** The icon button that leaves the conversation for a new one. */
export function NewConversationButton({ onClick }: NewConversationButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button type="button" aria-label="New conversation" disabled={onClick === undefined} onClick={onClick} className={FRAME_ICON_BUTTON}>
            <SquarePen className="stg:size-4.5" aria-hidden="true" />
          </button>
        }
      />
      <TooltipContent>New conversation</TooltipContent>
    </Tooltip>
  );
}
