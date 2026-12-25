"use client";

/**
 * Make a case from an answer in Needs a look: the same panel the answer's
 * own Make a test case opens under it in the conversation
 * (`../../score/MakeTestCasePanel.tsx`), in its dialog shape, in a pop-up
 * whose line names the conversation and its day. A save closes the
 * pop-up and hands the case's name on, for Cases to show it. The panel
 * needs what the conversation viewer hands it, so the pop-up reads the
 * conversation when it opens, through the viewer's own reads: its turns
 * (for the request, the files sent so far and the turns before, by
 * `conversationUpTo`, the rule both ways in share), its scores (for what
 * went wrong, the person's own thumbs-down note before the judge's
 * failing reason), its title, and the case already made from this answer,
 * which the panel opens on. While the conversation is read it says so; a
 * read that fails says which.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { useMemo } from "react";
import { CriterionResult } from "@stigmer/apis/ai/stigmer/agentic/score/v1/enum_pb";
import type { Session } from "@stigmer/apis/ai/stigmer/agentic/session/v1/api_pb";
import { resolvedSubject } from "@stigmer/client";
import { useSessionRuns, useStigmer, useWhoAmI } from "@stigmer/react-core";
import { useFetch } from "@stigmer/react-core/internal";
import { ErrorMessage } from "../../error/ErrorMessage.js";
import { LoadingRegion } from "../../internal/LoadingRegion.js";
import { MakeTestCasePanel } from "../../score/MakeTestCasePanel.js";
import { utcDayOf } from "../../score/quality-view.js";
import { FEEDBACK_METRIC, judgeViewOf, scoresByRun, thumbsOf, viewerFeedbackOf } from "../../score/score-view.js";
import { conversationUpTo, wentWrongOf } from "../../score/test-case-view.js";
import { useSessionScores } from "../../score/useSessionScores.js";
import { testOfRun, useSessionTestCases } from "../../score/useSessionTestCases.js";
import { QualityDialog } from "./QualityDialog.js";

/** Props for {@link MakeTestDialog}. */
export interface MakeTestDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The answer's run. */
  readonly runId: string;
  /** Its conversation. */
  readonly sessionId: string;
  /** Called once a case is saved or run, so Quality reads its cases again. */
  readonly onChanged?: () => void;
  /** Called with the case's name once it is saved; the pop-up closes. */
  readonly onSaved?: (caseName: string) => void;
  /** The conversation's title, for the pop-up's line. */
  readonly title?: string;
  /** When the answer was graded, for the pop-up's line. */
  readonly at?: Date | null;
  readonly onOpenEvalRun?: (agentId: string, evalRunId: string) => void;
  readonly onNavigateToRun?: (runId: string) => void;
}

/** Make a case from one answer (the module header). */
export function MakeTestDialog({
  open,
  onClose,
  runId,
  sessionId,
  onChanged,
  onSaved,
  title = "",
  at = null,
  onOpenEvalRun,
  onNavigateToRun,
}: MakeTestDialogProps) {
  const line = [title, at === null ? "" : utcDayOf(at)].filter((part) => part !== "").join(" \u00b7 ");
  return (
    <QualityDialog
      open={open}
      onClose={onClose}
      title="Make a case from this answer"
      {...(line !== "" ? { description: line } : {})}
      bodyLabel="The case"
      width="2xl"
      footer={false}
    >
      {open && (
        <Panel
          runId={runId}
          sessionId={sessionId}
          onChanged={onChanged}
          onMade={(caseName) => {
            onSaved?.(caseName);
            onClose();
          }}
          onCancel={onClose}
          onOpenEvalRun={onOpenEvalRun}
          onNavigateToRun={onNavigateToRun}
        />
      )}
    </QualityDialog>
  );
}

function Panel({
  runId,
  sessionId,
  onChanged,
  onMade,
  onCancel,
  onOpenEvalRun,
  onNavigateToRun,
}: Pick<MakeTestDialogProps, "runId" | "sessionId" | "onChanged" | "onOpenEvalRun" | "onNavigateToRun"> & {
  readonly onMade: (caseName: string) => void;
  readonly onCancel: () => void;
}) {
  const stigmer = useStigmer();
  const id = sessionId === "" ? null : sessionId;
  const { runs, isLoading: runsLoading, error: runsError, refetch: refetchRuns } = useSessionRuns(id);
  const { scores } = useSessionScores(id);
  const { cases, refetch: refetchTests } = useSessionTestCases(id);
  const { data: session } = useFetch(
    id !== null ? async (): Promise<Session | null> => stigmer.session.get(id) : null,
    [id, stigmer],
    null,
    { cacheKey: id !== null ? `session:${id}` : undefined },
  );
  const { account } = useWhoAmI();
  const run = runs.find((entry) => entry.metadata?.id === runId);
  const soFar = useMemo(() => conversationUpTo(runs).get(runId), [runs, runId]);
  const own = scoresByRun(scores).get(runId) ?? [];

  if (runsError !== null) return <ErrorMessage error={runsError} retry={refetchRuns} />;
  if (runsLoading || run === undefined) {
    return (
      <LoadingRegion label="Reading the conversation" className="stg:flex stg:flex-col stg:gap-2">
        {["70%", "50%"].map((width) => (
          <div key={width} className="stg:h-3 stg:animate-pulse stg:rounded stg:bg-muted" style={{ width }} />
        ))}
      </LoadingRegion>
    );
  }

  const viewer =
    account === null ? null : { accountId: account.metadata?.id ?? "", subject: account.spec?.idpId ?? "" };
  const mine = viewerFeedbackOf(own, viewer);
  const thumbs = thumbsOf(mine);
  // Another member's thumbs down: their note stays theirs.
  const othersThumbsDown = own.some(
    (score) => score.spec?.metric === FEEDBACK_METRIC && score !== mine && thumbsOf(score) === false,
  );
  const judge = judgeViewOf(own);
  const wentWrong = wentWrongOf(
    thumbs === undefined ? null : { thumbsDown: thumbs === false, comment: mine?.spec?.comment ?? "" },
    judge.kind === "graded"
      ? judge.criteria.map((criterion) => ({ failed: criterion.result === CriterionResult.failed, reason: criterion.reason }))
      : [],
  );
  const changed = () => {
    refetchTests();
    onChanged?.();
  };
  return (
    <MakeTestCasePanel
      runId={runId}
      org={run.metadata?.org ?? ""}
      request={run.spec?.message ?? ""}
      agentId={run.status?.agentId ?? ""}
      fileIds={soFar?.fileIds ?? []}
      earlierTurns={soFar?.earlierTurns ?? 0}
      wentWrong={wentWrong}
      title={resolvedSubject(session?.spec?.subject) ?? ""}
      existing={testOfRun(cases, runId)}
      onSaved={changed}
      onStarted={changed}
      onOpenEvalRun={onOpenEvalRun}
      onNavigateToRun={onNavigateToRun}
      variant="dialog"
      othersThumbsDown={othersThumbsDown}
      onCancel={onCancel}
      onMade={onMade}
    />
  );
}
