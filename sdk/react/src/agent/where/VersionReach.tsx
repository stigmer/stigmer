"use client";

/**
 * The places a version change reaches, as the Versions tab says them, from
 * the page's one read of the places (`useAgentPlaces`): the places a tag
 * moves (Tag it), what moves and what stays when an older version is made
 * current (Go back), and where the versions newer than the current one
 * still run (the current-again line). Each names up to three places, then
 * how many more, with Where it runs to list them.
 *
 * Pinned by `__tests__/VersionReach.test.tsx`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { Fragment, type ReactNode } from "react";
import { versionOfPlace, type VersionPick, type VersionedPlace } from "./places.js";
import type { AgentPlaces } from "./useAgentPlaces.js";
import type { NamedVersions } from "./useNamedVersions.js";
import { TagName, versionPhrase } from "./WhereParts.js";

/** "a, b and c"; past `max + 1` items, the first `max` and "and N {rest}". */
export function listWords(items: readonly ReactNode[], rest: (count: number) => ReactNode, max = 3): ReactNode {
  const shown = items.length <= max + 1 ? items : items.slice(0, max);
  const joined = shown.map((item, index) => (
    <Fragment key={index}>
      {index > 0 && (index === shown.length - 1 && shown.length === items.length ? " and " : ", ")}
      {item}
    </Fragment>
  ));
  return shown.length === items.length ? (
    <>{joined}</>
  ) : (
    <>
      {joined} and {rest(items.length - max)}
    </>
  );
}

/** Where it runs, as a link when the host can open it. */
function WhereLink({ onOpenWhere }: { readonly onOpenWhere?: () => void }) {
  if (onOpenWhere === undefined) return <>Where it runs</>;
  return (
    <button type="button" onClick={onOpenWhere} className="stg:p-0 stg:text-foreground stg:underline stg:underline-offset-2">
      Where it runs
    </button>
  );
}

/** "the chat link Month-end questions", "the Slack channel #finance", "the routine Nightly sweep". */
function placePhrase(place: VersionedPlace): string {
  if (place.room === "routines") return `the routine ${place.name}`;
  if (place.kind === "chat") return `the chat link ${place.name}`;
  return `the ${place.kind === "slack" ? "Slack" : "WhatsApp"} channel ${place.name}`;
}

/** Tag it: who follows the tag, and what moving it here does to them. */
export function TagReach({
  places,
  tag,
  targetHash,
  onOpenWhere,
}: {
  readonly places: AgentPlaces;
  readonly tag: string;
  readonly targetHash: string;
  readonly onOpenWhere?: () => void;
}) {
  const named = places.versions;
  const target = versionPhrase(named, targetHash);
  const following = places.all.filter((place) => place.pick.how === "tag" && place.pick.tag === tag);
  if (following.length === 0) {
    return (
      <p className="stg:m-0 stg:text-sm">
        Nothing you can see names <TagName tag={tag} /> yet. Channels, routines and code that name it will start on {target}.
      </p>
    );
  }
  const whose = following.length === 1 ? `${following[0]?.name ?? ""}\u2019s` : "their";
  return (
    <p className="stg:m-0 stg:text-sm">
      {listWords(
        following.map((place) => place.name),
        (count) => (
          <>
            {count} more places; <WhereLink onOpenWhere={onOpenWhere} /> lists them
          </>
        ),
      )}{" "}
      {following.length === 1 ? "follows" : "follow"} <TagName tag={tag} />. Moving it here starts {whose} new conversations on {target};
      ones under way keep theirs.
    </p>
  );
}

/** A pick that keeps its version: every way but following the current one. */
type KeptPick = Exclude<VersionPick, { readonly how: "current" }>;

/** How a place that keeps its version keeps it, as Go back's box says it. */
function keepsWords(pick: KeptPick, named: NamedVersions): ReactNode {
  switch (pick.how) {
    case "tag": {
      const holder = named.holderOf(pick.tag);
      if (holder === null) {
        return (
          <>
            names <TagName tag={pick.tag} />, which no version has
          </>
        );
      }
      return (
        <>
          follows <TagName tag={pick.tag} />
          {holder !== undefined ? `, on ${versionPhrase(named, holder)}` : ""}
        </>
      );
    }
    case "hold":
      return <>is held on {versionPhrase(named, pick.hash)}</>;
    case "pin":
      return <>stays on {versionPhrase(named, pick.hash)}, the version it was saved with</>;
  }
}

/** Go back's "Moves to … at once": new conversations, the places following the current version, and code that asks for it. */
export function BackMoves({ places, onOpenWhere }: { readonly places: AgentPlaces; readonly onOpenWhere?: () => void }) {
  const moves = places.all.filter((place): place is VersionedPlace => place.pick.how === "current" && place.room !== "agents");
  if (moves.length === 0) return <>New conversations, and code that asks for the current version.</>;
  return (
    <>
      New conversations,{" "}
      {listWords(moves.map(placePhrase), (count) => (
        <>
          {count} more channels and routines (<WhereLink onOpenWhere={onOpenWhere} /> lists them)
        </>
      ))}
      , and code that asks for the current version.
    </>
  );
}

/** Go back's "What it doesn't change": each place that names a tag or a version, and how it keeps it; `null` when none does. */
export function BackStays({ places, onOpenWhere }: { readonly places: AgentPlaces; readonly onOpenWhere?: () => void }) {
  const stays = places.all.flatMap((place) => (place.pick.how === "current" ? [] : [{ place, pick: place.pick }]));
  if (stays.length === 0) return null;
  const shown = stays.length > 4 ? stays.slice(0, 3) : stays;
  return (
    <>
      {shown.map(({ place, pick }) => (
        <p key={place.id} className="stg:m-0 stg:text-sm">
          {place.name} {keepsWords(pick, places.versions)}.
        </p>
      ))}
      {stays.length > 4 && (
        <p className="stg:m-0 stg:text-sm">
          And {stays.length - 3} more, each on the version it names; <WhereLink onOpenWhere={onOpenWhere} /> lists them.
        </p>
      )}
    </>
  );
}

/**
 * The current-again line's last sentence: where the versions newer than
 * the current one still run. "Version 8 runs only where something names
 * it: nowhere today."
 */
export function NewerRuns({
  places,
  currentNumber,
  total,
  onOpenWhere,
}: {
  readonly places: AgentPlaces;
  /** The current version's number. */
  readonly currentNumber: number;
  /** How many versions there are: the newest's number. */
  readonly total: number;
  readonly onOpenWhere?: () => void;
}) {
  if (total <= currentNumber) return null;
  const named = places.versions;
  const one = currentNumber + 1 === total;
  const range = one ? `Version ${total} runs` : `Versions ${currentNumber + 1} to ${total} run`;
  const its = one ? "it" : "them";
  const newer = places.all.flatMap((place) => {
    if (place.pick.how === "current") return [];
    const version = versionOfPlace(place, named);
    if (version.kind !== "version") return [];
    const number = named.numberOf(version.hash);
    return number !== undefined && number > currentNumber ? [{ place, number }] : [];
  });
  if (newer.length === 0) return <>{`${range} only where something names ${its}: nowhere today.`}</>;
  return (
    <>
      {range} only where something names {its}:{" "}
      {listWords(
        newer.map(({ place, number }) => (
          <>
            {place.name} gets version {number}
            {place.pick.how === "tag" ? (
              <>
                , through <TagName tag={place.pick.tag} />
              </>
            ) : place.pick.how === "pin" ? (
              ", the version it was saved with"
            ) : (
              ""
            )}
          </>
        )),
        (count) => (
          <>
            {count} more places; <WhereLink onOpenWhere={onOpenWhere} /> lists them
          </>
        ),
      )}
      .
    </>
  );
}
