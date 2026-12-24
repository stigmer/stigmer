"use client";

/**
 * The parts every room of Where it runs draws alike: how a place picks its
 * version and which one it gets, the line under each channel, routine and
 * listing agent that says both, a version's name with its Current and tag
 * marks, a room that couldn't be read, and the rows that hold a room's
 * place while it loads. Monochrome; red only for a tag no version holds
 * and a read that failed.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import type { ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { cn } from "@stigmer/design-tokens";
import { Button } from "../../button/Button.js";
import { Tag } from "../../internal/surface/Tag.js";
import { versionOfPlace, type PlaceVersion, type WherePlace } from "./places.js";
import type { NamedVersions } from "./useNamedVersions.js";

/** "version 8", lower case inside a sentence; a version the history can't number by its name. */
export function versionPhrase(named: NamedVersions, hash: string): string {
  const number = named.numberOf(hash);
  return number !== undefined ? `version ${number}` : named.nameOf(hash);
}

/** A tag, in the page's code face. */
export function TagName({ tag }: { readonly tag: string }) {
  return <span className="stg:font-mono">{tag}</span>;
}

/** How `place` picks its version, in words (the drawing's `howWords`). */
export function HowWords({
  place,
  named,
  short = false,
}: {
  readonly place: WherePlace;
  readonly named: NamedVersions;
  /** Without the listing agent's "stays there until…" clause, for a row under Everywhere. */
  readonly short?: boolean;
}) {
  const pick = place.pick;
  switch (pick.how) {
    case "current":
      return <>Follows the current version</>;
    case "tag":
      if (named.holderOf(pick.tag) === null) {
        return (
          <span className="stg:font-medium stg:text-status-failed">
            Names the tag <TagName tag={pick.tag} />, which no version has
          </span>
        );
      }
      return (
        <>
          Follows the tag <TagName tag={pick.tag} />
        </>
      );
    case "hold":
      return <>Held on {versionPhrase(named, pick.hash)}</>;
    case "pin":
      return short ? (
        <>Saved with {versionPhrase(named, pick.hash)}</>
      ) : (
        <>
          Saved with {versionPhrase(named, pick.hash)}; stays there until someone presses Update on {place.name}
        </>
      );
  }
}

/** Which version `place` gets today: "Version 7 (stable)", or "No version" for a tag none holds. */
export function GetsWords({ place, named }: { readonly place: WherePlace; readonly named: NamedVersions }) {
  const version = versionOfPlace(place, named);
  if (version.kind === "none") return <span className="stg:font-medium stg:text-status-failed">No version</span>;
  if (version.kind === "unknown") return <span className="stg:text-muted-foreground">Reading its version…</span>;
  return (
    <>
      <span className="stg:font-medium">{named.nameOf(version.hash)}</span>
      {place.pick.how === "tag" && (
        <span className="stg:text-muted-foreground">
          {" "}
          (<TagName tag={place.pick.tag} />)
        </span>
      )}
    </>
  );
}

/** A version's name, with Current and its tag beside it. */
export function VersionLabel({ version, named }: { readonly version: PlaceVersion; readonly named: NamedVersions }) {
  if (version.kind === "none") return <span className="stg:font-semibold stg:text-status-failed">No such version</span>;
  if (version.kind === "unknown") return <span className="stg:font-semibold stg:text-muted-foreground">Reading its version…</span>;
  const tag = named.tagOf(version.hash);
  return (
    <span className="stg:font-semibold">
      {named.nameOf(version.hash)}
      {version.hash === named.current && <Tag className="stg:ml-2 stg:align-middle">Current</Tag>}
      {tag !== undefined && (
        <Tag mono className="stg:ml-2 stg:align-middle">
          {tag}
        </Tag>
      )}
    </span>
  );
}

/** A notice: plain, or `fail` for what refuses or couldn't be read. */
export function WhereNotice({
  tone = "plain",
  children,
  acts,
}: {
  readonly tone?: "plain" | "fail";
  readonly children: ReactNode;
  readonly acts?: ReactNode;
}) {
  return (
    <div
      role={tone === "fail" ? "alert" : "status"}
      className={cn(
        "stg:flex stg:gap-2.5 stg:rounded-md stg:px-3 stg:py-2.5",
        tone === "fail" ? "stg:bg-status-failed-subtle" : "stg:bg-muted",
      )}
    >
      <TriangleAlert
        aria-hidden
        className={cn("stg:mt-0.5 stg:size-4 stg:shrink-0", tone === "fail" ? "stg:text-status-failed" : "stg:text-muted-foreground")}
      />
      <div className="stg:flex stg:min-w-0 stg:flex-col stg:gap-1.5 stg:text-sm">
        {children}
        {acts !== undefined && <div className="stg:flex stg:flex-wrap stg:gap-2">{acts}</div>}
      </div>
    </div>
  );
}

/** The line under a place: which version it gets and how, its act, and the warning for a tag none holds. */
export function VersionLine({
  place,
  named,
  act,
}: {
  readonly place: WherePlace;
  readonly named: NamedVersions;
  readonly act?: ReactNode;
}) {
  const pick = place.pick;
  const unheld = pick.how === "tag" && named.holderOf(pick.tag) === null;
  return (
    <div className="stg:flex stg:flex-col stg:gap-2">
      <div className="stg:flex stg:flex-wrap stg:items-center stg:justify-between stg:gap-2">
        <p className="stg:m-0 stg:text-sm">
          <GetsWords place={place} named={named} /> <span className="stg:text-muted-foreground">·</span>{" "}
          <HowWords place={place} named={named} />.
        </p>
        {act}
      </div>
      {unheld && pick.how === "tag" && (
        <WhereNotice tone="fail">
          <p className="stg:m-0">
            <span className="stg:font-medium">
              No version is tagged <TagName tag={pick.tag} />; every {place.room === "routines" ? "run" : "conversation"} here would be refused.
            </span>{" "}
            Choose a version.
          </p>
        </WhereNotice>
      )}
    </div>
  );
}

/** A room whose read failed: what couldn't be read, and that the other rooms still work. */
export function RoomUnread({
  what,
  others,
  onRetry,
  unsupported,
}: {
  /** "this agent's channels". */
  readonly what: string;
  /** "Its routines and other agents are still in their rooms." */
  readonly others: string;
  readonly onRetry: () => void;
  /** The server doesn't have this read: said in its own words, with no Try again. */
  readonly unsupported?: string;
}) {
  if (unsupported !== undefined) {
    return (
      <WhereNotice>
        <p className="stg:m-0">
          <span className="stg:font-medium">{unsupported}</span> <span className="stg:text-muted-foreground">{others}</span>
        </p>
      </WhereNotice>
    );
  }
  return (
    <WhereNotice
      tone="fail"
      acts={
        <Button variant="outline" size="xs" onClick={onRetry}>
          Try again
        </Button>
      }
    >
      <p className="stg:m-0">
        <span className="stg:font-medium">Couldn&apos;t read {what}.</span> <span>Stigmer didn&apos;t answer.</span>{" "}
        <span className="stg:text-muted-foreground">{others}</span>
      </p>
    </WhereNotice>
  );
}

/** Grey rows holding a room's place while it loads. */
export function LoadingRows({ rows, label }: { readonly rows: number; readonly label: string }) {
  return (
    <div role="status" aria-label={label} className="stg:overflow-hidden stg:rounded-lg stg:border stg:border-border">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="stg:flex stg:flex-col stg:gap-1.5 stg:border-b stg:border-border stg:px-4 stg:py-3 stg:last:border-b-0">
          <span className="stg:h-3 stg:w-2/5 stg:animate-pulse stg:rounded stg:bg-muted" />
          <span className="stg:h-3 stg:w-3/5 stg:animate-pulse stg:rounded stg:bg-muted" />
        </div>
      ))}
    </div>
  );
}

/** A card: a bordered block every room's places sit in. */
export function WhereCard({
  children,
  className,
  label,
  id,
}: {
  readonly children: ReactNode;
  readonly className?: string;
  readonly label?: string;
  readonly id?: string;
}) {
  return (
    <section
      id={id}
      aria-label={label}
      className={cn("stg:overflow-hidden stg:rounded-lg stg:border stg:border-border stg:bg-background", className)}
    >
      {children}
    </section>
  );
}
