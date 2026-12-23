"use client";

// How each version of an agent did, read once for the Versions tab: the
// quality report over the last 90 days for the viewer's organization (its
// per-version answers and runs with any problem), and, for someone in the
// agent's own organization, the agent's cases and each shown version's
// latest finished eval run (the kit's per-version case read, the Quality
// tab's own). The words are `version-results.ts`'s.
// Pinned by `__tests__/AgentVersionsTab.test.tsx`.

import { useMemo } from "react";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { QualitySummary } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { useAgentEvals } from "../../eval/useAgentEvals.js";
import { useOrg } from "../../organization/OrgProvider.js";
import { useAgentQualityReport } from "../../score/useAgentQualityReport.js";
import { useLatestFinishedEvalsRead } from "../../score/useLatestFinishedEvals.js";
import {
  NO_RESULT,
  VERSION_RESULT_DAYS,
  type ResultContext,
  type ResultRead,
  type VersionResult,
} from "./version-results.js";

/** A read's state as the words take it: absent once it answered. */
function readOf(read: {
  readonly isLoading: boolean;
  readonly error: Error | null;
}): ResultRead | undefined {
  if (read.error !== null) return "failed";
  return read.isLoading ? "loading" : undefined;
}

/** Return value of {@link useVersionResults}. */
export interface VersionResults {
  /** How the version with this hash did; no answers and no cases when nothing names it. */
  readonly of: (hash: string) => VersionResult;
  /** The quality report's counts for the version with this hash; absent when nothing names it. */
  readonly summaryOf: (hash: string) => QualitySummary | undefined;
  /** What the words need beyond one version's counts. */
  readonly context: ResultContext;
}

/**
 * @param agent    The agent; its id and organization.
 * @param versions The hashes of the versions shown, newest first.
 * @param count    How many versions the agent has.
 */
export function useVersionResults(
  agent: Agent,
  versions: readonly string[],
  count: number,
): VersionResults {
  const agentId = agent.metadata?.id ?? "";
  const { activeOrg, orgs } = useOrg();
  const guest =
    activeOrg !== null && activeOrg.metadata?.id !== agent.metadata?.org;
  const quality = useAgentQualityReport(agentId, VERSION_RESULT_DAYS);
  const report = quality.report;
  // The cases are the agent's organization's: a guest reads none.
  const evals = useAgentEvals(guest ? "" : agentId);
  const caseCount = evals.caseCount;
  const latestRead = useLatestFinishedEvalsRead(
    guest || caseCount === 0 ? "" : agentId,
    versions,
  );
  const latest = latestRead.latest;
  // A failed or unanswered read says so; it never reads as "not used".
  const answersRead = readOf(quality);
  const casesRead = readOf(evals) ?? readOf(latestRead);

  return useMemo(() => {
    const byHash = new Map(
      (report?.versions ?? []).map((version) => [
        version.agentVersionHash,
        version.summary,
      ]),
    );
    const guestOrg = guest
      ? activeOrg?.metadata?.name ||
        activeOrg?.metadata?.slug ||
        "your organization"
      : undefined;
    const owner = guest
      ? orgs.find((org) => org.metadata?.id === agent.metadata?.org)
      : undefined;
    const ownerOrg =
      owner?.metadata?.name || owner?.metadata?.slug || undefined;
    return {
      of: (hash: string): VersionResult => {
        const summary = byHash.get(hash);
        // The eval run's case counts, as the Quality tab's pass rate reads them.
        const aggregates = latest.get(hash)?.status?.aggregates;
        const cases =
          aggregates !== undefined && aggregates.casesTotal > 0
            ? { passed: aggregates.casesPassed, ran: aggregates.casesTotal }
            : undefined;
        if (summary === undefined && cases === undefined) return NO_RESULT;
        return {
          answers: summary?.runs ?? 0,
          problems: summary?.flaggedRuns ?? 0,
          ...(cases !== undefined ? { cases } : {}),
        };
      },
      summaryOf: (hash: string) => byHash.get(hash),
      context: {
        versions: count,
        hasCases: caseCount > 0,
        ...(answersRead !== undefined ? { answersRead } : {}),
        ...(casesRead !== undefined ? { casesRead } : {}),
        ...(guestOrg !== undefined ? { guestOrg } : {}),
        ...(ownerOrg !== undefined ? { ownerOrg } : {}),
      },
    };
  }, [
    report,
    latest,
    guest,
    activeOrg,
    orgs,
    agent,
    caseCount,
    count,
    answersRead,
    casesRead,
  ]);
}
