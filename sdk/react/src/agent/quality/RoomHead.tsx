"use client";

/**
 * A room's heading: its name, a line under it saying what the room holds,
 * and, at the right, a count or the room's acts. Every room of Quality
 * opens with one, so the rooms read alike. Where the line and the acts
 * don't fit side by side (a phone), the acts go under the line, never
 * squeezing it to a word a line.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import type { ReactNode } from "react";
import { SubHeading } from "../../resource-detail/headingLevel.js";

/** Props for {@link RoomHead}. */
export interface RoomHeadProps {
  readonly title: string;
  readonly line?: ReactNode;
  /** At the right: a count, or the room's buttons. */
  readonly aside?: ReactNode;
}

/** A room's heading (the module header). */
export function RoomHead({ title, line, aside }: RoomHeadProps) {
  return (
    <div className="stg:flex stg:flex-wrap stg:items-start stg:justify-between stg:gap-x-4 stg:gap-y-2">
      <div className="stg:flex stg:min-w-0 stg:flex-1 stg:basis-64 stg:flex-col stg:gap-0.5">
        <SubHeading className="stg:m-0 stg:text-base stg:font-semibold stg:text-foreground">{title}</SubHeading>
        {line !== undefined && <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">{line}</p>}
      </div>
      {aside !== undefined && <div className="stg:flex stg:shrink-0 stg:items-center stg:gap-2">{aside}</div>}
    </div>
  );
}
