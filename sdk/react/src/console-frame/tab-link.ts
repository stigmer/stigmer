// The look of a place you can go along the console's chrome: an area on the
// top bar, a tab on an area's row. Muted, or the foreground at weight 500
// with a 2px underline over the row's bottom hairline when it is where you
// are. One helper, so the bar and the rows under it light places alike.

import { cn } from "@stigmer/design-tokens";

/** The link classes for one place on a row of the frame. */
export function tabLinkClassName(active: boolean): string {
  return cn(
    "stg:relative stg:inline-flex stg:shrink-0 stg:items-center stg:gap-1.5 stg:rounded-sm stg:px-2.5 stg:text-sm stg:whitespace-nowrap stg:no-underline stg:transition-colors stg:motion-reduce:transition-none",
    "stg:focus-visible:ring-ring stg:focus-visible:ring-2 stg:focus-visible:ring-inset stg:focus-visible:outline-none",
    active
      ? "stg:text-foreground stg:font-medium stg:after:bg-foreground stg:after:absolute stg:after:inset-x-2 stg:after:-bottom-px stg:after:h-0.5 stg:after:rounded-sm"
      : "stg:text-muted-foreground stg:hover:text-foreground",
  );
}
