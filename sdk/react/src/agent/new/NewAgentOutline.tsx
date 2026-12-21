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
      className="stg:grid stg:gap-8 stg:lg:grid-cols-[minmax(0,1fr)_20rem]"
    >
      <div className="stg:flex stg:flex-col stg:gap-6" aria-hidden="true">
        <div className="stg:flex stg:flex-col stg:gap-2">
          <span className="stg:text-sm stg:text-muted-foreground">
            What should it do?
          </span>
          <div className="stg:h-40 stg:animate-pulse stg:rounded-lg stg:bg-muted" />
        </div>
        <div className="stg:flex stg:flex-col stg:gap-2">
          <span className="stg:text-sm stg:text-muted-foreground">Name</span>
          <div className="stg:h-8 stg:animate-pulse stg:rounded-lg stg:bg-muted" />
        </div>
      </div>
      <div
        className="stg:hidden stg:h-80 stg:animate-pulse stg:rounded-xl stg:bg-muted stg:lg:block"
        aria-hidden="true"
      />
    </LoadingRegion>
  );
}
