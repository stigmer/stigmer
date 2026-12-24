"use client";

/**
 * The AI judge's settings, as Quality's judge pop-up holds them: one form,
 * its switch in the heading as the one decision.
 *
 * Off, one sentence says what turning it on would do and cost, with the
 * settings' values in it ("about 1 in 10 of this agent's finished runs,
 * with Claude Sonnet 4.6, up to $10 a month"), and no field looks editable
 * while nothing would use it. The settings show only while the switch is
 * on, so turning it off hides them again. On, this month's runs graded and
 * spend lead, then the settings in one grid: label and help at the left,
 * every control the same width at the right, units inside the fields
 * ("1 in [10] runs", "$[10] a month"). The judge's model is named as the
 * model it is: an empty setting is the engine's unpinned default, which
 * the registry names ("Claude Sonnet 4.6 (default)"). Each of the judge's
 * questions says what it checks (`rubric-labels.ts`). Save and a ghost
 * Discard show only once something changed, beside the change in words
 * ("1 change: grade every run"); Save waits for the write, then "Saved"
 * stands for a few seconds.
 *
 * The judge's model picker marks a model this organization has no key for
 * ("Needs an OpenAI key"), Save asks before keeping one, and while the
 * judge's model has no key the form says so above the settings, linking
 * Models & providers (stigmer/stigmer#3673). This month's detail (spend,
 * set aside, graded, not graded and the last reason) follows the form.
 *
 * Grading is the agent's setting, not part of its definition. Anyone who
 * can view the agent sees it; changes need edit access on the agent. All
 * visual properties flow through `--stgm-*` tokens.
 *
 * `useJudgeState` reads the same settings for the line Checks says about
 * the judge and the warning on Quality's menu: on or off, how often, the
 * limit, the model by its name, this month's spend, and whether the judge
 * can't grade (its model has no key, or the month's limit is reached).
 * Pinned by `__tests__/JudgeSettings.test.tsx` and `__tests__/ChecksRoom.test.tsx`.
 */

import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
import type { ScoringRule } from "@stigmer/apis/ai/stigmer/agentic/scoringrule/v1/api_pb";
import { cn } from "@stigmer/design-tokens";
import { ErrorMessage } from "../../error/ErrorMessage.js";
import { useAgentScoringRule } from "../../scoring-rule/useAgentScoringRule.js";
import { useSaveScoringRule } from "../../scoring-rule/useSaveScoringRule.js";
import {
  DEFAULT_GRADING_SETTINGS,
  MAX_ONE_IN,
  changesOf,
  gradesNoRun,
  isValidLimit,
  isValidOneIn,
  limitWords,
  settingsOf,
  type GradingSettings,
} from "../../scoring-rule/grading-settings.js";
import { ModelSelector } from "../../models/ModelSelector.js";
import { useModelReadiness } from "../../models/useModelReadiness.js";
import { useModelRegistry } from "../../models/useModelRegistry.js";
import { keyPhrase, presentationOf } from "../../models/provider-presentation.js";
import { RUBRIC_LABELS, RUBRIC_SUMMARIES } from "../../score/rubric-labels.js";
import { UNSTYLED_LIST } from "../../internal/element-resets.js";
import { Section } from "../../resource-detail/Section.js";
import { Switch } from "../../switch/Switch.js";
import { Button } from "../../button/Button.js";
import {
  FIELD_HINT_CLASSES,
  FIELD_LABEL_CLASSES,
  FieldError,
  SaveButton,
  TextInput,
  useSavedNotice,
  type UseSavedNoticeReturn,
} from "../../internal/form/index.js";

/**
 * The reason the server stores when the judge's model has no key in the
 * run's organization: a copy of the server's `JUDGE_NO_KEY_REASON`
 * (`backend/services/stigmer-server/src/domain/score/constants.ts`), which
 * names this copy. A change there changes this one.
 */
export const JUDGE_NO_KEY_REASON = "the judge's model has no key in this organization";

/** The reason the server stores when the month's limit is reached (`JUDGE_LIMIT_REACHED_REASON` in the server's score constants). */
export const JUDGE_LIMIT_REACHED_REASON = "spending limit reached";

/** Return value of {@link useJudgeState}. */
export interface JudgeState {
  readonly isLoading: boolean;
  readonly error: Error | null;
  readonly refetch: () => void;
  /** The stored settings; the defaults, switched off, when the agent has none. */
  readonly settings: GradingSettings;
  /** The model the judge runs, by its name ("Claude Sonnet 4.6"). */
  readonly modelName: string;
  /** This month, as YYYY-MM; empty before the judge's first month. */
  readonly period: string;
  readonly graded: number;
  readonly notGraded: number;
  readonly spentUsd: number;
  /** Why the judge can't grade now: its model has no key, or the month's limit is reached. */
  readonly trouble?:
    | { readonly kind: "no-key"; readonly model: string; readonly provider: string }
    | { readonly kind: "no-key-reason" }
    | { readonly kind: "limit" };
}

/** The AI judge's settings and this month's counts, for Quality's words (the module header). */
export function useJudgeState(agent: Agent | null): JudgeState {
  const agentId = agent?.metadata?.id ?? "";
  const agentOrg = agent?.metadata?.org ?? "";
  const { scoringRule, isLoading, error, refetch } = useAgentScoringRule(agentId);
  const { readinessOf } = useModelReadiness(agentOrg === "" ? null : agentOrg);
  const { getModel, defaultModel } = useModelRegistry({ harness: "stigmer" });
  const settings =
    scoringRule === null ? { ...DEFAULT_GRADING_SETTINGS, enabled: false } : settingsOf(scoringRule);
  const status = scoringRule?.status;
  const modelName =
    settings.modelName === ""
      ? (defaultModel?.displayName ?? "the platform\u2019s default model")
      : (getModel(settings.modelName)?.displayName ?? settings.modelName);
  const readiness = settings.modelName === "" ? undefined : readinessOf("stigmer", settings.modelName);
  let trouble: JudgeState["trouble"];
  if (settings.enabled && readiness !== undefined && readiness.availability.state === "missing") {
    trouble = { kind: "no-key", model: modelName, provider: readiness.provider };
  } else if (settings.enabled && readiness?.availability.state !== "served" && status?.lastNotGradedReason === JUDGE_NO_KEY_REASON) {
    trouble = { kind: "no-key-reason" };
  } else if (settings.enabled && status?.lastNotGradedReason === JUDGE_LIMIT_REACHED_REASON) {
    trouble = { kind: "limit" };
  }
  return {
    isLoading,
    error,
    refetch,
    settings,
    modelName,
    period: status?.period ?? "",
    graded: status?.graded ?? 0,
    notGraded: status?.notGraded ?? 0,
    spentUsd: status?.spentUsd ?? 0,
    ...(trouble !== undefined ? { trouble } : {}),
  };
}

/** A judge model this organization cannot run: its name and the provider it needs a key for. */
interface KeylessModel {
  readonly name: string;
  readonly provider: string;
}

/**
 * The AI judge's settings for one agent: reads its scoring rule, then the
 * form. Keyed by the agent where it mounts, so its "Saved" and focus are
 * never another agent's.
 */
export function JudgeSettingsForm({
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
  const switchRef = useRef<HTMLDivElement | null>(null);
  const { readinessOf } = useModelReadiness(agentOrg === "" ? null : agentOrg);
  const { getModel, defaultModel } = useModelRegistry({ harness: "stigmer" });
  // The empty setting is the model the judge really runs: the engine's
  // unpinned default, which the registry names (a person's own default
  // never reaches a run the server makes).
  const modelNameOf = (modelName: string): string =>
    modelName === ""
      ? (defaultModel?.displayName ?? "the platform\u2019s default model")
      : (getModel(modelName)?.displayName ?? modelName);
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
  const discard = (): void => {
    setDraft(stored);
    setLimitTextState(String(stored.monthlyLimitUsd));
  };
  // Off puts every other setting back to its stored value: the fields are
  // hidden then, so no change or invalid value may wait behind them. On
  // keeps the draft, so the grid opens as the person left it.
  const switchTo = (enabled: boolean): void => {
    if (enabled) {
      setDraft({ ...draft, enabled });
      return;
    }
    setDraft({ ...stored, enabled: false });
    setLimitTextState(String(stored.monthlyLimitUsd));
  };

  const limit = Number(limitText);
  const limitValid = isValidLimit(limit);
  const oneInValid = isValidOneIn(draft.oneIn);
  const changes = changesOf(stored, { ...draft, monthlyLimitUsd: limit }, modelNameOf);
  const dirty = changes.length > 0;
  // The bar under the settings: shown while something changed, while it
  // saves, and for the few seconds "Saved" stands after.
  const barShown = editable && (dirty || isSaving || saved);

  // The bar goes once "Saved" has stood with nothing changed: focus it held
  // as it left goes to the switch, the panel's one decision, never to the
  // page. The bar's ref notes it as the bar leaves, before it is taken out.
  const barHeldFocus = useRef(false);
  const barRef = useCallback((node: HTMLDivElement) => {
    barHeldFocus.current = false;
    return () => {
      barHeldFocus.current = node.contains(document.activeElement);
    };
  }, []);
  useLayoutEffect(() => {
    if (barShown || !barHeldFocus.current) return;
    barHeldFocus.current = false;
    switchRef.current?.querySelector<HTMLElement>("[role='switch']")?.focus({ preventScroll: true });
  }, [barShown]);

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

  // Off, the panel says what "on" would do; the grid follows the switch,
  // so turning grading off hides the settings again.
  const gridShown = draft.enabled;
  const disabled = !editable || isSaving;
  const judgeProvider = getModel(draft.modelName === "" ? (defaultModel?.modelId ?? "") : draft.modelName)?.provider;
  // The off sentence shows only while the switch is off, when the draft is
  // the stored settings (`switchTo`), so it reads the stored values.
  const sample = stored.oneIn === 1 ? "every one" : `about 1 in ${stored.oneIn}`;
  const B = "stg:font-medium stg:text-foreground";

  return (
    <div ref={root} className={cn("stg:flex stg:flex-col stg:gap-6", className)}>
      <Section
        title="AI grading"
        headerActions={
          <div ref={switchRef} className="stg:flex stg:items-center stg:gap-2">
            <span aria-hidden className="stg:text-xs stg:text-muted-foreground">
              {draft.enabled ? "On" : "Off"}
            </span>
            <Switch
              id={`${baseId}-enabled`}
              aria-label={"Grade this agent\u2019s runs with an AI judge"}
              checked={draft.enabled}
              onCheckedChange={switchTo}
              disabled={disabled}
            />
          </div>
        }
      >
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
          {!draft.enabled && (
            <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
              {editable ? "Turn it on and an" : "While it is on, an"} AI judge grades{" "}
              <b className={B}>{sample}</b> of this agent&apos;s finished runs, with{" "}
              <b className={B}>{modelNameOf(stored.modelName)}</b>, up to{" "}
              <b className={B}>{limitWords(stored.monthlyLimitUsd)} a month</b> on your organization&apos;s key.
            </p>
          )}
          {stored.enabled && draft.enabled && (
            <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
              This month:{" "}
              <b className={B}>
                {status?.graded ?? 0} {(status?.graded ?? 0) === 1 ? "run" : "runs"} graded,{" "}
                {usd(status?.spentUsd ?? 0)}
              </b>{" "}
              of the {limitWords(stored.monthlyLimitUsd)} limit. The judge&apos;s cost goes to the run&apos;s
              organization, never to the run.
            </p>
          )}
          {gridShown && (
            <div className="stg:flex stg:flex-col stg:divide-y stg:divide-border-muted stg:border-t stg:border-b stg:border-border-muted">
              <SettingRow
                label="How often"
                labelFor={`${baseId}-one-in`}
                hint={
                  <>
                    {/* The units in the field are for the eye; the hint says them. */}
                    <span className="stg:sr-only">Grades one run in N. </span>Set 1 to grade every run.
                  </>
                }
                hintId={`${baseId}-one-in-hint`}
                after={
                  !oneInValid && (
                    <p className="stg:m-0 stg:text-xs stg:text-destructive">A whole number from 1 to {MAX_ONE_IN}.</p>
                  )
                }
              >
                <UnitField changed={draft.oneIn !== stored.oneIn} invalid={!oneInValid}>
                  <span aria-hidden>1 in</span>
                  <TextInput
                    id={`${baseId}-one-in`}
                    appearance="bare"
                    type="number"
                    min={1}
                    max={MAX_ONE_IN}
                    step={1}
                    value={draft.oneIn}
                    aria-describedby={`${baseId}-one-in-hint`}
                    aria-invalid={!oneInValid}
                    onChange={(event) => setDraft({ ...draft, oneIn: Number(event.target.value) })}
                    disabled={disabled}
                    className="stg:w-12 stg:text-center stg:font-medium"
                  />
                  <span aria-hidden>runs</span>
                </UnitField>
              </SettingRow>
              <SettingRow
                label="Monthly limit"
                labelFor={`${baseId}-limit`}
                hint={
                  "Estimated model spend, before any platform pricing. Past it, runs read \u201cnot graded: spending limit reached\u201d until next month."
                }
                hintId={`${baseId}-limit-hint`}
                after={
                  gradesNoRun(limit) && (
                    <p className="stg:m-0 stg:text-xs stg:text-destructive">
                      Each grade sets aside up to $0.25 before it starts, so a limit below $0.25 grades no run.
                    </p>
                  )
                }
              >
                <UnitField changed={limit !== stored.monthlyLimitUsd} invalid={!limitValid}>
                  <span aria-hidden>$</span>
                  <TextInput
                    id={`${baseId}-limit`}
                    appearance="bare"
                    type="number"
                    min={0}
                    step="any"
                    value={limitText}
                    aria-describedby={`${baseId}-limit-hint`}
                    aria-invalid={!limitValid}
                    onChange={(event) => setLimitText(event.target.value)}
                    disabled={disabled}
                    className="stg:w-16 stg:font-medium"
                  />
                  <span aria-hidden>a month</span>
                </UnitField>
              </SettingRow>
              <SettingRow
                label={"Judge\u2019s model"}
                hint={
                  judgeProvider === undefined
                    ? "Runs on your organization\u2019s key for its provider."
                    : `Runs on your organization\u2019s ${presentationOf(judgeProvider).name} key.`
                }
                hintId={`${baseId}-model-hint`}
              >
                <ModelSelector
                  value={draft.modelName === "" ? undefined : draft.modelName}
                  onValueChange={(modelName) => setDraft({ ...draft, modelName })}
                  harness="stigmer"
                  compact
                  disabled={disabled}
                  placeholderLabel={
                    defaultModel === undefined ? "Platform default" : `${defaultModel.displayName} (default)`
                  }
                  readinessOf={readinessOf}
                  className="stg:h-8 stg:w-full stg:text-sm stg:max-sm:max-w-none"
                />
              </SettingRow>
            </div>
          )}
          <div className="stg:flex stg:flex-col stg:gap-2">
            <SubLabel>What the judge asks of every answer</SubLabel>
            <ul className={cn(UNSTYLED_LIST, "stg:flex stg:flex-col stg:gap-2 stg:text-sm")}>
              {Object.entries(RUBRIC_LABELS).map(([name, label]) => (
                <li key={name}>
                  <span className="stg:font-medium stg:text-foreground">{label}.</span>{" "}
                  <span className="stg:text-muted-foreground">{RUBRIC_SUMMARIES[name]}</span>
                </li>
              ))}
            </ul>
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
          {barShown && (!askingKeep || draftKeyless === undefined) && (
            <div
              ref={barRef}
              className="stg:flex stg:flex-wrap stg:items-center stg:justify-end stg:gap-2 stg:border-t stg:border-border-muted stg:pt-4"
            >
              {dirty && (
                <span className="stg:mr-auto stg:text-xs stg:text-muted-foreground">
                  {changes.length} {changes.length === 1 ? "change" : "changes"}: {changes.join(", ")}
                </span>
              )}
              {dirty && !isSaving && (
                <Button variant="ghost" size="xs" onClick={discard}>
                  Discard
                </Button>
              )}
              <SaveButton
                type="button"
                size="xs"
                saving={isSaving}
                saved={saved}
                focusSaved={focusSaved}
                disabled={!dirty || !limitValid || !oneInValid}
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

/**
 * One setting of the grid: its label and help at the left, its control at
 * the right in the one width every control takes, stacked on a phone.
 */
function SettingRow({
  label,
  labelFor,
  hint,
  hintId,
  after,
  children,
}: {
  readonly label: string;
  /** The control's id, when the control is a field the label names. */
  readonly labelFor?: string;
  readonly hint: ReactNode;
  readonly hintId: string;
  /** Under the row's help: a warning about the value. */
  readonly after?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="stg:flex stg:flex-col stg:gap-2 stg:py-3 stg:sm:flex-row stg:sm:items-center stg:sm:justify-between stg:sm:gap-3">
      <div className="stg:flex stg:min-w-0 stg:flex-col stg:gap-1">
        {labelFor === undefined ? (
          <span className={LABEL_CLASS}>{label}</span>
        ) : (
          <label htmlFor={labelFor} className={LABEL_CLASS}>
            {label}
          </label>
        )}
        <p id={hintId} className={HINT_CLASS}>
          {hint}
        </p>
        {after}
      </div>
      <div className="stg:flex stg:w-56 stg:max-w-full stg:shrink-0">{children}</div>
    </div>
  );
}

/**
 * A number field with its unit inside the frame ("1 in [10] runs", "$[10]
 * a month"): the field is bare, the frame is the field's own, and it says
 * "changed" while the value differs from what is stored.
 */
function UnitField({
  changed,
  invalid = false,
  children,
}: {
  readonly changed: boolean;
  readonly invalid?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "stg:flex stg:h-8 stg:w-full stg:items-center stg:gap-1.5 stg:rounded-lg stg:border stg:bg-input-bg stg:px-2.5 stg:text-sm stg:text-muted-foreground",
        "stg:focus-within:ring-2 stg:focus-within:ring-ring",
        invalid ? "stg:border-status-failed" : changed ? "stg:border-foreground" : "stg:border-input",
      )}
    >
      {children}
      {changed && (
        <span aria-hidden className="stg:ml-auto stg:text-2xs stg:text-foreground">
          changed
        </span>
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
