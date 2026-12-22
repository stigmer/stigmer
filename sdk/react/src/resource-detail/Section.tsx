"use client";

import { cn } from "@stigmer/design-tokens";
import { IconButton } from "../button/IconButton.js";
import { cardClasses, cardHeaderClasses } from "../internal/surface/Card.js";
import { Tag } from "../internal/surface/Tag.js";
import { createContext, useContext, type ReactNode } from "react";
import { SubHeading, useSectionHeadingLevel } from "./headingLevel.js";

export interface SectionProps {
  readonly title: string;
  readonly count?: number;
  /**
   * `true` when `count` is what is loaded of a longer list (a token
   * follows): the badge reads "50+" rather than a total the list does not
   * carry.
   */
  readonly countIsLowerBound?: boolean;
  /** Arbitrary action elements rendered in the header row (e.g. expand, share). */
  readonly headerActions?: ReactNode;
  readonly onEdit?: () => void;
  /**
   * Stable id emitted as `data-scroll-target` on the section element, so
   * guided tours and demos can scroll the section into view by name (the
   * same convention as `data-cursor-target`). Purely an annotation — no
   * behavior attaches to it here.
   */
  readonly scrollTarget?: string;
  /**
   * No inner padding, for content that draws its own edge: a table, a
   * divided list that runs to the border, a box that scrolls. Without it
   * the content sits 16px inside the card, under its title.
   */
  readonly flush?: boolean;
  readonly children: ReactNode;
  readonly className?: string;
}

/**
 * Shared section layout for resource detail views.
 *
 * A card whose header bar holds the section's title (14/20, semibold, one
 * heading level under the detail page's title: `h2` under an `h1`, `h3`
 * under the default `h2` and wherever no detail page sets it) with its count
 * inside the heading, and its acts (the edit icon button among them). The
 * content sits under the bar 16px inside the card, in line with the title,
 * so no section's words sit on its border; `flush` hands the whole width
 * to content that draws its own edge (a table, a divided list, a box that
 * scrolls, which keeps its padding inside its scroll area).
 *
 * Used uniformly by AgentDetailView, PluginDetailView, SkillDetailView and
 * the other detail views.
 *
 * Inside a {@link SectionSlots} group (the agent's overview, where one card
 * holds several parts) a section is drawn as one row of that card instead:
 * its title and count in a narrow first column, its content beside them,
 * its acts in a last column, a rule above it. On a phone the content takes
 * a row of its own under the title. The row is a group named by the title,
 * as the card's section is by its heading. The same section then serves a
 * page of cards and a card of rows, unchanged.
 */
export function Section({
  title,
  count,
  countIsLowerBound = false,
  headerActions,
  onEdit,
  scrollTarget,
  flush = false,
  children,
  className,
}: SectionProps) {
  const slots = useContext(SectionSlotsContext);
  const level = useSectionHeadingLevel();
  if (slots) {
    return (
      <div role="group" aria-label={title} className={cn(SLOT_ROW, className)} data-scroll-target={scrollTarget}>
        <div className="stg:flex stg:min-w-0 stg:flex-col stg:gap-0.5 stg:pt-0.5">
          <SubHeading className="stg:m-0 stg:inline-flex stg:items-center stg:gap-1.5 stg:text-sm stg:font-medium stg:text-foreground">
            {title}
            {count != null && count > 0 && " "}
            {count != null && count > 0 && <Tag>{countIsLowerBound ? `${count}+` : count}</Tag>}
          </SubHeading>
        </div>
        <div className="stg:col-span-2 stg:row-start-2 stg:flex stg:min-w-0 stg:flex-col stg:gap-2 stg:sm:col-span-1 stg:sm:col-start-2 stg:sm:row-start-1">{children}</div>
        <div className="stg:col-start-2 stg:row-start-1 stg:flex stg:items-start stg:justify-end stg:gap-1 stg:sm:col-start-3">
          {headerActions}
          {onEdit && <IconButton label={`Edit ${title.toLowerCase()}`} size="xs" icon={<PencilIcon className="stg:size-3.5" />} onClick={onEdit} />}
        </div>
      </div>
    );
  }
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <section className={cn(cardClasses({ flush: true }), className)} data-scroll-target={scrollTarget}>
      <div className={cardHeaderClasses()}>
        {/* The count is part of the heading, so the heading reads "Members 4" as it is drawn. */}
        <Heading className="stg:m-0 stg:min-w-0 stg:text-sm stg:font-semibold stg:text-foreground">
          {title}
          {/* A space between the title and its count, so the heading's name reads "Members 4". */}
          {count != null && count > 0 && " "}
          {count != null && count > 0 && <Tag className="stg:ml-1 stg:align-middle">{countIsLowerBound ? `${count}+` : count}</Tag>}
        </Heading>
        {(headerActions || onEdit) && (
          <div className="stg:flex stg:items-center stg:gap-1">
            {headerActions}
            {onEdit && (
              <IconButton label={`Edit ${title.toLowerCase()}`} size="xs" icon={<PencilIcon className="stg:size-3.5" />} onClick={onEdit} />
            )}
          </div>
        )}
      </div>
      {flush ? children : <div className="stg:p-4">{children}</div>}
    </section>
  );
}

/** One part's row inside a card of parts: title, content, acts; content under the title on a phone. */
const SLOT_ROW =
  "stg:grid stg:grid-cols-[minmax(0,1fr)_2rem] stg:gap-x-3 stg:gap-y-2 stg:border-t stg:border-border stg:px-4 stg:py-3 stg:first:border-t-0 stg:sm:grid-cols-[9.25rem_minmax(0,1fr)_2rem]";

const SectionSlotsContext = createContext(false);

/**
 * Draws every {@link Section} inside it as a row of one card (see
 * Section's comment). Internal to the kit: the agent's overview groups
 * use it.
 */
export function SectionSlots({ children }: { readonly children: ReactNode }) {
  return <SectionSlotsContext.Provider value>{children}</SectionSlotsContext.Provider>;
}

function PencilIcon({ className }: { readonly className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M11.5 1.5a2.121 2.121 0 0 1 3 3L5 14l-4 1 1-4Z" />
    </svg>
  );
}
