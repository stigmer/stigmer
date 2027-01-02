"use client";

/**
 * Under a long file's changes opened at their first ones: a button that
 * draws the rest, and how many are drawn ("The first 10 of 23 changed rows
 * are drawn; unchanged runs stay folded."). The page keeps its own scroll:
 * no box scrolls inside it.
 */
import { Button } from "../button/Button.js";

/** Props for {@link MoreChanges}. */
export interface MoreChangesProps {
  /** How many changed rows are drawn. */
  readonly shown: number;
  /** How many changed rows the rest holds. */
  readonly rest: number;
  /** What a changed row is: "row" for a CSV, "line" for text. */
  readonly noun: "row" | "line";
  readonly onShow: () => void;
}

/** The rest of a long file's changes, on a press. */
export function MoreChanges({ shown, rest, noun, onShow }: MoreChangesProps) {
  return (
    <div className="stg:mt-2 stg:flex stg:flex-wrap stg:items-center stg:gap-3 stg:border-t stg:border-border stg:px-3.5 stg:py-3 stg:font-sans">
      <Button variant="outline" size="sm" onClick={onShow}>
        {`Show the other ${rest} changed ${noun}${rest === 1 ? "" : "s"}`}
      </Button>
      <span className="stg:text-xs stg:text-muted-foreground">
        {`The first ${shown} of ${shown + rest} changed ${noun}s are drawn; unchanged runs stay folded.`}
      </span>
    </div>
  );
}
