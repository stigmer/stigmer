// The count beside Conversations wherever the console names the area: how
// many conversations want a person right now (`needs_attention`, or awaiting
// a reply while a person holds it). One part for the top bar and the
// sidebar's row, so the number's cap and its spoken words never drift.
// Internal: the console's chrome draws it.

import { cn } from "@stigmer/design-tokens";
import {
  CountBadge,
  type CountBadgeTone,
} from "../internal/surface/CountBadge.js";

/** The count in words, for assistive tech and the narrow menu's name. */
export function wantsHumanWords(count: number): string {
  return count === 1
    ? "1 conversation needs a human"
    : `${count} conversations need a human`;
}

/**
 * The pill: the visible number caps at "99+", and the accessible name states
 * the meaning with the real number, because a bare "104" read aloud after
 * "Conversations" says nothing.
 */
export function WantsHumanCount({
  count,
  tone,
  className,
}: {
  readonly count: number;
  readonly tone: CountBadgeTone;
  readonly className?: string;
}) {
  return (
    <span className={cn("stg:flex stg:shrink-0 stg:items-center", className)}>
      <CountBadge aria-hidden="true" tone={tone} className="stg:px-1.5">
        {count > 99 ? "99+" : count}
      </CountBadge>
      <span className="stg:sr-only">{wantsHumanWords(count)}</span>
    </span>
  );
}
