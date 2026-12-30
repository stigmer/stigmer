"use client";

/**
 * The AI judge's settings, as Quality's judge pop-up holds them: three
 * rows, shown whether the judge is on or off, each with its line (How
 * often, "Every run is 1 in 1. Fewer runs cost less."; Monthly limit,
 * "Each grade sets $0.25 aside first. …"; Model, "Runs on Acme's own
 * Anthropic key."), units inside the fields ("1 in [4] finished runs",
 * "$[20] a month"). The judge's model is named as the model it is: an
 * empty setting is the engine's unpinned default, which the registry
 * names ("Claude Sonnet 4.6 (default)"). On, a line says this month's
 * runs graded and spend ("July so far: 15 runs graded, $3.40."); off,
 * that nothing is graded until it is turned on. The rows are one draft:
 * Save (on) or Turn it on (off) writes it and closes; Cancel discards and
 * closes; Turn it off writes at once, the other settings as stored.
 *
 * The judge's model picker marks a model this organization has no key for
 * ("Needs an OpenAI key"), the Model row says the organization has none,
 * saving asks before keeping one, and while the judge's model has no key
 * the pop-up says so above the rows, linking Models & providers
 * (stigmer/stigmer#3673).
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

import { useId, useState, type ReactNode } from "react";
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
  settingsOf,
  type GradingSettings,
} from "../../scoring-rule/grading-settings.js";
import { ModelSelector } from "../../models/ModelSelector.js";
import { useModelReadiness } from "../../models/useModelReadiness.js";
import { useModelRegistry } from "../../models/useModelRegistry.js";
import { keyPhrase, presentationOf } from "../../models/provider-presentation.js";
import { Button } from "../../button/Button.js";
import {
  FIELD_HINT_CLASSES,
  FIELD_LABEL_CLASSES,
  FieldError,
  TextInput,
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
 * pop-up's body. Keyed by the agent where it mounts, so a draft is never
 * another agent's.
 */
export function JudgeSettingsForm({
  agent,
  editable,
  modelsHubHref,
  orgName,
  onClose,
}: {
  readonly agent: Agent;
  readonly editable: boolean;
  readonly modelsHubHref: string;
  /** The agent's organization by its name, for whose key the judge runs on. */
  readonly orgName: string;
  /** Closes the pop-up: Cancel, and after a save. */
  readonly onClose: () => void;
}) {
  const agentId = agent.metadata?.id ?? "";
  const { scoringRule, isLoading, error, refetch } = useAgentScoringRule(agentId);

  if (isLoading) {
    return <p className="stg:text-xs stg:text-muted-foreground">Reading the AI judge&rsquo;s settings&hellip;</p>;
  }
  if (error !== null) {
    return <ErrorMessage error={error} retry={refetch} />;
  }
  return (
    <JudgeForm
      agentId={agentId}
      agentOrg={agent.metadata?.org ?? ""}
      orgName={orgName}
      scoringRule={scoringRule}
      editable={editable}
      modelsHubHref={modelsHubHref}
      onSaved={() => {
        refetch();
        onClose();
      }}
      onClose={onClose}
    />
  );
}

/** "July" for "2026-07": the month a judge's counts are for. */
export function monthNameOf(period: string): string {
  const month = /^\d{4}-(\d{2})$/.exec(period)?.[1];
  if (month === undefined) return "This month";
  return new Date(Date.UTC(2000, Number(month) - 1, 1)).toLocaleString("en-US", { month: "long", timeZone: "UTC" });
}

function JudgeForm({
  agentId,
  agentOrg,
  orgName,
  scoringRule,
  editable,
  modelsHubHref,
  onSaved,
  onClose,
}: {
  readonly agentId: string;
  readonly agentOrg: string;
  readonly orgName: string;
  readonly scoringRule: ScoringRule | null;
  readonly editable: boolean;
  readonly modelsHubHref: string;
  readonly onSaved: () => void;
  readonly onClose: () => void;
}) {
  const baseId = useId();
  const { save, isSaving, error: saveError } = useSaveScoringRule();
  const stored =
    scoringRule === null
      ? { ...DEFAULT_GRADING_SETTINGS, enabled: false }
      : settingsOf(scoringRule);
  const [draft, setDraftState] = useState<GradingSettings>(stored);
  const [limitText, setLimitText] = useState(String(stored.monthlyLimitUsd));
  // A keyless model picked, waiting for the person's word before Save keeps it.
  const [askingKeep, setAskingKeep] = useState(false);
  const { readinessOf } = useModelReadiness(agentOrg === "" ? null : agentOrg);
  const { getModel, defaultModel } = useModelRegistry({ harness: "stigmer" });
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

  const setDraft = (next: GradingSettings): void => {
    setDraftState(next);
    setAskingKeep(false);
  };

  const limit = Number(limitText);
  const limitValid = isValidLimit(limit);
  const oneInValid = isValidOneIn(draft.oneIn);
  const next = { ...draft, monthlyLimitUsd: limit };
  const dirty = changesOf(stored, next, (modelName) => modelName).length > 0;

  // Writes `settings`; a keyless model newly picked asks first.
  const write = async (settings: GradingSettings, keyless: boolean): Promise<void> => {
    if (keyless && !askingKeep) {
      setAskingKeep(true);
      return;
    }
    try {
      await save({ id: agentId, org: agentOrg }, settings, scoringRule);
      setAskingKeep(false);
      onSaved();
    } catch {
      // The hook keeps the error; the pop-up shows it above its foot.
    }
  };
  const keylessPick = draftKeyless !== undefined && draft.modelName !== stored.modelName;
  const onSave = () => void write({ ...next, enabled: true }, keylessPick);
  const onTurnOff = () => void write({ ...stored, enabled: false }, false);

  const status = scoringRule?.status;
  // The judge cannot start while its model has no key: said above the
  // rows, by the model when one is picked, else by the last run's reason.
  const noKey =
    stored.enabled && storedKeyless !== undefined
      ? `The judge\u2019s model, ${storedKeyless.name}, needs ${keyPhrase(storedKeyless.provider)}, and this organization has none, so runs are not graded.`
      : !storedServed && status?.lastNotGradedReason === JUDGE_NO_KEY_REASON
        ? "The judge\u2019s model has no key in this organization, so runs are not graded."
        : undefined;

  const disabled = !editable || isSaving;
  const judgeProvider = getModel(draft.modelName === "" ? (defaultModel?.modelId ?? "") : draft.modelName)?.provider;
  const providerName = judgeProvider === undefined ? "" : presentationOf(judgeProvider).name;
  const whose = orgName === "" ? "your organization" : orgName;
  const graded = status?.graded ?? 0;
  const notGraded = status?.notGraded ?? 0;

  return (
    <div className="stg:flex stg:flex-col stg:gap-4">
      {noKey !== undefined && (
        <div
          role="status"
          className="stg:flex stg:flex-col stg:gap-1 stg:rounded-md stg:bg-status-degraded-subtle stg:px-3 stg:py-2 stg:text-xs stg:text-status-degraded"
        >
          <p className="stg:m-0">{noKey}</p>
          <p className="stg:m-0">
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
      <div className="stg:flex stg:flex-col stg:divide-y stg:divide-border-muted stg:border-t stg:border-b stg:border-border-muted">
        <SettingRow
          label="How often"
          labelFor={`${baseId}-one-in`}
          hint="Every run is 1 in 1. Fewer runs cost less."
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
            <span aria-hidden>finished runs</span>
          </UnitField>
        </SettingRow>
        <SettingRow
          label="Monthly limit"
          labelFor={`${baseId}-limit`}
          hint="Each grade sets $0.25 aside first. At the limit, grading stops until next month."
          hintId={`${baseId}-limit-hint`}
          after={
            gradesNoRun(limit) && (
              <p className="stg:m-0 stg:text-xs stg:text-destructive">
                A limit below $0.25 grades no run.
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
          label="Model"
          hint={
            draftKeyless !== undefined ? (
              <span className="stg:text-status-failed">
                {whose} has no {presentationOf(draftKeyless.provider).name} key.
              </span>
            ) : providerName === "" ? (
              `Runs on ${whose}\u2019s own key for its provider.`
            ) : (
              `Runs on ${whose}\u2019s own ${providerName} key.`
            )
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
            className="stg:h-8 stg:w-full stg:text-sm stg:@max-[37rem]/detail:max-w-none"
          />
        </SettingRow>
      </div>
      <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
        {stored.enabled
          ? `${monthNameOf(status?.period ?? "")} so far: ${graded} ${graded === 1 ? "run" : "runs"} graded, ${usd(status?.spentUsd ?? 0)}.${notGraded > 0 ? ` ${notGraded} not graded.` : ""}`
          : "Nothing is graded until you turn it on, and only runs that finish after that."}
      </p>
      {editable && askingKeep && draftKeyless !== undefined && (
        <div role="alert" className="stg:flex stg:flex-col stg:gap-2 stg:text-xs stg:text-foreground">
          <p className="stg:m-0">
            Keep {draftKeyless.name}? Runs are not graded until {keyPhrase(draftKeyless.provider)} is added.
          </p>
          <div className="stg:flex stg:items-center stg:gap-2">
            <Button size="xs" onClick={onSave} disabled={isSaving}>
              Keep {draftKeyless.name}
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setDraft({ ...draft, modelName: stored.modelName })} disabled={isSaving}>
              Pick another
            </Button>
          </div>
        </div>
      )}
      {saveError !== null && <FieldError>{saveError.message}</FieldError>}
      <div className="stg:sticky stg:bottom-0 stg:-mx-6 stg:mt-2 stg:flex stg:items-center stg:gap-2 stg:border-t stg:border-border stg:bg-popover stg:px-6 stg:py-3">
        {editable && stored.enabled && (
          <Button variant="ghost" size="sm" disabled={isSaving} onClick={onTurnOff}>
            Turn it off
          </Button>
        )}
        <span className="stg:flex-1" />
        <Button variant="outline" size="sm" onClick={onClose}>
          {editable ? "Cancel" : "Close"}
        </Button>
        {editable && (
          <Button
            size="sm"
            disabled={isSaving || !limitValid || !oneInValid || (stored.enabled && !dirty)}
            onClick={onSave}
          >
            {isSaving ? "Saving\u2026" : stored.enabled ? "Save" : "Turn it on"}
          </Button>
        )}
      </div>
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
    <div className="stg:flex stg:flex-col stg:gap-2 stg:py-3 stg:@min-[37rem]/detail:flex-row stg:@min-[37rem]/detail:items-center stg:@min-[37rem]/detail:justify-between stg:@min-[37rem]/detail:gap-3">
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
const HINT_CLASS = FIELD_HINT_CLASSES;

function usd(amount: number): string {
  return `$${amount.toFixed(2)}`;
}
