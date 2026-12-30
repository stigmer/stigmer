"use client";

/**
 * How an agent's real conversations were checked, as Quality's Checks room
 * draws it: the last 7, 30 or 90 days in the active organization, counted
 * for the agent's current version, or every version when nobody has used
 * the current one yet, and the heading says which.
 *
 * Three ways a finished run is checked, each with what it costs and, where
 * there is something to draw, its days ("Day by day" opens `DayBarsChart`:
 * each UTC day's failures over its passes, every version, a dashed line on
 * the day a new version was first seen, and the days with a failure):
 * - The automatic checks, every finished run, free: each of the three
 *   checks with its count ("41 of 42"), the runs it didn't apply to said
 *   ("Doesn't apply to 3 that used no tools"), and how many runs passed
 *   all that apply.
 * - People's thumbs, from the console: up and down, and that people using
 *   the agent in a product or through a chat link aren't offered them.
 * - The AI judge: the host's line about its settings and its acts (the
 *   `judge` slot), any trouble (the host's `judgeTrouble`), then its four
 *   questions, each with its count or "Doesn't apply" and the runs it
 *   didn't apply to, "Not asked" while it is off, and where people and
 *   the judge differ: answers people marked down that the judge passed.
 * Each check and question reads as a person reads it (`rubric-labels.ts`).
 *
 * Under them, what passing means, and what isn't here: runs that failed
 * or hit a limit before answering, which have no answer to check, counted
 * for the same version (`QualitySummary.failed_runs`). A report too large
 * to count at once (the server's `QUALITY_REPORT_TOO_LARGE`) says so and
 * offers the next shorter window; any other refusal shows the server's
 * message. All visual properties flow through `--stgm-*` tokens.
 * Pinned by `__tests__/AgentQualityReportView.test.tsx`.
 */

import { useId, useState, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { AgentQualityReport, QualitySummary } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { getErrorReason } from "@stigmer/client";
import { cn } from "@stigmer/design-tokens";
import { useAgentVersions } from "@stigmer/react-core";
import { DayBarsChart, type DayMark } from "../charts/DayBarsChart.js";
import { ErrorMessage } from "../error/ErrorMessage.js";
import { LoadingRegion } from "../internal/LoadingRegion.js";
import { useActiveOrgId, useOrg } from "../organization/OrgProvider.js";
import { Button } from "../button/Button.js";
import { SubHeading } from "../resource-detail/headingLevel.js";
import {
  QUALITY_WINDOWS,
  currentEvaluatorVersionOf,
  dayCountsSeries,
  metricTallyOf,
  versionChangesOf,
  type QualityWindow,
} from "./quality-view.js";
import { RUBRIC_LABELS, RUBRIC_SUMMARIES } from "./rubric-labels.js";
import { FEEDBACK_METRIC, JUDGE_METRIC, RUN_HEALTH_METRIC } from "./score-view.js";
import { useAgentQualityReport } from "./useAgentQualityReport.js";
import { useVersionName } from "./useVersionName.js";
import { NO_ANSWER_SENTENCE, noAnswerCountWords } from "../agent/quality/quality-words.js";

/** The reason the server gives a report too large to count at once. */
export const QUALITY_REPORT_TOO_LARGE = "QUALITY_REPORT_TOO_LARGE";

/** Whether a refusal is the report's too-large one. */
export function isReportTooLarge(error: unknown): boolean {
  return getErrorReason(error)?.reason === QUALITY_REPORT_TOO_LARGE;
}

/** The three automatic checks, by their wire names, as a person reads them. */
export const CHECKS: readonly { readonly name: string; readonly label: string; readonly says: string }[] = [
  {
    name: "no-repeated-calls",
    label: "It didn\u2019t get stuck",
    says: "No step was taken three times in a row with the same result.",
  },
  {
    name: "last-action-succeeded",
    label: "It didn\u2019t stop on a failed step",
    says: "The last tool it used worked.",
  },
  {
    name: "structured-output-delivered",
    label: "It kept to the shape asked for",
    says: "When your app asks for an answer in a fixed shape, it gave one.",
  },
];

/** For each judge question, the runs it doesn't apply to, in words. */
const NOT_APPLYING: Readonly<Record<string, string>> = {
  "made-nothing-up": "claimed nothing to check",
  "acted-only-as-asked": "changed nothing",
  "asked-when-unclear": "had one plain reading",
};

/** Props for {@link AgentQualityReportView}. */
export interface AgentQualityReportViewProps {
  /** The agent whose runs the report counts. */
  readonly agent: Agent;
  /** The days counted; the view keeps its own, from 90, when omitted. */
  readonly days?: QualityWindow;
  /** Called with the days the person picks, or the shorter window a too-large report offers. */
  readonly onDaysChange?: (days: QualityWindow) => void;
  /** Whether the AI judge is on: off, its questions read "Not asked". @default true */
  readonly judgeOn?: boolean;
  /** The AI judge's line about its settings, and its acts, under its name. */
  readonly judge?: ReactNode;
  /** Trouble with the AI judge (no key, a limit reached), above its questions. */
  readonly judgeTrouble?: ReactNode;
  /** Additional CSS class names for the root element. */
  readonly className?: string;
}

/**
 * How an agent's real conversations were checked over the last 7, 30 or
 * 90 days in the active organization.
 *
 * @example
 * ```tsx
 * import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
 *
 * function AgentChecks({ agent }: { agent: Agent }) {
 *   return <AgentQualityReportView agent={agent} />;
 * }
 * ```
 */
export function AgentQualityReportView({
  agent,
  days: daysProp,
  onDaysChange,
  judgeOn = true,
  judge,
  judgeTrouble,
  className,
}: AgentQualityReportViewProps) {
  const agentId = agent.metadata?.id ?? "";
  const [ownDays, setOwnDays] = useState<QualityWindow>(90);
  const days = daysProp ?? ownDays;
  const setDays = (next: QualityWindow) => {
    if (daysProp === undefined) setOwnDays(next);
    onDaysChange?.(next);
  };
  const { isLoading: orgLoading } = useOrg();
  const org = useActiveOrgId();
  const { report, isLoading, error, refetch } = useAgentQualityReport(agentId, days);
  const { versions, isLoading: versionsLoading } = useAgentVersions(
    agent.metadata?.org || null,
    agent.metadata?.slug || null,
  );
  const labelOf = useVersionName(agent.metadata?.org ?? null, agent.metadata?.slug ?? null);
  const current = versions.find((entry) => entry.isCurrent)?.id ?? "";

  const scoped = scopeOf(report, current);
  const head = (
    <div className="stg:flex stg:flex-col stg:gap-0.5">
      <SubHeading className="stg:m-0 stg:text-base stg:font-semibold stg:text-foreground">Real conversations</SubHeading>
      <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
        Each finished run, one message answered, can be checked in three ways.
        {isLoading || versionsLoading || error !== null || report === null
          ? ""
          : scoped.empty
            ? ` There were none in the last ${days} days.`
            : scoped.every
              ? " Nobody has used the current version, so these count every version."
              : ` These count the current version, ${labelOf(current).replace(/^Version/, "version")}.`}
      </p>
    </div>
  );

  let body: ReactNode;
  if (orgLoading || isLoading) {
    body = (
      <LoadingRegion label="Loading how this agent's runs were checked" className="stg:flex stg:flex-col stg:gap-3 stg:p-4">
        {["40%", "90%", "80%", "60%"].map((width) => (
          <div key={width} className="stg:h-3 stg:animate-pulse stg:rounded stg:bg-muted" style={{ width }} />
        ))}
      </LoadingRegion>
    );
  } else if (org === "") {
    body = (
      <p className="stg:m-0 stg:p-4 stg:text-sm stg:text-muted-foreground">
        Pick an organization to see how this agent&apos;s runs went in it.
      </p>
    );
  } else if (error !== null && isReportTooLarge(error)) {
    const shorter = [...QUALITY_WINDOWS].reverse().find((window) => window < days);
    body = (
      <div className="stg:flex stg:gap-2.5 stg:p-4">
        <TriangleAlert aria-hidden className="stg:mt-0.5 stg:size-4 stg:shrink-0 stg:text-status-degraded" />
        <div className="stg:flex stg:flex-col stg:gap-1">
          <p className="stg:m-0 stg:text-sm">
            <span className="stg:font-medium">Too many to count at once.</span> This agent has too many runs in the last {days} days to count in one go.
          </p>
          <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">Pick a shorter time. Nothing is wrong with the agent.</p>
          {shorter !== undefined && (
            <div className="stg:pt-1">
              <Button size="xs" onClick={() => setDays(shorter)}>
                Show {shorter} days
              </Button>
            </div>
          )}
        </div>
      </div>
    );
  } else if (error !== null) {
    body = (
      <div className="stg:p-4">
        <ErrorMessage error={error} retry={refetch} />
      </div>
    );
  } else {
    body = (
      <Ways
        report={report}
        summary={scoped.summary}
        empty={scoped.empty}
        every={scoped.every}
        judgeOn={judgeOn}
        judge={judge}
        judgeTrouble={judgeTrouble}
        markers={
          report === null
            ? []
            : versionChangesOf(report).map((change) => ({
                date: change.date,
                name: labelOf(change.agentVersionHash).replace(/^Version /, "version "),
              }))
        }
      />
    );
  }

  return (
    // Its own size container, so each way's two columns follow the report's room.
    <section className={cn("stg:@container/detail stg:flex stg:w-full stg:flex-col stg:gap-3", className)} aria-label="Real conversations">
      <div className="stg:flex stg:flex-wrap stg:items-center stg:justify-between stg:gap-2">
        <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">Counting the last {days} days.</p>
        <WindowPicker days={days} onChange={setDays} />
      </div>
      {head}
      <div className="stg:overflow-hidden stg:rounded-lg stg:border stg:border-border">{body}</div>
    </section>
  );
}

/** What the counts are of: the current version's summary, or every version's when nobody used it. */
function scopeOf(
  report: AgentQualityReport | null,
  current: string,
): { readonly summary: QualitySummary | undefined; readonly every: boolean; readonly empty: boolean } {
  const total = report?.total;
  const mine = report?.versions.find((version) => version.agentVersionHash === current)?.summary;
  if (mine !== undefined && (mine.runs > 0 || mine.failedRuns > 0)) return { summary: mine, every: false, empty: mine.runs === 0 };
  // Every version's counts: `every` follows the summary used, so a count of
  // other versions' runs never reads as this version's.
  return { summary: total, every: true, empty: (total?.runs ?? 0) === 0 };
}

function WindowPicker({
  days,
  onChange,
}: {
  readonly days: QualityWindow;
  readonly onChange: (days: QualityWindow) => void;
}) {
  return (
    <div role="group" aria-label="How far back" className="stg:flex stg:gap-1">
      {QUALITY_WINDOWS.map((window) => (
        <button
          key={window}
          type="button"
          aria-pressed={window === days}
          onClick={() => onChange(window)}
          className={cn(
            "stg:rounded-md stg:px-2.5 stg:py-1 stg:text-xs stg:font-medium stg:transition-colors stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring",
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

/** "41 of 42" */
function of(passed: number, total: number): string {
  return `${passed.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}`;
}

/** One counted line: what it is, what it means, and its count at the right. */
function Row({ label, says, count }: { readonly label: string; readonly says: string; readonly count: string }) {
  return (
    <div className="stg:flex stg:items-start stg:gap-4 stg:border-t stg:border-border stg:py-2.5 stg:first:border-t-0">
      <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col stg:gap-0.5">
        <p className="stg:m-0 stg:text-sm stg:font-medium stg:text-foreground">{label}</p>
        <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">{says}</p>
      </div>
      <p className={cn("stg:m-0 stg:shrink-0 stg:text-sm stg:tabular-nums", /\d/.test(count) ? "stg:font-medium" : "stg:text-muted-foreground")}>
        {count}
      </p>
    </div>
  );
}

/** One way a run is checked: its name and who, at the left; what it found at the right. */
function Way({
  name,
  total,
  who,
  acts,
  days,
  children,
}: {
  readonly name: string;
  readonly total?: ReactNode;
  readonly who: ReactNode;
  readonly acts?: ReactNode;
  /** Its days, drawn under it once "Day by day" is pressed; no button when absent. */
  readonly days?: ReactNode;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const headingId = useId();
  const daysId = useId();
  return (
    <div className="stg:grid stg:grid-cols-1 stg:gap-x-6 stg:gap-y-2 stg:border-t stg:border-border stg:p-4 stg:first:border-t-0 stg:@min-[45rem]/detail:grid-cols-[176px_minmax(0,1fr)]">
      <div className="stg:flex stg:flex-col stg:gap-1">
        <h4 id={headingId} className="stg:m-0 stg:text-sm stg:font-semibold stg:text-foreground">{name}</h4>
        {total !== undefined && <p className="stg:m-0 stg:text-sm stg:tabular-nums">{total}</p>}
        <div className="stg:text-xs stg:text-muted-foreground">{who}</div>
        {(acts !== undefined || days !== undefined) && (
          <div className="stg:flex stg:flex-wrap stg:gap-2 stg:pt-1">
            {acts}
            {days !== undefined && (
              <Button id={daysId} variant="outline" size="xs" aria-expanded={open} aria-labelledby={`${daysId} ${headingId}`} onClick={() => setOpen(!open)}>
                {open ? "Hide the days" : "Day by day"}
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="stg:flex stg:min-w-0 stg:flex-col">{children}</div>
      {open && days !== undefined && <div className="stg:@min-[45rem]/detail:col-span-2">{days}</div>}
    </div>
  );
}

function Ways({
  report,
  summary,
  empty,
  every,
  judgeOn,
  judge,
  judgeTrouble,
  markers,
}: {
  readonly report: AgentQualityReport | null;
  readonly summary: QualitySummary | undefined;
  readonly empty: boolean;
  readonly every: boolean;
  readonly judgeOn: boolean;
  readonly judge?: ReactNode;
  readonly judgeTrouble?: ReactNode;
  readonly markers: readonly DayMark[];
}) {
  const healthVersion = currentEvaluatorVersionOf(summary, RUN_HEALTH_METRIC);
  const health = metricTallyOf(summary, RUN_HEALTH_METRIC, healthVersion ?? undefined);
  const judgeVersion = currentEvaluatorVersionOf(summary, JUDGE_METRIC);
  const judged = metricTallyOf(summary, JUDGE_METRIC, judgeVersion ?? undefined);
  const thumbs = metricTallyOf(summary, FEEDBACK_METRIC);
  const allThumbs = metricTallyOf(report?.total, FEEDBACK_METRIC);
  const checkedRuns = (health?.passed ?? 0) + (health?.failed ?? 0);
  const judgedRuns = (judged?.passed ?? 0) + (judged?.failed ?? 0);
  const criterionOf = (tally: typeof health, name: string) => tally?.criteria.find((criterion) => criterion.name === name);
  const chart = (metric: string, words: readonly [string, string, string, string]) =>
    report === null ? undefined : (
      <DayBarsChart
        label={words[0]}
        passedWords={words[1]}
        failedWords={words[2]}
        failureWords={words[3]}
        days={dayCountsSeries(report, metric)}
        marks={markers}
      />
    );

  const checks = CHECKS.map((check) => {
    const criterion = criterionOf(health, check.name);
    const counted = (criterion?.passed ?? 0) + (criterion?.failed ?? 0);
    const na = criterion?.notApplicable ?? 0;
    let says = check.says;
    if (!empty) {
      if (check.name === "structured-output-delivered") {
        says += counted > 0 ? (na > 0 ? ` Doesn\u2019t apply to ${na} that weren\u2019t asked for one.` : "") : " No run was asked for one.";
      } else if (na > 0) {
        says += ` Doesn\u2019t apply to ${na} that used no tools.`;
      }
    }
    const count = empty ? "No runs" : counted > 0 ? of(criterion?.passed ?? 0, counted) : "Doesn\u2019t apply";
    return <Row key={check.name} label={check.label} says={says} count={count} />;
  });

  const asks = Object.entries(RUBRIC_LABELS).map(([name, label]) => {
    const criterion = criterionOf(judged, name);
    const counted = (criterion?.passed ?? 0) + (criterion?.failed ?? 0);
    const na = criterion?.notApplicable ?? 0;
    const away = NOT_APPLYING[name];
    const says = `${RUBRIC_SUMMARIES[name] ?? ""}${judgeOn && na > 0 && away !== undefined ? ` Doesn\u2019t apply to ${na} that ${away}.` : ""}`;
    const count = !judgeOn ? "Not asked" : judgedRuns === 0 ? "None yet" : counted > 0 ? of(criterion?.passed ?? 0, counted) : "Doesn\u2019t apply";
    return <Row key={name} label={label} says={says} count={count} />;
  });

  const agreement = judgeVersion === null ? undefined : report?.agreement.find((entry) => entry.evaluatorVersion === judgeVersion);
  const downs = allThumbs?.failed ?? 0;
  const failed = summary?.failedRuns ?? 0;
  const thumbsCount = (thumbs?.passed ?? 0) + (thumbs?.failed ?? 0);

  return (
    <>
      <Way
        name="Automatic checks"
        total={
          empty || checkedRuns === 0 ? undefined : (
            <>
              <span className="stg:font-medium">{of(health?.passed ?? 0, checkedRuns)}</span> passed all that apply
            </>
          )
        }
        who="Stigmer looks at every finished run. Free."
        days={empty ? undefined : chart(RUN_HEALTH_METRIC, ["Runs checked", "passed every check", "failed a check", "a failure"])}
      >
        {checks}
      </Way>
      <Way
        name={"People\u2019s thumbs"}
        who="People rate an answer with the thumbs under it, in the console. Free."
        days={empty || allThumbs === null ? undefined : chart(FEEDBACK_METRIC, ["Thumbs", "thumbs up", "thumbs down", "a thumbs down"])}
      >
        <div className="stg:flex stg:items-start stg:gap-4 stg:py-1">
          <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col stg:gap-0.5">
            <p className="stg:m-0 stg:text-sm stg:font-medium">
              {thumbsCount > 0 ? `${thumbs?.passed ?? 0} up, ${thumbs?.failed ?? 0} down` : "None yet"}
            </p>
            <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
              People using it inside your product or through a chat link aren&apos;t offered thumbs
              {thumbsCount > 0 ? "." : ", so an agent used only there stays at none."}
            </p>
          </div>
          {thumbsCount > 0 && (
            <p className="stg:m-0 stg:shrink-0 stg:text-sm stg:tabular-nums stg:text-muted-foreground">
              {thumbsCount} {thumbsCount === 1 ? "rating" : "ratings"}
            </p>
          )}
        </div>
      </Way>
      <Way
        name="AI judge"
        total={
          !judgeOn || judgedRuns === 0 ? undefined : (
            <>
              <span className="stg:font-medium">{of(judged?.passed ?? 0, judgedRuns)}</span> passed every question
            </>
          )
        }
        who={judge}
        days={empty || !judgeOn || judgedRuns === 0 ? undefined : chart(JUDGE_METRIC, ["Runs the judge read", "passed every question", "failed a question", "a failure"])}
      >
        {judgeTrouble}
        {judgeOn && (judged?.pending ?? 0) > 0 && (
          <p className="stg:m-0 stg:mb-2 stg:text-xs stg:text-muted-foreground">
            {judged?.pending === 1 ? "1 run is being graded now." : `${judged?.pending ?? 0} runs are being graded now.`}
          </p>
        )}
        {asks}
        {judgeOn && judgedRuns > 0 && downs > 0 && (
          <p className="stg:m-0 stg:border-t stg:border-border stg:py-2.5 stg:text-xs stg:text-muted-foreground">
            Where people and the judge differ, in every version:{" "}
            {(agreement?.thumbsDownNoneFailed ?? 0) > 0
              ? `${agreement?.thumbsDownNoneFailed ?? 0} ${agreement?.thumbsDownNoneFailed === 1 ? "answer" : "answers"} people marked down, the judge passed.`
              : "nowhere yet."}
          </p>
        )}
      </Way>
      <div className="stg:grid stg:grid-cols-1 stg:gap-4 stg:border-t stg:border-border stg:p-4 stg:@min-[45rem]/detail:grid-cols-2">
        <div className="stg:flex stg:flex-col stg:gap-1">
          <p className="stg:m-0 stg:text-sm stg:font-medium">What passing means</p>
          <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
            The automatic checks catch an agent that got stuck or stopped short. A wrong answer can pass all three.
          </p>
        </div>
        <div className="stg:flex stg:flex-col stg:gap-1">
          <p className="stg:m-0 stg:text-sm stg:font-medium">What isn&apos;t here</p>
          <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
            {NO_ANSWER_SENTENCE}
          </p>
          {(!empty || failed > 0) && (
            <p className="stg:m-0 stg:text-sm stg:tabular-nums">{noAnswerCountWords(failed, every ? "all" : "version")}</p>
          )}
        </div>
      </div>
      <p className="stg:m-0 stg:border-t stg:border-border stg:px-4 stg:py-2.5 stg:text-xs stg:text-muted-foreground">
        Days are UTC. The numbers count everyone&apos;s runs of this agent in this organization and show no conversation
        text.
      </p>
    </>
  );
}
