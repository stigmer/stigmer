"use client";

/**
 * One eval run's results: headed by its label (on a plugin, the plugin and
 * when it started; on an agent, the version it ran, named as the Quality
 * tab names it when the host passes `nameVersion`, the plugin it compared,
 * and when it started, in the Quality tab's `YYYY-MM-DD HH:MM UTC`), its
 * totals, then one section per plugin
 * a try loaded, each named by its slug and its version (digest, short),
 * marked when it is the plugin compared, with its cases in the table's
 * two-arm form when the eval run compares a plugin (`WITH`, `W/OUT`, `Δ`,
 * "Passed every try" per target) and its one-arm form when it compares
 * none (the score and "Passed every try"), each try a link to its run
 * where the viewer can open it; a
 * plugin whose cases did not run shows why. On an agent, a section per
 * Eval whose cases ran follows the plugins, named by its slug and version
 * and marked as an Eval, its cases shown the same way.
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
 * All visual properties flow through `--stgm-*` tokens.
 */

import { toResultDocument } from "@stigmer/client";
import {
  EvalRunPartialReason,
  EvalRunPhase,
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
  evalRunLabelOf,
  evalRunSectionsOf,
  formatDelta,
  formatScore,
  formatUsd,
  isAboutAgent,
  isComparing,
  isEvalActive,
  partialLabel,
  phaseLabel,
  shortDigest,
  type EvalRunPluginSection,
} from "./eval-view.js";
import { utcMinuteOf } from "../score/quality-view.js";
import { useCancelEvalRun } from "./useCancelEvalRun.js";
import { useEvalRun } from "./useEvalRun.js";
import { SubHeading } from "../resource-detail/headingLevel.js";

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
      aria-label={`${section.kind === "eval" ? "Eval" : "Plugin"} ${section.slug}`}
      className="stg:flex stg:flex-col stg:gap-2"
    >
      <SubHeading className="stg:flex stg:flex-wrap stg:items-baseline stg:gap-x-2 stg:text-xs">
        <span className="stg:font-medium stg:text-foreground">
          {section.slug}
        </span>
        <span className="stg:font-mono stg:text-muted-foreground">
          {shortDigest(section.digest)}
        </span>
        {section.kind === "eval" && (
          <span className="stg:text-muted-foreground">eval</span>
        )}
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
