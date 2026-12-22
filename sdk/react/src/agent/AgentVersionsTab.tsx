"use client";

import { useMemo, useState } from "react";
import { getUserMessage } from "@stigmer/client";
import { cn } from "@stigmer/design-tokens";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { VersionTimeline } from "../version-history/VersionTimeline.js";
import { DiffViewer } from "../version-history/DiffViewer.js";
import { computeDiff, useAgentVersions } from "@stigmer/react-core";
import { LoadMoreFooter } from "../internal/LoadMoreFooter.js";
import { Notice } from "../internal/surface/Notice.js";

/** Props for {@link AgentVersionsTab}. */
export interface AgentVersionsTabProps {
  /** The current agent resource. */
  readonly agent: Agent;
  /** Additional CSS classes for the root container. */
  readonly className?: string;
}

/**
 * Tab content for the "Versions" panel in the agent detail page.
 *
 * Every apply that changes an agent records a version; every conversation
 * turn records the version it ran. The timeline lists them newest first,
 * with the current one marked and each version's tag and message; selecting
 * an older version shows how its instructions differ from the current
 * version's, so a reader can see what a past turn's agent was told.
 *
 * All visual properties flow through `--stgm-*` design tokens.
 * Zero Console dependencies — safe for platform builder embedding.
 *
 * @example
 * ```tsx
 * import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
 *
 * function History({ agent }: { agent: Agent }) {
 *   return <AgentVersionsTab agent={agent} />;
 * }
 * ```
 */
export function AgentVersionsTab({ agent, className }: AgentVersionsTabProps) {
  const [selectedHash, setSelectedHash] = useState<string | null>(null);
  const versionPages = useAgentVersions(
    agent.metadata?.org ?? "",
    agent.metadata?.slug ?? "",
  );
  const { versions, isLoading, error, refetch, getSpec } = versionPages;
  // The current version, when the loaded history holds it; with none
  // loaded there is nothing to compare against, so no diff is shown.
  const currentHash = versions.find((v) => v.isCurrent)?.id ?? "";
  const showDiff =
    selectedHash !== null && currentHash !== "" && selectedHash !== currentHash;

  const hunks = useMemo(() => {
    if (!showDiff) return [];
    return computeDiff(
      withFinalNewline(getSpec(selectedHash)?.instructions ?? ""),
      withFinalNewline(getSpec(currentHash)?.instructions ?? ""),
    );
  }, [showDiff, selectedHash, currentHash, getSpec]);

  if (error !== null && !isLoading && versions.length === 0) {
    const reason = getUserMessage(error).replace(/\.+$/, "");
    return (
      <div className={cn("stg:flex stg:min-h-[24rem]", className)}>
        <div className="stg:w-full stg:max-w-md stg:pt-2">
          <Notice
            tone="failed"
            role="alert"
            headline={`Couldn't read this agent's versions: ${reason}. The agent itself is unchanged.`}
            act={{ label: "Try again", onClick: refetch }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className={cn("stg:flex stg:min-h-[24rem] stg:gap-4", className)}>
      <div
        className={cn(
          "stg:flex stg:shrink-0 stg:flex-col stg:overflow-y-auto",
          showDiff ? "stg:w-[280px]" : "stg:w-full stg:max-w-md",
        )}
      >
        <VersionTimeline
          entries={versions}
          isLoading={isLoading}
          selectedId={selectedHash ?? undefined}
          onEntrySelect={setSelectedHash}
          emptyMessage="No versions yet. The agent's next change records its first version."
        />
        <LoadMoreFooter hasMore={versionPages.hasMore} loadMore={versionPages.loadMore} isLoadingMore={versionPages.isLoadingMore} loadMoreError={versionPages.loadMoreError} />
      </div>

      {showDiff && (
        <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col">
          <div className="stg:mb-2 stg:flex stg:items-center stg:gap-2 stg:text-xs stg:text-muted-foreground">
            <span>
              Comparing{" "}
              <code className="stg:rounded stg:bg-muted stg:px-1 stg:py-0.5 stg:font-mono stg:text-2xs">
                {selectedHash.slice(0, 8)}
              </code>{" "}
              with current
            </span>
          </div>
          <DiffViewer
            hunks={hunks}
            filePath="instructions"
            className="stg:flex-1"
          />
        </div>
      )}
    </div>
  );
}

/**
 * Instructions end without a newline as often as with one; diffing them as
 * written would mark an unchanged last line as removed and re-added.
 */
function withFinalNewline(text: string): string {
  return text === "" || text.endsWith("\n") ? text : `${text}\n`;
}
