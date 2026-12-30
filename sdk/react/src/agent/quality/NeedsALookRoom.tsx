"use client";

/**
 * Quality's Needs a look: the answers someone marked down, or that failed
 * a check or the AI judge, in the last 90 days, one row per answer with
 * each of its problems on a line of its own, newest first. The list holds
 * only the answers the viewer can open (`score.listFlaggedByAgent` answers
 * only those), and says so. A row's title opens the conversation; under
 * it, each problem, then its day and version. At the right, for an editor
 * of the agent in its own organization, Make a case (a pop-up holding the
 * answer's own Make a test case panel), or the case already made from the
 * answer, by name, which opens it in Cases, with how that case does on the
 * current version ("passes now", "fails 2 of 3"). Each problem reads as a
 * muted lead naming what found it ("Automatic check:", "Your thumbs
 * down:") and its words. Another member's note stays theirs.
 *
 * Narrowed to one version (from a column of the picture, or Versions), a
 * chip names the version with a way back to every version, and a line
 * counts its answers from the report: "3 of 120 answers had a problem."
 * How many of them the viewer can open is said only once that version's
 * list is read to its end; before then, the line says the rest are other
 * people's conversations. Five rows show when there are more than eight,
 * then up to twenty, then twenty more at a time, reading the next page
 * only once every row read is shown. While the rows read are fewer than
 * the list wants, it reads on by itself (up to {@link AUTO_PAGES} pages an
 * ask), so a page holding none the viewer can open never shows as an empty
 * list or a button that adds nothing. Read to its end, the count beside the
 * title is the rows the viewer can open, and a line under them says how
 * many more need a look in conversations the viewer can't open: a
 * conversation is private to the person who had it, an organization's
 * owner included. Empty, it says what will land here, or that every
 * problem is in a conversation the viewer can't open. A guest, or someone who can't edit the agent, reads
 * who makes cases. A read that fails says which read failed and that
 * nothing was lost. All visual properties flow through `--stgm-*` tokens.
 * Pinned by `__tests__/NeedsALookRoom.test.tsx`.
 */

import { useEffect, useMemo, useState } from "react";
import { Eye, ThumbsDown, TriangleAlert, X } from "lucide-react";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { Score } from "@stigmer/apis/ai/stigmer/agentic/score/v1/api_pb";
import type { AgentQualityReport } from "@stigmer/apis/ai/stigmer/agentic/score/v1/io_pb";
import { useWhoAmI } from "@stigmer/react-core";
import { Button } from "../../button/Button.js";
import { ErrorMessage } from "../../error/ErrorMessage.js";
import { LoadingRegion } from "../../internal/LoadingRegion.js";
import { useActiveOrgId, useOrg } from "../../organization/OrgProvider.js";
import { flaggedWhyPartsOf, utcDayOf } from "../../score/quality-view.js";
import { FEEDBACK_METRIC, JUDGE_METRIC, type ViewerIdentity } from "../../score/score-view.js";
import { useConversationTitle } from "../../score/useConversationTitle.js";
import { useFlaggedRuns } from "../../score/useFlaggedRuns.js";
import { testOfRun, useSessionTestCases } from "../../score/useSessionTestCases.js";
import type { VersionNamer } from "../../score/useVersionName.js";
import { MakeTestDialog } from "./MakeTestDialog.js";
import { RoomHead } from "./RoomHead.js";
import { NOTHING_LOST, PICTURE_DAYS, couldntRead, ofWords, plural } from "./quality-words.js";
import { caseTitleOf } from "./case-words.js";
import type { AgentViewerNames } from "../useAgentViewer.js";
import { UNSTYLED_LIST } from "../../internal/element-resets.js";
import { cn } from "@stigmer/design-tokens";

/** Props for {@link NeedsALookRoom}. */
export interface NeedsALookRoomProps {
  readonly agent: Agent;
  readonly viewer: AgentViewerNames;
  readonly editable: boolean;
  /** The report over the last 90 days: the version's counts, and problems only others can open. */
  readonly report: AgentQualityReport | null;
  /** Only this version's answers (a version hash); every version's when omitted. */
  readonly version?: string;
  /** Called with a version to narrow to, or `undefined` for every version. */
  readonly onVersionChange: (version: string | undefined) => void;
  readonly current: string;
  readonly labelOf: VersionNamer;
  /** Opens an answer's conversation; without it the titles are not links. */
  readonly onNavigateToRun?: (runId: string) => void;
  /** Opens an eval run, from the Make a test panel. */
  readonly onOpenEvalRun?: (agentId: string, evalRunId: string) => void;
  /** Opens one of the agent's own cases in Cases. */
  readonly onOpenCase: (caseName: string) => void;
  /** Called once a case is made or run from an answer. */
  readonly onCasesChanged?: () => void;
  /** Called with the case's name once a case is saved from an answer; Cases then says it was just made. */
  readonly onCaseMade?: (caseName: string) => void;
  /** How one of the agent's own cases does on the current version: "passes now", "fails 2 of 3", "not run on this version", "can't run now". */
  readonly caseStateOf?: (caseName: string) => string;
}

/** One answer and its problems, in the list's order. */
interface Answer {
  readonly runId: string;
  readonly sessionId: string;
  readonly version: string;
  readonly at: Date | null;
  readonly scores: readonly Score[];
}

/** The flagged grades joined by answer, newest first, as listed. */
export function answersOf(scores: readonly Score[]): readonly Answer[] {
  const byRun = new Map<string, { runId: string; sessionId: string; version: string; at: Date | null; scores: Score[] }>();
  for (const score of scores) {
    const runId = score.spec?.runId ?? "";
    if (runId === "") continue;
    const entry = byRun.get(runId);
    if (entry !== undefined) {
      entry.scores.push(score);
      continue;
    }
    const created = score.status?.audit?.specAudit?.createdAt;
    byRun.set(runId, {
      runId,
      sessionId: score.spec?.sessionId ?? "",
      version: score.status?.agentVersionHash ?? "",
      at: created === undefined ? null : timestampDate(created),
      scores: [score],
    });
  }
  return [...byRun.values()];
}

/** The rows shown at first when there are more than {@link FEW}. */
const FIRST_ROWS = 5;
const FEW = 8;
const PAGE_ROWS = 20;
/** At most this many pages are read on by themselves for one ask, before a button asks to read further. */
export const AUTO_PAGES = 10;

/** How many more answers need a look in conversations the viewer can't open, said once. */
export function othersLine(count: number, more: boolean): string {
  const lead = more ? `${count} more` : plural(count, "answer");
  return `${lead} ${count === 1 ? "needs" : "need"} a look, in ${count === 1 ? "a conversation" : "conversations"} you can\u2019t open: a conversation is private to the person who had it.`;
}

/** Needs a look (the module header). */
export function NeedsALookRoom({
  agent,
  viewer,
  editable,
  report,
  version,
  onVersionChange,
  current,
  labelOf,
  onNavigateToRun,
  onOpenEvalRun,
  onOpenCase,
  onCasesChanged,
  onCaseMade,
  caseStateOf,
}: NeedsALookRoomProps) {
  const agentId = agent.metadata?.id ?? "";
  const { isLoading: orgLoading } = useOrg();
  const org = useActiveOrgId();
  const flagged = useFlaggedRuns(agentId, PICTURE_DAYS, version !== undefined ? { agentVersionHash: version } : {});
  const answers = useMemo(() => answersOf(flagged.items), [flagged.items]);
  // How many rows were asked for, for the version shown when they were;
  // another version starts again at the first rows.
  const [asked, setAsked] = useState<{ readonly version: string | undefined; readonly rows: number } | null>(null);
  const [making, setMaking] = useState<(Answer & { readonly title: string }) | null>(null);
  const { account } = useWhoAmI();
  const who: ViewerIdentity | null =
    account === null ? null : { accountId: account.metadata?.id ?? "", subject: account.spec?.idpId ?? "" };
  const makes = editable && !viewer.guest;
  const n = answers.length;
  const rows = asked !== null && asked.version === version ? asked.rows : n > FEW ? FIRST_ROWS : PAGE_ROWS;
  const cut = Math.min(rows, n);
  // The next step: up to twenty, then twenty at a time.
  const next = cut < PAGE_ROWS ? PAGE_ROWS : cut + PAGE_ROWS;
  const versionSummary = version === undefined
    ? undefined
    : report?.versions.find((entry) => entry.agentVersionHash === version)?.summary;
  const hidden = version === undefined ? (report?.total?.flaggedRuns ?? 0) : (versionSummary?.flaggedRuns ?? 0);

  // Read on while the rows read are fewer than the list wants (one more
  // than it shows, so a "show more" is only offered when there is more),
  // up to AUTO_PAGES pages for each ask.
  const target = (asked !== null && asked.version === version ? asked.rows : FEW) + 1;
  const autoKey = `${version ?? ""}:${target}`;
  const [auto, setAuto] = useState<{ readonly key: string; readonly reads: number }>({ key: autoKey, reads: 0 });
  const reads = auto.key === autoKey ? auto.reads : 0;
  const readOn =
    !flagged.isLoading &&
    flagged.error === null &&
    flagged.loadMoreError === null &&
    flagged.hasMore &&
    !flagged.isLoadingMore &&
    n < target &&
    reads < AUTO_PAGES;
  const { loadMore } = flagged;
  useEffect(() => {
    if (!readOn) return;
    setAuto({ key: autoKey, reads: reads + 1 });
    loadMore();
  }, [readOn, autoKey, reads, loadMore]);
  const readingOn = readOn || (flagged.isLoadingMore && reads > 0 && n < target);

  const head = (
    <RoomHead
      title="Needs a look"
      line={`Answers someone marked down, or that failed a check or the judge.${!flagged.isLoading && (n > 0 || flagged.error !== null) ? " Only the ones you can open are listed." : ""}`}
      aside={
        flagged.isLoading || flagged.error !== null || n === 0 ? undefined : (
          <span className="stg:text-sm stg:tabular-nums stg:text-muted-foreground">
            {flagged.hasMore ? (n > PAGE_ROWS ? `More than ${PAGE_ROWS}` : "") : n}
          </span>
        )
      }
    />
  );

  const chip = version === undefined ? null : (
    <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-x-3 stg:gap-y-2">
      <span className="stg:inline-flex stg:items-center stg:gap-1 stg:rounded-full stg:border stg:border-border stg:py-0.5 stg:pl-2.5 stg:pr-1 stg:text-sm">
        <span>
          {labelOf(version)}
          {version === current ? " (current)" : ""}
        </span>
        <button
          type="button"
          aria-label="Show every version"
          onClick={() => onVersionChange(undefined)}
          className="stg:inline-flex stg:size-5 stg:items-center stg:justify-center stg:rounded-full stg:hover:bg-accent stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
        >
          <X aria-hidden className="stg:size-3" />
        </button>
      </span>
      <span className="stg:text-sm stg:text-muted-foreground">
        {versionSummary === undefined || versionSummary.runs === 0
          ? "Nobody has used it in the last 90 days."
          : `${ofWords(versionSummary.flaggedRuns, versionSummary.runs)} answers had a problem.`}
        {flagged.isLoading || flagged.error !== null || versionSummary === undefined || versionSummary.flaggedRuns === 0
          ? ""
          : flagged.hasMore
            ? " The ones you can open are below; the rest are in conversations you can\u2019t open."
            : ` You can open ${n === 0 ? "none" : n} of them.`}
      </span>
    </div>
  );

  let body;
  if (orgLoading || flagged.isLoading || (n === 0 && readingOn)) {
    body = (
      <LoadingRegion label="Loading the answers that need a look" className="stg:flex stg:flex-col stg:gap-3 stg:p-4">
        {[0, 1].map((slot) => (
          <div key={slot} className="stg:flex stg:flex-col stg:gap-2">
            {["40%", "75%", "20%"].map((width) => (
              <div key={width} className="stg:h-3 stg:animate-pulse stg:rounded stg:bg-muted" style={{ width }} />
            ))}
          </div>
        ))}
      </LoadingRegion>
    );
  } else if (org === "") {
    body = (
      <p className="stg:m-0 stg:p-4 stg:text-sm stg:text-muted-foreground">
        Pick an organization to see the answers that need a look in it.
      </p>
    );
  } else if (flagged.error !== null) {
    body = (
      <div className="stg:p-4">
        <ErrorMessage
          error={flagged.error}
          title={couldntRead("the answers that need a look")}
          comfort={NOTHING_LOST}
          retry={flagged.refetch}
        />
      </div>
    );
  } else if (n === 0) {
    const fresh = (report?.total?.runs ?? 0) === 0 && version === undefined;
    body = (
      <div className="stg:flex stg:flex-col stg:gap-1 stg:p-4">
        <p className="stg:m-0 stg:text-sm stg:text-foreground">
          {fresh
            ? "Nothing yet."
            : flagged.hasMore
              ? "None among the most recent grades."
              : hidden > 0
                ? "None that you can open."
                : `Nothing in the last ${PICTURE_DAYS} days.`}
        </p>
        <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
          {fresh
            ? "When someone marks an answer down, or a check fails, the conversation lands here, and you can make it a case."
            : flagged.hasMore
              ? "Older grades may hold some: look further back."
              : hidden > 0
              ? othersLine(hidden, false)
              : "When someone marks an answer down, or a check fails, the conversation lands here."}
        </p>
        {flagged.hasMore && (
          <div className="stg:pt-2">
            <Button variant="outline" size="xs" onClick={flagged.loadMore} disabled={flagged.isLoadingMore}>
              {flagged.isLoadingMore ? "Reading\u2026" : "Look further back"}
            </Button>
          </div>
        )}
      </div>
    );
  } else {
    body = (
      <>
        <ul aria-label="Answers that need a look" className={cn(UNSTYLED_LIST, "stg:flex stg:flex-col")}>
          {answers.slice(0, cut).map((answer) => (
            <AnswerRow
              key={answer.runId}
              answer={answer}
              who={who}
              current={current}
              labelOf={labelOf}
              makes={makes}
              caseReadable={!viewer.guest}
              onNavigateToRun={onNavigateToRun}
              onMake={(title) => setMaking({ ...answer, title })}
              onOpenCase={onOpenCase}
              {...(caseStateOf !== undefined ? { caseStateOf } : {})}
            />
          ))}
        </ul>
        {cut < n ? (
          <button
            type="button"
            onClick={() => setAsked({ version, rows: next })}
            className="stg:w-full stg:border-t stg:border-border stg:px-4 stg:py-2.5 stg:text-left stg:text-sm stg:font-medium stg:text-foreground stg:hover:bg-accent stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-inset stg:focus-visible:ring-ring"
          >
            {cut < PAGE_ROWS ? `Show ${Math.min(next, n) - cut} more` : `Show the next ${Math.min(PAGE_ROWS, n - cut)}`}
          </button>
        ) : flagged.hasMore ? (
          <button
            type="button"
            onClick={() => {
              setAsked({ version, rows: next });
              flagged.loadMore();
            }}
            disabled={flagged.isLoadingMore}
            className="stg:w-full stg:border-t stg:border-border stg:px-4 stg:py-2.5 stg:text-left stg:text-sm stg:font-medium stg:text-foreground stg:hover:bg-accent stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-inset stg:focus-visible:ring-ring"
          >
            {flagged.isLoadingMore ? "Reading\u2026" : `Show the next ${PAGE_ROWS}`}
          </button>
        ) : null}
        {!flagged.hasMore && version === undefined && hidden > n && (
          <p className="stg:m-0 stg:border-t stg:border-border stg:px-4 stg:py-2.5 stg:text-sm stg:text-muted-foreground">
            {othersLine(hidden - n, true)}
          </p>
        )}
        {flagged.loadMoreError !== null && (
          <p role="alert" className="stg:m-0 stg:px-4 stg:py-2 stg:text-xs stg:text-destructive">
            Couldn&apos;t read more: {flagged.loadMoreError.message}
          </p>
        )}
        {!makes && (
          <p className="stg:m-0 stg:border-t stg:border-border stg:px-4 stg:py-2.5 stg:text-xs stg:text-muted-foreground">
            {viewer.guest
              ? `Cases for this agent are made in ${viewer.owner ?? "the organization that owns it"}, where it belongs.`
              : "Someone who can edit this agent\u2019s cases can make one from an answer."}
          </p>
        )}
      </>
    );
  }

  return (
    <>
      {head}
      {chip}
      <div className="stg:overflow-hidden stg:rounded-lg stg:border stg:border-border">{body}</div>
      {making !== null && (
        <MakeTestDialog
          open
          onClose={() => setMaking(null)}
          runId={making.runId}
          sessionId={making.sessionId}
          title={making.title}
          at={making.at}
          onChanged={onCasesChanged}
          {...(onCaseMade !== undefined ? { onSaved: onCaseMade } : {})}
          onOpenEvalRun={onOpenEvalRun}
          onNavigateToRun={onNavigateToRun}
        />
      )}
    </>
  );
}

/** One problem of an answer, on its own line, with the icon of what found it. */
function ProblemLine({ score, mine }: { readonly score: Score; readonly mine: boolean }) {
  const metric = score.spec?.metric ?? "";
  const Icon = metric === FEEDBACK_METRIC ? ThumbsDown : metric === JUDGE_METRIC ? Eye : TriangleAlert;
  const { lead, words } = flaggedWhyPartsOf(score, mine);
  return (
    <p className="stg:m-0 stg:flex stg:items-start stg:gap-1.5 stg:text-sm stg:text-foreground">
      <Icon aria-hidden className="stg:mt-0.5 stg:size-3.5 stg:shrink-0 stg:text-muted-foreground" />
      <span>
        {lead !== "" && <span className="stg:text-muted-foreground">{lead}</span>}
        {lead !== "" && " "}
        {words}
      </span>
    </p>
  );
}

function AnswerRow({
  answer,
  who,
  current,
  labelOf,
  makes,
  caseReadable,
  onNavigateToRun,
  onMake,
  onOpenCase,
  caseStateOf,
}: {
  readonly answer: Answer;
  readonly who: ViewerIdentity | null;
  readonly current: string;
  readonly labelOf: VersionNamer;
  readonly makes: boolean;
  readonly caseReadable: boolean;
  readonly onNavigateToRun?: (runId: string) => void;
  /** Opens Make a case, with the conversation's title as read. */
  readonly onMake: (title: string) => void;
  readonly onOpenCase: (caseName: string) => void;
  readonly caseStateOf?: (caseName: string) => string;
}) {
  const title = useConversationTitle(answer.sessionId, answer.runId);
  const { cases } = useSessionTestCases(caseReadable && answer.sessionId !== "" ? answer.sessionId : null);
  const made = testOfRun(cases, answer.runId);
  const mineOf = (score: Score) => {
    const stamp = score.status?.audit?.specAudit?.createdBy?.id ?? "";
    return who !== null && stamp !== "" && (stamp === who.accountId || stamp === who.subject);
  };
  const titleText = <span className={title.known ? undefined : "stg:text-muted-foreground"}>{title.text}</span>;
  return (
    <li className="stg:flex stg:items-start stg:gap-4 stg:border-t stg:border-border stg:px-4 stg:py-3 stg:first:border-t-0 stg:@max-[37rem]/detail:flex-col stg:@max-[37rem]/detail:gap-2">
      <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col stg:gap-1">
        {onNavigateToRun !== undefined ? (
          <button
            type="button"
            onClick={() => onNavigateToRun(answer.runId)}
            className="stg:self-start stg:text-left stg:text-sm stg:font-medium stg:text-foreground stg:underline-offset-2 stg:hover:underline stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
          >
            {titleText}
          </button>
        ) : (
          <p className="stg:m-0 stg:text-sm stg:font-medium">{titleText}</p>
        )}
        {answer.scores.map((score) => (
          <ProblemLine key={score.metadata?.id ?? ""} score={score} mine={mineOf(score)} />
        ))}
        <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
          {answer.at === null ? "" : `${utcDayOf(answer.at)} \u00b7 `}
          {answer.version === current ? "current version" : labelOf(answer.version).replace(/^Version /, "version ")}
        </p>
      </div>
      <div className="stg:flex stg:shrink-0 stg:flex-col stg:items-end stg:gap-0.5 stg:@max-[37rem]/detail:items-start">
        {made !== undefined ? (
          <>
            <button
              type="button"
              onClick={() => onOpenCase(made.caseName)}
              className="stg:text-sm stg:text-foreground stg:underline stg:underline-offset-2 stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
            >
              Case: {caseTitleOf(made.caseName).toLowerCase()}
            </button>
            {caseStateOf !== undefined && caseStateOf(made.caseName) !== "" && (
              <span className="stg:text-xs stg:text-muted-foreground">{caseStateOf(made.caseName)}</span>
            )}
          </>
        ) : makes ? (
          <Button variant="outline" size="xs" onClick={() => onMake(title.known ? title.text : "")} aria-label={`Make a case from \u201c${title.text}\u201d`}>
            Make a case
          </Button>
        ) : null}
      </div>
    </li>
  );
}
