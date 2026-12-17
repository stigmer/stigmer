"use client";

/**
 * The Evals tab of an agent or of a plugin: test cases run on the agent,
 * or a plugin's own cases run on the built-in assistant, with and without
 * a plugin, and what came of each eval run.
 *
 * Top to bottom. On a plugin: the suite as install read it (cases, tags,
 * findings, each shown by its message, which already starts with its
 * file's path, and the cases Stigmer does not run yet, the feature named).
 * On an agent: what an eval run on the agent is, and that a plugin's cases
 * were written for the plugin, so a case can fail because the agent was
 * told to do something else and the case filters leave such a case out;
 * that cases also live in Evals, folders of cases pushed with
 * `stigmer push eval`. An agent with nothing to run yet (no plugin
 * attached, and no Eval in its organization the caller may view) shows
 * one block instead, in one text size: what an eval is for, and the ways
 * to a first one, the console's own first (an answer's Make a test case),
 * then a plugin that carries cases (a link to where the agent's plugins
 * are listed, when the host gives one), then an `evals/` folder pushed
 * with `stigmer push eval` for people who keep tests in git; no form and
 * no empty list of past eval runs under it.
 * Then the Run evals form, once there is something to run, for editors
 * only:
 * each case's own model (on an agent, the agent as it runs) or the models
 * picked, tries per case, the cost limit, tries at once, and the
 * comparison: on a plugin, whether each case also runs without it; on an
 * agent, a plugin to compare (attached or not, among the organization's
 * plugins), whether each case also runs without it, whose cases run (the
 * compared plugin's when one is picked, else every attached one's, and any
 * of the organization's Evals the caller may view, picked beside them), the
 * case filters and the tools every try may use beyond its case's own,
 * since a try gets only those. A setting the server would refuse is named
 * under the form as it is typed; that no plugin or Eval is picked is said
 * only once Run evals is pressed with none, never at rest. Then the past eval runs, newest first, each
 * labelled by the plugin, or by the agent version (named as the agent's
 * Quality tab names it, `useVersionName`: its tag, else "applied" and its
 * day) and the plugin it compared, and when it started in the Quality
 * tab's `YYYY-MM-DD HH:MM UTC`, listed again while any of them runs (a
 * read again that fails keeps the last list with a small notice; only a
 * first read that fails shows the error alone); the eval run opened
 * ({@link EvalRunResults}); and Compare, which puts two eval runs side by
 * side plugin by plugin, then Eval by Eval, and case by case, how a new
 * version is judged against the last, its columns named by version, or by
 * when each run started when both ran one version (by run id when both
 * started in one second); says in words that a source's version differs
 * between them ("After ran another version of the eval"), never as a hash;
 * names each case's model by the registry's name, with its harness when
 * the targets span harnesses; reads a case a run lacked as "Not in this
 * run" and one it held but did not run as "Not run"; and
 * shows a read that failed rather than loading forever.
 *
 * On an agent with eval runs to show, the order turns over, because a
 * builder who comes from an answer's Run it now comes for the result: the
 * eval run opened (the newest unless one was picked) first, then the past
 * eval runs and Compare, then Run evals, folded with what an eval run is
 * inside it for an editor (Show opens it), or what an eval run is alone
 * for a viewer. Picking a past eval run or starting one brings its results
 * into view. An agent with nothing run yet keeps the order above, and its
 * first-test block (stigmer/stigmer#3722) is unchanged.
 *
 * The form and an eval run's Cancel are gated on `can_edit` on the agent
 * or plugin, failing closed: they show only once the check answers yes,
 * never while it is in flight or after it failed, so a viewer is never
 * offered a control the server would refuse. The organization of the
 * agent or plugin pays for every try.
 *
 * All visual properties flow through `--stgm-*` tokens.
 */

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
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
import { SCROLL_REGION_FOCUS, scrollRegion } from "../internal/scroll-region.js";
import { usePluginList } from "../plugin/usePluginList.js";
import { Section } from "../resource-detail/Section.js";
import { Switch } from "../switch/Switch.js";
import { useEvals } from "./useEvals.js";
import { prefersReducedMotion } from "../internal/motion-preference.js";
import { utcMinuteOf } from "../score/quality-view.js";
import { useVersionName, type VersionNamer } from "../score/useVersionName.js";
import { Button } from "../button/Button.js";
import {
  DEFAULT_EVAL_FORM,
  MAX_EVAL_CONCURRENCY,
  MAX_EVAL_COST_USD,
  MAX_EVAL_RUNS,
  evalFormForAgent,
  compareEvalRuns,
  compareHeadingsOf,
  compareVersionNoteOf,
  evalFormProblem,
  PICK_A_CASE_SOURCE,
  evalRunInputOf,
  evalRunLabelOf,
  formatDelta,
  formatScore,
  formatUsd,
  isComparing,
  isEvalActive,
  parseAllowTools,
  parseCaseTags,
  phaseLabel,
  type EvalFormSettings,
  type EvalRunCompareSection,
  type EvalSubjectRef,
} from "./eval-view.js";
import {
  EvalModelsField,
  HINT_CLASS,
  LABEL_CLASS,
  NumberField,
} from "./EvalFormFields.js";
import { EvalRunResults } from "./EvalRunResults.js";
import { useEvalRun } from "./useEvalRun.js";
import { useTargetModelName } from "./useTargetModelName.js";
import { useEvalRuns } from "./useEvalRuns.js";
import { useStartEvalRun } from "./useStartEvalRun.js";
import { Checkbox, FIELD_LABEL_CLASSES, FieldError, Select, TextArea, TextInput } from "../internal/form/index.js";
import { SubHeading } from "../resource-detail/headingLevel.js";

/** The most of the organization's plugins the compare picker lists. */
const COMPARE_PICKER_PAGE = 100;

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
   * On an agent with nothing to run yet: opens where its plugins are
   * listed, offered as a link beside "From a plugin that carries tests".
   * `AgentDetailView` opens its Overview tab at the Plugins section, for a
   * viewer who may edit the agent.
   */
  readonly onOpenPlugins?: () => void;
  /**
   * On an agent with nothing to run yet: opens the agent's conversations,
   * where an answer's Make a test case starts a first case, offered as a
   * link beside "From a conversation that went wrong". The step reads
   * without a link when omitted.
   */
  readonly onOpenConversations?: () => void;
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
  const { onNavigateToRun, onOpenPlugins, onOpenConversations, initialEvalRunId, className } = props;
  const meta = props.agent !== undefined ? props.agent.metadata : props.plugin.metadata;
  const kind = props.agent !== undefined ? "agent" : "plugin";
  const id = meta?.id ?? "";
  const subject: EvalSubjectRef = { kind, id, org: meta?.org ?? "" };
  const slug = meta?.slug || meta?.name || "";
  // A plugin deleted since it was attached comes back with no slug, and no
  // eval run can select it.
  const attached =
    props.agent === undefined
      ? []
      : (props.agent.spec?.plugins ?? [])
          .map((ref) => ref.slug)
          .filter((each) => each !== "");
  const suite = props.plugin?.status?.evals;
  // On an agent: the organization's Evals the caller may view, each a
  // source of cases beside the plugins.
  const {
    evals: orgEvals,
    isLoading: evalsLoading,
    error: evalsError,
  } = useEvals(kind === "agent" ? subject.org : "");
  const evalSlugs = orgEvals
    .map((each) => each.metadata?.slug ?? "")
    .filter((each) => each !== "");
  const { allowed: canEdit } = useCheckPermission(
    id ? { kind, id } : null,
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
  } = useEvalRuns(kind === "agent" ? { agentId: id } : { pluginId: id });
  const nameVersion = useVersionName(
    kind === "agent" ? (meta?.org ?? null) : null,
    kind === "agent" ? (meta?.slug ?? null) : null,
  );
  const [selected, setSelected] = useState<string | null>(
    initialEvalRunId ?? null,
  );
  // A host that names another eval run once the tab is drawn (a link from
  // a conversation's test) selects it; set during render, as React allows.
  const [linkedEvalRunId, setLinkedEvalRunId] = useState(initialEvalRunId);
  if (initialEvalRunId !== linkedEvalRunId) {
    setLinkedEvalRunId(initialEvalRunId);
    if (initialEvalRunId !== undefined) setSelected(initialEvalRunId);
  }
  const shown = selected ?? evalRuns[0]?.metadata?.id ?? null;
  const resultsRef = useRef<HTMLDivElement>(null);
  // A run picked or started asks for its results to be brought into view
  // once they are drawn on top (the effect below); jsdom has no scrolling,
  // hence the optional call.
  const wantsResultsInView = useRef(false);
  // An editor of an agent with nothing to run may still try a plugin's cases
  // on it without attaching the plugin: the form opens on asking.
  const [comparing, setComparing] = useState(false);
  // An agent has something to run once it attaches a plugin or its
  // organization holds an Eval the caller may view. Until the Evals are
  // read, and when they could not be, the tab keeps its usual layout.
  const nothingToRun =
    kind === "agent" &&
    attached.length === 0 &&
    evalSlugs.length === 0 &&
    !evalsLoading &&
    evalsError === null;
  const canRun =
    canEdit &&
    id !== "" &&
    (kind === "agent"
      ? attached.length > 0 || evalSlugs.length > 0 || comparing
      : suite !== undefined && suite.caseCount > 0);
  const showPast = !(nothingToRun && !isLoading && error === null && evalRuns.length === 0);
  // An agent with eval runs to show opens on the result (the module header).
  const runsFirst = kind === "agent" && !nothingToRun && evalRuns.length > 0;
  // Until the first reads answer, an agent's tab cannot know its order, so
  // it draws neither and never turns over in front of the person.
  const settling =
    kind === "agent" && evalRuns.length === 0 && error === null && (isLoading || evalsLoading);
  const onStarted = (started: EvalRun): void => {
    wantsResultsInView.current = true;
    setSelected(started.metadata?.id ?? null);
    refetch();
  };
  const onSelect = (evalRunId: string): void => {
    wantsResultsInView.current = true;
    setSelected(evalRunId);
  };
  // Brought into view only where the results sit on top: an editor's first
  // run turns the tab over and is scrolled to once it has; the plugin tab
  // and an agent with nothing to run keep their order and scroll nothing.
  useEffect(() => {
    if (!wantsResultsInView.current || !runsFirst || shown === null) return;
    wantsResultsInView.current = false;
    resultsRef.current?.scrollIntoView?.({
      block: "start",
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }, [runsFirst, shown]);

  if (settling) {
    return (
      <div className={cn("stg:flex stg:flex-col stg:gap-6", className)}>
        <p className="stg:text-xs stg:text-muted-foreground">Loading eval runs…</p>
      </div>
    );
  }

  // One list of keyed parts, ordered for the layout: when an editor's first
  // run turns the tab over, the form is the same element moved, so it keeps
  // what was typed and stays open.
  const results =
    shown !== null ? (
      <div key="results" ref={resultsRef}>
        <EvalRunResults
          key={shown}
          evalRunId={shown}
          subjectSlug={slug}
          canEdit={canEdit}
          onNavigateToRun={onNavigateToRun}
          onChanged={refetch}
          nameVersion={nameVersion}
        />
      </div>
    ) : null;
  const pastSection = showPast ? (
    <PastEvalRuns
      key="past"
      evalRuns={evalRuns}
      pluginName={slug}
      selected={shown}
      onSelect={onSelect}
      nameVersion={nameVersion}
      isLoading={isLoading}
      error={error}
      refetch={refetch}
      hasMore={hasMore}
      loadMore={loadMore}
      isLoadingMore={isLoadingMore}
      loadMoreError={loadMoreError}
    />
  ) : null;
  const compare =
    evalRuns.length >= 2 ? (
      <CompareEvalRuns key="compare" evalRuns={evalRuns} pluginName={slug} nameVersion={nameVersion} />
    ) : null;
  // What the tab is about: the plugin's suite, the ways to a first test, or
  // what an eval run is (inside the folded form for an editor once runs
  // show, so not here then).
  const about =
    kind === "plugin" ? (
      <SuiteSummary key="about" suite={suite} />
    ) : nothingToRun ? (
      <FirstEval
        key="about"
        agentSlug={slug}
        onOpenPlugins={onOpenPlugins}
        onOpenConversations={onOpenConversations}
        onCompare={
          canEdit && id !== "" && !comparing
            ? () => setComparing(true)
            : undefined
        }
      />
    ) : runsFirst && canRun ? null : (
      <AboutEvalRunsOnAgent key="about" />
    );
  const form = canRun ? (
    <RunEvalsForm
      key="form"
      subject={subject}
      attached={attached}
      evalSlugs={evalSlugs}
      onStarted={onStarted}
      foldable={runsFirst}
      intro={runsFirst ? <AboutEvalRunsText /> : undefined}
    />
  ) : null;
  const parts = runsFirst
    ? [results, pastSection, compare, about, form]
    : [about, form, pastSection, results, compare];

  return (
    <div className={cn("stg:flex stg:flex-col stg:gap-6", className)}>
      {parts}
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

function AboutEvalRunsOnAgent() {
  return (
    <Section title="About eval runs">
      <AboutEvalRunsText />
    </Section>
  );
}

/** What an eval run on an agent is, and where its cases come from. */
function AboutEvalRunsText() {
  return (
    <div className="stg:flex stg:flex-col stg:gap-2 stg:text-xs stg:text-muted-foreground">
      <p>
        An eval run runs test cases on the agent itself: its instructions,
        its tools and all its plugins, each plugin&apos;s cases at the
        version the agent attaches. Compare a plugin to run each case with
        and without it, and see whether the agent does better with it.
        Every eval run is stamped with the agent version it ran, so two
        versions compare side by side.
      </p>
      <p>
        Cases live in plugins, or in Evals: an evals/ folder of cases
        pushed to the organization with stigmer push eval, picked below
        to run on the agent.
      </p>
      <p>
        A plugin&apos;s cases were written for the plugin, not for this
        agent, so a case can fail because the agent was told to do
        something else. The case filters leave such a case out.
      </p>
    </div>
  );
}

/** Where the docs say how to write a test case. */
const WRITE_CASES_DOCS_URL = "https://stigmer.ai/docs/guides/evals/test-with-evals";

const INLINE_LINK =
  "stg:text-foreground stg:underline stg:underline-offset-2 stg:hover:text-foreground stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring stg:rounded-sm";

/**
 * An agent's Evals tab with nothing to run yet: what an eval is for, and
 * the three ways to a first one, in one text size.
 */
function FirstEval({
  agentSlug,
  onOpenPlugins,
  onOpenConversations,
  onCompare,
}: {
  readonly agentSlug: string;
  readonly onOpenPlugins?: () => void;
  readonly onOpenConversations?: () => void;
  /** Opens the form to try a plugin's cases without attaching it; editors only. */
  readonly onCompare?: () => void;
}) {
  const evalSlug = `${agentSlug.slice(0, 57)}-evals`;
  return (
    <Section title={`No tests for ${agentSlug} yet`}>
      <div className="stg:flex stg:flex-col stg:gap-4 stg:text-sm">
        <p className="stg:text-muted-foreground">
          An eval is a set of test cases: a request, what a good answer
          does, and how to grade it. Run it before you change the
          agent&apos;s instructions or skills, and again after, to see the
          change is not worse.
        </p>
        <ol className={cn(UNSTYLED_LIST, "stg:flex stg:flex-col stg:gap-3")}>
          <FirstEvalStep number={1} title="From a conversation that went wrong">
            <p>
              Give the answer a thumbs down, press Make a test case, and say
              what a good answer does. It joins this agent&apos;s eval, and
              you can run it from there.
            </p>
            {onOpenConversations !== undefined && (
              <button type="button" onClick={onOpenConversations} className={cn(INLINE_LINK, "stg:self-start")}>
                Open the agent&apos;s conversations
              </button>
            )}
          </FirstEvalStep>
          <FirstEvalStep number={2} title="From a plugin that carries tests">
            <p>
              A plugin with an evals/ folder brings its cases. Attach one to
              the agent and its cases show here.
            </p>
            {onOpenPlugins !== undefined && (
              <button type="button" onClick={onOpenPlugins} className={cn(INLINE_LINK, "stg:self-start")}>
                The agent&apos;s plugins
              </button>
            )}
            {onCompare !== undefined && (
              <button type="button" onClick={onCompare} className={cn(INLINE_LINK, "stg:self-start")}>
                Try a plugin&apos;s cases without attaching it
              </button>
            )}
          </FirstEvalStep>
          <FirstEvalStep number={3} title="From tests you keep in git">
            <p>
              Push an evals/ folder in Claude Code&apos;s plugin-eval format:
            </p>
            <code
              {...scrollRegion("Eval push command")}
              className={cn(
                "stg:max-w-full stg:self-start stg:overflow-x-auto stg:rounded-md stg:bg-muted stg:px-2 stg:py-1 stg:font-mono stg:text-foreground",
                SCROLL_REGION_FOCUS,
              )}
            >
              stigmer push eval evals --name <span className="stg:whitespace-nowrap">{evalSlug}</span>
            </code>
            <a
              href={WRITE_CASES_DOCS_URL}
              target="_blank"
              rel="noreferrer"
              className={cn(INLINE_LINK, "stg:self-start")}
            >
              How to write test cases
            </a>
          </FirstEvalStep>
        </ol>
      </div>
    </Section>
  );
}

function FirstEvalStep({
  number,
  title,
  children,
}: {
  readonly number: number;
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <li className="stg:flex stg:gap-3">
      <span
        aria-hidden
        className="stg:flex stg:size-6 stg:shrink-0 stg:items-center stg:justify-center stg:rounded-full stg:border stg:border-border stg:text-xs stg:text-muted-foreground"
      >
        {number}
      </span>
      <div className="stg:flex stg:min-w-0 stg:flex-col stg:gap-1 stg:text-muted-foreground">
        <span className="stg:font-medium stg:text-foreground">{title}</span>
        {children}
      </div>
    </li>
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

function RunEvalsForm({
  subject,
  attached,
  evalSlugs,
  onStarted,
  foldable = false,
  intro,
}: {
  readonly subject: EvalSubjectRef;
  /** On an agent, the slugs of the plugins it attaches. */
  readonly attached: readonly string[];
  /** On an agent, the slugs of the organization's Evals the caller may view. */
  readonly evalSlugs: readonly string[];
  readonly onStarted: (started: EvalRun) => void;
  /**
   * Folds under its heading, Show and Hide toggling it; the form keeps what
   * was typed while folded. It starts folded when it mounts foldable; a form
   * already open when it becomes foldable (an editor's first run turning the
   * tab over) stays open.
   */
  readonly foldable?: boolean;
  /** Shown first inside the form, as what an eval run is when it is folded in with it. */
  readonly intro?: ReactNode;
}) {
  const baseId = useId();
  const [open, setOpen] = useState(!foldable);
  const onAgent = subject.kind === "agent";
  const { start, isStarting, error } = useStartEvalRun();
  const { plugins: orgPlugins } = usePluginList(onAgent ? subject.org : null, {
    pageSize: COMPARE_PICKER_PAGE,
  });
  const [settings, setSettings] = useState<EvalFormSettings>(() =>
    onAgent ? evalFormForAgent(attached) : DEFAULT_EVAL_FORM,
  );
  const [costText, setCostText] = useState(String(settings.maxCostUsd));
  // Empty is each case's own runs, sent as 0.
  const [runsText, setRunsText] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [toolsText, setToolsText] = useState("");
  const comparedSlug =
    orgPlugins.find((plugin) => plugin.id === settings.comparedPluginId)
      ?.slug ?? "";
  const defaultCaseSources =
    comparedSlug === "" ? attached : [comparedSlug];
  const sourceChoices = [
    ...attached,
    ...(comparedSlug === "" || attached.includes(comparedSlug)
      ? []
      : [comparedSlug]),
  ];
  const draft: EvalFormSettings = {
    ...settings,
    runs: runsText.trim() === "" ? 0 : Number(runsText),
    maxCostUsd: Number(costText),
    caseTags: parseCaseTags(tagsText),
    allowTools: parseAllowTools(toolsText),
  };
  const problem = evalFormProblem(draft, subject.kind);
  // Nothing picked is the form's starting point when the agent attaches no
  // plugin: said once Run evals is pressed, never at rest.
  const [askedToRun, setAskedToRun] = useState(false);
  const shownProblem =
    problem === PICK_A_CASE_SOURCE && !askedToRun ? null : problem;

  const pickCompared = (pluginId: string): void => {
    const slug = orgPlugins.find((plugin) => plugin.id === pluginId)?.slug ?? "";
    setSettings({
      ...settings,
      comparedPluginId: pluginId,
      caseSources: slug === "" ? attached : [slug],
    });
  };

  const toggleSource = (slug: string, on: boolean): void => {
    setSettings({
      ...settings,
      caseSources: on
        ? sourceChoices.filter(
            (each) => each === slug || settings.caseSources.includes(each),
          )
        : settings.caseSources.filter((each) => each !== slug),
    });
  };

  const toggleEval = (slug: string, on: boolean): void => {
    setSettings({
      ...settings,
      evalSources: on
        ? evalSlugs.filter(
            (each) => each === slug || settings.evalSources.includes(each),
          )
        : settings.evalSources.filter((each) => each !== slug),
    });
  };

  const onRun = async (): Promise<void> => {
    setAskedToRun(true);
    if (problem !== null) return;
    try {
      onStarted(await start(evalRunInputOf(subject, draft, defaultCaseSources)));
    } catch {
      // The hook keeps the error; the form shows it below.
    }
  };

  const compareSwitch = (label: string) => (
    <div className="stg:flex stg:items-center stg:gap-2">
      <Switch
        id={`${baseId}-compare`}
        checked={settings.compare}
        onCheckedChange={(compare) => setSettings({ ...settings, compare })}
        disabled={isStarting}
      />
      <label
        htmlFor={`${baseId}-compare`}
        className={FIELD_LABEL_CLASSES}
      >
        {label}
      </label>
    </div>
  );

  return (
    <Section
      title="Run evals"
      headerActions={
        foldable ? (
          <Button
            variant="ghost"
            size="xs"
            aria-expanded={open}
            aria-controls={`${baseId}-body`}
            aria-label={open ? "Hide Run evals" : "Show Run evals"}
            onClick={() => setOpen(!open)}
          >
            {open ? "Hide" : "Show"}
          </Button>
        ) : undefined
      }
    >
      {!open && (
        <p className="stg:text-xs stg:text-muted-foreground">
          Run the test cases again on the agent as it is now, or compare it
          with a plugin.
        </p>
      )}
      <div
        id={`${baseId}-body`}
        hidden={!open}
        className={cn(open ? "stg:flex" : "stg:hidden", "stg:flex-col stg:gap-4")}
      >
        {intro}
        <p className="stg:text-xs stg:text-muted-foreground">
          {onAgent
            ? "Every case runs on the agent as it runs, or on each model you pick, on the agent's current version."
            : "Every case runs on its own model, or on each model you pick, with the plugin and without it."}{" "}
          Every try is a real conversation, charged to this organization; the
          cost limit stops new tries once it is reached.
        </p>
        <EvalModelsField
          id={`${baseId}-models`}
          switchLabel={
            onAgent
              ? "Run the agent as it runs, on its own harness and model"
              : "Use each case's own model"
          }
          settings={settings}
          disabled={isStarting}
          onChange={setSettings}
        />
        {onAgent && (
          <div className="stg:flex stg:flex-col stg:gap-1">
            <label htmlFor={`${baseId}-compared`} className={LABEL_CLASS}>
              Compare with a plugin
            </label>
            <Select
              id={`${baseId}-compared`}
              value={settings.comparedPluginId}
              disabled={isStarting}
              onChange={(event) => pickCompared(event.target.value)}
            >
              <option value="">No comparison</option>
              {orgPlugins.map((plugin) => (
                <option key={plugin.id} value={plugin.id}>
                  {plugin.slug || plugin.name}
                  {attached.includes(plugin.slug) ? " (attached)" : ""}
                </option>
              ))}
            </Select>
            <p className={HINT_CLASS}>
              Each case runs on the agent with this plugin and without it,
              whether the agent attaches it or not, so you see the difference
              it makes.
            </p>
          </div>
        )}
        {onAgent && settings.comparedPluginId !== "" &&
          compareSwitch("Also run each case without the plugin")}
        {onAgent && (
          <fieldset className="stg:m-0 stg:flex stg:min-w-0 stg:flex-col stg:gap-1 stg:border-0 stg:p-0">
            <legend className={LABEL_CLASS}>Whose cases run</legend>
            {sourceChoices.length === 0 && evalSlugs.length === 0 ? (
              <p className={HINT_CLASS}>
                Attach a plugin, compare one, or push an Eval, to run its
                cases.
              </p>
            ) : (
              <div className="stg:flex stg:flex-wrap stg:gap-x-4 stg:gap-y-1">
                {sourceChoices.map((slug) => (
                  <label
                    key={`plugin:${slug}`}
                    className="stg:inline-flex stg:cursor-pointer stg:items-center stg:gap-2 stg:text-xs stg:text-foreground"
                  >
                    <Checkbox
                      checked={settings.caseSources.includes(slug)}
                      disabled={isStarting}
                      onChange={(event) =>
                        toggleSource(slug, event.target.checked)
                      }
                    />
                    {slug}
                  </label>
                ))}
                {evalSlugs.map((slug) => (
                  <label
                    key={`eval:${slug}`}
                    className="stg:inline-flex stg:cursor-pointer stg:items-center stg:gap-2 stg:text-xs stg:text-foreground"
                  >
                    <Checkbox
                      aria-label={`Eval ${slug}`}
                      checked={settings.evalSources.includes(slug)}
                      disabled={isStarting}
                      onChange={(event) =>
                        toggleEval(slug, event.target.checked)
                      }
                    />
                    {slug}
                    <span className="stg:text-muted-foreground">(eval)</span>
                  </label>
                ))}
              </div>
            )}
            <p className={HINT_CLASS}>
              The compared plugin&apos;s cases when you compare one, else
              every plugin the agent attaches, unless you clear some; an
              Eval&apos;s cases run at its current version once you pick it.
            </p>
          </fieldset>
        )}
        {onAgent && (
          <div className="stg:grid stg:grid-cols-1 stg:gap-4 stg:sm:grid-cols-2">
            <TextField
              id={`${baseId}-case-glob`}
              label="Cases matching"
              hint={'Only the cases whose name matches, as in "review-*"; empty for every case.'}
              value={settings.caseGlob}
              disabled={isStarting}
              onChange={(caseGlob) => setSettings({ ...settings, caseGlob })}
            />
            <TextField
              id={`${baseId}-case-tags`}
              label="Case tags"
              hint="Only the cases carrying one of these tags, comma-separated; empty for every case."
              value={tagsText}
              disabled={isStarting}
              onChange={setTagsText}
            />
          </div>
        )}
        <div className="stg:grid stg:grid-cols-1 stg:gap-4 stg:sm:grid-cols-3">
          <NumberField
            id={`${baseId}-runs`}
            label="Tries per case"
            hint={`1 to ${MAX_EVAL_RUNS}, with and without the plugin each when compared; empty for each case's own, else 3.`}
            value={runsText}
            min={1}
            max={MAX_EVAL_RUNS}
            disabled={isStarting}
            onChange={setRunsText}
          />
          <NumberField
            id={`${baseId}-cost`}
            label="Cost limit (USD)"
            hint={`Estimated model spend, at most $${MAX_EVAL_COST_USD}.`}
            value={costText}
            min={0}
            max={MAX_EVAL_COST_USD}
            disabled={isStarting}
            onChange={setCostText}
          />
          <NumberField
            id={`${baseId}-concurrency`}
            label="Tries at once"
            hint={`1 to ${MAX_EVAL_CONCURRENCY}.`}
            value={String(settings.concurrency)}
            min={1}
            max={MAX_EVAL_CONCURRENCY}
            disabled={isStarting}
            onChange={(text) =>
              setSettings({ ...settings, concurrency: Number(text) })
            }
          />
        </div>
        {!onAgent &&
          compareSwitch(
            "Also run each case without the plugin, to see the difference it makes",
          )}
        {onAgent && (
          <div className="stg:flex stg:flex-col stg:gap-1">
            <label htmlFor={`${baseId}-allow-tools`} className={LABEL_CLASS}>
              Allowed tools
            </label>
            <TextArea
              id={`${baseId}-allow-tools`}
              rows={2}
              value={toolsText}
              onChange={(event) => setToolsText(event.target.value)}
              disabled={isStarting}
              placeholder={"Skill\nAgent"}
              className="stg:font-mono"
            />
            <p className={HINT_CLASS}>
              A try gets only the tools its case and this list grant, within
              the agent&apos;s own tool lists, so name the agent&apos;s
              working tools here: Skill for its skills, Agent for its
              hand-offs to subagents. One per line or comma-separated, in
              Claude Code&apos;s names, as in Bash(npm test *) or
              mcp__&lt;server&gt;__*.
            </p>
          </div>
        )}
        {shownProblem !== null && (
          <p
            role={shownProblem === PICK_A_CASE_SOURCE ? "alert" : undefined}
            className="stg:text-xs stg:text-destructive"
          >
            {shownProblem}
          </p>
        )}
        <div>
          <Button
            disabled={(problem !== null && problem !== PICK_A_CASE_SOURCE) || isStarting}
            onClick={() => void onRun()}
          >
            {isStarting ? "Starting…" : "Run evals"}
          </Button>
        </div>
        {error !== null && (
          <FieldError>
            {error.message}
          </FieldError>
        )}
      </div>
    </Section>
  );
}

function TextField({
  id,
  label,
  hint,
  value,
  disabled,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (text: string) => void;
}) {
  return (
    <div className="stg:flex stg:flex-col stg:gap-1">
      <label htmlFor={id} className={LABEL_CLASS}>
        {label}
      </label>
      <TextInput
        id={id}
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
      />
      <p className={HINT_CLASS}>{hint}</p>
    </div>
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
        "stg:flex stg:flex-col stg:divide-y stg:divide-border stg:pb-1",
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
            Neither eval run ran a plugin&apos;s or an Eval&apos;s cases.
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
      aria-label={`Compare ${section.kind} ${section.slug}`}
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
