"use client";

import { useId, useRef, useState } from "react";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { ScoringRule } from "@stigmer/apis/ai/stigmer/agentic/scoringrule/v1/api_pb";
import { cn } from "@stigmer/design-tokens";
import { ErrorMessage } from "../error/ErrorMessage.js";
import { useAgentScoringRule } from "../scoring-rule/useAgentScoringRule.js";
import { useSaveScoringRule } from "../scoring-rule/useSaveScoringRule.js";
import {
  DEFAULT_GRADING_SETTINGS,
  MAX_ONE_IN,
  gradesNoRun,
  isValidLimit,
  settingsOf,
  type GradingSettings,
} from "../scoring-rule/grading-settings.js";
import { ModelSelector } from "../models/ModelSelector.js";
import { useModelReadiness } from "../models/useModelReadiness.js";
import { useModelRegistry } from "../models/useModelRegistry.js";
import { keyPhrase } from "../models/provider-presentation.js";
import { DEFAULT_MODELS_HUB_HREF } from "../billing/refusals.js";
import { AgentQualityReportView } from "../score/AgentQualityReportView.js";
import { RUBRIC_LABELS } from "../score/rubric-labels.js";
import { UNSTYLED_LIST } from "../internal/element-resets.js";
import { Section } from "../resource-detail/Section.js";
import { Switch } from "../switch/Switch.js";
import { Button } from "../button/Button.js";
import {
  FIELD_HINT_CLASSES,
  FIELD_LABEL_CLASSES,
  FieldError,
  SaveButton,
  TextInput,
  useSavedNotice,
  type UseSavedNoticeReturn,
} from "../internal/form/index.js";

/** Props for {@link AgentQualityTab}. */
export interface AgentQualityTabProps {
  /** The agent whose AI grading the tab shows and configures. */
  readonly agent: Agent;
  /**
   * When `true`, the settings can be changed. The server still asks for
   * edit access on the agent; a refusal is shown as an error.
   * @default false
   */
  readonly editable?: boolean;
  /**
   * Called with a run id when the person opens a flagged run; the host owns
   * the route. Flagged runs are listed without links when omitted.
   */
  readonly onNavigateToRun?: (runId: string) => void;
  /**
   * Called with an eval run's id when the person opens a version's latest
   * eval from the report; `AgentDetailView` opens its Evals tab on it.
   */
  readonly onOpenEval?: (evalId: string) => void;
  /**
   * Where Models & providers is, in the host's routing: the tab links it
   * when the judge's model has no key. Defaults to {@link DEFAULT_MODELS_HUB_HREF}.
   */
  readonly modelsHubHref?: string;
  /** Additional CSS class names for the root element. */
  readonly className?: string;
}

/**
 * The agent's Quality tab. On top, how the agent's runs went in the active
 * organization over the last 7, 30 or 90 days
 * ({@link AgentQualityReportView}): pass rates, daily trends, a table by
 * agent version and the flagged runs. Below it, AI grading switched on or off, how many runs it
 * grades ("one in N runs"), the monthly limit in estimated model spend, the
 * judge's model, and this month's spend and counts, with the reason the
 * last run picked for grading was not graded.
 *
 * The judge's model picker marks a model this organization has no key for
 * ("Needs an OpenAI key"), Save asks before keeping one, and while the
 * judge's model has no key the tab says so above the form, linking Models
 * & providers (stigmer/stigmer#3673). The judge's questions read as words
 * (`rubric-labels.ts`). Save waits for the write, then says "Saved".
 *
 * Grading is the agent's setting, not part of its definition. Anyone who
 * can view the agent sees the tab; changes need edit access on the agent.
 *
 * All visual properties flow through `--stgm-*` tokens.
 */
export function AgentQualityTab({
  agent,
  editable = false,
  onNavigateToRun,
  onOpenEval,
  modelsHubHref = DEFAULT_MODELS_HUB_HREF,
  className,
}: AgentQualityTabProps) {
  return (
    <div className={cn("stg:flex stg:flex-col stg:gap-6", className)}>
      <AgentQualityReportView
        agent={agent}
        onNavigateToRun={onNavigateToRun}
        onOpenEval={onOpenEval}
      />
      {/* Keyed by the agent: its "Saved" and focus are never another agent's. */}
      <GradingSettings
        key={agent.metadata?.id ?? ""}
        agent={agent}
        editable={editable}
        modelsHubHref={modelsHubHref}
      />
    </div>
  );
}

/**
 * The reason the server stores when the judge's model has no key in the
 * run's organization: a copy of the server's `JUDGE_NO_KEY_REASON`
 * (`backend/services/stigmer-server/src/domain/score/constants.ts`), which
 * names this copy. A change there changes this one.
 */
const JUDGE_NO_KEY_REASON = "the judge's model has no key in this organization";

/** A judge model this organization cannot run: its name and the provider it needs a key for. */
interface KeylessModel {
  readonly name: string;
  readonly provider: string;
}

/** Today's grading settings: read the agent's scoring rule, then its form. */
function GradingSettings({
  agent,
  editable,
  modelsHubHref,
}: {
  readonly agent: Agent;
  readonly editable: boolean;
  readonly modelsHubHref: string;
}) {
  const agentId = agent.metadata?.id ?? "";
  const { scoringRule, isLoading, error, refetch } = useAgentScoringRule(agentId);
  // "Saved" lives above the form: the save's own fresh read remounts the
  // form (its key is the read), and the notice, and the focus handed to it,
  // must outlive that remount.
  const notice = useSavedNotice();
  const [focusSaved, setFocusSaved] = useState(false);

  if (isLoading) {
    return (
      <p className="stg:text-xs stg:text-muted-foreground">
        Loading AI grading…
      </p>
    );
  }
  if (error !== null) {
    return <ErrorMessage error={error} retry={refetch} />;
  }

  // A fresh read remounts the form, so the stored settings are its start.
  const readKey = `${scoringRule?.metadata?.id ?? "none"}:${
    scoringRule?.status?.audit?.specAudit?.updatedAt?.seconds?.toString() ?? ""
  }`;
  return (
    <QualityForm
      key={readKey}
      agentId={agentId}
      agentOrg={agent.metadata?.org ?? ""}
      scoringRule={scoringRule}
      editable={editable}
      modelsHubHref={modelsHubHref}
      onSaved={refetch}
      notice={notice}
      focusSaved={focusSaved}
      setFocusSaved={setFocusSaved}
    />
  );
}

function QualityForm({
  agentId,
  agentOrg,
  scoringRule,
  editable,
  modelsHubHref,
  onSaved,
  notice,
  focusSaved,
  setFocusSaved,
  className,
}: {
  readonly agentId: string;
  readonly agentOrg: string;
  readonly scoringRule: ScoringRule | null;
  readonly editable: boolean;
  readonly modelsHubHref: string;
  readonly onSaved: () => void;
  readonly notice: UseSavedNoticeReturn;
  readonly focusSaved: boolean;
  readonly setFocusSaved: (focus: boolean) => void;
  readonly className?: string;
}) {
  const baseId = useId();
  const { save, isSaving, error: saveError } = useSaveScoringRule();
  const stored =
    scoringRule === null
      ? { ...DEFAULT_GRADING_SETTINGS, enabled: false }
      : settingsOf(scoringRule);
  const [draft, setDraftState] = useState<GradingSettings>(stored);
  const [limitText, setLimitTextState] = useState(String(stored.monthlyLimitUsd));
  // A keyless model picked, waiting for the person's word before Save keeps it.
  const [askingKeep, setAskingKeep] = useState(false);
  // The Keep question closes once its save lands, so "Saved" takes focus.
  const { saved, showSaved, clearSaved } = notice;
  const root = useRef<HTMLDivElement | null>(null);
  const { readinessOf } = useModelReadiness(agentOrg === "" ? null : agentOrg);
  const { getModel } = useModelRegistry({ harness: "stigmer" });
  const keylessOf = (modelName: string): KeylessModel | undefined => {
    if (modelName === "") return undefined;
    const readiness = readinessOf("stigmer", modelName);
    if (readiness === undefined || readiness.availability.state !== "missing") return undefined;
    return { name: getModel(modelName)?.displayName ?? modelName, provider: readiness.provider };
  };
  const storedKeyless = keylessOf(stored.modelName);
  // Readiness shows the stored model served: a last run's no-key reason is
  // then from before the key or the model changed, and is not said again.
  const storedServed =
    stored.modelName !== "" &&
    readinessOf("stigmer", stored.modelName)?.availability.state === "served";
  const draftKeyless = keylessOf(draft.modelName);

  // Any change takes back "Saved" and the question about a keyless model.
  const setDraft = (next: GradingSettings): void => {
    setDraftState(next);
    setAskingKeep(false);
    setFocusSaved(false);
    clearSaved();
  };
  const setLimitText = (next: string): void => {
    setLimitTextState(next);
    clearSaved();
  };

  const limit = Number(limitText);
  const limitValid = isValidLimit(limit);
  const dirty =
    draft.enabled !== stored.enabled ||
    draft.oneIn !== stored.oneIn ||
    draft.modelName !== stored.modelName ||
    limit !== stored.monthlyLimitUsd;

  const onSave = async (): Promise<void> => {
    if (draftKeyless !== undefined && draft.modelName !== stored.modelName && !askingKeep) {
      setAskingKeep(true);
      return;
    }
    // A keyless model kept: its question stays open, held, until the write
    // answers, so a refusal is said beside it.
    const keeping = askingKeep;
    setFocusSaved(false);
    try {
      await save(
        { id: agentId, org: agentOrg },
        { ...draft, monthlyLimitUsd: limit },
        scoringRule,
      );
      setAskingKeep(false);
      // Focus still in the form (on Save, or on Keep) goes to "Saved", and
      // back to Save after it, across the remount the fresh read brings.
      setFocusSaved(keeping || root.current?.contains(document.activeElement) === true);
      showSaved();
      onSaved();
    } catch {
      // The hook keeps the error; the form shows it below.
    }
  };

  const status = scoringRule?.status;
  // The judge cannot start while its model has no key: said above the
  // form, by the model when one is picked, else by the last run's reason.
  const noKey =
    stored.enabled && storedKeyless !== undefined
      ? `The judge\u2019s model, ${storedKeyless.name}, needs ${keyPhrase(storedKeyless.provider)}, and this organization has none, so runs are not graded.`
      : !storedServed && status?.lastNotGradedReason === JUDGE_NO_KEY_REASON
        ? "The judge\u2019s model has no key in this organization, so runs are not graded."
        : undefined;

  return (
    <div ref={root} className={cn("stg:flex stg:flex-col stg:gap-6", className)}>
      <Section title="AI grading">
        <div className="stg:flex stg:flex-col stg:gap-4">
          {noKey !== undefined && (
            <div
              role="status"
              className="stg:flex stg:flex-col stg:gap-1 stg:rounded-md stg:bg-status-degraded-subtle stg:px-3 stg:py-2 stg:text-xs stg:text-status-degraded"
            >
              <p>{noKey}</p>
              <p>
                <a
                  href={modelsHubHref}
                  className="stg:font-medium stg:text-status-degraded stg:underline stg:underline-offset-2 stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring"
                >
                  Add a key in Models &amp; providers
                </a>{" "}
                or pick another model.
              </p>
            </div>
          )}
          <p className="stg:text-xs stg:text-muted-foreground">
            An AI judge grades a sample of this agent&apos;s finished runs.
            Everyone who can see a run sees its grade. The judge&apos;s cost is
            charged to the run&apos;s organization, never to the run.
          </p>
          <div className="stg:flex stg:flex-col stg:gap-1">
            <SubLabel>What the judge asks of every answer</SubLabel>
            <ul className={cn(UNSTYLED_LIST, "stg:flex stg:flex-wrap stg:gap-1.5")}>
              {Object.values(RUBRIC_LABELS).map((label) => (
                <li
                  key={label}
                  className="stg:rounded-full stg:border stg:border-border stg:px-2 stg:py-0.5 stg:text-xs stg:text-foreground"
                >
                  {label}
                </li>
              ))}
            </ul>
          </div>
          <div className="stg:flex stg:items-center stg:gap-2">
            <Switch
              id={`${baseId}-enabled`}
              checked={draft.enabled}
              onCheckedChange={(enabled) => setDraft({ ...draft, enabled })}
              disabled={!editable || isSaving}
            />
            <label
              htmlFor={`${baseId}-enabled`}
              className={FIELD_LABEL_CLASSES}
            >
              Grade this agent&apos;s runs with an AI judge
            </label>
          </div>
          <div className="stg:flex stg:flex-col stg:gap-1">
            <label htmlFor={`${baseId}-one-in`} className={LABEL_CLASS}>
              Grade one in N runs
            </label>
            <TextInput
              id={`${baseId}-one-in`}
              type="number"
              min={1}
              max={MAX_ONE_IN}
              step={1}
              value={draft.oneIn}
              onChange={(event) =>
                setDraft({ ...draft, oneIn: Number(event.target.value) })
              }
              disabled={!editable || isSaving}
              className="stg:sm:max-w-32"
            />
            <p className={HINT_CLASS}>
              1 grades every run; 10 grades about one run in ten.
            </p>
          </div>
          <div className="stg:flex stg:flex-col stg:gap-1">
            <label htmlFor={`${baseId}-limit`} className={LABEL_CLASS}>
              Monthly limit (USD, estimated model spend)
            </label>
            <TextInput
              id={`${baseId}-limit`}
              type="number"
              min={0}
              step="any"
              value={limitText}
              onChange={(event) => setLimitText(event.target.value)}
              disabled={!editable || isSaving}
              aria-invalid={!limitValid}
              className="stg:sm:max-w-32"
            />
            <p className={HINT_CLASS}>
              When a grade would pass it, runs are marked &ldquo;not graded:
              spending limit reached&rdquo; until next month. The estimate is the
              model&apos;s cost before any platform pricing.
            </p>
            {gradesNoRun(limit) && (
              <p className="stg:text-xs stg:text-destructive">
                Each grade sets aside up to $0.25 before it starts, so a limit
                below $0.25 grades no run.
              </p>
            )}
          </div>
          <div className="stg:flex stg:flex-col stg:gap-1">
            <span className={LABEL_CLASS}>Judge&apos;s model</span>
            <ModelSelector
              value={draft.modelName === "" ? undefined : draft.modelName}
              onValueChange={(modelName) => setDraft({ ...draft, modelName })}
              harness="stigmer"
              compact
              disabled={!editable || isSaving}
              placeholderLabel="Platform default"
              readinessOf={readinessOf}
            />
          </div>
          {editable && askingKeep && draftKeyless !== undefined && (
            <div role="alert" className="stg:flex stg:flex-col stg:gap-2 stg:text-xs stg:text-foreground">
              <p>
                Keep {draftKeyless.name}? Runs are not graded until{" "}
                {keyPhrase(draftKeyless.provider)} is added.
              </p>
              <div className="stg:flex stg:items-center stg:gap-2">
                <Button size="xs" onClick={() => void onSave()} disabled={isSaving}>
                  Keep {draftKeyless.name}
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => setDraft({ ...draft, modelName: stored.modelName })}
                  disabled={isSaving}
                >
                  Pick another
                </Button>
              </div>
            </div>
          )}
          {editable && (!askingKeep || draftKeyless === undefined) && (
            <div>
              <SaveButton
                type="button"
                size="xs"
                saving={isSaving}
                saved={saved}
                focusSaved={focusSaved}
                disabled={!dirty || !limitValid}
                onClick={() => void onSave()}
              />
            </div>
          )}
          {saveError !== null && (
            <FieldError>
              {saveError.message}
            </FieldError>
          )}
        </div>
      </Section>
      {status !== undefined && status.period !== "" && (
        <Section title={`This month (${status.period})`}>
          <dl className="stg:grid stg:grid-cols-2 stg:gap-x-6 stg:gap-y-1 stg:text-xs stg:sm:max-w-md">
            <dt className="stg:text-muted-foreground">Spent</dt>
            <dd className="stg:text-foreground">{usd(status.spentUsd)}</dd>
            <dt className="stg:text-muted-foreground">Set aside for grades running</dt>
            <dd className="stg:text-foreground">{usd(status.reservedUsd)}</dd>
            <dt className="stg:text-muted-foreground">Graded</dt>
            <dd className="stg:text-foreground">{status.graded}</dd>
            <dt className="stg:text-muted-foreground">Not graded</dt>
            <dd className="stg:text-foreground">{status.notGraded}</dd>
          </dl>
          {status.lastNotGradedReason !== "" && (
            <p className="stg:mt-2 stg:text-xs stg:text-muted-foreground">
              Last not graded: {status.lastNotGradedReason}
            </p>
          )}
        </Section>
      )}
    </div>
  );
}

const LABEL_CLASS = FIELD_LABEL_CLASSES;

function SubLabel({ children }: { readonly children: string }) {
  return <span className={LABEL_CLASS}>{children}</span>;
}
const HINT_CLASS = FIELD_HINT_CLASSES;

function usd(amount: number): string {
  return `$${amount.toFixed(2)}`;
}
