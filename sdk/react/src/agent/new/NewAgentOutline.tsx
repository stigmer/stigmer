"use client";

// New agent's outline while it asks the server whether the person may
// create an agent: the page's own shape (the brief's box, the name, the
// list of what it starts with), never a blank page.

import { LoadingRegion } from "../../internal/LoadingRegion.js";

/**
 * New agent's shape while the page checks whether the viewer may create.
 *
 * @internal
 */
export function NewAgentOutline() {
  return (
    <LoadingRegion
      label="Checking whether you can create agents"
      className="stg:flex stg:flex-col stg:gap-8 stg:lg:flex-row stg:lg:items-start"
    >
      <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col stg:gap-6">
        <div className="stg:flex stg:flex-col stg:gap-2">
          <span className="stg:text-sm stg:text-muted-foreground">
            What should it do?
          </span>
          <div
            className="stg:h-40 stg:animate-pulse stg:rounded-lg stg:bg-muted"
            aria-hidden="true"
          />
        </div>
        <div className="stg:flex stg:flex-col stg:gap-2">
          <span className="stg:text-sm stg:text-muted-foreground">Name</span>
          <div
            className="stg:h-8 stg:animate-pulse stg:rounded-lg stg:bg-muted"
            aria-hidden="true"
          />
        </div>
      </div>
      <div
        className="stg:hidden stg:h-80 stg:w-80 stg:shrink-0 stg:animate-pulse stg:rounded-xl stg:bg-muted stg:lg:block"
        aria-hidden="true"
      />
    </LoadingRegion>
  );
}
