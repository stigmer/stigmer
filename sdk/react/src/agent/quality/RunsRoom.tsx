"use client";

/**
 * Quality's Runs: every time the agent's cases were run, newest first,
 * grouped under the version each ran on. A row says what ran ("All 6
 * cases", "The case late-invoice", "with and without payroll"), when, and
 * how it ended (running, stopped at its cost limit, cancelled, couldn't
 * start, and "not counted for this version" for a run on other models or
 * with a plugin the agent doesn't attach), then its cases passed and its
 * cost, with a mark: a tick, a cross, a warning for a run stopped part
 * way, a turning circle while it runs. Twenty show, then fifty more at a
 * time. A row opens the eval run in a pop-up with its results
 * (`EvalRunResults`), each failure's reason read from that run. An editor
 * runs the cases again from here. A guest is told the eval runs are the
 * agent's organization's. All visual properties flow through `--stgm-*`
 * tokens.
 * Pinned by `__tests__/RunsRoom.test.tsx`.
 */

import { useState } from "react";
import { Check, Play, TriangleAlert, X } from "lucide-react";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunPartialReason, EvalRunPhase } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { cn } from "@stigmer/design-tokens";
import { Button } from "../../button/Button.js";
import { ErrorMessage } from "../../error/ErrorMessage.js";
import { LoadingRegion } from "../../internal/LoadingRegion.js";
import { EvalRunResults } from "../../eval-run/EvalRunResults.js";
import { comparedPluginOf, evalRunVersionOf, formatUsd } from "../../eval-run/eval-view.js";
import type { UseEvalRunsReturn } from "../../eval-run/useEvalRuns.js";
import { isFinishedEval, measuresVersion, utcMinuteBareOf } from "../../score/quality-view.js";
import type { VersionNamer } from "../../score/useVersionName.js";
import { isRunning } from "./QualityPicture.js";
import { QualityDialog } from "./QualityDialog.js";
import { RoomHead } from "./RoomHead.js";
import { guestRunsWords, ofWords } from "./quality-words.js";
import type { QualityViewer } from "./useQualityViewer.js";
import { UNSTYLED_LIST } from "../../internal/element-resets.js";

/** How many runs show first, and how many more each press reads. */
export const RUNS_FIRST = 20;
export const RUNS_MORE = 50;

/** Up to this many picked cases are named in a run's row; more are counted. */
const PICKED_NAMED = 3;

/** "a", "a and b", "a, b and c". */
function listWords(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** What an eval run ran, in words: "All 6 cases", "The case late-invoice", "The cases a and b", "Cases matching review-*", with what it compared. */
export function runWhatOf(run: EvalRun): string {
  const glob = run.spec?.caseGlob ?? "";
  const tags = run.spec?.caseTags ?? [];
  const total =
    (run.status?.evals ?? []).reduce((sum, source) => sum + source.cases.length, 0) +
    (run.status?.plugins ?? []).reduce((sum, source) => sum + source.cases.length, 0);
  let what: string;
  const picked = /^\{([^*?[\]{}]+)\}$/.exec(glob);
  if (picked !== null) {
    // Run evals names several picked cases as one {a,b} pattern.
    const names = (picked[1] ?? "").split(",");
    what = names.length <= PICKED_NAMED ? `The cases ${listWords(names)}` : `${names.length} picked cases`;
  } else if (glob !== "") {
    what = /[*?[\]{]/.test(glob) ? `Cases matching ${glob}` : `The case ${glob}`;
  } else if (tags.length > 0) {
    what = `Cases tagged ${tags.join(", ")}`;
  } else {
    what = total > 0 ? `All ${total} ${total === 1 ? "case" : "cases"}` : "Its cases";
  }
  const compared = comparedPluginOf(run);
  if (compared !== undefined) what += ` with and without ${compared.pluginSlug}`;
  if ((run.spec?.targets.length ?? 0) > 0) what += (run.spec?.targets.length ?? 0) === 1 ? ", on another model" : ", on other models";
  return what;
}

/** How an eval run ended, as its row's second line says it after the time; empty when it simply finished. */
export function runEndedOf(run: EvalRun): string {
  const phase = run.status?.phase ?? EvalRunPhase.unspecified;
  if (isRunning(run)) return "running";
  if (phase === EvalRunPhase.failed) return "couldn\u2019t start";
  if (phase === EvalRunPhase.partial) {
    return run.status?.partialReason === EvalRunPartialReason.cancelled
      ? "cancelled"
      : `stopped at the ${formatUsd(run.spec?.maxCostUsd ?? 0)} limit`;
  }
  return "";
}

/** The mark at a row's left. */
function RunMark({ run }: { readonly run: EvalRun }) {
  const box = "stg:inline-flex stg:size-5 stg:shrink-0 stg:items-center stg:justify-center stg:rounded";
  if (isRunning(run)) {
    return (
      <span className={cn(box, "stg:bg-muted")}>
        <span className="stg:size-2.5 stg:animate-spin stg:rounded-full stg:border-2 stg:border-border stg:border-t-foreground stg:motion-reduce:animate-none" />
      </span>
    );
  }
  if (run.status?.phase === EvalRunPhase.partial) {
    return (
      <span className={cn(box, "stg:bg-muted stg:text-muted-foreground")}>
        <TriangleAlert aria-hidden className="stg:size-3" />
      </span>
    );
  }
  const aggregates = run.status?.aggregates;
  const ok =
    run.status?.phase !== EvalRunPhase.failed &&
    (aggregates?.casesTotal ?? 0) > 0 &&
    aggregates?.casesPassed === aggregates?.casesTotal;
  return ok ? (
    <span className={cn(box, "stg:bg-status-ready-subtle stg:text-status-ready")}>
      <Check aria-hidden className="stg:size-3" strokeWidth={2.5} />
    </span>
  ) : (
    <span className={cn(box, "stg:bg-status-failed-subtle stg:text-status-failed")}>
      <X aria-hidden className="stg:size-3" strokeWidth={2.5} />
    </span>
  );
}

/** Props for {@link RunsRoom}. */
export interface RunsRoomProps {
  readonly agent: Agent;
  readonly viewer: QualityViewer;
  /** The agent's eval runs, read once for Quality. */
  readonly runs: UseEvalRunsReturn;
  readonly current: string;
  readonly labelOf: VersionNamer;
  /** Whether the viewer may edit the agent: Run evals and Cancel. */
  readonly canEdit: boolean;
  /** The eval run open in the pop-up; none when omitted. */
  readonly openRunId?: string;
  readonly onOpenRun: (evalRunId: string | undefined) => void;
  /** Opens Run evals. */
  readonly onRunEvals: () => void;
  readonly onNavigateToRun?: (runId: string) => void;
}

/** Runs (the module header). */
export function RunsRoom({
  agent,
  viewer,
  runs,
  current,
  labelOf,
  canEdit,
  openRunId,
  onOpenRun,
  onRunEvals,
  onNavigateToRun,
}: RunsRoomProps) {
  const [shownCount, setShownCount] = useState(RUNS_FIRST);
  const going = runs.evalRuns.some((run) => isRunning(run));
  const head = (
    <RoomHead
      title="Runs"
      line="Every time the cases were run, under the version they ran on."
      aside={
        canEdit && !viewer.guest && !going ? (
          <Button size="xs" onClick={onRunEvals}>
            <Play aria-hidden className="stg:size-3.5" />
            Run evals
          </Button>
        ) : undefined
      }
    />
  );

  let body;
  if (viewer.guest) {
    body = <p className="stg:m-0 stg:p-4 stg:text-sm">{guestRunsWords(viewer.owner)}</p>;
  } else if (runs.isLoading) {
    body = (
      <LoadingRegion label="Loading the eval runs" className="stg:flex stg:flex-col stg:gap-2.5 stg:p-4">
        {["60%", "80%", "50%"].map((width) => (
          <div key={width} className="stg:h-3 stg:animate-pulse stg:rounded stg:bg-muted" style={{ width }} />
        ))}
      </LoadingRegion>
    );
  } else if (runs.error !== null && runs.evalRuns.length === 0) {
    body = (
      <div className="stg:p-4">
        <ErrorMessage error={runs.error} retry={runs.refetch} />
      </div>
    );
  } else if (runs.evalRuns.length === 0) {
    body = (
      <div className="stg:flex stg:flex-col stg:gap-1 stg:p-4">
        <p className="stg:m-0 stg:text-sm">No eval runs yet.</p>
        <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
          {canEdit ? "Run evals asks its cases again, on the current version." : "People who can edit this agent can run its cases."}
        </p>
      </div>
    );
  }

  const shown = runs.evalRuns.slice(0, shownCount);
  const versions = [...new Set(shown.map((run) => evalRunVersionOf(run)))];
  const canShowMore = runs.evalRuns.length > shownCount || runs.hasMore;

  return (
    <>
      {head}
      {body !== undefined ? (
        <div className="stg:overflow-hidden stg:rounded-lg stg:border stg:border-border">{body}</div>
      ) : (
        <>
          {runs.error !== null && (
            <p role="status" className="stg:m-0 stg:text-xs stg:text-muted-foreground">
              Couldn&apos;t read the eval runs again just now; these are from the last read.
            </p>
          )}
          {versions.map((hash) => (
            <section
              key={hash}
              aria-label={labelOf(hash)}
              className="stg:overflow-hidden stg:rounded-lg stg:border stg:border-border"
            >
              <h4 className="stg:m-0 stg:flex stg:items-center stg:gap-2 stg:border-b stg:border-border stg:bg-muted stg:px-4 stg:py-2 stg:text-sm stg:font-medium">
                {labelOf(hash)}
                {hash === current && (
                  <span className="stg:rounded-full stg:border stg:border-border stg:px-1.5 stg:text-xs stg:font-normal stg:text-muted-foreground">
                    current
                  </span>
                )}
              </h4>
              <ul className={UNSTYLED_LIST}>
                {shown
                  .filter((run) => evalRunVersionOf(run) === hash)
                  .map((run) => (
                    <RunRow key={run.metadata?.id ?? ""} run={run} onOpen={() => onOpenRun(run.metadata?.id ?? "")} />
                  ))}
              </ul>
            </section>
          ))}
          {canShowMore && (
            <div>
              <Button
                variant="outline"
                size="xs"
                disabled={runs.isLoadingMore}
                onClick={() => {
                  setShownCount(shownCount + RUNS_MORE);
                  if (runs.evalRuns.length < shownCount + RUNS_MORE && runs.hasMore) runs.loadMore();
                }}
              >
                {runs.isLoadingMore ? "Reading\u2026" : "Show older runs"}
              </Button>
            </div>
          )}
          {runs.loadMoreError !== null && (
            <p role="alert" className="stg:m-0 stg:text-xs stg:text-destructive">
              Couldn&apos;t read older runs: {runs.loadMoreError.message}
            </p>
          )}
        </>
      )}
      <QualityDialog
        open={openRunId !== undefined}
        onClose={() => onOpenRun(undefined)}
        title="Eval run"
        bodyLabel="The eval run's results"
        width="4xl"
      >
        {openRunId !== undefined && (
          <EvalRunResults
            key={openRunId}
            evalRunId={openRunId}
            subjectSlug={agent.metadata?.slug ?? ""}
            canEdit={canEdit && !viewer.guest}
            onNavigateToRun={onNavigateToRun}
            onChanged={runs.refetch}
            nameVersion={labelOf}
          />
        )}
      </QualityDialog>
    </>
  );
}

function RunRow({ run, onOpen }: { readonly run: EvalRun; readonly onOpen: () => void }) {
  const created = run.status?.audit?.specAudit?.createdAt;
  const at = created === undefined ? "" : `${utcMinuteBareOf(timestampDate(created))} UTC`;
  const ended = runEndedOf(run);
  const notCounted = isFinishedEval(run) && !measuresVersion(run) ? "not counted for this version" : "";
  const aggregates = run.status?.aggregates;
  const going = isRunning(run);
  const count = going
    ? `${ofWords(run.status?.triesFinished ?? 0, run.status?.triesTotal ?? 0)} tries`
    : (aggregates?.casesTotal ?? 0) > 0
      ? ofWords(aggregates?.casesPassed ?? 0, aggregates?.casesTotal ?? 0)
      : "none ran";
  return (
    <li className="stg:border-t stg:border-border stg:first:border-t-0">
      <button
        type="button"
        onClick={onOpen}
        className="stg:flex stg:w-full stg:items-start stg:gap-3 stg:px-4 stg:py-2.5 stg:text-left stg:hover:bg-accent stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-inset stg:focus-visible:ring-ring"
      >
        <RunMark run={run} />
        <span className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col">
          <span className="stg:text-sm stg:font-medium stg:text-foreground">{runWhatOf(run)}</span>
          <span className="stg:text-xs stg:text-muted-foreground">
            {[at, notCounted, ended].filter((part) => part !== "").join(" \u00b7 ")}
          </span>
        </span>
        <span className="stg:shrink-0 stg:text-sm stg:tabular-nums">{count}</span>
        <span className="stg:min-w-12 stg:shrink-0 stg:text-right stg:text-sm stg:tabular-nums stg:text-muted-foreground">
          {formatUsd(run.status?.costUsd ?? 0)}
        </span>
      </button>
    </li>
  );
}
