"use client";

/**
 * One case, opened from Quality's Cases or the Overview's grid: what it
 * asks, what a good answer does, how each try is checked, what it works
 * with (its tools, its stand-ins, its files), and its last run on this
 * version, try by try with each failure's reason and a link to the try's
 * conversation. One of the agent's own is read from its files when it
 * opens (`useCaseDetail`); its footer downloads it and, for an editor,
 * removes it (a new version of the evals; its past results stay, the
 * history keeps it) or runs just it. A plugin's case says it comes with
 * the plugin and changes when the plugin does; its files are the plugin's,
 * so the pop-up shows what its last run says of it.
 * Pinned by `__tests__/CasesRoom.test.tsx`.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */

import { useState } from "react";
import { Play } from "lucide-react";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { EvalRunTryState, type EvalRunCase } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { Button } from "../../button/Button.js";
import { ErrorMessage } from "../../error/ErrorMessage.js";
import { LoadingRegion } from "../../internal/LoadingRegion.js";
import { useDownloadEvalCase } from "../../eval/useDownloadEvalCase.js";
import { useRemoveEvalCase } from "../../eval/useRemoveEvalCase.js";
import { tryFailureOf, tryPassed } from "../../eval-run/eval-view.js";
import { useEvalRun } from "../../eval-run/useEvalRun.js";
import { utcMinuteBareOf } from "../../score/quality-view.js";
import { checkLinesOf, rubricOf, toolsSentenceOf } from "./case-words.js";
import { QualityDialog } from "./QualityDialog.js";
import { useCaseDetail } from "./useCaseReads.js";
import { UNSTYLED_LIST } from "../../internal/element-resets.js";
import { cn } from "@stigmer/design-tokens";

/** The case a pop-up opens. */
export interface OpenedCase {
  readonly set: "agent" | "plugin";
  readonly caseName: string;
  /** The plugin's slug, for a plugin's case. */
  readonly pluginSlug?: string;
  /** The row's second line: where it came from. */
  readonly from: string;
  /** Why it can't run, when it can't. */
  readonly cant?: string;
  /** The eval run that last graded it on the current version; empty when none has. */
  readonly runId: string;
}

/** Props for {@link CaseDialog}. */
export interface CaseDialogProps {
  readonly agentId: string;
  readonly opened: OpenedCase | null;
  readonly onClose: () => void;
  readonly canEdit: boolean;
  /** Whether an eval run is going now: Run just this one waits for it. */
  readonly going: boolean;
  /** Starts a run of just this case. */
  readonly onRunOne: (caseName: string) => void;
  /** Says the agent's evals changed (a case removed). */
  readonly onChanged: () => void;
  readonly onNavigateToRun?: (runId: string) => void;
}

const SECTION_HEAD = "stg:m-0 stg:text-xs stg:font-medium stg:text-muted-foreground";

function Part({ title, children }: { readonly title: string; readonly children: React.ReactNode }) {
  return (
    <section className="stg:flex stg:flex-col stg:gap-1.5">
      <h3 className={SECTION_HEAD}>{title}</h3>
      {children}
    </section>
  );
}

/** One case's pop-up (the module header). */
export function CaseDialog({ agentId, opened, onClose, canEdit, going, onRunOne, onChanged, onNavigateToRun }: CaseDialogProps) {
  const own = opened?.set === "agent";
  const detail = useCaseDetail(own ? agentId : "", own ? (opened?.caseName ?? "") : "");
  const run = useEvalRun(opened?.runId ?? "");
  const download = useDownloadEvalCase(agentId);
  const remover = useRemoveEvalCase(agentId);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const close = () => {
    setConfirmRemove(false);
    remover.clearError();
    download.clearError();
    onClose();
  };

  if (opened === null) return null;

  const runCase = findRunCase(run.evalRun?.status?.evals ?? [], run.evalRun?.status?.plugins ?? [], opened);
  const created = run.evalRun?.status?.audit?.specAudit?.createdAt;
  const lastRunTitle =
    opened.runId !== "" && created !== undefined
      ? `Last run on this version: ${utcMinuteBareOf(timestampDate(created))} UTC`
      : "On this version";

  const footerLeading = own ? (
    <>
      <Button
        variant="ghost"
        size="sm"
        disabled={download.isDownloading}
        onClick={() => void download.download(opened.caseName).catch(() => undefined)}
      >
        {download.isDownloading ? "Downloading\u2026" : "Download"}
      </Button>
      {canEdit &&
        (confirmRemove ? (
          <Button
            variant="destructive"
            size="sm"
            disabled={remover.isRemoving}
            onClick={() =>
              void remover
                .remove(opened.caseName)
                .then(() => {
                  onChanged();
                  close();
                })
                .catch(() => undefined)
            }
          >
            {remover.isRemoving ? "Removing\u2026" : `Remove ${opened.caseName}`}
          </Button>
        ) : (
          <Button variant="ghost" size="sm" onClick={() => setConfirmRemove(true)}>
            Remove
          </Button>
        ))}
    </>
  ) : (
    <span className="stg:text-xs stg:text-muted-foreground">
      Comes with the plugin {opened.pluginSlug}. It changes when the plugin does.
    </span>
  );

  const footer = (
    <>
      <Button variant="outline" size="sm" onClick={close}>
        Close
      </Button>
      {canEdit && own && opened.cant === undefined && !going && (
        <Button
          size="sm"
          onClick={() => {
            onRunOne(opened.caseName);
            close();
          }}
        >
          <Play aria-hidden className="stg:size-3.5" />
          Run just this one
        </Button>
      )}
    </>
  );

  const evalCase = detail.evalCase;
  const rubric = evalCase === null ? null : rubricOf(evalCase);

  return (
    <QualityDialog
      open
      onClose={close}
      title={opened.caseName}
      description={opened.from}
      bodyLabel={`The case ${opened.caseName}`}
      footer={footer}
      footerLeading={footerLeading}
      width="2xl"
    >
      <div className="stg:flex stg:flex-col stg:gap-5">
        {confirmRemove && (
          <p role="status" className="stg:m-0 stg:rounded-md stg:bg-muted stg:px-3 stg:py-2 stg:text-sm">
            Removes it from this agent&apos;s evals, as a new version. Its past results stay, and the history keeps it.
          </p>
        )}
        {remover.error !== null && <ErrorMessage error={remover.error} />}
        {download.error !== null && <ErrorMessage error={download.error} />}
        {own && detail.isLoading && (
          <LoadingRegion label="Reading the case" className="stg:flex stg:flex-col stg:gap-2">
            {["70%", "50%", "60%"].map((width) => (
              <div key={width} className="stg:h-3 stg:animate-pulse stg:rounded stg:bg-muted" style={{ width }} />
            ))}
          </LoadingRegion>
        )}
        {own && detail.error !== null && (
          <div className="stg:flex stg:flex-col stg:gap-1">
            <p className="stg:m-0 stg:text-sm">Couldn&apos;t read this case&apos;s files.</p>
            <ErrorMessage error={detail.error} retry={detail.refetch} />
          </div>
        )}
        {evalCase !== null && (
          <>
            <Part title="What it asks">
              <p className="stg:m-0 stg:whitespace-pre-wrap stg:text-sm">{evalCase.prompt.trim()}</p>
            </Part>
            {rubric !== null && rubric.good !== "" && (
              <Part title="What a good answer does">
                <p className="stg:m-0 stg:text-sm">{rubric.good}</p>
              </Part>
            )}
            <Part title="How each try is checked">
              <ul className="stg:m-0 stg:flex stg:list-disc stg:flex-col stg:gap-1 stg:pl-5 stg:text-sm">
                {checkLinesOf(evalCase).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              {rubric !== null && (
                <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
                  The judge sees only the final answer, not the steps before it.
                </p>
              )}
            </Part>
            <Part title="What it works with">
              <p className="stg:m-0 stg:text-sm">{toolsSentenceOf(evalCase.allowedTools)}</p>
              {evalCase.mocks.map((server) => (
                <p key={server.server} className="stg:m-0 stg:text-sm">
                  Stand-ins answer for <span className="stg:font-mono stg:text-xs">{server.server}</span>
                  {server.tools.length > 0 ? ` (${server.tools.map((tool) => tool.tool).join(", ")})` : ""}, so nothing real
                  is touched.
                </p>
              ))}
              <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
                {evalCase.files.length > 0 ? `It brings ${evalCase.files.join(", ")}.` : "It brings no files."}
              </p>
            </Part>
          </>
        )}
        <Part title={lastRunTitle}>
          {opened.cant !== undefined ? (
            <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">Can&apos;t run. {opened.cant}</p>
          ) : opened.runId === "" ? (
            <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">Not run on this version yet.</p>
          ) : run.isLoading ? (
            <div className="stg:h-3 stg:w-1/2 stg:animate-pulse stg:rounded stg:bg-muted" />
          ) : run.error !== null ? (
            <ErrorMessage error={run.error} retry={run.refetch} />
          ) : (
            <TriesList runCase={runCase} onNavigateToRun={onNavigateToRun} />
          )}
        </Part>
      </div>
    </QualityDialog>
  );
}

function findRunCase(
  evals: readonly { readonly cases: readonly EvalRunCase[] }[],
  plugins: readonly { readonly pluginSlug: string; readonly cases: readonly EvalRunCase[] }[],
  opened: OpenedCase,
): EvalRunCase | undefined {
  if (opened.set === "agent") {
    return evals.flatMap((source) => source.cases).find((each) => each.caseName === opened.caseName);
  }
  return plugins
    .filter((source) => source.pluginSlug === opened.pluginSlug)
    .flatMap((source) => source.cases)
    .find((each) => each.caseName === opened.caseName);
}

function TriesList({
  runCase,
  onNavigateToRun,
}: {
  readonly runCase: EvalRunCase | undefined;
  readonly onNavigateToRun?: (runId: string) => void;
}) {
  const tries = (runCase?.targets[0]?.withPlugin?.tries ?? []).filter((attempt) => attempt.state === EvalRunTryState.graded);
  if (runCase?.notRunReason) {
    return <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">It didn&apos;t run: {runCase.notRunReason}.</p>;
  }
  if (tries.length === 0) {
    return <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">No try was graded.</p>;
  }
  return (
    <ul className={cn(UNSTYLED_LIST, "stg:flex stg:flex-col stg:gap-1.5")}>
      {tries.map((attempt) => {
        const passed = tryPassed(attempt);
        const why = tryFailureOf(attempt);
        return (
          <li key={attempt.index} className="stg:flex stg:items-start stg:gap-2 stg:text-sm">
            <span
              aria-hidden
              className={passed ? "stg:mt-1.5 stg:size-2 stg:shrink-0 stg:rounded-full stg:bg-status-ready" : "stg:mt-1.5 stg:size-2 stg:shrink-0 stg:rounded-full stg:bg-status-failed"}
            />
            <span className="stg:min-w-0 stg:flex-1">
              Try {attempt.index}: {passed ? "passed." : `failed.${why === "" ? "" : ` ${why.charAt(0).toUpperCase()}${why.slice(1)}${/[.!?]$/.test(why) ? "" : "."}`}`}
            </span>
            {onNavigateToRun !== undefined && attempt.runId !== "" && (
              <button
                type="button"
                aria-label={`Open try ${attempt.index}`}
                onClick={() => onNavigateToRun(attempt.runId)}
                className="stg:shrink-0 stg:text-sm stg:underline stg:underline-offset-2 stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
              >
                Open
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
