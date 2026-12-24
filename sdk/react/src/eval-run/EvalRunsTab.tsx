"use client";

/**
 * The Evals tab of an agent or of a plugin.
 *
 * On an agent it is Quality's Cases and Runs (`QualityRoomsView` with only
 * its evals): the agent's own cases and its plugins' cases with each
 * one's result on the current version, Run evals, and every eval run
 * under the version it ran on. The same component draws them inside the
 * agent's Quality tab, so the two never differ.
 *
 * On a plugin, top to bottom: the suite as install read it (cases, tags,
 * findings, each shown by its message, which already starts with its
 * file's path, and the cases Stigmer does not run yet, the feature
 * named); the Run evals form for editors (`RunEvalsForm`: each case's own
 * model or the models picked, tries per case, the cost limit, tries at
 * once, and whether each case also runs without the plugin); the past
 * eval runs, newest first, each labelled by the plugin and when it
 * started in Quality's `YYYY-MM-DD HH:MM UTC`, listed again while any of
 * them runs (a read again that fails keeps the last list with a small
 * notice; only a first read that fails shows the error alone); the eval
 * run opened ({@link EvalRunResults}); and Compare, which puts two eval
 * runs side by side case by case, names each case's model by the
 * registry's name, reads a case a run lacked as "Not in this run" and one
 * it held but did not run as "Not run", and shows a read that failed
 * rather than loading forever.
 *
 * The form and an eval run's Cancel are gated on `can_edit` on the agent
 * or plugin, failing closed: they show only once the check answers yes,
 * never while it is in flight or after it failed, so a viewer is never
 * offered a control the server would refuse. The organization of the
 * agent or plugin pays for every try.
 *
 * All visual properties flow through `--stgm-*` tokens.
 */

import { useId, useState } from "react";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { EvalRun } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/api_pb";
import { EvalRunPhase } from "@stigmer/apis/ai/stigmer/agentic/evalrun/v1/status_pb";
import type { Plugin } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/api_pb";
import type { PluginEvalSuite } from "@stigmer/apis/ai/stigmer/agentic/plugin/v1/status_pb";
import { cn } from "@stigmer/design-tokens";
import { ErrorMessage } from "../error/ErrorMessage.js";
import { useCheckPermission } from "../grant/useCheckPermission.js";
import { UNSTYLED_LIST } from "../internal/element-resets.js";
import { LoadMoreFooter } from "../internal/LoadMoreFooter.js";
import { Section } from "../resource-detail/Section.js";
import { utcMinuteOf } from "../score/quality-view.js";
import { useVersionName, type VersionNamer } from "../score/useVersionName.js";
import {
  compareEvalRuns,
  compareHeadingsOf,
  compareVersionNoteOf,
  evalRunLabelOf,
  formatDelta,
  formatScore,
  formatUsd,
  isComparing,
  isEvalActive,
  phaseLabel,
  type EvalRunCompareSection,
  type EvalSubjectRef,
} from "./eval-view.js";
import { LABEL_CLASS } from "./EvalFormFields.js";
import { EvalRunResults } from "./EvalRunResults.js";
import { RunEvalsForm } from "./RunEvalsForm.js";
import { QualityRoomsView } from "../agent/AgentQualityTab.js";
import { useEvalRun } from "./useEvalRun.js";
import { useTargetModelName } from "./useTargetModelName.js";
import { useEvalRuns } from "./useEvalRuns.js";
import { Select } from "../internal/form/index.js";
import { SubHeading } from "../resource-detail/headingLevel.js";


/** Props for {@link EvalRunsTab}: an agent's tab, or a plugin's. */
export type EvalRunsTabProps = (
  | {
      /** The agent whose eval runs the tab shows and runs. */
      readonly agent: Agent;
      readonly plugin?: undefined;
    }
  | {
      /** The installed plugin whose eval runs the tab shows and runs. */
      readonly plugin: Plugin;
      readonly agent?: undefined;
    }
) & {
  /**
   * Called with a try's run id when the person opens it; the host owns the
   * route. Tries are listed without links when omitted.
   */
  readonly onNavigateToRun?: (runId: string) => void;
  /**
   * The eval run opened when the tab mounts, as when the Quality tab's
   * version table links one; the newest when omitted. A later value selects
   * that run.
   */
  readonly initialEvalRunId?: string;
  /** Additional CSS class names for the root element. */
  readonly className?: string;
};

/**
 * The Evals tab of an agent or a plugin: what runs, Run evals for editors,
 * past eval runs with their results, and Compare.
 *
 * @example
 * ```tsx
 * import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
 *
 * function AgentEvals({ agent, onOpenRun }: { agent: Agent; onOpenRun: (runId: string) => void }) {
 *   return <EvalRunsTab agent={agent} onNavigateToRun={onOpenRun} />;
 * }
 * ```
 */
export function EvalRunsTab(props: EvalRunsTabProps) {
  if (props.agent !== undefined) return <AgentEvalRooms {...props} agent={props.agent} />;
  return <PluginEvalRuns {...props} plugin={props.plugin} />;
}

/** An agent's Evals: Quality's Cases and Runs, the one component in both places. */
function AgentEvalRooms({
  agent,
  onNavigateToRun,
  initialEvalRunId,
  className,
}: EvalRunsTabProps & { readonly agent: Agent }) {
  const id = agent.metadata?.id ?? "";
  const { allowed } = useCheckPermission(id ? { kind: "agent", id } : null, "can_edit", { fail: "closed" });
  return (
    <QualityRoomsView
      agent={agent}
      editable={allowed === true}
      evalsOnly
      {...(onNavigateToRun !== undefined ? { onNavigateToRun } : {})}
      {...(initialEvalRunId !== undefined ? { initialEvalRunId } : {})}
      {...(className !== undefined ? { className } : {})}
    />
  );
}

/** A plugin's Evals: its suite, Run evals for editors, past eval runs with their results, and Compare. */
function PluginEvalRuns({
  plugin,
  onNavigateToRun,
  initialEvalRunId,
  className,
}: EvalRunsTabProps & { readonly plugin: Plugin }) {
  const meta = plugin.metadata;
  const id = meta?.id ?? "";
  const subject: EvalSubjectRef = { kind: "plugin", id, org: meta?.org ?? "" };
  const slug = meta?.slug || meta?.name || "";
  const suite = plugin.status?.evals;
  const { allowed: canEdit } = useCheckPermission(
    id ? { kind: "plugin", id } : null,
    "can_edit",
    { fail: "closed" },
  );
  const {
    evalRuns,
    isLoading,
    error,
    refetch,
    hasMore,
    loadMore,
    isLoadingMore,
    loadMoreError,
  } = useEvalRuns({ pluginId: id });
  // A plugin's eval runs name no agent version.
  const nameVersion = useVersionName(null, null);
  const [selected, setSelected] = useState<string | null>(
    initialEvalRunId ?? null,
  );
  // A host that names another eval run once the tab is drawn selects it;
  // set during render, as React allows.
  const [linkedEvalRunId, setLinkedEvalRunId] = useState(initialEvalRunId);
  if (initialEvalRunId !== linkedEvalRunId) {
    setLinkedEvalRunId(initialEvalRunId);
    if (initialEvalRunId !== undefined) setSelected(initialEvalRunId);
  }
  const shown = selected ?? evalRuns[0]?.metadata?.id ?? null;
  const canRun = canEdit && id !== "" && suite !== undefined && suite.caseCount > 0;
  const onStarted = (started: EvalRun): void => {
    setSelected(started.metadata?.id ?? null);
    refetch();
  };

  return (
    <div className={cn("stg:flex stg:flex-col stg:gap-6", className)}>
      <SuiteSummary suite={suite} />
      {canRun && (
        <RunEvalsForm
          subject={subject}
          attached={[]}
          ownCaseCount={null}
          onStarted={onStarted}
        />
      )}
      <PastEvalRuns
        evalRuns={evalRuns}
        pluginName={slug}
        selected={shown}
        onSelect={setSelected}
        nameVersion={nameVersion}
        isLoading={isLoading}
        error={error}
        refetch={refetch}
        hasMore={hasMore}
        loadMore={loadMore}
        isLoadingMore={isLoadingMore}
        loadMoreError={loadMoreError}
      />
      {shown !== null && (
        <EvalRunResults
          key={shown}
          evalRunId={shown}
          subjectSlug={slug}
          canEdit={canEdit}
          onNavigateToRun={onNavigateToRun}
          onChanged={refetch}
          nameVersion={nameVersion}
        />
      )}
      {evalRuns.length >= 2 && (
        <CompareEvalRuns evalRuns={evalRuns} pluginName={slug} nameVersion={nameVersion} />
      )}
    </div>
  );
}

/** The past eval runs, newest first, with their load-more footer. */
function PastEvalRuns({
  evalRuns,
  pluginName: slug,
  selected,
  onSelect,
  nameVersion,
  isLoading,
  error,
  refetch,
  hasMore,
  loadMore,
  isLoadingMore,
  loadMoreError,
}: {
  readonly evalRuns: readonly EvalRun[];
  readonly pluginName: string;
  readonly selected: string | null;
  readonly onSelect: (id: string) => void;
  readonly nameVersion: VersionNamer;
  readonly isLoading: boolean;
  readonly error: Error | null;
  readonly refetch: () => void;
  readonly hasMore: boolean;
  readonly loadMore: () => void;
  readonly isLoadingMore: boolean;
  readonly loadMoreError: Error | null;
}) {
  return (
    <Section
      title="Past eval runs"
      count={evalRuns.length}
      countIsLowerBound={hasMore}
      flush
    >
      {isLoading ? (
        <p className="stg:px-3 stg:py-2.5 stg:text-xs stg:text-muted-foreground">
          Loading eval runs…
        </p>
      ) : evalRuns.length > 0 ? (
        <>
          {error !== null && (
            <p className="stg:px-3 stg:pt-2.5 stg:text-xs stg:text-status-degraded">
              Could not refresh the eval runs ({error.message}); this is the
              last list read.
            </p>
          )}
          <EvalRunList
            evalRuns={evalRuns}
            pluginName={slug}
            selected={selected}
            onSelect={onSelect}
            nameVersion={nameVersion}
          />
          <LoadMoreFooter
            className="stg:px-3 stg:pb-2.5"
            hasMore={hasMore}
            loadMore={loadMore}
            isLoadingMore={isLoadingMore}
            loadMoreError={loadMoreError}
          />
        </>
      ) : error !== null ? (
        <div className="stg:p-3">
          <ErrorMessage error={error} title="Couldn't load the evals." retry={refetch} />
        </div>
      ) : (
        <p className="stg:px-3 stg:py-2.5 stg:text-sm stg:text-muted-foreground">
          No eval runs yet.
        </p>
      )}
    </Section>
  );
}

function SuiteSummary({
  suite,
}: {
  readonly suite: PluginEvalSuite | undefined;
}) {
  if (
    suite === undefined ||
    (suite.caseCount === 0 && suite.findings.length === 0)
  ) {
    return (
      <Section title="Test cases">
        <p className="stg:text-sm stg:text-muted-foreground">
          This plugin has no evals/ cases. Add test cases to the plugin&apos;s
          evals/ folder in Claude Code&apos;s plugin-eval format and push it
          again.
        </p>
      </Section>
    );
  }
  const unsupported = suite.cases.filter(
    (evalCase) => evalCase.unsupported !== "",
  );
  return (
    <Section title="Test cases" count={suite.caseCount}>
      <div className="stg:flex stg:flex-col stg:gap-2 stg:text-sm">
        <p className="stg:text-muted-foreground">
          {suite.caseCount} {suite.caseCount === 1 ? "case" : "cases"} in{" "}
          <span className="stg:font-mono stg:text-xs">{suite.dir}/</span>
          {suite.caseTags.length > 0 && (
            <> · tags: {suite.caseTags.join(", ")}</>
          )}
        </p>
        {unsupported.length > 0 && (
          <ul
            className={cn(UNSTYLED_LIST, "stg:flex stg:flex-col stg:gap-0.5")}
            aria-label="Cases not run yet"
          >
            {unsupported.map((evalCase) => (
              <li
                key={evalCase.path}
                className="stg:text-xs stg:text-muted-foreground"
              >
                <span className="stg:font-medium stg:text-foreground">
                  {evalCase.caseName}
                </span>
                : not run yet: {evalCase.unsupported}
              </li>
            ))}
          </ul>
        )}
        {suite.findings.length > 0 && (
          <ul
            className={cn(UNSTYLED_LIST, "stg:flex stg:flex-col stg:gap-0.5")}
            aria-label="Problems reading the cases"
          >
            {suite.findings.map((finding, index) => (
              <li
                key={`${finding.path}:${index}`}
                className="stg:text-xs stg:text-status-degraded"
              >
                {finding.message}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}

function EvalRunList({
  evalRuns,
  pluginName,
  selected,
  onSelect,
  nameVersion,
}: {
  readonly evalRuns: readonly EvalRun[];
  readonly pluginName: string;
  readonly selected: string | null;
  readonly onSelect: (id: string) => void;
  readonly nameVersion: VersionNamer;
}) {
  return (
    <ul
      className={cn(
        UNSTYLED_LIST,
        "stg:flex stg:flex-col stg:divide-y stg:divide-border",
      )}
      aria-label="Past eval runs"
    >
      {evalRuns.map((evalRun) => {
        const id = evalRun.metadata?.id ?? "";
        return (
          <li key={id}>
            <button
              type="button"
              aria-current={id === selected ? "true" : undefined}
              onClick={() => onSelect(id)}
              className={cn(
                "stg:flex stg:w-full stg:flex-wrap stg:items-center stg:gap-x-3 stg:gap-y-0.5 stg:px-3 stg:py-2 stg:text-left stg:text-xs stg:transition-colors",
                "stg:hover:bg-accent-hover stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-inset stg:focus-visible:ring-ring",
                id === selected
                  ? "stg:text-foreground stg:font-medium"
                  : "stg:text-muted-foreground",
              )}
            >
              {evalRunSummary(evalRun, pluginName, nameVersion)}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * One line for an eval run: its label, where it is, its score, what
 * passed, the difference when it compares, the cost; before any case has
 * finished, that no case has, never "0/0 passed".
 */
function evalRunSummary(evalRun: EvalRun, pluginName: string, nameVersion: VersionNamer): string {
  const status = evalRun.status;
  const aggregates = status?.aggregates;
  const finished = (aggregates?.casesTotal ?? 0) > 0;
  const parts = [
    evalRunLabelOf(evalRun, pluginName, utcMinuteOf, nameVersion),
    phaseLabel(status?.phase ?? EvalRunPhase.unspecified),
    ...(finished
      ? [
          `score ${formatScore(aggregates?.overallScore)}`,
          `${aggregates?.casesPassed ?? 0}/${aggregates?.casesTotal ?? 0} passed`,
          isComparing(evalRun) ? `Δ ${formatDelta(aggregates?.meanDelta)}` : "",
        ]
      : [isEvalActive(evalRun) ? "no case finished yet" : "no case finished"]),
    formatUsd(status?.costUsd ?? 0),
  ];
  return parts.filter((part) => part !== "").join(" · ");
}

function CompareEvalRuns({
  evalRuns,
  pluginName,
  nameVersion,
}: {
  readonly evalRuns: readonly EvalRun[];
  readonly pluginName: string;
  readonly nameVersion: VersionNamer;
}) {
  const baseId = useId();
  const [beforeId, setBeforeId] = useState(evalRuns[1]?.metadata?.id ?? "");
  const [afterId, setAfterId] = useState(evalRuns[0]?.metadata?.id ?? "");
  const before = useEvalRun(beforeId);
  const after = useEvalRun(afterId);
  const failed = [
    { label: "Before", read: before },
    { label: "After", read: after },
  ].filter(({ read }) => read.evalRun === null && read.error !== null);
  const sections =
    before.evalRun !== null && after.evalRun !== null && beforeId !== afterId
      ? compareEvalRuns(before.evalRun, after.evalRun)
      : null;
  const withDelta =
    (before.evalRun !== null && isComparing(before.evalRun)) ||
    (after.evalRun !== null && isComparing(after.evalRun));
  const headings = compareHeadingsOf(before.evalRun, after.evalRun, nameVersion, utcMinuteOf);

  const picker = (
    id: string,
    label: string,
    value: string,
    onChange: (next: string) => void,
  ) => (
    <div className="stg:flex stg:flex-col stg:gap-1">
      <label htmlFor={id} className={LABEL_CLASS}>
        {label}
      </label>
      <Select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {evalRuns.map((evalRun) => (
          <option key={evalRun.metadata?.id} value={evalRun.metadata?.id ?? ""}>
            {evalRunSummary(evalRun, pluginName, nameVersion)}
          </option>
        ))}
      </Select>
    </div>
  );

  return (
    <Section title="Compare">
      <div className="stg:flex stg:flex-col stg:gap-3">
        <div className="stg:grid stg:grid-cols-1 stg:gap-3 stg:sm:grid-cols-2">
          {picker(`${baseId}-before`, "Before", beforeId, setBeforeId)}
          {picker(`${baseId}-after`, "After", afterId, setAfterId)}
        </div>
        {beforeId === afterId ? (
          <p className="stg:text-xs stg:text-muted-foreground">
            Pick two different eval runs.
          </p>
        ) : failed.length > 0 ? (
          <div className="stg:flex stg:flex-col stg:gap-2">
            {failed.map(({ label, read }) => (
              <ErrorMessage
                key={label}
                error={read.error}
                title={`Couldn't load the ${label} eval run.`}
                retry={read.refetch}
              />
            ))}
          </div>
        ) : sections === null ? (
          <p className="stg:text-xs stg:text-muted-foreground">
            Loading the comparison…
          </p>
        ) : sections.length === 0 ? (
          <p className="stg:text-xs stg:text-muted-foreground">
            Neither eval run ran a plugin&apos;s or this agent&apos;s cases.
          </p>
        ) : (
          sections.map((section) => (
            <CompareSectionView
              key={`${section.kind}:${section.slug}`}
              section={section}
              beforeHeading={headings.before}
              afterHeading={headings.after}
              versionNote={compareVersionNoteOf(section)}
              withDelta={withDelta}
            />
          ))
        )}
      </div>
    </Section>
  );
}

function CompareSectionView({
  section,
  beforeHeading,
  afterHeading,
  versionNote,
  withDelta,
}: {
  readonly section: EvalRunCompareSection;
  readonly beforeHeading: string;
  readonly afterHeading: string;
  /** How its version moved between the runs, in words; empty when it did not (`compareVersionNoteOf`). */
  readonly versionNote: string;
  /** Show each side's difference: either eval run compares a plugin. */
  readonly withDelta: boolean;
}) {
  const modelNameOf = useTargetModelName([...new Set(section.rows.map((row) => row.target))]);
  return (
    <section
      aria-label={section.kind === "eval" ? `Compare ${section.slug.toLowerCase()}` : `Compare plugin ${section.slug}`}
      data-digest-changed={section.digestChanged ? "true" : undefined}
      className="stg:flex stg:flex-col stg:gap-1.5"
    >
      <SubHeading className="stg:flex stg:flex-wrap stg:items-baseline stg:gap-x-2 stg:text-xs">
        <span className="stg:font-medium stg:text-foreground">
          {section.slug}
        </span>
        {versionNote !== "" && (
          <span className="stg:font-normal stg:text-foreground">{versionNote}</span>
        )}
      </SubHeading>
      {[
        { label: "Before", reason: section.beforeNotRun },
        { label: "After", reason: section.afterNotRun },
      ]
        .filter(({ reason }) => reason !== "")
        .map(({ label, reason }) => (
          <p key={label} className="stg:text-xs stg:text-muted-foreground">
            Not run in {label}: {reason}
          </p>
        ))}
      {section.rows.length > 0 && (
        <div className="stg:overflow-x-auto">
          <table className="stg:w-full stg:text-xs">
            <thead>
              <tr className="stg:border-b stg:border-border stg:text-left stg:text-muted-foreground">
                <th scope="col" className={CELL_CLASS}>
                  Case
                </th>
                <th scope="col" className={CELL_CLASS}>
                  Model
                </th>
                <th scope="col" className={CELL_CLASS}>
                  {beforeHeading}
                </th>
                <th scope="col" className={CELL_CLASS}>
                  {afterHeading}
                </th>
                {withDelta && (
                  <>
                    <th scope="col" className={CELL_CLASS}>
                      Δ before
                    </th>
                    <th scope="col" className={CELL_CLASS}>
                      Δ after
                    </th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {section.rows.map((row) => (
                <tr
                  key={`${row.name}:${row.target}`}
                  data-changed={row.changed ? "true" : undefined}
                  className={cn(
                    "stg:border-b stg:border-border stg:last:border-b-0",
                    row.changed
                      ? "stg:bg-muted stg:font-medium stg:text-foreground"
                      : "stg:text-muted-foreground",
                  )}
                >
                  <th
                    scope="row"
                    className={cn(CELL_CLASS, "stg:text-left stg:font-medium")}
                  >
                    {row.name}
                    {row.changed && (
                      <span className="stg:ml-1 stg:text-status-degraded">changed</span>
                    )}
                  </th>
                  <td className={CELL_CLASS}>{modelNameOf(row.target)}</td>
                  <td className={CELL_CLASS}>
                    {row.before === null
                      ? missingWords(row.beforeHeld)
                      : formatScore(row.before.score)}
                  </td>
                  <td className={CELL_CLASS}>
                    {row.after === null ? missingWords(row.afterHeld) : formatScore(row.after.score)}
                  </td>
                  {withDelta && (
                    <>
                      <td className={CELL_CLASS}>
                        {row.before === null ? "—" : formatDelta(row.before.delta)}
                      </td>
                      <td className={CELL_CLASS}>
                        {row.after === null ? "—" : formatDelta(row.after.delta)}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const CELL_CLASS = "stg:px-2 stg:py-1.5";

/**
 * A compared case with no score on one side, in that side's column: "Not
 * run" when the run held it but did not run it (not selected, or never
 * reached), "Not in this run" when the run did not hold it at all.
 */
function missingWords(held: boolean): string {
  return held ? "Not run" : "Not in this run";
}
