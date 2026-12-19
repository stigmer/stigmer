/**
 * A block that scrolls on its own, made reachable by the keyboard and drawn
 * with the site's scrollbar, for every place the site draws one: the
 * Markdown code blocks and tables, the theme playground's code blocks, the
 * release notes, the home page's code samples, the terminal recordings and
 * the generated React SDK table. A new scroll area spreads these props and
 * gets both, or neither.
 *
 * A scroll area that holds nothing focusable cannot be scrolled from the
 * keyboard: Tab passes it by and the arrow keys move nothing, so a long code
 * line or a wide table's right-hand columns are out of reach. axe reports it
 * as `scrollable-region-focusable` (WCAG 2.1.1; stigmer#2902, stigmer#3314, stigmer#3384).
 * The fix is the area itself in the tab order (`tabIndex: 0`); a focused
 * area scrolls with the arrow keys natively.
 *
 * Each area clips its own overflow, so the site's focus ring (`globals.css`,
 * drawn outside an element) would be cut off; it is drawn inside instead.
 *
 * Windows and Linux draw a scrollbar at all times, in the browser's colours
 * unless the page says otherwise: a light bar was the brightest thing on the
 * home page (stigmer#3701). `scrollbar-thin` (`globals.css`) draws a thin,
 * dark one instead. test/site's built-site suite fails on any area that
 * scrolls without it.
 *
 * Props, not a component, as the kit keeps the same rule
 * (`sdk/react/src/internal/scroll-region.ts`): they are spread onto
 * whatever scrolls, a fumadocs viewport or a table's wrapper.
 */
import type { HTMLAttributes } from "react";

/** The props every scroll area on the site takes: a Tab stop, its ring drawn inside, the site's scrollbar. */
export const SCROLL_REGION = {
  tabIndex: 0,
  className: "scrollbar-thin focus-visible:outline-offset-[-2px]",
} satisfies HTMLAttributes<HTMLElement>;
