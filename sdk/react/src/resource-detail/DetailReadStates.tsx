"use client";

/**
 * What any detail page draws around its one read of the resource: the
 * page's own outline while it loads, the failed read, nothing at that
 * address, and the line under the header when a read after an edit fails.
 *
 * One rule for every detail page (agent, skill, plugin, environment,
 * routine), so each says the same thing in the same place:
 *
 *   - Loading outlines the page it is about to show, in real words: the
 *     header, the page's tabs (not yet pressable) and each section's title,
 *     with grey lines where their contents will be. A blank grey block told
 *     the reader nothing about what was coming.
 *   - Couldn't load names what failed, says nothing about the resource
 *     changed, and offers Try again (and the server's help line, through
 *     `ErrorMessage`).
 *   - Not here is one answer for deleted and not yours to see, names the
 *     address tried, and leads back to the list the host passes.
 *   - A failed read after an edit keeps the resource on screen (see
 *     `detail-read.ts`) and says so in one line, with Try again.
 *
 * @internal Not part of the public API: the detail views draw these.
 */

import type { ReactNode } from "react";
import { RotateCcw } from "lucide-react";
import { classifyError, type ErrorCategory } from "@stigmer/client";
import { cn } from "@stigmer/design-tokens";
import { ErrorMessage } from "../error/ErrorMessage.js";
import { EmptyState } from "../empty-state/EmptyState.js";
import { LinkButton, type RenderLink } from "../button/LinkButton.js";
import { Button } from "../button/Button.js";
import { LoadingRegion } from "../internal/LoadingRegion.js";
import { Notice, ALERT_ICON } from "../internal/surface/Notice.js";
import { cardClasses, cardHeaderClasses } from "../internal/surface/Card.js";
import { detailUnreadState } from "./detail-read.js";

/** How a detail page names its kind: "agent", and its list, "agents". */
export interface DetailNoun {
  readonly one: string;
  readonly many: string;
}

const RETRY_ICON = <RotateCcw className="stg:size-3.5" aria-hidden="true" />;

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

/** Props for {@link DetailLoadingOutline}. */
export interface DetailLoadingOutlineProps {
  readonly noun: DetailNoun;
  /** The page's tabs, in order, as they will read; the first is drawn as the one in view. */
  readonly tabs?: readonly string[];
  /** The titles of the sections the first tab shows, in order. */
  readonly sections?: readonly string[];
  /** A page with an index under its header: each cell's word, drawn over a grey value. */
  readonly index?: readonly string[];
  /** A first tab drawn as cards of rows (the agent's anatomy): each card's title, the line saying what it is for, and its rows' labels, in place of `sections`. */
  readonly groups?: readonly { readonly title: string; readonly purpose?: string; readonly rows: readonly string[] }[];
  /** The page's main act ("Start session"), drawn and not pressable, where it will be. */
  readonly primaryActionLabel?: string;
  readonly className?: string;
}

function Bar({ className }: { readonly className: string }) {
  return <span className={cn("stg:block stg:animate-pulse stg:rounded stg:bg-muted", className)} />;
}

/** The page's own shape while its resource loads: header, tabs, and each section's title over grey lines. */
export function DetailLoadingOutline({ noun, tabs = [], sections = [], index = [], groups = [], primaryActionLabel, className }: DetailLoadingOutlineProps) {
  return (
    <LoadingRegion className={cn("stg:flex stg:flex-col stg:gap-6", className)} label={`Loading the ${noun.one}`}>
      {/* The outline's words are the page's own, visible and read; the region's name says it is loading, and its act is announced as not available yet. */}
      <div className="stg:flex stg:flex-col stg:gap-6">
        <div className="stg:flex stg:items-start stg:gap-3">
          <Bar className="stg:size-10 stg:shrink-0 stg:rounded-xl" />
          <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col stg:gap-2">
            <Bar className="stg:h-6 stg:w-3/5 stg:max-w-60" />
            <Bar className="stg:h-3 stg:w-11/12 stg:max-w-[420px]" />
            <Bar className="stg:h-3 stg:w-2/3 stg:max-w-[300px]" />
          </div>
          {primaryActionLabel !== undefined && (
            <Button size="sm" disabled tabIndex={-1} className="stg:hidden stg:shrink-0 stg:sm:inline-flex">
              {primaryActionLabel}
            </Button>
          )}
        </div>
        {index.length > 0 && (
          <div className="stg:grid stg:grid-cols-2 stg:overflow-hidden stg:rounded-xl stg:border stg:border-border stg:bg-card stg:sm:grid-cols-6">
            {index.map((word, i) => (
              <div
                key={word}
                className={cn("stg:flex stg:flex-col stg:gap-1.5 stg:border-border stg:px-3 stg:py-2.5", i >= 2 && "stg:border-t stg:sm:border-t-0", i % 2 === 1 && "stg:border-l", i > 0 && "stg:sm:border-l")}
              >
                <span className="stg:text-xs stg:text-muted-foreground">{word}</span>
                <Bar className="stg:h-4 stg:w-3/5" />
              </div>
            ))}
          </div>
        )}
        {tabs.length > 0 && (
          <div className="stg:flex stg:flex-wrap stg:border-b stg:border-border">
            {tabs.map((tab, i) => (
              <span
                key={tab}
                className={cn(
                  "stg:relative stg:inline-flex stg:shrink-0 stg:whitespace-nowrap stg:px-3 stg:py-2 stg:text-sm stg:text-muted-foreground",
                  i === 0 && "stg:font-medium",
                )}
              >
                {tab}
                {i === 0 && <span className="stg:absolute stg:inset-x-0 stg:-bottom-px stg:h-0.5 stg:bg-border-prominent" />}
              </span>
            ))}
          </div>
        )}
        {groups.map((group) => (
          <section key={group.title} className={cardClasses({ flush: true })}>
            <div className="stg:flex stg:flex-wrap stg:items-baseline stg:gap-x-3 stg:gap-y-1 stg:border-b stg:border-border stg:px-4 stg:py-3">
              <p className="stg:m-0 stg:text-sm stg:font-semibold stg:text-muted-foreground">{group.title}</p>
              {group.purpose !== undefined && <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">{group.purpose}</p>}
            </div>
            <div>
            {group.rows.map((row) => (
              <div key={row} className="stg:grid stg:grid-cols-1 stg:gap-x-3 stg:gap-y-2 stg:border-t stg:border-border stg:px-4 stg:py-3 stg:first:border-t-0 stg:sm:grid-cols-[9.25rem_minmax(0,1fr)]">
                <p className="stg:m-0 stg:text-sm stg:font-medium stg:text-muted-foreground">{row}</p>
                <div className="stg:flex stg:flex-col stg:gap-2">
                  <Bar className="stg:h-3 stg:w-[70%]" />
                  <Bar className="stg:h-3 stg:w-[45%]" />
                </div>
              </div>
            ))}
            </div>
          </section>
        ))}
        {sections.map((title) => (
          <section key={title} className={cardClasses({ flush: true })}>
            <div className={cardHeaderClasses()}>
              <p className="stg:m-0 stg:text-sm stg:font-semibold stg:text-muted-foreground">{title}</p>
            </div>
            <div className="stg:flex stg:flex-col stg:gap-2 stg:p-4">
              <Bar className="stg:h-3 stg:w-[70%]" />
              <Bar className="stg:h-3 stg:w-[45%]" />
            </div>
          </section>
        ))}
      </div>
    </LoadingRegion>
  );
}

// ---------------------------------------------------------------------------
// Couldn't load
// ---------------------------------------------------------------------------

/** Props for {@link DetailReadFailed}. */
export interface DetailReadFailedProps {
  readonly noun: DetailNoun;
  readonly error: Error;
  readonly retry: () => void;
  readonly className?: string;
}

/** The page's read failed: what failed, that nothing about the resource changed, Try again. */
export function DetailReadFailed({ noun, error, retry, className }: DetailReadFailedProps) {
  return (
    <ErrorMessage
      error={error}
      title={`Couldn't load the ${noun.one}.`}
      comfort={`Nothing about the ${noun.one} changed; only this page's read failed.`}
      retry={retry}
      className={className}
    />
  );
}

// ---------------------------------------------------------------------------
// Not here
// ---------------------------------------------------------------------------

/** Props for {@link DetailNotHere}. */
export interface DetailNotHereProps {
  readonly noun: DetailNoun;
  readonly icon: ReactNode;
  /** The address tried, as the reader would write it: `acme/ledger-reviewer`. */
  readonly reference: string;
  /** Where the host lists this kind. Absent, the page offers no way back of its own. */
  readonly listHref?: string;
  readonly renderLink?: RenderLink;
  readonly className?: string;
}

/** Nothing at this address, deleted or not the reader's to see: the address tried, and the way back to the list. */
export function DetailNotHere({ noun, icon, reference, listHref, renderLink, className }: DetailNotHereProps) {
  return (
    <EmptyState
      variant="first-use"
      icon={icon}
      title={`This ${noun.one} isn't here.`}
      description="It may have been deleted, or it belongs to an organization you're not in."
      className={className}
    >
      <div className="stg:flex stg:flex-col stg:items-center stg:gap-3">
        <p className="stg:m-0 stg:break-all stg:font-mono stg:text-xs stg:text-muted-foreground">{reference}</p>
        {listHref !== undefined && (
          <LinkButton href={listHref} renderLink={renderLink}>
            {`Back to ${noun.many}`}
          </LinkButton>
        )}
      </div>
    </EmptyState>
  );
}

// ---------------------------------------------------------------------------
// The three, picked
// ---------------------------------------------------------------------------

/** Props for {@link DetailUnread}. */
export interface DetailUnreadProps {
  readonly noun: DetailNoun;
  /** The read hook's first-load flag. */
  readonly isLoading: boolean;
  /** The read hook's error. */
  readonly error: Error | null;
  /** The read hook's refetch: Couldn't load's Try again. */
  readonly retry: () => void;
  /** The page's shape while it loads. */
  readonly outline: Omit<DetailLoadingOutlineProps, "noun" | "className">;
  /** The not-here page's icon, address tried and way back. */
  readonly notHere: Omit<DetailNotHereProps, "noun" | "className">;
  readonly className?: string;
}

/**
 * What a detail view draws while it holds no resource: loading, couldn't
 * load, or not here (`detailUnreadState`). A view with a resource draws
 * itself, and an error then is a failed read after an edit
 * ({@link DetailRereadNotice}).
 */
export function DetailUnread({ noun, isLoading, error, retry, outline, notHere, className }: DetailUnreadProps) {
  const read = detailUnreadState({ isLoading, error });
  if (read.state === "loading") return <DetailLoadingOutline noun={noun} {...outline} className={className} />;
  if (read.state === "failed") return <DetailReadFailed noun={noun} error={read.error} retry={retry} className={className} />;
  return <DetailNotHere noun={noun} {...notHere} className={className} />;
}

// ---------------------------------------------------------------------------
// The read after an edit failed
// ---------------------------------------------------------------------------

/** Why the read failed, as the end of "Couldn't show the latest version: …". */
const REREAD_REASON: Readonly<Record<ErrorCategory, string>> = {
  unavailable: "Stigmer didn't answer.",
  server: "something went wrong on Stigmer's side.",
  auth: "you're signed out.",
  permission: "you no longer have access to it.",
  "not-found": "it isn't here any more.",
  cancelled: "the read was cancelled.",
  validation: "something went wrong.",
  unknown: "something went wrong.",
};

/** Props for {@link DetailRereadNotice}. */
export interface DetailRereadNoticeProps {
  readonly noun: DetailNoun;
  readonly error: Error;
  readonly retry: () => void;
  /** What the edit did, when the view knows it ("Saved."), leading the line. */
  readonly lead?: string;
  readonly className?: string;
}

/**
 * Under the header, when the read after an edit failed, one line: what the
 * edit did when the view knows it, why the latest version isn't shown, and
 * that the page shows the resource from before the edit; Try again reads
 * again.
 */
export function DetailRereadNotice({ noun, error, retry, lead, className }: DetailRereadNoticeProps) {
  const why = `Couldn't show the latest version: ${REREAD_REASON[classifyError(error)]}`;
  const kept = `What you see is the ${noun.one} before your edit.`;
  return (
    <Notice
      tone="plain"
      icon={ALERT_ICON}
      role="status"
      headline={
        // One sentence, its lead at medium weight and the rest muted, as drawn.
        <>
          {lead !== undefined && <span className="stg:font-medium">{lead}</span>}
          {lead !== undefined && " "}
          <span className={lead === undefined ? "stg:font-medium" : "stg:font-normal stg:text-muted-foreground"}>{why}</span>{" "}
          <span className="stg:font-normal stg:text-muted-foreground">{kept}</span>
        </>
      }
      act={{ label: "Try again", onClick: retry, icon: RETRY_ICON }}
      className={className}
    />
  );
}
