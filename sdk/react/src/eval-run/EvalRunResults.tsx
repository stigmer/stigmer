"use client";

/**
 * One eval run's results: headed by its label (on a plugin, the plugin and
 * when it started; on an agent, the version it ran, named as the Quality
 * tab names it when the host passes `nameVersion`, the plugin it compared,
 * and when it started, in the Quality tab's `YYYY-MM-DD HH:MM UTC`), its
 * totals, then one section per plugin
 * a try loaded, each named by its slug (its version's hash is the store's
 * word, left to Compare's "a newer version" and the result document),
 * marked when it is the plugin compared, with its cases in the table's
 * two-arm form when the eval run compares a plugin (`WITH`, `W/OUT`, `Δ`,
 * "Passed every try" per target) and its one-arm form when it compares
 * none (the score and "Passed every try"), each try a link to its run
 * where the viewer can open it; a
 * plugin whose cases did not run shows why. On an agent, the agent's own
 * cases (its evals) follow the plugins as one section, "This agent's
 * cases", shown the same way.
 *
 * The view reads the eval run again while it is pending or running
 * ({@link useEvalRun}), so tries fill in as they finish; the editors of
 * its agent or plugin may cancel it then. Anyone who reads it may download
 * its result document (`toResultDocument`, the CLI's file). A read again
 * that fails keeps the last results on screen with a small notice; only a
 * first read that fails shows the error alone.
 *
 * Who opens a try is the edition's rule, and no try carries its own
 * `can_view`: Stigmer Cloud writes each try's read-only session link for
 * the eval run's viewers, so every viewer there opens every try; elsewhere
 * the tries are their creator's conversations, so they are links only when
 * the viewer is the eval run's creator (`useWhoAmI`, a cached read, asked
 * only there and only when the host can open a run). A try that is not a
 * link still shows its result. A try the platform could not grade shows
 * why, never a zero; a reason the eval run stopped that a newer server
 * added reads "stopped early".
 *
 * Two shapes, one component: the section above, the plugin page's; and
 * the dialog body an agent's Quality draws inside its pop-up (`variant`
 * `"dialog"`), whose host heads it with the run's day, what it ran and
 * who started it. The body reads as a list of cases in words: "Passed 3
 * of 3" or "Failed 2 of 3: <why>" each, With and Without columns when it
 * compared a plugin, "Running, 1 of 3 tries done" or "Waiting its turn"
 * while it goes, "Didn't run" for a case a stopped run never reached,
 * "Not graded on all 3 tries: <why>" for each side that ran but got no grade;
 * why a run on another model or with a plugin the agent does not use
 * is not the version's result; "It couldn't start: …" with nothing charged; and
 * Download results and Close at its foot, with Cancel for an editor while
 * it runs. Where the host opens conversations, a case's title opens its
 * finished tries, each with Open, as the section variant's rows do (the
 * drawing has no such link; it is kept so a past run's tries stay
 * reachable).
 *
 * All visual properties flow through `--stgm-*` tokens.
 */

import { useState } from "react";
import { toResultDocument } from "@stigmer/client";
import {
  EvalRunPartialReason,
  EvalRunPhase,
  EvalRunTryState,
  type EvalRunCase,
} from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import { cn } from "@stigmer/design-tokens";
import { useDeploymentMode } from "@stigmer/react-core";
import { ErrorMessage } from "../error/ErrorMessage.js";
import { useWhoAmI } from "@stigmer/react-core";
import { downloadTextFile } from "../internal/download.js";
import { Section } from "../resource-detail/Section.js";
import { Button } from "../button/Button.js";
import { EvalCaseTable, type EvalCaseTableArms } from "./EvalCaseTable.js";
import {
  caseProgressOf,
  comparedPluginOf,
  evalRunLabelOf,
  evalRunSectionsOf,
  formatDelta,
  formatScore,
  formatUsd,
  isAboutAgent,
  isComparing,
  isEvalActive,
  notGradedLineOf,
  partialLabel,
  phaseLabel,
  tryFailureOf,
  tryPassed,
  type EvalRunPluginSection,
} from "./eval-view.js";
import { utcMinuteOf } from "../score/quality-view.js";
import { useCancelEvalRun } from "./useCancelEvalRun.js";
import { useEvalRun } from "./useEvalRun.js";
import { SubHeading } from "../resource-detail/headingLevel.js";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { caseResultOf, measuresVersion, type VersionCaseResult } from "../score/quality-view.js";
import { caseTitleOf, resultWordsOf, sentenceOf, tryProgressOf } from "../agent/quality/case-words.js";
import { UNSTYLED_LIST } from "../internal/element-resets.js";

/** Props for {@link EvalRunResults}. */
export interface EvalRunResultsProps {
  /** The eval run's id. */
  readonly evalRunId: string;
  /**
   * The slug of what the eval run is about, for the heading of one about a
   * plugin and for the result document's `subject.slug` and its file name.
   */
  readonly subjectSlug?: string;
  /** When `true`, a pending or running eval run offers Cancel. @default false */
  readonly canEdit?: boolean;
  /**
   * Called with a try's run id when the person opens it; tries carry no
   * link when omitted, nor where the viewer cannot open them (outside
   * Stigmer Cloud, anyone but the eval run's creator).
   */
  readonly onNavigateToRun?: (runId: string) => void;
  /** Called after a cancel, so a list showing the eval run can read it again. */
  readonly onChanged?: () => void;
  /**
   * Names the agent version an eval run about an agent ran, as the
   * agent's Quality tab names it ("v3", "applied 2026-12-09"); the
   * Evals tab passes its agent's namer. Its short hash when omitted.
   */
  readonly nameVersion?: (hash: string) => string;
  /**
   * `"section"` (the default) heads the results itself, as the plugin page
   * shows them; `"dialog"` is the body of an agent's Quality pop-up,
   * headed by its host, with its own foot (Download results, Close).
   * @default "section"
   */
  readonly variant?: "section" | "dialog";
  /** Closes the pop-up the dialog variant sits in; its foot's Close. */
  readonly onClose?: () => void;
  /** Additional CSS class names for the root element. */
  readonly className?: string;
}

/**
 * The results of one eval run, plugin by plugin and case by case.
 *
 * @example
 * ```tsx
 * function EvalRunPage({ evalRunId, onOpenRun }: { evalRunId: string; onOpenRun: (runId: string) => void }) {
 *   return <EvalRunResults evalRunId={evalRunId} subjectSlug="reviewer" canEdit onNavigateToRun={onOpenRun} />;
 * }
 * ```
 */
export function EvalRunResults({
  evalRunId,
  subjectSlug = "",
  canEdit = false,
  onNavigateToRun,
  onChanged,
  nameVersion,
  variant = "section",
  onClose,
  className,
}: EvalRunResultsProps) {
  const { evalRun, isLoading, error, refetch } = useEvalRun(evalRunId);
  const { cancel, isCancelling, error: cancelError } = useCancelEvalRun();
  // Stigmer Cloud writes each try's session link for the eval run's
  // viewers; elsewhere only its creator opens a try.
  const viewersOpenTries = useDeploymentMode() === "cloud";
  const { account: viewer } = useWhoAmI({
    enabled: onNavigateToRun !== undefined && !viewersOpenTries,
  });

  if (isLoading) {
    return (
      <p className={cn("stg:text-xs stg:text-muted-foreground", className)}>
        Loading the eval run…
      </p>
    );
  }
  if (evalRun === null) {
    return error !== null ? (
      <ErrorMessage error={error} retry={refetch} className={className} />
    ) : null;
  }

  const creatorId = evalRun.status?.audit?.specAudit?.createdBy?.id ?? "";
  const viewerOpensTries =
    viewersOpenTries ||
    (creatorId !== "" && viewer?.metadata?.id === creatorId);
  const openRun = viewerOpensTries ? onNavigateToRun : undefined;

  const status = evalRun.status;
  const aggregates = status?.aggregates;
  const comparing = isComparing(evalRun);
  const sections = evalRunSectionsOf(evalRun);
  // While tries may still finish, the line says how far it is, not a
  // pass count no case has earned yet.
  const active = isEvalActive(evalRun);
  const progress = caseProgressOf(sections);
  const partial = partialLabel(
    status?.partialReason ?? EvalRunPartialReason.unspecified,
  );

  const onCancel = async (): Promise<void> => {
    try {
      await cancel(evalRunId);
      refetch();
      onChanged?.();
    } catch {
      // The hook keeps the error; the view shows it below.
    }
  };

  const onDownload = (): void => {
    const resultDocument = toResultDocument(evalRun, { subjectSlug });
    downloadTextFile(
      `${JSON.stringify(resultDocument, null, 2)}\n`,
      `${subjectSlug || "eval-run"}-${evalRunId}.json`,
      "application/json",
    );
  };

  if (variant === "dialog") {
    return (
      <EvalRunDialogBody
        evalRun={evalRun}
        readError={error}
        canCancel={canEdit && active}
        isCancelling={isCancelling}
        cancelError={cancelError}
        onCancel={() => void onCancel()}
        onDownload={onDownload}
        onClose={onClose}
        onNavigateToRun={openRun}
        className={className}
      />
    );
  }

  return (
    <Section
      title={evalRunLabelOf(evalRun, subjectSlug, utcMinuteOf, nameVersion)}
      className={className}
      headerActions={
        <>
          <Button variant="ghost" size="xs" onClick={onDownload}>
            Download results
          </Button>
          {canEdit && isEvalActive(evalRun) && (
            <Button
              variant="ghost"
              size="xs"
              disabled={isCancelling}
              onClick={() => void onCancel()}
              className="stg:text-muted-foreground stg:hover:text-destructive stg:hover:bg-destructive-subtle"
            >
              {isCancelling ? "Cancelling…" : "Cancel"}
            </Button>
          )}
        </>
      }
    >
      <div className="stg:flex stg:flex-col stg:gap-4">
        <p role="status" className="stg:text-xs stg:text-muted-foreground">
          {active && progress.listed === 0 ? (
            <>{phaseLabel(status?.phase ?? EvalRunPhase.unspecified)}: no case has started yet</>
          ) : active ? (
            <>
              {phaseLabel(status?.phase ?? EvalRunPhase.unspecified)}:{" "}
              {progress.finished} of {progress.listed}{" "}
              {progress.listed === 1 ? "case" : "cases"} finished ·{" "}
              {formatUsd(status?.costUsd ?? 0)} so far
            </>
          ) : (
            <>
              {phaseLabel(status?.phase ?? EvalRunPhase.unspecified)}
              {partial !== "" ? ` (${partial})` : ""}{" "}
              · {status?.triesFinished ?? 0} of {status?.triesTotal ?? 0} tries ·{" "}
              {(aggregates?.casesTotal ?? 0) === 0 ? (
                "no case finished"
              ) : (
                <>
                  {aggregates?.casesPassed ?? 0} of {aggregates?.casesTotal ?? 0}{" "}
                  cases passed · score {formatScore(aggregates?.overallScore)}
                  {comparing ? ` · mean Δ ${formatDelta(aggregates?.meanDelta)}` : ""}
                </>
              )}{" "}
              · {formatUsd(status?.costUsd ?? 0)}
            </>
          )}
        </p>
        {error !== null && (
          <p className="stg:text-xs stg:text-status-degraded">
            Could not refresh the eval run ({error.message}); these are the
            last results read.
          </p>
        )}
        {status?.error ? (
          <ErrorMessage
            error={new Error(status.error)}
            title="Couldn't run the eval."
          />
        ) : null}
        {sections.map((section) => (
          <PluginSectionView
            key={`${section.kind}:${section.pluginId || section.slug}`}
            section={section}
            arms={comparing ? "both" : "with"}
            aboutAgent={isAboutAgent(evalRun)}
            active={active}
            onNavigateToRun={openRun}
          />
        ))}
        {cancelError !== null && (
          <p role="alert" className="stg:text-xs stg:text-destructive">
            {cancelError.message}
          </p>
        )}
      </div>
    </Section>
  );
}

function PluginSectionView({
  section,
  arms,
  aboutAgent,
  active,
  onNavigateToRun,
}: {
  readonly section: EvalRunPluginSection;
  readonly arms: EvalCaseTableArms;
  /** Whether the eval run is about an agent, where the compared plugin is marked. */
  readonly aboutAgent: boolean;
  /** Whether tries may still finish: a section no case of which has yet says so, not "0 of 0". */
  readonly active: boolean;
  readonly onNavigateToRun?: (runId: string) => void;
}) {
  return (
    <section
      aria-label={section.kind === "eval" ? section.slug : `Plugin ${section.slug}`}
      className="stg:flex stg:flex-col stg:gap-2"
    >
      <SubHeading className="stg:flex stg:flex-wrap stg:items-baseline stg:gap-x-2 stg:text-xs">
        <span className="stg:font-medium stg:text-foreground">
          {section.slug}
        </span>
        {aboutAgent && section.compared && (
          <span className="stg:text-muted-foreground">
            {section.attached ? "compared" : "compared, not attached"}
          </span>
        )}
        {section.notRun === "" && (
          <span className="stg:font-normal stg:text-muted-foreground">
            {section.casesTotal === 0 ? (
              active ? "no case finished yet" : "no case finished"
            ) : (
              <>
                {section.casesPassed} of {section.casesTotal} cases passed · score{" "}
                {formatScore(section.score)}
                {arms === "both" ? ` · mean Δ ${formatDelta(section.meanDelta)}` : ""}
              </>
            )}
          </span>
        )}
      </SubHeading>
      {section.notRun !== "" ? (
        <p className="stg:text-xs stg:text-muted-foreground">
          Not run: {section.notRun}
        </p>
      ) : (
        <EvalCaseTable
          rows={section.rows}
          labels={section.labels}
          arms={arms}
          onNavigateToRun={onNavigateToRun}
        />
      )}
    </section>
  );
}

/** One case's line in the dialog: its title, its result in each arm the run ran, and its finished tries. */
interface DialogCaseRow {
  readonly key: string;
  readonly title: string;
  readonly plugin: string;
  readonly cells: readonly DialogCell[];
  readonly tries: readonly DialogTry[];
}

/** One finished try of a case, in words, with the run it opens. */
interface DialogTry {
  readonly key: string;
  readonly runId: string;
  /** "Try 2: failed. It put the accrual in April." */
  readonly words: string;
  /** "Open try 2", or "Open try 2 without the plugin" when the run compares. */
  readonly open: string;
  readonly passed: boolean;
}

/** A case's graded tries, every target, each arm the run ran. */
function dialogTriesOf(test: EvalRunCase, comparing: boolean): readonly DialogTry[] {
  return test.targets.flatMap((target, at) =>
    (comparing ? (["with", "without"] as const) : (["with"] as const)).flatMap((arm) =>
      ((arm === "with" ? target.withPlugin : target.withoutPlugin)?.tries ?? [])
        .filter((attempt) => attempt.state === EvalRunTryState.graded && attempt.runId !== "")
        .map((attempt) => {
          const passed = tryPassed(attempt);
          const why = sentenceOf(tryFailureOf(attempt));
          const label = comparing ? `Try ${attempt.index} ${arm} the plugin` : `Try ${attempt.index}`;
          return {
            key: `${at}:${arm}:${attempt.index}`,
            runId: attempt.runId,
            words: `${label}: ${passed ? "passed." : `failed.${why === "" ? "" : ` ${why}`}`}`,
            open: `Open ${label.charAt(0).toLowerCase()}${label.slice(1)}`,
            passed,
          };
        }),
    ),
  );
}

/** One result in words, and how it reads: a pass, a failure, or neither. */
interface DialogCell {
  readonly words: string;
  readonly tone: "ok" | "fail" | "none" | "half";
}

/** A case's result in one arm, in words: graded, running, waiting, or never reached. */
function dialogCellOf(test: EvalRunCase, arm: "with" | "without", result: VersionCaseResult | undefined, active: boolean): DialogCell {
  const states = test.targets.flatMap((target) => [...(target.withPlugin?.tries ?? []), ...(target.withoutPlugin?.tries ?? [])]);
  // While the run goes, a case with a try still to finish says how far it got,
  // never a result read from the tries graded so far.
  const unsettled = states.some((attempt) => attempt.state === EvalRunTryState.pending || attempt.state === EvalRunTryState.running);
  if (active && (unsettled || result === undefined)) {
    const started = states.some((attempt) => attempt.state !== EvalRunTryState.pending);
    return { words: started ? tryProgressOf(test) || "Running" : "Waiting its turn", tone: "none" };
  }
  if (result !== undefined) return { words: resultWordsOf(result, { why: true }), tone: result.passed ? "ok" : "fail" };
  // It ran and no try was graded: never "Didn't run", and why, try by try.
  const tries = test.targets.flatMap((target) => (arm === "with" ? target.withPlugin : target.withoutPlugin)?.tries ?? []);
  if (test.notRunReason === "" && tries.length > 0 && tries.every((attempt) => attempt.state === EvalRunTryState.not_graded)) {
    const line = notGradedLineOf(tries);
    return { words: line.detail === "" ? line.status : `${line.status}: ${line.detail}`, tone: "half" };
  }
  return { words: test.notRunReason !== "" ? `Didn\u2019t run: ${test.notRunReason.replace(/\.$/, "")}` : "Didn\u2019t run", tone: "none" };
}

/**
 * The run's cases as the dialog lists them: the agent's own first, then
 * each plugin's, with a second cell for the run without the compared plugin.
 */
export function dialogCaseRowsOf(evalRun: EvalRun): readonly DialogCaseRow[] {
  const runId = evalRun.metadata?.id ?? "";
  const comparing = isComparing(evalRun);
  const active = isEvalActive(evalRun);
  const cellsOf = (test: EvalRunCase, source: { set: "agent" | "plugin"; plugin: string; slug: string }) => {
    const cellOf = (arm: "with" | "without") => dialogCellOf(test, arm, caseResultOf(test, source, runId, arm), active);
    return comparing ? [cellOf("with"), cellOf("without")] : [cellOf("with")];
  };
  const own = (evalRun.status?.evals ?? []).flatMap((source) =>
    source.cases.map((test) => ({
      key: `agent:${test.caseName}`,
      title: caseTitleOf(test.caseName),
      plugin: "",
      cells: cellsOf(test, { set: "agent", plugin: "", slug: "" }),
      tries: dialogTriesOf(test, comparing),
    })),
  );
  const plugins = (evalRun.status?.plugins ?? []).flatMap((source) =>
    source.cases.map((test) => ({
      key: `plugin:${source.pluginId || source.pluginSlug}:${test.caseName}`,
      title: caseTitleOf(test.caseName),
      plugin: source.pluginSlug,
      cells: cellsOf(test, { set: "plugin", plugin: source.pluginId || source.pluginSlug, slug: source.pluginSlug }),
      tries: dialogTriesOf(test, comparing),
    })),
  );
  return [...own, ...plugins];
}

/** Why a finished run isn't the version's result, in a sentence; empty when it is. */
export function notCountedWhyOf(evalRun: EvalRun): string {
  if (isEvalActive(evalRun) || measuresVersion(evalRun)) return "";
  if ((evalRun.status?.phase ?? EvalRunPhase.unspecified) === EvalRunPhase.failed && !(evalRun.status?.evals.length || evalRun.status?.plugins.length)) return "";
  const compared = comparedPluginOf(evalRun);
  if (compared !== undefined && !compared.attached) {
    return `This ran with ${compared.pluginSlug}, a plugin this agent doesn\u2019t use, so it isn\u2019t counted as the version\u2019s result.`;
  }
  if ((evalRun.spec?.targets.length ?? 0) > 0) {
    return "This ran on a model this agent doesn\u2019t use, so it isn\u2019t counted as the version\u2019s result.";
  }
  return "";
}

const DOT: Record<Exclude<DialogCell["tone"], "half">, string> = {
  ok: "stg:bg-status-ready",
  fail: "stg:bg-status-failed",
  none: "stg:border stg:border-border",
};

function Cell({ cell }: { readonly cell: DialogCell }) {
  return (
    <span className="stg:flex stg:min-w-0 stg:items-start stg:gap-2 stg:text-sm">
      {cell.tone === "half" ? (
        <span aria-hidden className="stg:mt-1.5 stg:flex stg:size-2 stg:shrink-0 stg:overflow-hidden stg:rounded-full stg:border stg:border-muted-foreground">
          <span className="stg:h-full stg:w-1/2 stg:bg-muted-foreground" />
        </span>
      ) : (
        <span aria-hidden className={cn("stg:mt-1.5 stg:size-2 stg:shrink-0 stg:rounded-full", DOT[cell.tone])} />
      )}
      <span className={cn("stg:min-w-0 stg:break-words", cell.tone === "none" && "stg:text-muted-foreground")}>{cell.words}</span>
    </span>
  );
}

/** The dialog variant's body (the module header). */
function EvalRunDialogBody({
  evalRun,
  readError,
  canCancel,
  isCancelling,
  cancelError,
  onCancel,
  onDownload,
  onClose,
  onNavigateToRun,
  className,
}: {
  readonly evalRun: EvalRun;
  readonly readError: Error | null;
  readonly canCancel: boolean;
  readonly isCancelling: boolean;
  readonly cancelError: Error | null;
  readonly onCancel: () => void;
  readonly onDownload: () => void;
  readonly onClose?: () => void;
  readonly onNavigateToRun?: (runId: string) => void;
  readonly className?: string;
}) {
  const rows = dialogCaseRowsOf(evalRun);
  const [opened, setOpened] = useState<string | null>(null);
  const comparing = isComparing(evalRun);
  const compared = comparedPluginOf(evalRun);
  const why = notCountedWhyOf(evalRun);
  const startError = (evalRun.status?.error ?? "").trim().replace(/\.$/, "");
  const columns = comparing ? "minmax(0,1.2fr) minmax(0,1fr) minmax(0,1fr)" : "minmax(0,1fr) minmax(0,1.4fr)";
  return (
    <div className={cn("stg:flex stg:flex-col stg:gap-4", className)}>
      {readError !== null && (
        <p role="status" className="stg:m-0 stg:text-xs stg:text-muted-foreground">
          Couldn&rsquo;t read the eval run again just now; these are its last results.
        </p>
      )}
      {why !== "" && <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">{why}</p>}
      {rows.length > 0 ? (
        <div className="stg:overflow-hidden stg:rounded-lg stg:border stg:border-border">
          {comparing && (
            <div
              className="stg:grid stg:gap-x-3 stg:border-b stg:border-border stg:px-4 stg:py-2 stg:text-xs stg:text-muted-foreground"
              style={{ gridTemplateColumns: columns }}
            >
              <span>Case</span>
              <span>With {compared?.pluginSlug ?? "the plugin"}</span>
              <span>Without</span>
            </div>
          )}
          <ul aria-label="Its cases" className={cn(UNSTYLED_LIST, "stg:divide-y stg:divide-border")}>
            {rows.map((row) => (
              <li key={row.key} className="stg:grid stg:items-start stg:gap-x-3 stg:gap-y-1 stg:px-4 stg:py-2.5" style={{ gridTemplateColumns: columns }}>
                <span className="stg:min-w-0 stg:break-words stg:text-sm stg:font-medium">
                  {onNavigateToRun !== undefined && row.tries.length > 0 ? (
                    <button
                      type="button"
                      aria-expanded={opened === row.key}
                      onClick={() => setOpened(opened === row.key ? null : row.key)}
                      className="stg:text-left stg:underline-offset-2 stg:hover:underline stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
                    >
                      {row.title}
                    </button>
                  ) : (
                    row.title
                  )}
                  {row.plugin !== "" && <span className="stg:ml-1.5 stg:text-xs stg:font-normal stg:text-muted-foreground">{row.plugin}</span>}
                </span>
                {row.cells.map((cell, at) => (
                  <Cell key={at} cell={cell} />
                ))}
                {onNavigateToRun !== undefined && opened === row.key && (
                  <ul aria-label={`${row.title}, its tries`} className={cn(UNSTYLED_LIST, "stg:col-span-full stg:flex stg:flex-col stg:gap-1 stg:pt-1")}>
                    {row.tries.map((attempt) => (
                      <li key={attempt.key} className="stg:flex stg:items-start stg:gap-2 stg:text-sm">
                        <span className="stg:min-w-0 stg:flex-1 stg:text-muted-foreground">{attempt.words}</span>
                        <button
                          type="button"
                          aria-label={attempt.open}
                          onClick={() => onNavigateToRun(attempt.runId)}
                          className="stg:shrink-0 stg:underline stg:underline-offset-2 stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
                        >
                          Open
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : startError !== "" ? (
        <p className="stg:m-0 stg:text-sm">It couldn&rsquo;t start: {startError}. Nothing ran and nothing was charged.</p>
      ) : (
        <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">No case has started yet.</p>
      )}
      {cancelError !== null && (
        <p role="alert" className="stg:m-0 stg:text-xs stg:text-destructive">
          {cancelError.message}
        </p>
      )}
      <div className="stg:sticky stg:bottom-0 stg:-mx-6 stg:mt-2 stg:flex stg:items-center stg:gap-2 stg:border-t stg:border-border stg:bg-popover stg:px-6 stg:py-3">
        <Button variant="ghost" size="sm" onClick={onDownload}>
          Download results
        </Button>
        <span className="stg:flex-1" />
        {canCancel && (
          <Button variant="outline" size="sm" disabled={isCancelling} onClick={onCancel}>
            {isCancelling ? "Cancelling\u2026" : "Cancel the run"}
          </Button>
        )}
        {onClose !== undefined && (
          <Button size="sm" onClick={onClose}>
            Close
          </Button>
        )}
      </div>
    </div>
  );
}
