"use client";

/**
 * Make a case from an answer in Needs a look: the same panel the answer's
 * own Make a test case opens under it in the conversation
 * (`../../score/MakeTestCasePanel.tsx`), unchanged, in a pop-up. The panel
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
import { judgeViewOf, scoresByRun, thumbsOf, viewerFeedbackOf } from "../../score/score-view.js";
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
  onOpenEvalRun,
  onNavigateToRun,
}: MakeTestDialogProps) {
  return (
    <QualityDialog
      open={open}
      onClose={onClose}
      title="Make a case from this answer"
      description="The same question is asked again, and an AI judge reads the answer against what you say a good one does."
      bodyLabel="The case"
      width="2xl"
    >
      {open && (
        <Panel
          runId={runId}
          sessionId={sessionId}
          onChanged={onChanged}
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
  onOpenEvalRun,
  onNavigateToRun,
}: Omit<MakeTestDialogProps, "open" | "onClose">) {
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
    />
  );
}
