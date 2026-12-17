"use client";

/**
 * How an agent's runs went, at the top of its Quality tab: the last 7, 30
 * or 90 days in the active organization, as summary tiles with a daily
 * trend each, a table by agent version beside that version's latest
 * finished eval run, and the flagged conversations the viewer can open.
 *
 * The tiles read the report's total: the runs graded, the run-health pass
 * rate, the AI judge's pass rate per rubric with how many runs it graded,
 * and the thumbs up and down. Each metric is read at its current evaluator
 * version (`quality-view.ts`): a trend breaks where the judge's rules
 * changed, and a dot under it marks the day a new agent version was first
 * seen. A rate always shows with its count. The AI judge's questions read
 * as a person reads them ("Did the task", `rubric-labels.ts`), and the
 * version table's headings wrap rather than scroll the card sideways. A
 * version reads as its tag, else "applied" and its day, and an unversioned
 * agent's runs as "unversioned"; the eval column reads "no eval" when the
 * version has no finished eval the viewer can see (a child organization's
 * viewer is shown none by design). Flagged conversations are rows of the
 * kit's one list (`internal/surface/List.tsx`): each names its
 * conversation and, under it, why it was flagged (the viewer's own note,
 * else the judge's failing question and its reason, else the failed check,
 * the same words the run's own chips show to anyone who can open it,
 * stigmer/stigmer#3667); at the right a badge for what flagged it, the
 * UTC time and the version, under a column line for the eye that each
 * cell repeats in words for a screen reader. The whole row opens the
 * conversation. On a phone a row folds: the badge and the time move under
 * the why, and the version drops.
 *
 * The report and the flagged list are read apart, so a refused report
 * (no access, or too many grades to count at once) shows the server's
 * message while the flagged list still loads. Navigation is the host's:
 * `onNavigateToRun` opens a run and `onOpenEval` an eval; without them the
 * rows are not links. All visual properties flow through `--stgm-*`
 * tokens. Pinned by `__tests__/AgentQualityReportView.test.tsx`.
 */

import { useState, type ReactNode } from "react";
import { ChevronRight, CircleX, ThumbsDown, TriangleAlert } from "lucide-react";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { Score } from "@stigmer/apis/ai/stigmer/agentic/score/v1/api_pb";
import type { AgentQualityReport } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { cn } from "@stigmer/design-tokens";
import { useSession, useStigmer, useWhoAmI } from "@stigmer/react-core";
import { useFetch } from "@stigmer/react-core/internal";
import { TrendChart } from "../charts/TrendChart.js";
import type { TrendMarker } from "../charts/trend-layout.js";
import { ErrorMessage } from "../error/ErrorMessage.js";
import { List, ListRow } from "../internal/surface/List.js";
import { LoadingRegion } from "../internal/LoadingRegion.js";
import { SCROLL_REGION_FOCUS, scrollRegion } from "../internal/scroll-region.js";
import { useActiveOrgId, useOrg } from "../organization/OrgProvider.js";
import { Section } from "../resource-detail/Section.js";
import { Button } from "../button/Button.js";
import {
  DEFAULT_QUALITY_WINDOW,
  QUALITY_WINDOWS,
  criterionNamesOf,
  criterionRateOf,
  currentEvaluatorVersionOf,
  dailyRateSeries,
  dailyRunsSeries,
  evalPassRateOf,
  evaluatorChangedIn,
  flaggedByOf,
  flaggedWhyOf,
  formatPassRate,
  formatPercent,
  metricRateOf,
  metricTallyOf,
  utcMinuteBareOf,
  versionChangesOf,
  type PassRate,
  type QualityWindow,
} from "./quality-view.js";
import { rubricLabelOf } from "./rubric-labels.js";
import { FEEDBACK_METRIC, JUDGE_METRIC, RUN_HEALTH_METRIC, type ViewerIdentity } from "./score-view.js";
import { useAgentQualityReport } from "./useAgentQualityReport.js";
import { useFlaggedRuns } from "./useFlaggedRuns.js";
import { useLatestFinishedEvals } from "./useLatestFinishedEvals.js";
import { useVersionName } from "./useVersionName.js";
import { SubHeading } from "../resource-detail/headingLevel.js";

/** Props for {@link AgentQualityReportView}. */
export interface AgentQualityReportViewProps {
  /** The agent whose runs the report counts. */
  readonly agent: Agent;
  /**
   * Called with a run id when the person opens a flagged conversation (the
   * flagged run's); the host owns the route. Flagged conversations are
   * listed without links when omitted.
   */
  readonly onNavigateToRun?: (runId: string) => void;
  /**
   * Called with an eval run's id when the person opens a version's eval;
   * `AgentDetailView` opens its Evals tab on it. The eval column is plain
   * text when omitted.
   */
  readonly onOpenEval?: (evalId: string) => void;
  /** Additional CSS class names for the root element. */
  readonly className?: string;
}

/** Turns a version hash into what the person reads. */
type VersionLabeller = (hash: string) => string;

/**
 * An agent's quality over the last 7, 30 or 90 days in the active
 * organization: tiles, daily trends, a by-version table and the flagged
 * conversations.
 *
 * @example
 * ```tsx
 * import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
 *
 * function AgentQuality({ agent, onOpenRun }: { agent: Agent; onOpenRun: (runId: string) => void }) {
 *   return <AgentQualityReportView agent={agent} onNavigateToRun={onOpenRun} />;
 * }
 * ```
 */
export function AgentQualityReportView({
  agent,
  onNavigateToRun,
  onOpenEval,
  className,
}: AgentQualityReportViewProps) {
  const agentId = agent.metadata?.id ?? "";
  const [days, setDays] = useState<QualityWindow>(DEFAULT_QUALITY_WINDOW);
  const { isLoading: orgLoading } = useOrg();
  const org = useActiveOrgId();
  const { report, isLoading, error, refetch } = useAgentQualityReport(agentId, days);
  const labelOf: VersionLabeller = useVersionName(
    agent.metadata?.org ?? null,
    agent.metadata?.slug ?? null,
  );

  let body: ReactNode;
  if (orgLoading || isLoading) {
    body = (
      <LoadingRegion
        label="Loading how this agent's runs went"
        className="stg:grid stg:grid-cols-1 stg:gap-3 stg:sm:grid-cols-2"
      >
        {[0, 1, 2, 3].map((slot) => (
          <div
            key={slot}
            className="stg:h-36 stg:animate-pulse stg:rounded-lg stg:bg-muted"
          />
        ))}
      </LoadingRegion>
    );
  } else if (org === "") {
    body = (
      <p className="stg:text-sm stg:text-muted-foreground">
        Pick an organization to see how this agent&apos;s runs went in it.
      </p>
    );
  } else if (error !== null) {
    body = <ErrorMessage error={error} retry={refetch} />;
  } else if (report === null || (report.total?.runs ?? 0) === 0) {
    body = (
      <p className="stg:text-sm stg:text-muted-foreground">
        No graded runs in the last {days} days.
      </p>
    );
  } else {
    body = (
      <ReportBody
        report={report}
        labelOf={labelOf}
        agentId={agentId}
        onOpenEval={onOpenEval}
      />
    );
  }

  return (
    <div className={cn("stg:flex stg:flex-col stg:gap-6", className)}>
      <Section
        title="How runs went"
        headerActions={<WindowPicker days={days} onChange={setDays} />}
      >
        {org !== "" && !orgLoading && !isLoading && error === null && (
          <p className="stg:mb-3 stg:text-sm stg:text-muted-foreground">
            These numbers count only completed runs. Runs that failed before
            answering are excluded.
          </p>
        )}
        {body}
      </Section>
      <FlaggedRuns
        agentId={agentId}
        days={days}
        labelOf={labelOf}
        onNavigateToRun={onNavigateToRun}
      />
      <p className="stg:text-xs stg:text-muted-foreground">
        Days are UTC. The numbers count everyone&apos;s runs of this agent in
        this organization and show no conversation text; the flagged list
        shows only conversations you can open.
      </p>
    </div>
  );
}

function WindowPicker({
  days,
  onChange,
}: {
  readonly days: QualityWindow;
  readonly onChange: (days: QualityWindow) => void;
}) {
  return (
    <div role="group" aria-label="Days shown" className="stg:flex stg:gap-1.5">
      {QUALITY_WINDOWS.map((window) => (
        <button
          key={window}
          type="button"
          aria-pressed={window === days}
          onClick={() => onChange(window)}
          className={cn(
            "stg:rounded-md stg:px-2.5 stg:py-1 stg:text-xs stg:font-medium stg:transition-colors",
            window === days
              ? "stg:bg-primary stg:text-primary-foreground"
              : "stg:bg-muted stg:text-muted-foreground stg:hover:bg-accent stg:hover:text-foreground",
          )}
        >
          {window} days
        </button>
      ))}
    </div>
  );
}

function ReportBody({
  report,
  labelOf,
  agentId,
  onOpenEval,
}: {
  readonly report: AgentQualityReport;
  readonly labelOf: VersionLabeller;
  readonly agentId: string;
  readonly onOpenEval?: (evalId: string) => void;
}) {
  const total = report.total;
  const healthVersion = currentEvaluatorVersionOf(total, RUN_HEALTH_METRIC);
  const judgeVersion = currentEvaluatorVersionOf(total, JUDGE_METRIC);
  const rubrics =
    judgeVersion === null ? [] : criterionNamesOf(total, JUDGE_METRIC, judgeVersion);
  const thumbs = metricTallyOf(total, FEEDBACK_METRIC);
  const markers: readonly TrendMarker[] = versionChangesOf(report).map((change) => ({
    date: change.date,
    label: `agent version ${labelOf(change.agentVersionHash)} first seen`,
  }));
  const chartProps = {
    markers,
    from: report.fromDate,
    to: report.toDate,
    max: 1,
    formatValue: formatPercent,
    formatCount: (count: number) => `${count} ${count === 1 ? "run" : "runs"}`,
  };

  return (
    <div className="stg:flex stg:flex-col stg:gap-4">
      <div className="stg:grid stg:grid-cols-1 stg:gap-3 stg:sm:grid-cols-2">
        <Tile
          title="Runs graded"
          value={String(total?.runs ?? 0)}
          detail={`${report.fromDate} to ${report.toDate}`}
        >
          <TrendChart
            {...chartProps}
            label="Runs graded per day"
            points={dailyRunsSeries(report)}
            max={undefined}
            formatValue={(runs) => String(Math.round(runs))}
          />
        </Tile>
        {healthVersion !== null && (
          <RateTile
            title="Run health"
            rate={metricRateOf(total, RUN_HEALTH_METRIC, healthVersion)}
            countWord="checked"
          >
            <TrendChart
              {...chartProps}
              label="Run health, daily pass rate"
              points={dailyRateSeries(report, RUN_HEALTH_METRIC, healthVersion)}
            />
          </RateTile>
        )}
        {judgeVersion !== null &&
          rubrics.map((rubric) => (
            <RateTile
              key={rubric}
              title={`AI judge: ${rubricLabelOf(rubric)}`}
              rate={criterionRateOf(total, JUDGE_METRIC, judgeVersion, rubric)}
              countWord="graded"
            >
              <TrendChart
                {...chartProps}
                label={`AI judge, ${rubricLabelOf(rubric)}, daily pass rate`}
                points={dailyRateSeries(report, JUDGE_METRIC, judgeVersion, rubric)}
              />
            </RateTile>
          ))}
        {thumbs !== null && (
          <Tile
            title="Thumbs"
            value={`${thumbs.passed} up · ${thumbs.failed} down`}
            detail={`${thumbs.passed + thumbs.failed} rated`}
          >
            <TrendChart
              {...chartProps}
              label="Thumbs up, daily share"
              points={dailyRateSeries(report, FEEDBACK_METRIC, thumbs.evaluatorVersion)}
            />
          </Tile>
        )}
      </div>
      {evaluatorChangedIn(total, JUDGE_METRIC) && (
        <p className="stg:text-xs stg:text-muted-foreground">
          The AI judge&apos;s rules changed in these days. Its rates count only
          grades under the current rules; a break in its trend is a day graded
          only under the earlier ones.
        </p>
      )}
      <VersionTable
        report={report}
        labelOf={labelOf}
        agentId={agentId}
        healthVersion={healthVersion}
        judgeVersion={judgeVersion}
        rubrics={rubrics}
        onOpenEval={onOpenEval}
      />
    </div>
  );
}

function Tile({
  title,
  value,
  detail,
  children,
}: {
  readonly title: string;
  readonly value: string;
  readonly detail: string;
  readonly children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="stg:flex stg:flex-col stg:gap-2 stg:rounded-lg stg:border stg:border-border stg:p-3"
    >
      <div className="stg:flex stg:flex-col stg:gap-0.5">
        <SubHeading className="stg:text-xs stg:font-medium stg:text-muted-foreground">
          {title}
        </SubHeading>
        <p className="stg:text-lg stg:font-semibold stg:tabular-nums stg:text-foreground">
          {value}
        </p>
        <p className="stg:text-xs stg:text-muted-foreground">{detail}</p>
      </div>
      {children}
    </section>
  );
}

function RateTile({
  title,
  rate,
  countWord,
  children,
}: {
  readonly title: string;
  readonly rate: PassRate | null;
  readonly countWord: string;
  readonly children: ReactNode;
}) {
  return (
    <Tile
      title={title}
      value={rate === null ? "—" : `${formatPercent(rate.rate)} passed`}
      detail={
        rate === null
          ? `No run ${countWord}`
          : `of ${rate.count} ${rate.count === 1 ? "run" : "runs"} ${countWord}`
      }
    >
      {children}
    </Tile>
  );
}

function VersionTable({
  report,
  labelOf,
  agentId,
  healthVersion,
  judgeVersion,
  rubrics,
  onOpenEval,
}: {
  readonly report: AgentQualityReport;
  readonly labelOf: VersionLabeller;
  readonly agentId: string;
  readonly healthVersion: string | null;
  readonly judgeVersion: string | null;
  readonly rubrics: readonly string[];
  readonly onOpenEval?: (evalId: string) => void;
}) {
  const latestEval = useLatestFinishedEvals(
    agentId,
    report.versions.map((version) => version.agentVersionHash),
  );
  return (
    // A rubric a column, so a narrow screen can still outgrow the card: a
    // named region the keyboard can scroll. At 1440 px the headings wrap
    // to fit, so the last column is never cut off (stigmer/stigmer#3677).
    <div {...scrollRegion("By agent version")} className={cn("stg:overflow-x-auto", SCROLL_REGION_FOCUS)}>
      <table className="stg:w-full stg:text-xs">
        <caption className="stg:pb-1 stg:text-left stg:text-xs stg:font-medium stg:text-muted-foreground">
          By agent version
        </caption>
        <thead>
          <tr className="stg:border-b stg:border-border stg:text-left stg:text-muted-foreground">
            <th scope="col" className={HEAD_CLASS}>Version</th>
            <th scope="col" className={HEAD_CLASS}>Seen</th>
            <th scope="col" className={HEAD_CLASS}>Runs</th>
            <th scope="col" className={HEAD_CLASS}>Run health</th>
            {rubrics.map((rubric) => (
              <th key={rubric} scope="col" className={HEAD_CLASS}>
                <span className="stg:sr-only">AI judge: </span>
                {rubricLabelOf(rubric)}
              </th>
            ))}
            <th scope="col" className={HEAD_CLASS}>Thumbs</th>
            <th scope="col" className={HEAD_CLASS}>Latest eval</th>
          </tr>
        </thead>
        <tbody>
          {report.versions.map((version) => {
            const summary = version.summary;
            const thumbs = metricTallyOf(summary, FEEDBACK_METRIC);
            const evalRun = latestEval.get(version.agentVersionHash);
            const evalRate = evalRun === undefined ? null : evalPassRateOf(evalRun);
            const evalId = evalRun?.metadata?.id ?? "";
            return (
              <tr
                key={version.agentVersionHash}
                className="stg:border-b stg:border-border stg:text-foreground stg:last:border-b-0"
              >
                <th scope="row" className={cn(CELL_CLASS, "stg:text-left stg:font-medium")}>
                  {labelOf(version.agentVersionHash)}
                </th>
                <td className={cn(CELL_CLASS, "stg:tabular-nums stg:text-muted-foreground")}>
                  {version.firstDate === version.lastDate
                    ? version.firstDate
                    : `${version.firstDate} to ${version.lastDate}`}
                </td>
                <td className={cn(CELL_CLASS, "stg:tabular-nums")}>{summary?.runs ?? 0}</td>
                <td className={cn(CELL_CLASS, "stg:tabular-nums")}>
                  {healthVersion === null
                    ? "—"
                    : formatPassRate(metricRateOf(summary, RUN_HEALTH_METRIC, healthVersion))}
                </td>
                {rubrics.map((rubric) => (
                  <td key={rubric} className={cn(CELL_CLASS, "stg:tabular-nums")}>
                    {judgeVersion === null
                      ? "—"
                      : formatPassRate(
                          criterionRateOf(summary, JUDGE_METRIC, judgeVersion, rubric),
                        )}
                  </td>
                ))}
                <td className={cn(CELL_CLASS, "stg:tabular-nums")}>
                  {thumbs === null ? "—" : `${thumbs.passed} up · ${thumbs.failed} down`}
                </td>
                <td className={cn(CELL_CLASS, "stg:tabular-nums")}>
                  {evalRun === undefined ? (
                    <span className="stg:text-muted-foreground">no eval</span>
                  ) : onOpenEval !== undefined && evalId !== "" ? (
                    <button
                      type="button"
                      onClick={() => onOpenEval(evalId)}
                      // eslint-disable-next-line stigmer/no-handrolled-button -- goes somewhere (the eval) through the host's callback: a link drawn as a button, not an act
                      className="stg:text-primary stg:underline-offset-2 stg:hover:underline stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
                    >
                      {evalCellText(evalRate)}
                    </button>
                  ) : (
                    evalCellText(evalRate)
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function evalCellText(rate: PassRate | null): string {
  return rate === null
    ? "no case graded"
    : `${formatPercent(rate.rate)} of ${rate.count} ${rate.count === 1 ? "case" : "cases"}`;
}

function FlaggedRuns({
  agentId,
  days,
  labelOf,
  onNavigateToRun,
}: {
  readonly agentId: string;
  readonly days: QualityWindow;
  readonly labelOf: VersionLabeller;
  readonly onNavigateToRun?: (runId: string) => void;
}) {
  const {
    items,
    isLoading,
    error,
    hasMore,
    loadMore,
    isLoadingMore,
    loadMoreError,
    refetch,
  } = useFlaggedRuns(agentId, days);
  const { account } = useWhoAmI();
  const viewer: ViewerIdentity | null =
    account === null
      ? null
      : { accountId: account.metadata?.id ?? "", subject: account.spec?.idpId ?? "" };

  let body: ReactNode;
  if (isLoading) {
    body = (
      <LoadingRegion label="Loading flagged conversations" className="stg:flex stg:flex-col stg:gap-2 stg:p-4">
        {[0, 1, 2].map((slot) => (
          <div key={slot} className="stg:h-6 stg:animate-pulse stg:rounded stg:bg-muted" />
        ))}
      </LoadingRegion>
    );
  } else if (error !== null) {
    body = (
      <div className="stg:p-4">
        <ErrorMessage error={error} retry={refetch} />
      </div>
    );
  } else {
    body = (
      <div className="stg:flex stg:flex-col">
        {items.length === 0 ? (
          <p className="stg:m-0 stg:p-4 stg:text-sm stg:text-muted-foreground">
            {hasMore
              ? "No flagged conversations among the most recent grades."
              : `No flagged conversations in the last ${days} days.`}
          </p>
        ) : (
          <>
            {/* The columns' names, for the eye; each cell says its own to a screen reader. */}
            <div
              aria-hidden
              className="stg:flex stg:items-center stg:gap-3 stg:border-b stg:border-border-muted stg:px-3.5 stg:py-2 stg:text-xs stg:text-muted-foreground stg:max-sm:hidden"
            >
              <span className="stg:min-w-0 stg:flex-1">Conversation</span>
              <span className="stg:flex stg:shrink-0 stg:items-center stg:gap-2">
                <span className={WHY_CELL}>Why</span>
                <span className={WHEN_CELL}>When (UTC)</span>
                <span className={VERSION_CELL}>Version</span>
                {onNavigateToRun !== undefined && <span className="stg:w-3.5" />}
              </span>
            </div>
            <List bare aria-label="Flagged conversations">
              {items.map((score) => (
                <FlaggedRow
                  key={score.metadata?.id ?? ""}
                  score={score}
                  labelOf={labelOf}
                  viewer={viewer}
                  onNavigateToRun={onNavigateToRun}
                />
              ))}
            </List>
          </>
        )}
        {loadMoreError !== null && (
          <p role="alert" className="stg:m-0 stg:px-4 stg:pt-2 stg:text-xs stg:text-destructive">
            Could not read more flagged conversations: {loadMoreError.message}
          </p>
        )}
        {hasMore && (
          <div className="stg:border-t stg:border-border-muted stg:px-2 stg:py-2">
            <Button variant="ghost" size="xs" onClick={loadMore} disabled={isLoadingMore}>
              {isLoadingMore ? "Loading…" : items.length === 0 ? "Look further back" : "Load more"}
            </Button>
          </div>
        )}
      </div>
    );
  }

  // No count while the list is read, refused, or empty with more to read:
  // "0+" would say nothing.
  const shown =
    isLoading || error !== null || (items.length === 0 && hasMore)
      ? undefined
      : `${items.length}${hasMore ? "+" : ""} in the last ${days} days`;
  return (
    <Section
      title="Flagged conversations"
      flush
      headerActions={
        shown === undefined ? undefined : <span className="stg:text-xs stg:text-muted-foreground">{shown}</span>
      }
    >
      {body}
    </Section>
  );
}

/** The flagged list's columns, one width each, shared by the column line and every row. */
const WHY_CELL = "stg:w-36 stg:shrink-0";
const WHEN_CELL = "stg:w-32 stg:shrink-0 stg:tabular-nums";
const VERSION_CELL = "stg:w-36 stg:shrink-0 stg:truncate";

/**
 * One flagged conversation as a row of the kit's one list: its title, why
 * it was flagged under it, and the Why badge, the time and the version at
 * the right. The whole row opens the conversation through the host. On a
 * phone the row folds: the badge and the time move under the why, and the
 * version drops.
 */
function FlaggedRow({
  score,
  labelOf,
  viewer,
  onNavigateToRun,
}: {
  readonly score: Score;
  readonly labelOf: VersionLabeller;
  readonly viewer: ViewerIdentity | null;
  readonly onNavigateToRun?: (runId: string) => void;
}) {
  const created = score.status?.audit?.specAudit?.createdAt;
  const at = created === undefined ? null : timestampDate(created);
  const runId = score.spec?.runId ?? "";
  const stamp = score.status?.audit?.specAudit?.createdBy?.id ?? "";
  const mine = viewer !== null && stamp !== "" && (stamp === viewer.accountId || stamp === viewer.subject);
  const why = flaggedWhyOf(score, mine);
  const title = useConversationTitle(score.spec?.sessionId ?? "", runId);
  const badge = <FlaggedBadge score={score} />;
  const when = (
    <span className={WHEN_CELL}>
      <span className="stg:sr-only">When: </span>
      {at === null ? (
        "\u2014"
      ) : (
        <time dateTime={at.toISOString()}>{utcMinuteBareOf(at)}</time>
      )}
      <span className="stg:sr-only"> UTC</span>
    </span>
  );
  const opens = onNavigateToRun !== undefined && runId !== "";
  return (
    <ListRow
      name={title.known ? title.text : <span className="stg:text-muted-foreground">{title.text}</span>}
      onClick={opens ? () => onNavigateToRun(runId) : undefined}
      decorativeSlots
      description={
        <>
          <span className="stg:block stg:truncate">{why}</span>
          {/* A phone's fold: the badge and the time under the why. */}
          <span className="stg:mt-1 stg:flex stg:items-center stg:gap-2 stg:sm:hidden">
            {badge}
            {when}
          </span>
        </>
      }
      trailing={
        <span className="stg:flex stg:items-center stg:gap-2 stg:text-xs stg:text-muted-foreground stg:max-sm:hidden">
          <span className={WHY_CELL}>{badge}</span>
          {when}
          <span className={VERSION_CELL}>
            <span className="stg:sr-only">Version: </span>
            {labelOf(score.status?.agentVersionHash ?? "")}
          </span>
          {opens && <ChevronRight aria-hidden className="stg:size-3.5 stg:text-muted-foreground" />}
        </span>
      }
    />
  );
}

/** Why a conversation was flagged, as a badge: "Thumbs down", "Judge: failed", "Check failed". */
function FlaggedBadge({ score }: { readonly score: Score }) {
  const metric = score.spec?.metric ?? "";
  const Icon = metric === FEEDBACK_METRIC ? ThumbsDown : metric === JUDGE_METRIC ? CircleX : TriangleAlert;
  return (
    <span className="stg:inline-flex stg:items-center stg:gap-1 stg:rounded-full stg:border stg:border-border stg:px-2 stg:py-0.5 stg:text-xs stg:text-foreground">
      <span className="stg:sr-only">Why: </span>
      <Icon aria-hidden className="stg:size-3" />
      {flaggedByOf(score)}
    </span>
  );
}

/** How many of a request's first words stand in for a conversation with no title. */
const REQUEST_WORDS = 7;

/**
 * A flagged run's conversation, by its title: `known` when it is the
 * conversation's own title. While the conversation is read, the row says
 * so; one with no title, or one that cannot be read, stands as the run's
 * request's first words, read only then. Each row reads its own: a page
 * holds at most `FLAGGED_PAGE_SIZE`, and rows of one conversation share
 * its cached read.
 */
function useConversationTitle(
  sessionId: string,
  runId: string,
): { readonly text: string; readonly known: boolean } {
  const stigmer = useStigmer();
  const { session, isLoading, error } = useSession(sessionId === "" ? null : sessionId);
  const subject = session?.spec?.subject.trim() ?? "";
  const settled = sessionId === "" || error !== null || (!isLoading && session !== null);
  const needsRequest = settled && subject === "" && runId !== "";
  const { data: request } = useFetch<string | null>(
    needsRequest ? async () => (await stigmer.run.get(runId)).spec?.message ?? "" : null,
    [needsRequest, runId, stigmer],
    null,
  );
  if (subject !== "") return { text: subject, known: true };
  if (!settled) return { text: "Reading the conversation\u2019s title\u2026", known: false };
  const words = (request ?? "").trim().split(/\s+/).filter((word) => word !== "");
  if (words.length === 0) return { text: "A conversation with no title", known: false };
  const cut = words.length > REQUEST_WORDS;
  return { text: `${words.slice(0, REQUEST_WORDS).join(" ")}${cut ? "\u2026" : ""}`, known: false };
}

const CELL_CLASS = "stg:px-2 stg:py-1.5 stg:whitespace-nowrap";

/** A heading wraps to its column, so the judge's four questions fit a 1440 px card. */
const HEAD_CLASS = "stg:px-2 stg:py-1.5 stg:align-bottom stg:font-normal";
