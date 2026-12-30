"use client";

import { useCallback, useMemo, useState } from "react";
import { CheckSquare, Inbox, LayoutGrid, ListChecks, PlayCircle } from "lucide-react";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import { EvalRunPhase } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { useAgentVersions } from "@stigmer/react-core";
import { cn } from "@stigmer/design-tokens";
import { DEFAULT_MODELS_HUB_HREF } from "../billing/refusals.js";
import { useAgentEvals } from "../eval/useAgentEvals.js";
import { evalRunVersionOf } from "../eval-run/eval-view.js";
import { RunEvalsForm } from "../eval-run/RunEvalsForm.js";
import { useEvalRun } from "../eval-run/useEvalRun.js";
import { useEvalRuns } from "../eval-run/useEvalRuns.js";
import { useStartEvalRun } from "../eval-run/useStartEvalRun.js";
import { DetailRooms, type DetailRoomGroup } from "../resource-detail/DetailRooms.js";
import { isReportTooLarge } from "../score/AgentQualityReportView.js";
import type { QualityWindow } from "../score/quality-view.js";
import { RUN_IT_NOW_MAX_COST_USD } from "../score/test-case-view.js";
import { useAgentQualityReport } from "../score/useAgentQualityReport.js";
import { useLatestFinishedEvalsRead } from "../score/useLatestFinishedEvals.js";
import { useVersionName } from "../score/useVersionName.js";
import { CasesRoom, caseRowsOf, filterOf } from "./quality/CasesRoom.js";
import { ChecksRoom } from "./quality/ChecksRoom.js";
import { useJudgeState } from "./quality/JudgeSettings.js";
import { NeedsALookRoom } from "./quality/NeedsALookRoom.js";
import { QualityDialog } from "./quality/QualityDialog.js";
import { QualityPicture, isRunning, type PictureCasesState, type PictureReportState } from "./quality/QualityPicture.js";
import {
  EVALS_GROUP,
  PICTURE_DAYS,
  REAL_ANSWERS_GROUP,
  ROOM_LABELS,
  failMarkOf,
  isQualityRoom,
  lookMarkOf,
  type QualityPlace,
} from "./quality/quality-words.js";
import { RunsRoom } from "./quality/RunsRoom.js";
import { usePluginCases } from "./quality/useCaseReads.js";
import { useAgentViewer } from "./useAgentViewer.js";
import { CompareVersionsDialog } from "./versions/CompareVersionsDialog.js";
import { useCompareWords } from "./versions/useCompareWords.js";
import { useVersionResultsFrom } from "./versions/useVersionResults.js";

/** Props for {@link AgentQualityTab}. */
export interface AgentQualityTabProps {
  /** The agent whose Quality the tab shows. */
  readonly agent: Agent;
  /**
   * When `true`, the person may change the agent's cases, its AI judge and
   * run its evals. The server still asks for edit access on the agent; a
   * refusal is shown as an error.
   * @default false
   */
  readonly editable?: boolean;
  /**
   * Called with a run id when the person opens a conversation (an answer
   * that needs a look, a try of a case); the host owns the route. Rows are
   * shown without links when omitted.
   */
  readonly onNavigateToRun?: (runId: string) => void;
  /**
   * Called with an eval run's id when one is opened. The tab opens it in
   * Runs either way; a host that keeps the open eval run in its address
   * learns of it here.
   */
  readonly onOpenEval?: (evalId: string) => void;
  /**
   * Where Models & providers is, in the host's routing: Checks links it
   * when the judge's model has no key. Defaults to {@link DEFAULT_MODELS_HUB_HREF}.
   */
  readonly modelsHubHref?: string;
  /** Where the tab is open: a room, and what it shows first. Controlled when given, with {@link onPlaceChange}. */
  readonly place?: QualityPlace;
  /** Called when the person moves to another room, or opens or closes something in one. */
  readonly onPlaceChange?: (place: QualityPlace) => void;
  /** An eval run to open on landing: the tab opens at Runs with it open. Ignored when {@link place} is given. */
  readonly initialEvalRunId?: string;
  /** Opens the agent's Versions, at a version when one is given; version heads are plain text when omitted. */
  readonly onOpenVersions?: (hash?: string) => void;
  /** Additional CSS class names for the root element. */
  readonly className?: string;
}

/**
 * The agent's Quality, as rooms (`DetailRooms`): Overview, then Real
 * answers (Needs a look, Checks), then Evals (Cases, Runs).
 *
 * The Overview is one picture of both halves (`QualityPicture`): every
 * real answer of the last 90 days as a square under its version, red when
 * something was wrong with it, and every case of the agent's own as a row
 * with its result on each version. Needs a look lists the answers with a
 * problem, a version at a time when one is picked, and turns one into a
 * case. Checks says what each automatic check and the AI judge look at,
 * over 7, 30 or 90 days, and how many runs ended with no answer; the judge
 * is one line and a pop-up. Cases lists the agent's own cases and apart
 * from them its plugins' cases, each with its result on the current
 * version; Runs lists every eval run under its version.
 *
 * The menu shows only what needs the person: how many answers need a look,
 * how many own cases fail on the current version, a warning when the judge
 * can't grade or the report is too big to count, a turning circle while
 * an eval run goes. Compare opens the same pop-up Versions opens, at How
 * each did, with each case's result side by side.
 *
 * The reads every room shares are made once here: the report over 90
 * days, the agent's versions, its cases and its plugins' cases, its eval
 * runs and each version's latest result per case. A guest (the active
 * organization is not the agent's) sees the counts but no cases or eval
 * runs, which are the agent's organization's. All visual properties flow
 * through `--stgm-*` tokens.
 */
export function AgentQualityTab(props: AgentQualityTabProps) {
  return <QualityRoomsView {...props} />;
}

/**
 * Quality's rooms, every one or only the evals (Cases and Runs:
 * `EvalRunsTab` given an agent draws these, so its cases and runs are one
 * component in both places). With only the evals, the report and the
 * judge are not read, and Cases offers no way to Needs a look.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */
export function QualityRoomsView({
  agent,
  editable = false,
  onNavigateToRun,
  onOpenEval,
  modelsHubHref = DEFAULT_MODELS_HUB_HREF,
  place: givenPlace,
  onPlaceChange,
  initialEvalRunId,
  onOpenVersions,
  className,
  evalsOnly = false,
  onChangeInstructions,
}: AgentQualityTabProps & {
  readonly evalsOnly?: boolean;
  /** Opens the agent's instructions to change them, from a failing case: the agent page's Overview with its editor open. */
  readonly onChangeInstructions?: () => void;
}) {
  const [ownPlace, setOwnPlace] = useState<QualityPlace>(() =>
    initialEvalRunId !== undefined && initialEvalRunId !== ""
      ? { room: "runs", evalRunId: initialEvalRunId }
      : { room: evalsOnly ? "cases" : "overview" },
  );
  const place = givenPlace ?? ownPlace;
  // A case just made from an answer: Cases says so until the next run starts or the room is left.
  const [justMade, setJustMade] = useState<string | undefined>(undefined);
  const go = useCallback(
    (next: QualityPlace) => {
      if (givenPlace === undefined) setOwnPlace(next);
      onPlaceChange?.(next);
      if (next.room !== "cases") setJustMade(undefined);
      if (next.evalRunId !== undefined && next.evalRunId !== place.evalRunId) onOpenEval?.(next.evalRunId);
    },
    [givenPlace, onPlaceChange, onOpenEval, place.evalRunId],
  );

  const agentId = agent.metadata?.id ?? "";
  const org = agent.metadata?.org ?? "";
  const slug = agent.metadata?.slug ?? "";
  const current = agent.status?.versionHash ?? "";
  const viewer = useAgentViewer(agent);
  const canEdit = editable && !viewer.guest;

  // The reads every room shares.
  const report = useAgentQualityReport(evalsOnly ? "" : agentId, PICTURE_DAYS);
  const pages = useAgentVersions(org || null, slug || null);
  const labelOf = useVersionName(org, slug);
  const evals = useAgentEvals(viewer.guest ? "" : agentId);
  const plugins = usePluginCases(agent, viewer.guest);
  const runs = useEvalRuns({ agentId: viewer.guest ? "" : agentId });
  const hashes = useMemo(() => pages.versions.map((entry) => entry.id), [pages.versions]);
  const hasCases = evals.caseCount > 0 || plugins.plugins.length > 0;
  const latestRead = useLatestFinishedEvalsRead(viewer.guest || !hasCases ? "" : agentId, hashes);
  const judge = useJudgeState(viewer.guest || evalsOnly ? null : agent);
  const [checksDays, setChecksDays] = useState<QualityWindow>(PICTURE_DAYS);
  const [compareOpen, setCompareOpen] = useState(false);
  const [runForm, setRunForm] = useState<{ readonly only?: readonly string[] } | null>(null);
  const starter = useStartEvalRun();

  const count = pages.versions[0]?.number ?? pages.versions.length;
  const results = useVersionResultsFrom(agent, count, {
    report: report.report,
    reportRead: report,
    caseCount: evals.caseCount,
    evalsRead: evals,
    latest: latestRead.latest,
    latestRead,
  });
  const words = useCompareWords(agent, pages.versions, pages.getSpec);

  // The list carries no tries, so a run still going is read whole: its
  // cases' progress ("Running, 1 of 3 tries done") and which have finished
  // come from its tries.
  const listedNewest = runs.evalRuns[0];
  const listedNewestId = listedNewest?.metadata?.id ?? "";
  const goingWhole = useEvalRun(isRunning(listedNewest) ? listedNewestId : "").evalRun;
  const newest = goingWhole !== null && goingWhole.metadata?.id === listedNewestId ? goingWhole : listedNewest;
  const going = isRunning(newest) ? newest : undefined;
  const refreshCases = () => {
    evals.refetch();
    runs.refetch();
  };

  const pictureReport: PictureReportState = report.error !== null
    ? isReportTooLarge(report.error)
      ? { kind: "too-large" }
      : { kind: "failed" }
    : report.isLoading
      ? { kind: "loading" }
      : { kind: "ready", report: report.report };
  const pictureCases: PictureCasesState =
    evals.error !== null
      ? { kind: "failed" }
      : evals.isLoading
        ? { kind: "loading" }
        : latestRead.error !== null
          ? { kind: "results-failed", retry: latestRead.refetch }
          : {
            kind: "ready",
            own: (evals.evals?.status?.cases ?? []).map((summary) => summary.caseName),
            plugins: plugins.plugins.length > 0,
            results: latestRead.latest,
          };

  const rows = caseRowsOf({
    agent,
    evals: evals.evals,
    plugins: plugins.plugins,
    results: latestRead.latest,
    versions: hashes,
    current,
    running: going,
  });
  const failingOwn = rows.filter((row) => row.set === "agent" && filterOf(row) === "failing").length;
  const lastRunTrouble =
    newest !== undefined &&
    evalRunVersionOf(newest) === current &&
    (newest.status?.phase === EvalRunPhase.partial || newest.status?.phase === EvalRunPhase.failed);

  const lookMark = lookMarkOf(report.report?.total?.flaggedRuns ?? 0, false);
  const failMark = failMarkOf(failingOwn);
  const allGroups: readonly DetailRoomGroup[] = [
    { rooms: [{ id: "overview", label: ROOM_LABELS.overview, icon: <LayoutGrid aria-hidden className="stg:size-4" /> }] },
    {
      label: REAL_ANSWERS_GROUP,
      rooms: [
        {
          id: "needs-a-look",
          label: ROOM_LABELS["needs-a-look"],
          icon: <Inbox aria-hidden className="stg:size-4" />,
          ...(lookMark !== undefined ? { mark: { kind: "count" as const, ...lookMark } } : {}),
        },
        {
          id: "checks",
          label: ROOM_LABELS.checks,
          icon: <CheckSquare aria-hidden className="stg:size-4" />,
          ...(judge.trouble !== undefined
            ? { mark: { kind: "warning" as const, say: "the AI judge can\u2019t grade now" } }
            : pictureReport.kind === "too-large"
              ? { mark: { kind: "warning" as const, say: "too many to count" } }
              : {}),
        },
      ],
    },
    {
      label: EVALS_GROUP,
      rooms: [
        {
          id: "cases",
          label: ROOM_LABELS.cases,
          icon: <ListChecks aria-hidden className="stg:size-4" />,
          ...(going !== undefined
            ? { mark: { kind: "running" as const, say: "an eval run is going" } }
            : failMark !== undefined
              ? { mark: { kind: "count" as const, ...failMark } }
              : {}),
        },
        {
          id: "runs",
          label: ROOM_LABELS.runs,
          icon: <PlayCircle aria-hidden className="stg:size-4" />,
          ...(lastRunTrouble ? { mark: { kind: "warning" as const, say: "the last eval run didn\u2019t finish" } } : {}),
        },
      ],
    },
  ];

  const groups = evalsOnly ? allGroups.slice(2) : allGroups;

  // How one of the agent's own cases does on the current version, as Needs a look says it beside the case made from an answer.
  const caseStateOf = (caseName: string): string => {
    const row = rows.find((each) => each.set === "agent" && each.caseName === caseName);
    if (row === undefined) return "";
    if (row.cant !== "") return "can\u2019t run now";
    if (row.running || row.result === undefined) return "not run on this version";
    return row.result.passed ? "passes now" : `fails ${row.result.tries - row.result.triesPassed} of ${row.result.tries}`;
  };

  const runOne = (caseName: string) => {
    setJustMade(undefined);
    void starter
      .start({
        name: "",
        org,
        agentId,
        cases: [{ agentEvals: {} }],
        caseGlob: caseName,
        maxCostUsd: RUN_IT_NOW_MAX_COST_USD,
      })
      .then(() => runs.refetch())
      .catch(() => undefined);
  };

  const attached = plugins.plugins.map((plugin) => plugin.slug);
  const showCompare = pages.versions.length >= 2;

  return (
    // Its own size container, as the agent's page is, so the rooms lay out by
    // the tab's room wherever it is drawn.
    <div className={cn("stg:@container/detail stg:flex stg:w-full stg:flex-col stg:gap-4", className)}>
      {starter.error !== null && (
        <p role="alert" className="stg:m-0 stg:text-sm stg:text-destructive">
          Couldn&apos;t start the run: {starter.error.message}
        </p>
      )}
      <DetailRooms
        label={evalsOnly ? "Evals" : "Quality"}
        groups={groups}
        room={place.room}
        onRoomChange={(room) => {
          if (isQualityRoom(room)) go({ room });
        }}
      >
        {(room) => {
          switch (room) {
            case "needs-a-look":
              return (
                <NeedsALookRoom
                  agent={agent}
                  viewer={viewer}
                  editable={canEdit}
                  report={report.report}
                  version={place.version}
                  onVersionChange={(version) => go({ room: "needs-a-look", ...(version !== undefined ? { version } : {}) })}
                  current={current}
                  labelOf={labelOf}
                  onNavigateToRun={onNavigateToRun}
                  onOpenEvalRun={(_agentId, evalRunId) => go({ room: "runs", evalRunId })}
                  onOpenCase={(caseName) => go({ room: "cases", caseName })}
                  onCasesChanged={refreshCases}
                  onCaseMade={(caseName) => {
                    go({ room: "cases" });
                    setJustMade(caseName);
                  }}
                  caseStateOf={caseStateOf}
                />
              );
            case "checks":
              return (
                <ChecksRoom
                  agent={agent}
                  viewer={viewer}
                  editable={canEdit}
                  modelsHubHref={modelsHubHref}
                  days={checksDays}
                  onDaysChange={setChecksDays}
                  judge={judge}
                />
              );
            case "cases":
              return (
                <CasesRoom
                  agent={agent}
                  viewer={viewer}
                  canEdit={canEdit}
                  evals={evals}
                  plugins={plugins}
                  results={latestRead.isLoading ? null : latestRead.latest}
                  {...(latestRead.error !== null ? { resultsFailed: { error: latestRead.error, retry: latestRead.refetch } } : {})}
                  versions={hashes}
                  current={current}
                  labelOf={labelOf}
                  latest={newest}
                  openCase={place.caseName}
                  onOpenCase={(caseName) => go({ room: "cases", ...(caseName !== undefined ? { caseName } : {}) })}
                  onRunEvals={(only) => setRunForm(only !== undefined ? { only } : {})}
                  onRunOne={runOne}
                  {...(evalsOnly ? {} : { onFromAnswer: () => go({ room: "needs-a-look" }) })}
                  onChanged={refreshCases}
                  onNavigateToRun={onNavigateToRun}
                  {...(justMade !== undefined ? { justMade } : {})}
                  {...(onChangeInstructions !== undefined && !evalsOnly ? { onChangeInstructions } : {})}
                />
              );
            case "runs":
              return (
                <RunsRoom
                  agent={agent}
                  viewer={viewer}
                  runs={runs}
                  current={current}
                  labelOf={labelOf}
                  canEdit={canEdit}
                  openRunId={place.evalRunId}
                  onOpenRun={(evalRunId) => go({ room: "runs", ...(evalRunId !== undefined ? { evalRunId } : {}) })}
                  onRunEvals={() => setRunForm({})}
                  onNavigateToRun={onNavigateToRun}
                  {...(evals.evals !== null && !evals.isLoading ? { ownNow: evals.evals.status?.cases.length ?? 0 } : {})}
                />
              );
            default:
              return (
                <QualityPicture
                  viewer={viewer}
                  editable={canEdit}
                  report={pictureReport}
                  cases={pictureCases}
                  versions={pages.versions}
                  current={current}
                  labelOf={labelOf}
                  {...(going !== undefined ? { running: going } : {})}
                  {...(onOpenVersions !== undefined ? { onOpenVersions } : {})}
                  onOpenAnswers={(version) => go({ room: "needs-a-look", version })}
                  onOpenCase={(caseName) => go({ room: "cases", caseName })}
                  onCompare={() => setCompareOpen(true)}
                  {...(canEdit ? { onAddCase: () => go({ room: "cases" }) } : {})}
                />
              );
          }
        }}
      </DetailRooms>
      {compareOpen && showCompare && (
        <CompareVersionsDialog
          open
          onClose={() => setCompareOpen(false)}
          versions={pages.versions}
          view="results"
          getSpec={pages.getSpec}
          summaryOf={results.summaryOf}
          resultOf={results.of}
          context={results.context}
          casesOf={results.casesOf}
          words={words}
        />
      )}
      <QualityDialog
        open={runForm !== null}
        onClose={() => setRunForm(null)}
        title="Run evals"
        description="Which ones?"
        bodyLabel="What the run asks"
        width="xl"
        footer={false}
      >
        {runForm !== null && (
          <RunEvalsForm
            subject={{ kind: "agent", id: agentId, org, slug }}
            attached={attached}
            ownCaseCount={evals.caseCount > 0 ? evals.caseCount : null}
            variant="dialog"
            {...(runForm.only !== undefined ? { only: runForm.only } : {})}
            ownCaseNames={rows.filter((row) => row.set === "agent" && row.unreadable === "").map((row) => row.caseName)}
            {...(evals.evals !== null ? { pluginCaseCount: rows.filter((row) => row.set === "plugin").length } : {})}
            onCancel={() => setRunForm(null)}
            onStarted={(started) => {
              setRunForm(null);
              setJustMade(undefined);
              runs.refetch();
              go({ room: "runs", evalRunId: started.metadata?.id ?? "" });
            }}
          />
        )}
      </QualityDialog>
    </div>
  );
}
