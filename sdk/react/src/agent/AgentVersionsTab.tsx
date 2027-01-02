"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@stigmer/design-tokens";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { ApiResourceReference } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { useAgentVersions, useWhoAmI, type VersionEntry } from "@stigmer/react-core";
import { RotateCcw } from "lucide-react";
import { errorReasonSentence } from "../error/ErrorMessage.js";
import { Notice } from "../internal/surface/Notice.js";
import { useIsNarrowerThan } from "../internal/useIsNarrowerThan.js";
import { VersionTimeline } from "../version-history/VersionTimeline.js";
import { changeSummary, compareAgentSpecs, type CompareWords } from "./agent-spec-diff.js";
import { useModelRegistry } from "../models/useModelRegistry.js";
import { agentHarnessOf } from "./run-defaults.js";
import { plural } from "./overview/anatomy-words.js";
import { CompareVersionsDialog } from "./versions/CompareVersionsDialog.js";
import { GoBackDialog } from "./versions/GoBackDialog.js";
import { TagVersionDialog } from "./versions/TagVersionDialog.js";
import { useCompareWords } from "./versions/useCompareWords.js";
import { useVersionResults } from "./versions/useVersionResults.js";
import { VersionAsItWas } from "./versions/VersionAsItWas.js";
import { VersionDetail } from "./versions/VersionDetail.js";
import { resultWords } from "./versions/version-results.js";
import { lastSaveOf, lastSaveWords, versionName } from "./versions/version-words.js";
import { useChannelList } from "../channel/useChannelList.js";
import { useAgentViewer } from "./useAgentViewer.js";
import { useAgentPlaces, type AgentPlaces } from "./where/useAgentPlaces.js";
import { NewerRuns } from "./where/VersionReach.js";
import { versionOfPlace } from "./where/places.js";

/** Props for {@link AgentVersionsTab}. */
export interface AgentVersionsTabProps {
  /** The current agent resource. */
  readonly agent: Agent;
  /** Additional CSS classes for the root container. */
  readonly className?: string;
  /**
   * The viewer may edit the agent: Tag it and Go back to this version are
   * offered. The server judges each act again.
   * @default false
   */
  readonly editable?: boolean;
  /** Called with the agent as saved by Go back or tagged by Tag it. */
  readonly onSaved?: (agent: Agent) => void;
  /** Called when Go back was refused because the agent changed: read it again. */
  readonly onStale?: () => void;
  /** Opens the agent's answers on a version (Quality); the count reads as plain words without it. */
  readonly onOpenAnswers?: (versionHash: string) => void;
  /** Opens a version's cases; the count reads as plain words without it. */
  readonly onOpenCases?: (versionHash: string) => void;
  /**
   * Every place that runs the agent, as the host already reads them (the
   * agent page passes its one read), so Tag it, Go back and the
   * current-again line name the places each reaches. Absent, the tab reads
   * its own.
   */
  readonly places?: AgentPlaces;
  /** Opens Where it runs, linked where a line names only some places; plain words without it. */
  readonly onOpenWhere?: () => void;
}

/** Below this width the opened version takes the list's place. */
const NARROW_PX = 720;
/** The history's page: the server's default. */
const PAGE = 50;

type Opened = { readonly view: "detail" | "asItWas"; readonly hash: string } | null;
type Popup =
  | { readonly kind: "compare"; readonly initial?: readonly [string, string] }
  | { readonly kind: "tag"; readonly hash: string }
  | { readonly kind: "back"; readonly hash: string }
  | null;

/**
 * Tab content for the "Versions" panel in the agent detail page.
 *
 * Every save that changes what an agent is adds a version, numbered from
 * the oldest. The list shows them newest first: each version's number, who
 * saved it and when, its note, what it changed against the one before it,
 * and how it did in the last 90 days. Opening one shows it whole, with
 * Compare with…, See it as it was, and for an editor Tag it and Go back to
 * this version. Going back saves that version's definition as the agent's:
 * nothing is deleted, and the list then says it is current again. Tag it,
 * Go back and that line name the places each reaches: the channels,
 * routines and agents that run the agent (`places`).
 *
 * All visual properties flow through `--stgm-*` design tokens.
 * Zero Console dependencies — safe for platform builder embedding.
 *
 * @example
 * ```tsx
 * import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
 *
 * function History({ agent }: { agent: Agent }) {
 *   return <AgentVersionsTab agent={agent} editable onSaved={() => {}} />;
 * }
 * ```
 */
export function AgentVersionsTab({
  agent,
  className,
  editable = false,
  onSaved,
  onStale,
  onOpenAnswers,
  onOpenCases,
  places,
  onOpenWhere,
}: AgentVersionsTabProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const bannerRef = useRef<HTMLDivElement>(null);
  const narrow = useIsNarrowerThan(rootRef, NARROW_PX);
  const [opened, setOpened] = useState<Opened>(null);
  const [popup, setPopup] = useState<Popup>(null);
  const pages = useAgentVersions(agent.metadata?.org ?? "", agent.metadata?.slug ?? "");
  const { versions, isLoading, error, refetch, getSpec } = pages;
  const { account } = useWhoAmI();
  const viewerId = account?.metadata?.id;
  // The places the agent runs: the host's read, or the tab's own.
  const ownChannels = useChannelList(places ? "" : (agent.metadata?.id ?? ""), agent.metadata?.org ?? "");
  const viewer = useAgentViewer(agent);
  const ownPlaces = useAgentPlaces(places ? null : agent, ownChannels, viewer);
  const reach = places ?? ownPlaces;

  // A save here or elsewhere moves the agent's current version: read the
  // history again so Current and the numbers follow.
  const currentHash = agent.status?.versionHash ?? "";
  const seenHash = useRef(currentHash);
  useEffect(() => {
    if (seenHash.current === currentHash) return;
    seenHash.current = currentHash;
    refetch();
  }, [currentHash, refetch]);

  // The newest version's number is how many there are; a server that
  // doesn't number versions leaves the count to what is loaded.
  const count = versions[0]?.number ?? versions.length;
  const current = versions.find((entry) => entry.isCurrent === true);
  const wentBack =
    current?.number !== undefined && versions[0]?.number !== undefined && current.number < versions[0].number;
  const currentLabel = wentBack ? "Current again" : "Current";
  const lastSave = lastSaveOf(agent, viewerId);

  const words = useCompareWords(agent, versions, getSpec);
  const results = useVersionResults(
    agent,
    useMemo(() => versions.map((entry) => entry.id), [versions]),
    count,
  );

  const indexOf = (hash: string) => versions.findIndex((entry) => entry.id === hash);
  const previousOf = (hash: string): VersionEntry | undefined => versions[indexOf(hash) + 1];
  const openedEntry = opened !== null ? versions.find((entry) => entry.id === opened.hash) : undefined;
  const detailOpen = opened?.view === "detail" && openedEntry !== undefined;

  // Focus follows what opens: the opened version's heading, the banner.
  useEffect(() => {
    if (opened?.view === "detail") headingRef.current?.focus();
    if (opened?.view === "asItWas") bannerRef.current?.focus();
  }, [opened]);

  const rowLines = (entry: VersionEntry, short: boolean) => {
    const how = resultWords(results.of(entry.id), results.context, short);
    if (short) return [<span key="how" className="stg:text-xs stg:text-muted-foreground">{how}</span>];
    const previous = previousOf(entry.id);
    const what =
      entry.number === 1 || (previous === undefined && !pages.hasMore)
        ? "Its first version."
        : previous === undefined
          ? "Load more to see what it changed."
          : changeSummary(
              compareAgentSpecs(getSpec(previous.id) ?? undefined, getSpec(entry.id) ?? undefined, words),
            );
    // A save's own note says what changed; the computed summary stands in
    // where it said nothing. The version's own view lists every change.
    return entry.sublabel !== undefined ? [] : [<span key="what">{what}</span>];
  };

  // The places that get this version today, by name ("Slack · web chat").
  const runsIn = (entry: VersionEntry): string => {
    const names = reach.all.flatMap((place) => {
      const version = versionOfPlace(place, reach.versions);
      return version.kind === "version" && version.hash === entry.id ? [place.name] : [];
    });
    if (names.length === 0) return "None";
    return names.length > 3 ? `${names.slice(0, 2).join(" \u00B7 ")} and ${names.length - 2} more` : names.join(" \u00B7 ");
  };

  // A tag or a Go back changes what the places' versions are named by:
  // the page's read of them is read again too.
  const saved = (updated: Agent) => {
    onSaved?.(updated);
    refetch();
    reach.versions.refetch();
  };

  if (opened?.view === "asItWas" && openedEntry !== undefined) {
    const spec = getSpec(openedEntry.id);
    if (spec !== null) {
      return (
        <div ref={rootRef} className={cn("stg:@container/detail stg:w-full", className)}>
          <VersionAsItWas
            agent={agent}
            version={openedEntry}
            spec={spec}
            focusRef={bannerRef}
            onBack={() => setOpened({ view: "detail", hash: openedEntry.id })}
          />
        </div>
      );
    }
  }

  const head = (title: string, sub: string) => (
    <div className="stg:min-w-0">
      <h3 className="stg:text-base stg:font-semibold">{title}</h3>
      {sub !== "" && <p className="stg:text-sm stg:text-muted-foreground">{sub}</p>}
    </div>
  );


  if (error !== null && !isLoading && versions.length === 0) {
    return (
      <div ref={rootRef} className={cn("stg:@container/detail stg:flex stg:w-full stg:min-h-[24rem] stg:flex-col stg:gap-3", className)}>
        {head("Versions", "")}
        <Notice
          tone="failed"
          role="alert"
          headline={
            <>
              {"Couldn't read this agent's versions. "}
              <span className="stg:font-normal">{errorReasonSentence(error)}</span>
            </>
          }
          act={{ label: "Try again", onClick: refetch }}
        >
          Nothing was lost: only this read failed. The agent itself is unchanged.
        </Notice>
      </div>
    );
  }

  const listNarrow = detailOpen && !narrow;
  const next = Math.min(PAGE, Math.max(count - versions.length, 0)) || PAGE;
  const footer = pages.hasMore ? (
    pages.loadMoreError !== null ? (
      <div className="stg:border-t stg:border-border">
        <Notice
          tone="failed"
          role="alert"
          className="stg:rounded-none stg:border-0"
          headline={
            <>
              {`Couldn't load the next ${next}. `}
              <span className="stg:font-normal">
                {`${errorReasonSentence(pages.loadMoreError)} The ${versions.length} above are still here.`}
              </span>
            </>
          }
          act={{ label: "Try again", onClick: pages.loadMore }}
        />
      </div>
    ) : (
      <button
        type="button"
        onClick={pages.loadMore}
        disabled={pages.isLoadingMore}
        className="stg:w-full stg:border-t stg:border-border stg:px-4 stg:py-2.5 stg:text-sm stg:font-medium stg:text-foreground stg:hover:bg-accent stg:disabled:text-muted-foreground"
      >
        {pages.isLoadingMore ? "Loading…" : `Load ${next} more`}
      </button>
    )
  ) : undefined;

  const list = (
    <div className="stg:flex stg:flex-col stg:gap-3">
      {isLoading
        ? head("Versions", "Newest first, by when each was first saved.")
        : versions.length === 0
          ? head("Versions", "")
          : head(
              plural(count, "version"),
              "Newest first, by when each was first saved. Each save that changes what the agent is adds one.",
            )}
      {wentBack && !listNarrow && current !== undefined && (
        <Notice tone="plain" role="status" icon={<RotateCcw aria-hidden="true" />} headline={`${versionName(current)} is current again.`}>
          {`${lastSave !== undefined ? `The agent was last saved ${lastSaveWords(lastSave)}. ` : ""}New conversations get ${versionName(current).toLowerCase()}.`}
          {current.number !== undefined && (
            <>
              {" "}
              <NewerRuns places={reach} currentNumber={current.number} total={count} onOpenWhere={onOpenWhere} />
            </>
          )}
        </Notice>
      )}
      {count === 1 && !listNarrow && !isLoading && (
        <p className="stg:text-sm stg:text-muted-foreground">This is its first version. Each save adds one.</p>
      )}
      <VersionTimeline
        entries={versions}
        isLoading={isLoading}
        selectedId={detailOpen ? opened.hash : undefined}
        onEntrySelect={(hash) =>
          setOpened(opened?.view === "detail" && opened.hash === hash ? null : { view: "detail", hash })
        }
        entryLines={(entry) => rowLines(entry, listNarrow)}
        showNotes={!listNarrow}
        currentLabel={currentLabel}
        {...(!listNarrow && count > 1
          ? {
              onCompare: (one: string, two: string) => setPopup({ kind: "compare", initial: [one, two] }),
              intro: "Tick two to compare, or open one to go back to it.",
            }
          : {})}
        columns={
          listNarrow
            ? []
            : [
                { header: "Its tests", cell: (entry) => resultWords(results.of(entry.id), results.context, true) || "Not run" },
                { header: "Runs in", cell: runsIn },
              ]
        }
        footer={footer}
        emptyMessage="No versions yet. This agent was made before Stigmer kept versions. Its next save records its first one, and every save after adds another."
      />
      {/* Why a version's date and the agent's last save can differ: each is read from its own record. */}
      {!listNarrow && !narrow && !isLoading && count > 1 && (
        <p className="stg:text-xs stg:text-muted-foreground">
          Who saved each version, and when, is the save's own record. The agent's last save is read from the agent itself.
        </p>
      )}
    </div>
  );

  const detail =
    detailOpen && openedEntry !== undefined ? (
      <VersionDetail
        version={openedEntry}
        previous={previousOf(openedEntry.id)}
        hasOlder={pages.hasMore}
        getSpec={getSpec}
        words={words}
        result={results.of(openedEntry.id)}
        context={results.context}
        currentLabel={currentLabel}
        {...(wentBack && lastSave !== undefined ? { lastSave } : {})}
        editable={editable}
        newerThanCurrent={
          current?.number !== undefined && openedEntry.number !== undefined && openedEntry.number > current.number
        }
        narrow={narrow}
        headingRef={headingRef}
        onClose={() => setOpened(null)}
        onCompare={() => {
          const other = openedEntry.isCurrent === true ? previousOf(openedEntry.id)?.id : current?.id;
          setPopup({ kind: "compare", initial: [openedEntry.id, other ?? openedEntry.id] });
        }}
        onTag={() => setPopup({ kind: "tag", hash: openedEntry.id })}
        onGoBack={() => setPopup({ kind: "back", hash: openedEntry.id })}
        onSeeAsItWas={() => setOpened({ view: "asItWas", hash: openedEntry.id })}
        {...(onOpenAnswers !== undefined ? { onOpenAnswers } : {})}
        {...(onOpenCases !== undefined ? { onOpenCases } : {})}
      />
    ) : null;

  const popupEntry =
    popup !== null && popup.kind !== "compare" ? versions.find((entry) => entry.id === popup.hash) : undefined;
  const popupSpec = popupEntry !== undefined ? getSpec(popupEntry.id) : null;

  return (
    <div ref={rootRef} className={cn("stg:@container/detail stg:flex stg:w-full stg:min-h-[24rem] stg:gap-6", className)}>
      {narrow && detail !== null ? (
        <div className="stg:min-w-0 stg:flex-1">{detail}</div>
      ) : (
        <>
          <div className={cn("stg:flex stg:min-w-0 stg:flex-col", detail !== null ? "stg:w-[22rem] stg:shrink-0" : "stg:w-full")}>
            {list}
          </div>
          {detail !== null && <div className="stg:min-w-0 stg:flex-1">{detail}</div>}
        </>
      )}
      {popup?.kind === "compare" && (
        <CompareVersionsDialog
          open
          onClose={() => setPopup(null)}
          versions={versions}
          {...(popup.initial !== undefined ? { initial: popup.initial } : {})}
          getSpec={getSpec}
          summaryOf={results.summaryOf}
          resultOf={results.of}
          context={results.context}
          casesOf={results.casesOf}
          words={words}
        />
      )}
      {popup?.kind === "tag" && popupEntry !== undefined && (
        <TagVersionDialog
          open
          onClose={() => setPopup(null)}
          agent={agent}
          version={popupEntry}
          versions={versions}
          places={reach}
          onOpenWhere={onOpenWhere}
          onTagged={saved}
        />
      )}
      {popup?.kind === "back" && popupEntry !== undefined && popupSpec !== null && (
        <GoBackDialog
          open
          onClose={() => setPopup(null)}
          agent={agent}
          version={popupEntry}
          current={current}
          versions={versions}
          spec={popupSpec}
          words={words}
          places={reach}
          onOpenWhere={onOpenWhere}
          {...(viewerId !== undefined ? { viewerId } : {})}
          onSaved={saved}
          onStale={() => onStale?.()}
        />
      )}
    </div>
  );
}
