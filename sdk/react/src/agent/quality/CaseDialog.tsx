"use client";

/**
 * One case, opened from Quality's Cases or the Overview's grid, titled by
 * its name in words with its folder's name under it, where it came from
 * (a conversation by its day and title, files in git, a plugin): what it
 * asks, what a good answer does, how each try is checked, what it works
 * with (its tools, its stand-ins, the files it brings into its tries:
 * those under its `context.add_dirs`, by their names there), and its last
 * run on this version, try by try with each failure's reason (or, for a
 * try not graded, why: "Try 3: not graded. The try couldn't start.") and
 * a link to the try's conversation where it has one, saying when the agent's cases changed since
 * that run. One of the agent's own is read from its files when it opens
 * (`useCaseDetail`); its footer downloads it and, for an editor, removes
 * it (a new version of the evals; its past results stay, the history
 * keeps it), offers Change its instructions for one that fails, or runs
 * just it. A plugin's case says it comes with the plugin and changes when
 * the plugin does; its files are the plugin's, so the pop-up shows what
 * its last run says of it.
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
import { utcDayOf, utcMinuteBareOf } from "../../score/quality-view.js";
import { useConversationTitle } from "../../score/useConversationTitle.js";
import type { ApiResourceAudit } from "@stigmer/apis/ai/stigmer/commons/apiresource/status_pb";
import type { EvalCase } from "@stigmer/plugin-package";
import { caseChangeMessageOf, caseTitleOf, checkLinesOf, rubricOf, toolsSentenceOf, trimEnd } from "./case-words.js";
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
  /** Whether it passed there; absent when it has no result there. */
  readonly passed?: boolean;
  /** The conversation it was made from, for one made from an answer. */
  readonly conversation?: { readonly sessionId: string; readonly runId: string };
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
  /** The agent's evals' audit: when they last changed, for "changed since". */
  readonly evalsAudit?: ApiResourceAudit;
  /** The agent's evals' digest now: a run of another digest ran cases that have changed since. */
  readonly evalsDigest?: string;
  /** Opens the agent's instructions to change them; offered to an editor for a failing case of its own. */
  readonly onChangeInstructions?: () => void;
}

/**
 * The files a case brings into its tries, by their names within the
 * folders its `context.add_dirs` lists (`try-run.ts` copies those folders
 * in); every other file under the case's folder is the case itself.
 */
export function broughtFilesOf(evalCase: EvalCase): readonly string[] {
  const brought: string[] = [];
  for (const dir of evalCase.context.addDirs) {
    const root = `${evalCase.dir}/${trimEnd(dir, (character) => character === "/")}/`;
    for (const file of evalCase.files) if (file.startsWith(root)) brought.push(file.slice(root.length));
  }
  return brought;
}

/** When the agent's evals last changed: the later of their spec's and their status's updates. */
export function evalsChangedAt(audit: ApiResourceAudit | undefined): Date | null {
  const stamps = [audit?.specAudit?.updatedAt, audit?.statusAudit?.updatedAt]
    .filter((stamp) => stamp !== undefined)
    .map((stamp) => timestampDate(stamp));
  return stamps.length === 0 ? null : new Date(Math.max(...stamps.map((date) => date.getTime())));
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
export function CaseDialog({
  agentId,
  opened,
  onClose,
  canEdit,
  going,
  onRunOne,
  onChanged,
  onNavigateToRun,
  evalsAudit,
  evalsDigest = "",
  onChangeInstructions,
}: CaseDialogProps) {
  const own = opened?.set === "agent";
  const conversation = useConversationTitle(opened?.conversation?.sessionId ?? "", opened?.conversation?.runId ?? "");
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

  const title = caseTitleOf(opened.caseName);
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
                .remove(opened.caseName, caseChangeMessageOf({ act: "removed", caseName: opened.caseName }))
                .then(() => {
                  onChanged();
                  close();
                })
                .catch(() => undefined)
            }
          >
            {remover.isRemoving ? "Removing\u2026" : `Remove ${title}`}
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

  const runDigest = run.evalRun?.status?.evals[0]?.evalDigest ?? "";
  const changedAt = evalsChangedAt(evalsAudit);
  const changedSince = own && runDigest !== "" && evalsDigest !== "" && runDigest !== evalsDigest && changedAt !== null;

  const footer = (
    <>
      {canEdit && own && opened.passed === false && onChangeInstructions !== undefined && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            close();
            onChangeInstructions();
          }}
        >
          Change its instructions
        </Button>
      )}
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
  const brought = evalCase === null ? [] : broughtFilesOf(evalCase);

  return (
    <QualityDialog
      open
      onClose={close}
      title={title}
      description={
        <>
          <span className="stg:font-mono">{opened.caseName}</span> {"\u00b7"} {opened.from}
          {conversation.known ? `: ${conversation.text}` : ""}
        </>
      }
      bodyLabel={`The case ${title}`}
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
                {brought.length > 0 ? (
                  <>
                    It brings{" "}
                    {brought.map((file, at) => (
                      <span key={file}>
                        {at === 0 ? "" : at === brought.length - 1 ? " and " : ", "}
                        <span className="stg:font-mono stg:text-xs">{file}</span>
                      </span>
                    ))}
                    .
                  </>
                ) : (
                  "It brings no files."
                )}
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
          {changedSince && (
            <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
              This agent&apos;s cases have changed since: files were pushed on {utcDayOf(changedAt)}.
            </p>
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
  const tries = (runCase?.targets[0]?.withPlugin?.tries ?? []).filter(
    (attempt) => attempt.state === EvalRunTryState.graded || attempt.state === EvalRunTryState.not_graded,
  );
  if (runCase?.notRunReason) {
    return <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">It didn&apos;t run: {runCase.notRunReason}.</p>;
  }
  if (tries.length === 0) {
    return <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">No try was graded.</p>;
  }
  return (
    <ul className={cn(UNSTYLED_LIST, "stg:flex stg:flex-col stg:gap-1.5")}>
      {tries.map((attempt) => {
        const unscored = attempt.state === EvalRunTryState.not_graded;
        const passed = !unscored && tryPassed(attempt);
        const why = unscored ? attempt.notGradedReason : tryFailureOf(attempt);
        const said = why === "" ? "" : ` ${why.charAt(0).toUpperCase()}${why.slice(1)}${/[.!?]$/.test(why) ? "" : "."}`;
        return (
          <li key={attempt.index} className="stg:flex stg:items-start stg:gap-2 stg:text-sm">
            {unscored ? (
              <span aria-hidden className="stg:mt-1.5 stg:flex stg:size-2 stg:shrink-0 stg:overflow-hidden stg:rounded-full stg:border stg:border-muted-foreground">
                <span className="stg:h-full stg:w-1/2 stg:bg-muted-foreground" />
              </span>
            ) : (
              <span
                aria-hidden
                className={passed ? "stg:mt-1.5 stg:size-2 stg:shrink-0 stg:rounded-full stg:bg-status-ready" : "stg:mt-1.5 stg:size-2 stg:shrink-0 stg:rounded-full stg:bg-status-failed"}
              />
            )}
            <span className="stg:min-w-0 stg:flex-1">
              Try {attempt.index}: {unscored ? `not graded.${said}` : passed ? "passed." : `failed.${said}`}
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
