"use client";

// The person's default model on each engine, beside the providers that make
// those models run: one home for the setting, where the models are. Each row
// saves the moment it changes, naming only its own preference path, so a
// change here never overwrites anything else the account holds (the harness
// choice and the other preferences stay Account Preferences'). Each row says
// whether its model can run, from the same readiness answer the launcher
// reads.

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { cn } from "@stigmer/design-tokens";
import { saveErrorMessage } from "@stigmer/react-core/internal";
import { ErrorMessage } from "../../error/ErrorMessage.js";
import { LoadingRegion } from "../../internal/LoadingRegion.js";
import { cardClasses, cardHeaderClasses } from "../../internal/surface/Card.js";
import { List, ListRow } from "../../internal/surface/List.js";
import { ACCOUNT_DEFAULT_MODELS } from "../../identity-account/useAccountExecutionDefaults.js";
import { useMyIdentityAccount } from "../../identity-account/useMyIdentityAccount.js";
import { useUpdateIdentityAccount } from "../../identity-account/useUpdateIdentityAccount.js";
import { type HarnessOption } from "@stigmer/react-core";
import { HARNESS_META, HARNESS_OPTIONS } from "@stigmer/react-core/internal";
import { needsKeyLabel } from "../provider-presentation.js";
import type { ModelReadinessLookup } from "../readiness.js";
import { useModelRegistry } from "../useModelRegistry.js";
import { FieldError, Select } from "../../internal/form/index.js";

/** Props for {@link ModelDefaults}. */
export interface ModelDefaultsProps {
  /** Each model's readiness, from `useModelReadiness`; a row says nothing while it is `undefined`. */
  readonly readinessOf: ModelReadinessLookup;
  /** Additional CSS class names for the section. */
  readonly className?: string;
}

/**
 * The person's default model on each engine, saved to their account
 * (`default_stigmer_model`, `default_claude_model`) the moment a row
 * changes, with whether each model can run here. A new conversation starts
 * on the default of the engine it runs; a pick in the composer wins for
 * that conversation.
 *
 * @example
 * ```tsx
 * function OrgModelDefaults({ org }: { org: string }) {
 *   const { readinessOf } = useModelReadiness(org);
 *   return <ModelDefaults readinessOf={readinessOf} />;
 * }
 * ```
 */
export function ModelDefaults({ readinessOf, className }: ModelDefaultsProps) {
  const headingId = useId();
  const { account, isLoading, error, refetch } = useMyIdentityAccount();
  const { update, isUpdating, error: saveError } = useUpdateIdentityAccount();
  const [savingHarness, setSavingHarness] = useState<HarnessOption | null>(null);
  // The choice being saved shows at once; the account's answer replaces it.
  const [pending, setPending] = useState<Partial<Record<HarnessOption, string>>>({});
  // The tag the next save must carry: the last save's answer knows it before
  // the refetched account does. Each account read replaces it.
  const etag = useRef("");
  useEffect(() => {
    setPending({});
    etag.current = account?.metadata?.etag ?? "";
  }, [account]);

  const save = useCallback(
    async (harness: HarnessOption, modelId: string) => {
      if (!account) return;
      const { preference, path } = ACCOUNT_DEFAULT_MODELS[harness];
      setSavingHarness(harness);
      setPending((current) => ({ ...current, [harness]: modelId }));
      try {
        const saved = await update(
          {
            metadata: { id: account.metadata?.id ?? "", etag: etag.current },
            spec: { preferences: { [preference]: modelId } },
          },
          [path],
        );
        etag.current = saved.metadata?.etag ?? etag.current;
        refetch();
      } catch {
        // The hook holds the error; the section shows it, and the row goes
        // back to what is saved.
        setPending((current) => ({ ...current, [harness]: undefined }));
      } finally {
        setSavingHarness(null);
      }
    },
    [account, update, refetch],
  );

  return (
    <section
      aria-labelledby={headingId}
      className={cn(cardClasses({ flush: true }), className)}
    >
      <div className={cn(cardHeaderClasses(), "stg:flex-col stg:items-start stg:gap-1")}>
        <h2 id={headingId} className="stg:m-0 stg:text-sm stg:font-semibold stg:text-foreground">
          Your default models
        </h2>
        <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
          The model a new conversation starts on, for each engine, on every device and in the CLI. A pick in the
          composer wins for that conversation.
        </p>
      </div>
      {isLoading && !account ? (
        <LoadingRegion label="Loading your default models" className="stg:flex stg:flex-col stg:gap-2 stg:px-4 stg:py-3">
          <div className="stg:h-8 stg:animate-pulse stg:rounded stg:bg-muted-subtle" />
          <div className="stg:h-8 stg:animate-pulse stg:rounded stg:bg-muted-subtle" />
        </LoadingRegion>
      ) : error && !account ? (
        <ErrorMessage error={error} retry={refetch} className="stg:m-4" />
      ) : (
        <List bare>
          {HARNESS_OPTIONS.map((harness) => (
            <DefaultRow
              key={harness}
              harness={harness}
              value={pending[harness] ?? account?.spec?.preferences?.[ACCOUNT_DEFAULT_MODELS[harness].preference] ?? ""}
              saving={savingHarness === harness}
              disabled={isUpdating || !account}
              onChange={(modelId) => void save(harness, modelId)}
              readinessOf={readinessOf}
            />
          ))}
        </List>
      )}
      {saveError && (
        <FieldError className="stg:border-t stg:border-border stg:px-4 stg:py-2">
          {saveErrorMessage(saveError, "account")}
        </FieldError>
      )}
    </section>
  );
}

function DefaultRow({
  harness,
  value,
  saving,
  disabled,
  onChange,
  readinessOf,
}: {
  readonly harness: HarnessOption;
  readonly value: string;
  readonly saving: boolean;
  readonly disabled: boolean;
  readonly onChange: (modelId: string) => void;
  readonly readinessOf: ModelReadinessLookup;
}) {
  const selectId = useId();
  const descriptionId = useId();
  const statusId = useId();
  const { models, defaultModel, isLoading } = useModelRegistry({ harness });
  const isStale = value !== "" && !isLoading && !models.some((model) => model.modelId === value);
  const effective = value || defaultModel?.modelId || "";
  const readiness = effective === "" ? undefined : readinessOf(harness, effective);
  const status =
    readiness === undefined ? "" : readiness.availability.state === "missing" ? needsKeyLabel(readiness.provider) : "Ready";
  const statusText = saving ? "Saving…" : status;
  const statusTone = readiness?.availability.state === "missing" ? "stg:text-foreground" : "stg:text-muted-foreground";
  return (
    <ListRow
      name={
        <label htmlFor={selectId} className="stg:cursor-default">
          {HARNESS_META[harness].label}
        </label>
      }
      description={
        <>
          <span id={descriptionId}>{HARNESS_META[harness].description}</span>
          {/* On a phone the trailing slot has no room for the status, so it reads
              under the harness's line instead, wrapping rather than cut off
              (the trailing copy is hidden there); the trailing copy stays the
              select's description at every width. */}
          {statusText !== "" && (
            <span className={cn("stg:block stg:whitespace-normal stg:break-words stg:sm:hidden", statusTone)}>
              {statusText}
            </span>
          )}
        </>
      }
      trailing={
        <>
          <Select
            id={selectId}
            size="xs"
            value={value}
            onChange={(event) => onChange(event.target.value)}
            disabled={disabled || isLoading}
            aria-describedby={`${descriptionId} ${statusId}`}
            wrapperClassName="stg:w-56 stg:max-w-[40vw]"
          >
            <option value="">Platform default{defaultModel ? ` (${defaultModel.displayName})` : ""}</option>
            {isStale && <option value={value}>{value} (unavailable)</option>}
            {models.map((model) => (
              <option key={model.modelId} value={model.modelId}>
                {model.displayName || model.modelId}
              </option>
            ))}
          </Select>
          <span id={statusId} className={cn("stg:hidden stg:text-xs stg:sm:inline stg:sm:w-36", statusTone)}>
            {statusText}
          </span>
        </>
      }
    />
  );
}
