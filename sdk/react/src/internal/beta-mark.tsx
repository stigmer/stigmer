// Stigmer's "Beta" mark, drawn in the console's own chrome (the top bar,
// and until the desktop app leaves it, the sidebar's top row): the neutral
// label as a link to the page that says what Beta means. Internal: the
// chrome is the console's, never a developer's product, so the mark is not
// exported and never reaches one.

import { cn } from "@stigmer/design-tokens";
import { BETA_LINE, BETA_URL, BETA_WORD } from "./beta.js";
import { tagClasses } from "./surface/Tag.js";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip.js";

/**
 * The word as a link opening beside the console, as the help link does.
 * Its accessible name and the house tooltip are the whole line, since the
 * chrome has room for the word alone. `surface` names the background it
 * sits on, so its hover and focus take that surface's tokens.
 */
export function BetaMark({
  surface,
}: {
  readonly surface: "page" | "sidebar";
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <a
            href={BETA_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={BETA_LINE}
            className={cn(
              tagClasses(),
              "stg:no-underline stg:transition-colors stg:motion-reduce:transition-none stg:focus-visible:ring-2 stg:focus-visible:outline-none",
              surface === "sidebar"
                ? "stg:hover:bg-sidebar-accent stg:focus-visible:ring-sidebar-ring"
                : "stg:hover:bg-accent-hover stg:focus-visible:ring-ring",
            )}
          >
            {BETA_WORD}
          </a>
        }
      />
      <TooltipContent side="bottom">{BETA_LINE}</TooltipContent>
    </Tooltip>
  );
}
