"use client";

/**
 * Quality's Overview: one picture of every version of an agent used in the
 * last 90 days, a column each, oldest at the left. On top, the real
 * answers: one square per answer (or per 2, 5, 10 or more, the same in
 * every column, so the busiest column draws at most 60), red for an answer
 * with a problem (a failed check, a thumbs down, or the AI judge failed
 * it), with "3 of 120" under each column. Under them, the evals: one row
 * per case of the agent's own, a tick or a cross under each version for
 * its latest result there (`VersionEvals`, quality-view.ts), a dashed box
 * where it didn't run, a turning circle in the current column while a run
 * there hasn't reached it; then "Passing" per version. The rows are
 * ranked failing first, then not run, then flaky (passing now, failed on
 * an older version shown), then passing; past eight, the first six show,
 * with "Show all" and the rest in words.
 *
 * The newest five versions show (three on a narrow screen), and when the
 * counts loaded, a line says how many there are, linking Versions. A
 * version's head opens
 * Versions at it, a column of squares opens Needs a look on that version,
 * a row opens the case, and Compare two versions opens the one Compare at
 * How each did. A guest is told whose the cases are; a read that fails
 * says so in its half, and the report refused as too large says the
 * Checks room counts a shorter time. All visual properties flow through
 * `--stgm-*` tokens.
 * Pinned by `__tests__/QualityRooms.test.tsx`.
 */

import { useMemo, useRef, useState } from "react";
import { Check, GitCompare, Minus, X } from "lucide-react";
import type { AgentQualityReport } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { EvalRunPhase, EvalRunTryState } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import type { VersionEntry } from "@stigmer/react-core";
import { cn } from "@stigmer/design-tokens";
import { Button } from "../../button/Button.js";
import { LoadingRegion } from "../../internal/LoadingRegion.js";
import { useIsNarrowerThan } from "../../internal/useIsNarrowerThan.js";
import { evalRunVersionOf } from "../../eval-run/eval-view.js";
import { caseKeyOf, type VersionEval } from "../../score/quality-view.js";
import { caseTitleOf } from "./case-words.js";
import type { VersionNamer } from "../../score/useVersionName.js";
import {
  GRID_ALL_UP_TO,
  GRID_CUT,
  RESULTS_UNREAD,
  caseRankOf,
  guestCasesWords,
  ofWords,
  restWordsOf,
  shownVersionCount,
  squareKeyOf,
  squareUnitOf,
  squaresOf,
  type CaseMark,
} from "./quality-words.js";
import type { AgentViewerNames } from "../useAgentViewer.js";
import { UNSTYLED_LIST } from "../../internal/element-resets.js";

/** The report's state, as the picture's top half draws it. */
export type PictureReportState =
  | { readonly kind: "loading" }
  | { readonly kind: "failed" }
  | { readonly kind: "too-large" }
  | { readonly kind: "ready"; readonly report: AgentQualityReport | null };

/** The cases' state, as the grid draws it. */
export type PictureCasesState =
  | { readonly kind: "loading" }
  | { readonly kind: "failed" }
  /** The cases were read, but not their results: no version is drawn as never run. */
  | { readonly kind: "results-failed"; readonly retry: () => void }
  | {
      readonly kind: "ready";
      /** The agent's own cases, by name, in the evals' order. */
      readonly own: readonly string[];
      /** Whether its plugins bring cases of their own. */
      readonly plugins: boolean;
      /** Each version's latest result per case. */
      readonly results: ReadonlyMap<string, VersionEval>;
    };

/** Props for {@link QualityPicture}. */
export interface QualityPictureProps {
  readonly viewer: AgentViewerNames;
  readonly editable: boolean;
  readonly report: PictureReportState;
  readonly cases: PictureCasesState;
  /** The agent's versions, newest first, as Versions lists them. */
  readonly versions: readonly VersionEntry[];
  /** The agent's current version's hash. */
  readonly current: string;
  readonly labelOf: VersionNamer;
  /** The newest eval run, when it runs now on the current version. */
  readonly running?: EvalRun;
  /** Opens Versions, at a version when one is given. */
  readonly onOpenVersions?: (hash?: string) => void;
  /** Opens Needs a look on one version. */
  readonly onOpenAnswers: (hash: string) => void;
  /** Opens one of the agent's own cases. */
  readonly onOpenCase: (caseName: string) => void;
  /** Opens Compare at How each did. */
  readonly onCompare: () => void;
  /** Opens Add a case, for an editor of an agent with no case of its own. */
  readonly onAddCase?: () => void;
}

/**
 * The versions the picture can draw, oldest first: every version with an
 * answer or a run that ended with none in the window, every version a case
 * has a result on, and the current one; when the counts can't be read
 * (`report` is null), the agent's version history as well, so the eval
 * grid and Compare keep recent versions that had no case results.
 */
export function pictureVersionsOf(
  report: AgentQualityReport | null,
  versions: readonly VersionEntry[],
  current: string,
  results: ReadonlyMap<string, VersionEval> = new Map(),
): readonly string[] {
  const used = new Set<string>();
  if (report === null) {
    for (const entry of versions) if (entry.id !== "") used.add(entry.id);
  } else {
    for (const version of report?.versions ?? []) {
      if (version.agentVersionHash !== "") used.add(version.agentVersionHash);
    }
  }
  for (const hash of results.keys()) if (hash !== "") used.add(hash);
  if (current !== "") used.add(current);
  const order = new Map(versions.map((entry, index) => [entry.id, index]));
  // Newest first in `versions`; a hash it doesn't hold sorts as the oldest.
  return [...used].sort((a, b) => (order.get(b) ?? Number.MAX_SAFE_INTEGER) - (order.get(a) ?? Number.MAX_SAFE_INTEGER));
}

/** The case names a running eval run has finished, its tries all graded or not graded: the agent's own, or one plugin's when `plugin` names it. */
export function finishedIn(
  run: EvalRun | undefined,
  plugin?: { readonly id: string; readonly slug: string },
): ReadonlySet<string> {
  const done = new Set<string>();
  const sources =
    plugin === undefined
      ? (run?.status?.evals ?? [])
      : (run?.status?.plugins ?? []).filter(
          (source) => (plugin.id !== "" && source.pluginId === plugin.id) || source.pluginSlug === plugin.slug,
        );
  for (const source of sources) {
    for (const test of source.cases) {
      const tries = test.targets.flatMap((target) => target.withPlugin?.tries ?? []);
      const settled = tries.length > 0 && tries.every(
        (attempt) => attempt.state === EvalRunTryState.graded || attempt.state === EvalRunTryState.not_graded,
      );
      if (settled || test.notRunReason !== "") done.add(test.caseName);
    }
  }
  return done;
}

/** Whether an eval run is still going. */
export function isRunning(run: EvalRun | undefined): boolean {
  const phase = run?.status?.phase;
  return phase === EvalRunPhase.pending || phase === EvalRunPhase.running;
}

/** One version's column of squares and its words. */
function Squares({
  answers,
  problems,
  unit,
  name,
  current,
  onOpen,
}: {
  readonly answers: number;
  readonly problems: number;
  readonly unit: number;
  readonly name: string;
  readonly current: boolean;
  readonly onOpen: () => void;
}) {
  const { problem, plain } = squaresOf(answers, problems, unit);
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        "stg:-m-1 stg:flex stg:flex-col stg:gap-1.5 stg:rounded-md stg:p-1 stg:text-left stg:hover:bg-accent",
        "stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring",
      )}
    >
      <span
        role="img"
        aria-label={`${name}: ${ofWords(problems, answers)} answers had a problem`}
        className="stg:flex stg:max-w-[86px] stg:flex-wrap-reverse stg:content-start stg:gap-1"
      >
        {Array.from({ length: problem }, (_, index) => (
          <i key={`p${index}`} className="stg:size-[11px] stg:rounded-[2px] stg:bg-status-failed" />
        ))}
        {Array.from({ length: plain }, (_, index) => (
          <i key={`o${index}`} className="stg:size-[11px] stg:rounded-[2px] stg:bg-muted-foreground stg:opacity-30" />
        ))}
      </span>
      <span className="stg:text-xs stg:tabular-nums">
        {answers === 0 ? (
          <span className="stg:text-muted-foreground">Not used yet</span>
        ) : (
          <>
            <b className={cn("stg:font-medium", current && "stg:text-foreground")}>{problems.toLocaleString("en-US")}</b>{" "}
            <span className="stg:text-muted-foreground">of {answers.toLocaleString("en-US")}</span>
          </>
        )}
      </span>
    </button>
  );
}

/** A case's result on one version, as a small box: a tick, a cross, dashed for not run, a circle while running. */
export function CaseMarkBox({ mark, small = false }: { readonly mark: CaseMark; readonly small?: boolean }) {
  const size = small ? "stg:size-4" : "stg:size-5";
  if (mark === "passed") {
    return (
      <span className={cn(size, "stg:inline-flex stg:shrink-0 stg:items-center stg:justify-center stg:rounded stg:bg-status-ready-subtle stg:text-status-ready")}>
        <Check aria-hidden className="stg:size-3" strokeWidth={2.5} />
      </span>
    );
  }
  if (mark === "failed") {
    return (
      <span className={cn(size, "stg:inline-flex stg:shrink-0 stg:items-center stg:justify-center stg:rounded stg:bg-status-failed-subtle stg:text-status-failed")}>
        <X aria-hidden className="stg:size-3" strokeWidth={2.5} />
      </span>
    );
  }
  if (mark === "not-graded") {
    // It ran, so never the dashed empty box of "not run"; graded neither way.
    return (
      <span className={cn(size, "stg:inline-flex stg:shrink-0 stg:items-center stg:justify-center stg:rounded stg:bg-muted stg:text-muted-foreground")}>
        <Minus aria-hidden className="stg:size-3" strokeWidth={2.5} />
      </span>
    );
  }
  if (mark === "running") {
    return (
      <span className={cn(size, "stg:inline-flex stg:shrink-0 stg:items-center stg:justify-center")}>
        <span className="stg:size-2.5 stg:animate-spin stg:rounded-full stg:border-2 stg:border-border stg:border-t-foreground stg:motion-reduce:animate-none" />
      </span>
    );
  }
  return <span className={cn(size, "stg:inline-block stg:shrink-0 stg:rounded stg:border stg:border-dashed stg:border-muted-foreground/50")} />;
}

const MARK_WORDS: Readonly<Record<CaseMark, string>> = {
  passed: "Passed",
  failed: "Failed",
  "not-run": "Not run on this version",
  "not-graded": "Ran, not graded",
  running: "Running now",
};

/** The picture (the module header). */
export function QualityPicture({
  viewer,
  editable,
  report,
  cases,
  versions,
  current,
  labelOf,
  running,
  onOpenVersions,
  onOpenAnswers,
  onOpenCase,
  onCompare,
  onAddCase,
}: QualityPictureProps) {
  const root = useRef<HTMLDivElement | null>(null);
  const narrow = useIsNarrowerThan(root, 640);
  const [allRows, setAllRows] = useState(false);
  const reportData = report.kind === "ready" ? report.report : null;
  const results = cases.kind === "ready" ? cases.results : new Map<string, VersionEval>();
  const every = useMemo(
    () => pictureVersionsOf(reportData, versions, current, results),
    [reportData, versions, current, results],
  );
  const shown = every.slice(-shownVersionCount(narrow));
  const summaryOf = (hash: string) =>
    reportData?.versions?.find((version) => version.agentVersionHash === hash)?.summary;
  const most = Math.max(0, ...shown.map((hash) => summaryOf(hash)?.runs ?? 0));
  const unit = squareUnitOf(most);
  const columns = narrow
    ? { gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }
    : { gridTemplateColumns: `152px repeat(${shown.length}, minmax(0, 1fr))` };

  if (report.kind === "loading" && cases.kind === "loading") {
    // The width is measured on the same outer element the picture draws
    // in (one div at the root, kept across both returns), so a picture that
    // loads first still learns it is narrow.
    return (
      <div ref={root}>
        <LoadingRegion label="Loading the picture of every version" className="stg:flex stg:flex-col stg:gap-2.5 stg:rounded-lg stg:border stg:border-border stg:p-4">
          {["30%", "90%", "90%", "60%"].map((width, at) => (
            <div key={`${at}:${width}`} className="stg:h-3 stg:animate-pulse stg:rounded stg:bg-muted" style={{ width }} />
          ))}
        </LoadingRegion>
      </div>
    );
  }

  const squaresNote =
    report.kind === "failed"
      ? "Couldn\u2019t be counted just now."
      : report.kind === "too-large"
        ? "Too many to count in 90 days. The Checks room counts a shorter time."
        : "";
  const gridNote = viewer.guest
    ? guestCasesWords(viewer.owner, viewer.here)
    : cases.kind === "failed"
      ? "The cases couldn\u2019t be read just now."
      : cases.kind === "results-failed"
        ? RESULTS_UNREAD
      : cases.kind === "ready" && cases.own.length === 0
        ? `No cases of its own yet.${cases.plugins ? " Its plugins\u2019 cases are under Cases." : ""}`
        : "";
  const going = running !== undefined && evalRunVersionOf(running) === current ? running : undefined;
  const finished = finishedIn(going);
  const markOf = (caseName: string, hash: string): CaseMark => {
    if (going !== undefined && hash === current && !finished.has(caseName)) return "running";
    const result = results.get(hash)?.cases.find(
      (entry) => entry.set === "agent" && caseKeyOf(entry.set, entry.plugin, entry.caseName) === caseKeyOf("agent", "", caseName),
    );
    if (result === undefined) {
      const unscored = results.get(hash)?.notGraded?.some(
        (entry) => entry.set === "agent" && entry.caseName === caseName,
      );
      return unscored === true ? "not-graded" : "not-run";
    }
    return result.passed ? "passed" : "failed";
  };
  const own = cases.kind === "ready" ? cases.own : [];
  // The key names "not graded" only where a shown version holds one.
  const anyNotGraded = shown.some((hash) => own.some((caseName) => markOf(caseName, hash) === "not-graded"));
  const ranked = own
    .map((caseName, index) => ({ caseName, index, rank: caseRankOf(shown.map((hash) => markOf(caseName, hash))) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.caseName);
  const cut = ranked.length > GRID_ALL_UP_TO && !allRows ? GRID_CUT : ranked.length;
  const rest = ranked.slice(cut);
  const nameOf = (hash: string) => labelOf(hash);

  return (
    <div ref={root} className="stg:flex stg:flex-col stg:rounded-lg stg:border stg:border-border stg:px-4 stg:pb-2 stg:pt-4">
      {reportData !== null && every.length > shown.length && (
        <p className="stg:mb-2 stg:text-xs stg:text-muted-foreground">
          The {shown.length} newest of{" "}
          <button
            type="button"
            onClick={() => onOpenVersions?.()}
            className="stg:underline stg:underline-offset-2 stg:hover:text-foreground stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
          >
            {every.length} versions
          </button>{" "}
          used in the last 90 days.
          {gridNote === "" && shown.length > 1 ? " Compare two versions can pick any of them." : ""}
        </p>
      )}
      <div className="stg:grid stg:w-full stg:items-center stg:gap-x-2 stg:text-xs" style={columns}>
        {!narrow && <span />}
        {shown.map((hash) => (
          <button
            key={hash}
            type="button"
            onClick={() => onOpenVersions?.(hash)}
            className={cn(
              "stg:truncate stg:text-left stg:hover:underline stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring",
              hash === current ? "stg:font-medium stg:text-foreground" : "stg:text-muted-foreground",
            )}
          >
            {nameOf(hash)}
            {hash === current ? " \u00b7 current" : ""}
          </button>
        ))}
      </div>
      <div className="stg:grid stg:w-full stg:items-end stg:gap-x-2 stg:pb-3 stg:pt-2" style={columns}>
        <div className={cn("stg:flex stg:flex-col stg:gap-1 stg:self-start", narrow && "stg:col-span-full stg:mb-2")}>
          <p className="stg:text-sm stg:font-medium stg:text-foreground">Real answers</p>
          <p className="stg:text-xs stg:text-muted-foreground">{squareKeyOf(unit)}</p>
          <p className="stg:flex stg:items-start stg:gap-1.5 stg:text-xs stg:text-muted-foreground">
            <i aria-hidden className="stg:mt-[3px] stg:size-[11px] stg:shrink-0 stg:rounded-[2px] stg:bg-status-failed" />
            A problem: a check failed, a thumbs down, or the AI judge failed it
          </p>
          <p className="stg:flex stg:items-start stg:gap-1.5 stg:text-xs stg:text-muted-foreground">
            <i aria-hidden className="stg:mt-[3px] stg:size-[11px] stg:shrink-0 stg:rounded-[2px] stg:bg-muted-foreground stg:opacity-30" />
            No problem found
          </p>
        </div>
        {report.kind === "loading" ? (
          shown.map((hash) => <div key={hash} className="stg:h-10 stg:animate-pulse stg:rounded stg:bg-muted" />)
        ) : squaresNote !== "" ? (
          <p className="stg:self-center stg:text-sm stg:text-muted-foreground" style={{ gridColumn: `span ${shown.length}` }}>
            {squaresNote}
          </p>
        ) : (
          shown.map((hash) => (
            <Squares
              key={hash}
              answers={summaryOf(hash)?.runs ?? 0}
              problems={summaryOf(hash)?.flaggedRuns ?? 0}
              unit={unit}
              name={nameOf(hash)}
              current={hash === current}
              onOpen={() => onOpenAnswers(hash)}
            />
          ))
        )}
      </div>
      <div className="stg:flex stg:flex-wrap stg:items-end stg:justify-between stg:gap-x-4 stg:gap-y-2 stg:border-t stg:border-border stg:pb-1 stg:pt-3">
        <div className="stg:flex stg:flex-col stg:gap-1">
          <p className="stg:text-sm stg:font-medium stg:text-foreground">Evals</p>
          <p className="stg:text-xs stg:text-muted-foreground">The same questions, asked of each version.</p>
          {gridNote === "" && (
            <ul
              aria-label="What the marks mean"
              className={cn(UNSTYLED_LIST, "stg:flex stg:flex-wrap stg:items-center stg:gap-x-2.5 stg:gap-y-1 stg:text-xs stg:text-muted-foreground")}
            >
              {(["passed", "failed", "not-run", ...(anyNotGraded ? (["not-graded"] as const) : [])] as const).map((mark) => (
                <li key={mark} className="stg:flex stg:items-center stg:gap-1.5">
                  <CaseMarkBox mark={mark} small />
                  {mark === "passed" ? "Passed" : mark === "failed" ? "Failed" : mark === "not-graded" ? "Not graded" : "Not run"}
                </li>
              ))}
            </ul>
          )}
          {going !== undefined && (
            <p className="stg:flex stg:items-center stg:gap-1.5 stg:text-xs stg:text-muted-foreground">
              <CaseMarkBox mark="running" small />
              Running now: {ofWords(going.status?.triesFinished ?? 0, going.status?.triesTotal ?? 0)} tries done
            </p>
          )}
        </div>
        {gridNote === "" && shown.length > 1 && (
          <Button variant="outline" size="xs" onClick={onCompare}>
            <GitCompare aria-hidden className="stg:size-3.5" />
            Compare two versions
          </Button>
        )}
      </div>
      {cases.kind === "loading" && !viewer.guest ? (
        <LoadingRegion label="Loading the cases" className="stg:flex stg:flex-col stg:gap-2 stg:py-3">
          {[0, 1].map((slot) => (
            <div key={slot} className="stg:h-5 stg:animate-pulse stg:rounded stg:bg-muted" />
          ))}
        </LoadingRegion>
      ) : gridNote !== "" ? (
        <p className="stg:border-t stg:border-border stg:px-0 stg:py-3 stg:text-sm stg:text-muted-foreground">
          {gridNote}
          {!viewer.guest && cases.kind === "results-failed" && (
            <>
              {" "}
              <button
                type="button"
                onClick={cases.retry}
                className="stg:text-foreground stg:underline stg:underline-offset-2 stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
              >
                Try again
              </button>
            </>
          )}
          {!viewer.guest && cases.kind === "ready" && cases.own.length === 0 && editable && onAddCase !== undefined && (
            <>
              {" "}
              <button
                type="button"
                onClick={onAddCase}
                className="stg:text-foreground stg:underline stg:underline-offset-2 stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
              >
                Add a case
              </button>
            </>
          )}
        </p>
      ) : (
        <>
          <ul aria-label="Cases on each version" className={cn(UNSTYLED_LIST, "stg:flex stg:flex-col")}>
            {ranked.slice(0, cut).map((caseName) => (
              <li key={caseName}>
                <button
                  type="button"
                  onClick={() => onOpenCase(caseName)}
                  className="stg:grid stg:w-full stg:items-center stg:gap-x-2 stg:rounded stg:py-1 stg:text-left stg:text-sm stg:hover:bg-accent stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
                  style={columns}
                >
                  <span className={cn("stg:break-words stg:text-foreground", narrow && "stg:col-span-full")}>{caseTitleOf(caseName)}</span>
                  {shown.map((hash) => {
                    const mark = markOf(caseName, hash);
                    return (
                      <span key={hash}>
                        <CaseMarkBox mark={mark} />
                        <span className="stg:sr-only">
                          {`, ${nameOf(hash)}: ${MARK_WORDS[mark]}`}
                        </span>
                      </span>
                    );
                  })}
                </button>
              </li>
            ))}
          </ul>
          <div
            className="stg:mt-1 stg:grid stg:w-full stg:items-center stg:gap-x-2 stg:border-t stg:border-border stg:pt-2 stg:text-sm"
            style={columns}
          >
            <span className={cn("stg:text-muted-foreground", narrow && "stg:col-span-full")}>Passing</span>
            {shown.map((hash) => {
              const marks = own.map((caseName) => markOf(caseName, hash));
              const ran = marks.filter((mark) => mark === "passed" || mark === "failed").length;
              const pass = marks.filter((mark) => mark === "passed").length;
              return (
                <span key={hash} className="stg:text-xs stg:tabular-nums">
                  <span className="stg:sr-only">{`${nameOf(hash)}: `}</span>
                  {ran > 0 ? (
                    <>
                      <b className="stg:font-medium">{pass}</b> <span className="stg:text-muted-foreground">of {ran}</span>
                    </>
                  ) : (
                    <span className="stg:text-muted-foreground">None ran</span>
                  )}
                </span>
              );
            })}
          </div>
          {rest.length > 0 && (
            <div className="stg:mt-2 stg:border-t stg:border-border stg:pb-1 stg:pt-2.5 stg:text-sm">
              <button
                type="button"
                onClick={() => setAllRows(true)}
                className="stg:font-medium stg:text-foreground stg:underline stg:underline-offset-2 stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
              >
                Show all {ranked.length}
              </button>
              <span className="stg:text-muted-foreground">
                {" \u00b7 "}
                {restWordsOf(rest.map((caseName) => markOf(caseName, current)))}
              </span>
            </div>
          )}
        </>
      )}
    </div>
  );
}
