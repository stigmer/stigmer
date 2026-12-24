"use client";

// How each version of an agent did, read once for the Versions tab: the
// quality report over the last 90 days for the viewer's organization (its
// per-version answers and runs with any problem), and, for someone in the
// agent's own organization, the agent's cases and each shown version's
// latest result per case (the kit's per-version case read, the Quality
// tab's own). The words are `version-results.ts`'s.
// Pinned by `__tests__/AgentVersionsTab.test.tsx`.

import { useMemo } from "react";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { AgentQualityReport, QualitySummary } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { useAgentEvals } from "../../eval/useAgentEvals.js";
import { useOrg } from "../../organization/OrgProvider.js";
import { useAgentQualityReport } from "../../score/useAgentQualityReport.js";
import { useLatestFinishedEvalsRead } from "../../score/useLatestFinishedEvals.js";
import type { VersionCaseResult, VersionEval } from "../../score/quality-view.js";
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
  /** Each case's latest result on the version with this hash, for Compare's per-case rows. */
  readonly casesOf: (hash: string) => readonly VersionCaseResult[];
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
  const { activeOrg } = useOrg();
  const guest =
    activeOrg !== null && activeOrg.metadata?.id !== agent.metadata?.org;
  const quality = useAgentQualityReport(agentId, VERSION_RESULT_DAYS);
  // The cases are the agent's organization's: a guest reads none.
  const evals = useAgentEvals(guest ? "" : agentId);
  const latestRead = useLatestFinishedEvalsRead(
    guest || evals.caseCount === 0 ? "" : agentId,
    versions,
  );
  return useVersionResultsFrom(agent, count, {
    report: quality.report,
    reportRead: quality,
    caseCount: evals.caseCount,
    evalsRead: evals,
    latest: latestRead.latest,
    latestRead,
  });
}

/** The reads {@link useVersionResultsFrom} words, made once by a view that already holds them. */
export interface VersionResultsInputs {
  /** The quality report over {@link VERSION_RESULT_DAYS} days. */
  readonly report: AgentQualityReport | null;
  readonly reportRead: { readonly isLoading: boolean; readonly error: Error | null };
  /** How many cases of its own the agent has. */
  readonly caseCount: number;
  readonly evalsRead: { readonly isLoading: boolean; readonly error: Error | null };
  /** Each version's latest result per case. */
  readonly latest: ReadonlyMap<string, VersionEval>;
  readonly latestRead: { readonly isLoading: boolean; readonly error: Error | null };
}

/** {@link useVersionResults} over reads the caller made: Quality reads them once for every room. */
export function useVersionResultsFrom(
  agent: Agent,
  count: number,
  inputs: VersionResultsInputs,
): VersionResults {
  const { activeOrg, orgs } = useOrg();
  const guest =
    activeOrg !== null && activeOrg.metadata?.id !== agent.metadata?.org;
  const { report, caseCount, latest } = inputs;
  // A failed or unanswered read says so; it never reads as "not used".
  const answersRead = readOf(inputs.reportRead);
  const casesRead = readOf(inputs.evalsRead) ?? readOf(inputs.latestRead);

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
        // Each case's latest result on the version, as Quality's picture reads them.
        const results = latest.get(hash)?.cases ?? [];
        const cases =
          results.length > 0
            ? { passed: results.filter((result) => result.passed).length, ran: results.length }
            : undefined;
        if (summary === undefined && cases === undefined) return NO_RESULT;
        return {
          answers: summary?.runs ?? 0,
          problems: summary?.flaggedRuns ?? 0,
          ...(cases !== undefined ? { cases } : {}),
        };
      },
      summaryOf: (hash: string) => byHash.get(hash),
      casesOf: (hash: string) => latest.get(hash)?.cases ?? [],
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
