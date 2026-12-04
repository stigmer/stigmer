"use client";

import { useId, useState } from "react";
import type { ReactNode } from "react";
import { cn } from "@stigmer/design-tokens";
import { useIsOverflowing } from "./useIsOverflowing.js";
import { RevealToggle } from "./RevealToggle.js";

/**
 * The single shared height budget for a bounded tool-card block. Tall enough
 * to show a screenshot or a handful of diff lines at a glance, short enough
 * that a turn of several cards still scans as a timeline rather than a wall.
 * One constant so the settled edit/write diff and the HITL approval gate diff
 * are visually identical — change it here to retune both at once.
 */
export const PREVIEW_MAX_HEIGHT = "stg:max-h-48";

/** The surface a bounded block sits on, which its fade must end in. */
export type BoundedContentSurface = "background" | "card";

// Whole class names, so the theme's build finds each one.
const FADE_FROM: Record<BoundedContentSurface, string> = {
  background: "stg:from-background",
  card: "stg:from-card",
};

/** Props for {@link BoundedContent}. */
export interface BoundedContentProps {
  /** The content to bound: a diff, or wrapped prose such as an agent's instructions. */
  readonly children: ReactNode;
  /**
   * Tailwind `max-h-*` clamp applied while collapsed. Defaults to the shared
   * {@link PREVIEW_MAX_HEIGHT} budget; override only with deliberate reason.
   */
  readonly maxHeightClass?: string;
  /**
   * The surface the block sits on, so the fade ends in that surface's own
   * colour: `background` for the page itself (the diff cards), `card` for a
   * block inside a card. @default "background"
   */
  readonly surface?: BoundedContentSurface;
  /** Stable hook for e2e/visual targeting on the reveal control. */
  readonly cursorTarget?: string;
  /** Additional CSS class names for the root container. */
  readonly className?: string;
}

/**
 * Bounds a visual block to one shared height budget with a bottom fade and an
 * in-place {@link RevealToggle} — the "clamp + fade + Show more" shape used by
 * the settled edit/write diff and the approval gate diff.
 *
 * This is the **pixel-clamp** truncation mechanism, for content that has no
 * internal cap of its own: a diff table, and wrapped prose (an agent's
 * instructions, a description), whose lines a line count cannot bound because
 * one long paragraph wraps to fill any box. Terminal output and source,
 * whose lines don't wrap, use the **line-count** mechanism instead ({@link
 * CollapsiblePre} / {@link CollapsibleCode}); both render the same {@link
 * RevealToggle}, so the two mechanisms share one visual language without ever
 * double-bounding the same block. Never wrap content that already
 * self-truncates in this.
 *
 * The control names the block it opens (`aria-controls`), so a screen reader
 * says what "Show more" reveals. The control and fade appear only when {@link useIsOverflowing} reports the
 * content is actually clipped (or the user expanded it). The fade ends in the
 * colour of the `surface` the block sits on, so on a card it is never a darker
 * band than the card itself.
 *
 * @internal Not part of the public API.
 *
 * @example
 * ```tsx
 * <BoundedContent><FileChangeDiff change={change} /></BoundedContent>
 * ```
 */
export function BoundedContent({
  children,
  maxHeightClass = PREVIEW_MAX_HEIGHT,
  surface = "background",
  cursorTarget,
  className,
}: BoundedContentProps) {
  const [expanded, setExpanded] = useState(false);
  const regionId = useId();

  // The clamp is applied while collapsed; measurement is only meaningful then.
  const clamped = !expanded;
  const { ref, isOverflowing } = useIsOverflowing<HTMLDivElement>(clamped);

  // The control appears only when there is something hidden — either the
  // content overflows now, or it was expanded (so "Show less" stays reachable).
  const showControl = isOverflowing || expanded;
  const showFade = clamped && isOverflowing;

  return (
    <div className={className}>
      <div
        ref={ref}
        id={regionId}
        className={cn("stg:relative stg:overflow-hidden", clamped && maxHeightClass)}
      >
        {children}
        {showFade && (
          <div
            aria-hidden="true"
            data-bounded-fade={surface}
            className={cn(
              "stg:pointer-events-none stg:absolute stg:inset-x-0 stg:bottom-0 stg:h-8 stg:bg-gradient-to-t stg:to-transparent",
              FADE_FROM[surface],
            )}
          />
        )}
      </div>
      {showControl && (
        <RevealToggle
          expanded={expanded}
          onToggle={() => setExpanded((v) => !v)}
          cursorTarget={cursorTarget}
          controls={regionId}
        />
      )}
    </div>
  );
}
