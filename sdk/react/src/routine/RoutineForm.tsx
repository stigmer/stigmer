"use client";

import { type FormEvent, useCallback, useId, useMemo, useRef, useState } from "react";
import { cn } from "@stigmer/design-tokens";
import {
  getUserMessage,
  type ResourceRef,
  type RunConfigInput,
} from "@stigmer/client";
import type { Routine } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/api_pb";
import { Popover } from "@base-ui/react/popover";
import { AgentPicker } from "../agent/AgentPicker.js";
import { AgentVersionField } from "../agent/where/AgentVersionPicker.js";
import { VaultPicker } from "../vault/VaultPicker.js";
import { RoutineEnvironmentField } from "./RoutineEnvironmentField.js";
import { useMyVault } from "../vault/useMyVault.js";
import { useGitHubConnection } from "../github/useGitHubConnection.js";
import { ModelSelector } from "../models/ModelSelector.js";
import { toProtoHarness, type HarnessOption } from "@stigmer/react-core";
import { toProtoServiceTier } from "@stigmer/react-core/internal";
import { type ServiceTierOption } from "@stigmer/react-core";
import { toProtoThinkingMode } from "@stigmer/react-core/internal";
import { type ThinkingModeOption } from "@stigmer/react-core";
import { Switch } from "../switch/Switch.js";
import { useStigmerPortalContainer } from "../portal-container.js";
import { useWorkspaceEntries } from "../workspace/useWorkspaceEntries.js";
import { WorkspaceEditor } from "../workspace/WorkspaceEditor.js";
import { FilePicker } from "../file/FilePicker.js";
import { CadenceField } from "./CadenceField.js";
import { TimeZoneField, browserTimeZone } from "./TimeZoneField.js";
import { useCreateRoutine } from "./useCreateRoutine.js";
import { cadenceToCron, validateCron, type CadencePreset } from "./cadence.js";
import { SpinnerIcon } from "../internal/SpinnerIcon.js";
import { useOrgSlugForId, useQualifiedSlug } from "../organization/useOrgRefs.js";
import { Button } from "../button/Button.js";
import type { RenderLink } from "../button/LinkButton.js";
import { isNameTaken } from "../internal/name-taken.js";
import { generateSlug } from "../internal/slug.js";
import { FIELD_HINT_CLASSES, FIELD_LABEL_CLASSES, FieldError, NameTaken, TextArea, TextInput, fieldControlClasses } from "../internal/form/index.js";
import { useAgent } from "../agent/useAgent.js";
import { useCheckPermissions } from "../grant/useCheckPermissions.js";
import { ErrorMessage } from "../error/ErrorMessage.js";
import { agentHasComputer, claudeNotOfferedCopy, routineNotApplyingCopy } from "../agent/computer.js";

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Props for {@link RoutineForm}. */
export interface RoutineFormProps {
  /**
   * Organization id (a slug is also accepted). Routines are org-local: the server requires the
   * target agent to live in this same org, which is the org the agent
   * picker searches.
   */
  readonly org: string;
  /** Fired with the created routine after a successful submit. */
  readonly onComplete?: (routine: Routine) => void;
  /** Fired when the user cancels. */
  readonly onCancel?: () => void;
  /**
   * The address of a routine of this organization, in the host's routing: when
   * the name is already taken, "Open it" links there. `ref.org` is `org` as
   * given. No link when omitted.
   */
  readonly routineHref?: (ref: ResourceRef) => string;
  /** Draws that link; a plain `<a>` when omitted. */
  readonly renderLink?: RenderLink;
  /**
   * The agent the form opens with picked, as on the agent's own Where it
   * runs (`org` its organization's id, as `org` takes it); still
   * changeable. Empty when omitted.
   */
  readonly agent?: { readonly org: string; readonly slug: string; readonly name?: string };
  /** Additional CSS class names for the root form element. */
  readonly className?: string;
}

/** invocation.proto pins AgentInvocation.message to 8192 characters. */
const MESSAGE_MAX_LEN = 8192;
/** Show the remaining-characters counter once within this margin. */
const MESSAGE_COUNTER_THRESHOLD = 500;

/**
 * Single-page form for creating a {@link Routine}.
 *
 * The form speaks the composer's vocabulary: a routine is
 * a saved run — which agent, what message, what workspace, which
 * harness and model, what budget — plus a cadence. It reuses the
 * composer's own pickers ({@link ModelSelector}, {@link WorkspaceEditor})
 * so the interactive and scheduled surfaces cannot drift, minus only
 * what unattended makes impossible (no local folders, no file uploads,
 * no approval-mode choice).
 *
 * For an agent without a computer (`AgentSpec.computer`), the workspace
 * and Environment fields are left out with one line saying why, and the
 * model picker is fixed to the Stigmer harness: the server would refuse a
 * repository, an Environment or the Claude harness for it.
 *
 * Enabled defaults to OFF, deliberately: it matches the proto/YAML
 * default (an omitted `enabled` is false) and the platform's
 * recommended practice — create staged-disabled, validate with
 * "Run now" on the detail page, then enable.
 *
 * The Version field says which version of the agent each run starts on:
 * the current one (the default), a tag, or one version
 * (`AgentVersionField`, the one picker every place that runs an agent
 * asks with). The server refuses a tag or hash the agent doesn't hold.
 *
 * A name the organization already has is refused, nothing existing changes,
 * and the form says so under Name with a link to the routine that has it
 * (`routineHref`).
 *
 * Creation only. Editing an existing routine must not flow through
 * this form's curated input — see the note on {@link useCreateRoutine}.
 *
 * The created routine names its organization by id; the console URL
 * carries the slug.
 *
 * @example
 * ```tsx
 * function NewRoutinePage({ onOpen }: { onOpen: (href: string) => void }) {
 *   const slugForOrg = useOrgSlugForId();
 *   return (
 *     <RoutineForm
 *       org="acme"
 *       routineHref={({ org, slug }) => `/library/routines/${slugForOrg(org)}/${slug}`}
 *       onComplete={(r) => onOpen(`/library/routines/${slugForOrg(r.metadata?.org ?? "")}/${r.metadata?.slug}`)}
 *       onCancel={() => onOpen("/library/routines")}
 *     />
 *   );
 * }
 * ```
 */
export function RoutineForm({
  org,
  onComplete,
  onCancel,
  routineHref,
  renderLink,
  agent: initialAgent,
  className,
}: RoutineFormProps) {
  const slugForOrg = useOrgSlugForId();
  const qualifiedSlug = useQualifiedSlug();
  const baseId = useId();
  const { create, isCreating, error, clearError } = useCreateRoutine();
  // A name the organization already has is the Name field's to fix, said
  // under it; any other refusal is the form's, said above its acts.
  const nameTaken = !isCreating && isNameTaken(error) ? error : null;
  const nameRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState("");
  const [agentRef, setAgentRef] = useState<ResourceRef | null>(
    initialAgent !== undefined ? { org: initialAgent.org, slug: initialAgent.slug } : null,
  );
  const [agentName, setAgentName] = useState<string | null>(initialAgent?.name ?? null);
  // The version each run starts on: empty for the agent's current one.
  const [agentVersion, setAgentVersion] = useState("");
  const [message, setMessage] = useState("");
  const [cadence, setCadence] = useState<CadencePreset>({
    kind: "daily",
    hour: 9,
    minute: 0,
  });
  const [timeZone, setTimeZone] = useState(browserTimeZone);
  const [enabled, setEnabled] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  // A fire uses only the vaults the routine names.
  // Its creator's own My vault is named by default (the one surface that
  // may name it), until the creator edits the list.
  const myVault = useMyVault(org);
  const [vaultPick, setVaults] = useState<ResourceRef[] | null>(null);
  const myVaultSlug = myVault.vault?.metadata?.slug ?? "";
  const vaults = useMemo<ResourceRef[]>(
    () => vaultPick ?? (myVaultSlug !== "" ? [{ org, slug: myVaultSlug }] : []),
    [vaultPick, myVaultSlug, org],
  );
  // The routine's own Environment; left empty, each fire takes the
  // agent's default, else the organization's.
  const [environmentRef, setEnvironmentRef] = useState<ResourceRef | undefined>(undefined);

  // Engine & model are one atomic choice: picking a model pins BOTH the
  // harness and the model (the registry scopes models per harness, so a
  // model without its harness is meaningless). Empty model = nothing
  // pinned = the platform defaults apply to both. Browsing harnesses in
  // the popover without picking a model pins nothing.
  const [modelName, setModelName] = useState("");
  const [modelHarness, setModelHarness] = useState<HarnessOption>("stigmer");
  // Service tier is scoped by the model choice (#357): the ModelSelector
  // renders the fast-tier switch only while the selected model's registry
  // entry prices a fast variant. An active fast tier survives switches
  // between fast-capable models and resets only when a model without one
  // is picked. No model pinned = no tier pinned (fast requires a model,
  // and the form's reset button clears both).
  const [serviceTier, setServiceTier] = useState<ServiceTierOption>("standard");
  // Thinking mode: the tier's #772 twin, capability-scoped the same way.
  const [thinkingMode, setThinkingMode] = useState<ThinkingModeOption>("disabled");

  const [budgetUsd, setBudgetUsd] = useState("");

  // Workspace the fresh per-fire session clones — git sources only
  // (write-time validated server-side: no client is connected at fire
  // time to serve a local folder). The GitHub repo picker lights up
  // when the user already has a connection; otherwise the editor's
  // manual URL+branch input applies, with no OAuth flow forced into
  // this form.
  const workspace = useWorkspaceEntries();
  const gitHub = useGitHubConnection(org);

  // Library Files every run is handed: each fire's conversation makes its
  // own copy, found under .stigmer/uploads/ at the File's name (a file
  // entry carries no name and, here, no mount path: the server's default).
  const [fileIds, setFileIds] = useState<string[]>([]);

  const trimmedName = name.trim();
  const trimmedMessage = message.trim();
  const cron = cadenceToCron(cadence).trim();
  const cronValid = cron !== "" && validateCron(cron) === null;

  // Creating a routine asks to change the agent it names, so the agent
  // picked is asked once (closed: no answer yet holds Create, no answer is a
  // no) and a person who may not change it is told under the field, before
  // they fill in the rest.
  const {
    agent: pickedAgent,
    isLoading: pickedAgentLoading,
    refetch: refetchPickedAgent,
  } = useAgent(agentRef?.org ?? null, agentRef?.slug ?? null);
  const pickedAgentId = pickedAgent?.metadata?.id ?? "";
  // An agent without a computer takes no repositories and no Environment,
  // and runs on Stigmer alone: those fields are left out, saying why.
  const pickedHasComputer = agentHasComputer(pickedAgent?.spec);
  const pickedAgentName = agentName ?? agentRef?.slug;
  const agentEdit = useCheckPermissions(
    pickedAgentId === "" ? null : { kind: "agent", id: pickedAgentId },
    ["can_edit"],
    { fail: "closed" },
  ).can_edit;
  const agentEditDenied = pickedAgentId !== "" && !agentEdit.isLoading && !agentEdit.allowed;
  // The picked agent couldn't be read (a failed read, or it is gone), so
  // nothing can be asked about it: Create stays held, and the field says why.
  const agentUnread = agentRef !== null && !pickedAgentLoading && pickedAgentId === "";

  const canSubmit =
    trimmedName !== "" &&
    agentRef !== null &&
    agentEdit.allowed &&
    trimmedMessage !== "" &&
    cronValid &&
    !isCreating;

  const handleAgentChange = useCallback((ref: ResourceRef | null) => {
    setAgentRef(ref);
    if (ref === null) setAgentName(null);
    // Another agent's tags and versions are its own.
    setAgentVersion("");
    setPickerOpen(false);
  }, []);

  const handleSubmit = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      if (!canSubmit || !agentRef) return;

      clearError();
      const runConfig = buildRunConfig(modelName, budgetUsd, serviceTier, thinkingMode);
      try {
        const routine = await create({
          name: trimmedName,
          org,
          cron,
          timeZone,
          enabled,
          agent: {
            agentRef: agentVersion !== "" ? { ...agentRef, version: agentVersion } : agentRef,
            message: trimmedMessage,
            // The harness travels with the model it was picked under;
            // no model means no harness — the platform defaults apply.
            ...(modelName !== ""
              ? { harness: toProtoHarness(pickedHasComputer ? modelHarness : "stigmer") }
              : {}),
            ...((pickedHasComputer && workspace.hasEntries) || fileIds.length > 0
              ? {
                  resources: [
                    ...(pickedHasComputer ? workspace.toInput() : []),
                    ...fileIds.map((fileId) => ({ file: { fileId } })),
                  ],
                }
              : {}),
            ...(vaults.length > 0 ? { vaults } : {}),
            ...(pickedHasComputer && environmentRef ? { environmentRef } : {}),
            ...(runConfig ? { runConfig } : {}),
          },
        });
        onComplete?.(routine);
      } catch {
        // error state is managed by useCreateRoutine
      }
    },
    [
      canSubmit,
      agentRef,
      agentVersion,
      clearError,
      create,
      trimmedName,
      org,
      cron,
      timeZone,
      enabled,
      trimmedMessage,
      vaults,
      environmentRef,
      pickedHasComputer,
      modelName,
      modelHarness,
      serviceTier,
      thinkingMode,
      budgetUsd,
      workspace,
      fileIds,
      onComplete,
    ],
  );

  const remaining = MESSAGE_MAX_LEN - message.length;

  return (
    <form
      onSubmit={handleSubmit}
      className={cn("stg:max-w-2xl stg:flex stg:flex-col stg:gap-5", className)}
      aria-label="New routine"
    >
      {/* Name */}
      <div className="stg:flex stg:flex-col stg:gap-1">
        <label htmlFor={`${baseId}-name`} className={labelClasses}>
          Name
        </label>
        <TextInput
          ref={nameRef}
          id={`${baseId}-name`}
          type="text"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            // The sentence names the name that was sent.
            if (nameTaken) clearError();
          }}
          placeholder="e.g. daily-fee-reminders"
          disabled={isCreating}
          autoFocus
          required
          invalid={nameTaken !== null}
          aria-describedby={nameTaken ? `${baseId}-name-error` : undefined}
        />
        {nameTaken && (
          <NameTaken
            id={`${baseId}-name-error`}
            kind="routine"
            org={slugForOrg(org)}
            slug={generateSlug(trimmedName)}
            error={nameTaken}
            field={nameRef}
            href={routineHref?.({ org, slug: generateSlug(trimmedName) })}
            renderLink={renderLink}
          />
        )}
      </div>

      {/* Target agent */}
      <div className="stg:flex stg:flex-col stg:gap-1">
        <span id={`${baseId}-agent-label`} className={labelClasses}>
          Agent to run
        </span>
        <Popover.Root open={pickerOpen} onOpenChange={setPickerOpen}>
          <Popover.Trigger
            disabled={isCreating}
            aria-labelledby={`${baseId}-agent-label`}
            aria-invalid={agentEditDenied || agentUnread || undefined}
            aria-describedby={agentEditDenied || agentUnread ? `${baseId}-agent-error` : undefined}
            className={cn(
              fieldControlClasses({ invalid: agentEditDenied || agentUnread }),
              "stg:flex stg:items-center stg:justify-between stg:gap-2 stg:text-left",
              "stg:focus-visible:outline-none stg:focus-visible:ring-1 stg:focus-visible:ring-ring",
              "stg:disabled:pointer-events-none stg:disabled:opacity-50",
              agentRef ? "stg:text-foreground" : "stg:text-muted-foreground",
            )}
          >
            <span className="stg:truncate">
              {agentRef
                ? (agentName ?? qualifiedSlug(agentRef.org, agentRef.slug))
                : "Choose an agent…"}
            </span>
            <ChevronIcon />
          </Popover.Trigger>
          <AgentPickerPopup
            org={org}
            value={agentRef}
            onChange={handleAgentChange}
            onDisplayNameResolved={(_key, resolvedName) =>
              setAgentName(resolvedName)
            }
            disabled={isCreating}
          />
        </Popover.Root>
        {agentEditDenied ? (
          <FieldError id={`${baseId}-agent-error`}>
            You can&rsquo;t change {agentName ?? agentRef?.slug}, so you can&rsquo;t schedule it. Pick an agent you may change, or ask its owner.
          </FieldError>
        ) : agentUnread ? (
          <div className="stg:flex stg:items-center stg:gap-2">
            <FieldError id={`${baseId}-agent-error`}>
              Couldn&rsquo;t check whether you may change {agentName ?? agentRef?.slug}, so Create waits.
            </FieldError>
            <Button variant="ghost" size="xs" onClick={refetchPickedAgent} disabled={isCreating}>
              Try again
            </Button>
          </div>
        ) : (
        <p className={hintClasses}>
          Each run starts this agent unattended in a fresh session. Only
          agents in <span className="stg:font-medium stg:text-foreground">{slugForOrg(org)}</span> can be
          scheduled.
        </p>
        )}
      </div>

      {/* Version */}
      {agentRef !== null && (
        <div className="stg:flex stg:flex-col stg:gap-1">
          <span id={`${baseId}-version-label`} className={labelClasses}>
            Version
          </span>
          <AgentVersionField
            agentOrg={agentRef.org}
            agentSlug={agentRef.slug}
            value={agentVersion}
            onChange={setAgentVersion}
            label="Version"
            disabled={isCreating}
          />
          <p className={hintClasses}>Each run starts on the version you pick.</p>
        </div>
      )}

      {/* Message */}
      <div className="stg:flex stg:flex-col stg:gap-1">
        <label htmlFor={`${baseId}-message`} className={labelClasses}>
          Message
        </label>
        <TextArea
          id={`${baseId}-message`}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="The instruction the agent receives on every run. Write it for a run with nobody watching."
          disabled={isCreating}
          required
          rows={5}
          maxLength={MESSAGE_MAX_LEN}
          className="stg:resize-y"
        />
        {remaining <= MESSAGE_COUNTER_THRESHOLD && (
          <p className={hintClasses}>{remaining} characters left</p>
        )}
      </div>

      {/* Cadence */}
      <div className="stg:flex stg:flex-col stg:gap-1">
        <span className={labelClasses}>Runs</span>
        <CadenceField
          value={cadence}
          onChange={setCadence}
          timeZone={timeZone}
          disabled={isCreating}
        />
      </div>

      {/* The rest is optional: what each run reads, the keys it uses, its
          sandbox, its model, its spend and its clock. */}
      <div className="stg:flex stg:flex-col stg:gap-5 stg:border-t stg:border-border-muted stg:pt-5">
        <h2 className="stg:m-0 stg:text-sm stg:font-semibold stg:text-foreground">Optional</h2>
      {!pickedHasComputer && (
        <p className={hintClasses}>{routineNotApplyingCopy(pickedAgentName)}</p>
      )}

      {/* Workspace — what each fire's fresh session operates on.
          Git sources only; the server refuses local
          folders at write time because no client is connected when a
          schedule fires. */}
      {pickedHasComputer && (
      <div className="stg:flex stg:flex-col stg:gap-1">
        <span className={labelClasses}>
          Workspace{" "}
          <span className="stg:font-normal stg:text-muted-foreground">(optional)</span>
        </span>
        <WorkspaceEditor
          workspace={workspace}
          gitHubConnection={gitHub.isConnected ? gitHub : undefined}
          enableGitHub
          enableLocal={false}
          disabled={isCreating}
        />
        <p className={hintClasses}>
          Each run clones these repositories fresh. Private repositories need
          a <code className="stg:font-mono">github.com</code> login in one of
          this routine&rsquo;s vaults.
        </p>
      </div>
      )}

      {/* Files — Library Files each run is handed, found under
          .stigmer/uploads/ by name. */}
      <div className="stg:flex stg:flex-col stg:gap-1">
        <span className={labelClasses}>
          Files{" "}
          <span className="stg:font-normal stg:text-muted-foreground">(optional)</span>
        </span>
        <FilePicker org={org} value={fileIds} onChange={setFileIds} disabled={isCreating} />
        <p className={hintClasses}>
          Every run gets its own copy of these files in{" "}
          <code className="stg:font-mono">.stigmer/uploads/</code>.
        </p>
      </div>

      {/* Vaults — how a tool-using agent becomes schedulable. A fire has
          no person, so these are all it uses; the creator's own My vault
          is the one surface-attachable personal vault. */}
      <div className="stg:flex stg:flex-col stg:gap-1">
        <span id={`${baseId}-env-label`} className={labelClasses}>
          Vaults <span className="stg:font-normal stg:text-muted-foreground">(optional)</span>
        </span>
        <VaultPicker
          org={org}
          value={vaults}
          onChange={setVaults}
          disabled={isCreating}
          allowMyVault
        />
        <p className={hintClasses}>
          The keys and logins every run uses. Without them, an agent whose
          tools need a key is refused every run, naming the key.
        </p>
      </div>

      {/* Environment — the packages and network every fire's sandbox
          gets. Empty takes the agent's default, else the organization's. */}
      {pickedHasComputer && (
      <div className="stg:flex stg:flex-col stg:gap-1">
        <span className={labelClasses}>
          Environment <span className="stg:font-normal stg:text-muted-foreground">(optional)</span>
        </span>
        <RoutineEnvironmentField
          org={org}
          agentRef={agentRef}
          value={environmentRef}
          onChange={setEnvironmentRef}
          disabled={isCreating}
        />
        <p className={hintClasses}>
          The packages and network every run&rsquo;s sandbox gets.
        </p>
      </div>
      )}

      {/* Engine & model — the composer's own picker,
          replacing the free-text model box whose typos surfaced as
          fire-time failures. Nothing is pinned until a model is picked. */}
      <div className="stg:flex stg:flex-col stg:gap-1">
        <span className={labelClasses}>
          Engine and model{" "}
          <span className="stg:font-normal stg:text-muted-foreground">(optional)</span>
        </span>
        <div className="stg:flex stg:items-center stg:gap-2">
          <ModelSelector
            value={modelName}
            onValueChange={setModelName}
            {...(pickedHasComputer
              ? { initialHarness: modelHarness, onHarnessChange: setModelHarness }
              : { harness: "stigmer" as const, harnessNote: claudeNotOfferedCopy(pickedAgentName) })}
            serviceTier={serviceTier}
            onServiceTierChange={setServiceTier}
            thinkingMode={thinkingMode}
            onThinkingModeChange={setThinkingMode}
            placeholderLabel="Platform default"
            disabled={isCreating}
          />
          {modelName !== "" && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                setModelName("");
                setServiceTier("standard");
                setThinkingMode("disabled");
              }}
              disabled={isCreating}
            >
              Reset to platform default
            </Button>
          )}
        </div>
        <p className={hintClasses}>
          Runs use the platform&rsquo;s default unless you pick one. Picking a
          model pins the engine it belongs to.
        </p>
      </div>

      {/* Budget — the one run bound that matters for an unattended
          surface: nobody is watching a 3 AM fire. Clamped
          by the platform profile; tool-round bounds stay API-only. */}
      <div className="stg:flex stg:flex-col stg:gap-1">
        <label htmlFor={`${baseId}-budget`} className={labelClasses}>
          Budget per run (USD){" "}
          <span className="stg:font-normal stg:text-muted-foreground">(optional)</span>
        </label>
        <TextInput
          id={`${baseId}-budget`}
          type="number"
          min="0"
          step="any"
          value={budgetUsd}
          onChange={(e) => setBudgetUsd(e.target.value)}
          placeholder="Platform default"
          disabled={isCreating}
          className="stg:sm:max-w-48"
        />
        <p className={hintClasses}>
          Each run stops when it reaches this spend. You can lower the
          platform&rsquo;s cap, never raise it.
        </p>
      </div>

      {/* Time zone */}
      <div className="stg:flex stg:flex-col stg:gap-1">
        <label htmlFor={`${baseId}-tz`} className={labelClasses}>
          Time zone
        </label>
        <TimeZoneField
          id={`${baseId}-tz`}
          value={timeZone}
          onChange={setTimeZone}
          disabled={isCreating}
        />
      </div>

      {/* Enabled */}
      <div className="stg:flex stg:items-start stg:gap-3">
        <Switch
          id={`${baseId}-enabled`}
          checked={enabled}
          onCheckedChange={setEnabled}
          disabled={isCreating}
          aria-labelledby={`${baseId}-enabled-label`}
        />
        <div className="stg:flex stg:flex-col stg:gap-0.5">
          <label
            id={`${baseId}-enabled-label`}
            htmlFor={`${baseId}-enabled`}
            className={labelClasses}
          >
            Turn it on now
          </label>
          <p className={hintClasses}>
            Leave off to create it staged: try it with Run now on its page,
            then turn it on there.
          </p>
        </div>
      </div>

      </div>

      {error && !nameTaken && <ErrorMessage error={error} title="Couldn't create the routine." />}

      <div className="stg:flex stg:items-center stg:gap-2">
        <Button type="submit" disabled={!canSubmit} icon={isCreating ? <SpinnerIcon size={14} /> : undefined}>
          Create routine
        </Button>

        {onCancel && (
          <Button variant="ghost" onClick={onCancel} disabled={isCreating}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Private helpers
// ---------------------------------------------------------------------------

const labelClasses = FIELD_LABEL_CLASSES;
const hintClasses = FIELD_HINT_CLASSES;

/**
 * Assemble a {@link RunConfigInput} from the model choice and budget, or
 * `undefined` when both are unset — an all-empty run_config carries no meaning,
 * and omitting it keeps the routine on the platform defaults (the server's own
 * "empty = inherit" contract). Non-numeric or negative budgets are dropped
 * rather than sent; the proto's `gte = 0` constraint would reject them anyway,
 * and a blank field must not become a zero override. `max_tool_rounds` is
 * deliberately not collected here — an implementation knob, not a user concept;
 * API-reachable for operators.
 */
function buildRunConfig(
  modelName: string,
  budgetUsd: string,
  serviceTier: ServiceTierOption,
  thinkingMode: ThinkingModeOption,
): RunConfigInput | undefined {
  const model = modelName.trim();
  const cost = Number.parseFloat(budgetUsd);

  const config: RunConfigInput = {};
  if (model !== "") config.modelName = model;
  if (Number.isFinite(cost) && cost > 0) config.maxCostUsd = cost;
  // Carried only when the user actively chose fast AND pinned a model
  // (fast is a per-model price; the server refuses it without one). An
  // untouched tier stays absent — unspecified-vs-explicit is a
  // load-bearing usage-record distinction (#357).
  if (serviceTier === "fast" && model !== "") {
    config.serviceTier = toProtoServiceTier(serviceTier);
  }
  // The tier's #772 twin: thinking is a per-model capability, same
  // only-explicit-enabled + requires-a-model contract.
  if (thinkingMode === "enabled" && model !== "") {
    config.thinkingMode = toProtoThinkingMode(thinkingMode);
  }

  return Object.keys(config).length > 0 ? config : undefined;
}

function AgentPickerPopup({
  org,
  value,
  onChange,
  onDisplayNameResolved,
  disabled,
}: {
  readonly org: string;
  readonly value: ResourceRef | null;
  readonly onChange: (ref: ResourceRef | null) => void;
  readonly onDisplayNameResolved: (key: string, name: string) => void;
  readonly disabled?: boolean;
}) {
  const portalContainer = useStigmerPortalContainer();
  return (
    <Popover.Portal container={portalContainer}>
      <Popover.Positioner sideOffset={4} align="start">
        <Popover.Popup
          className={cn(
            "stg:z-popover stg:overflow-x-hidden stg:overflow-y-auto stg:rounded-lg stg:border stg:border-border",
            "stg:bg-popover stg:p-3 stg:text-popover-foreground stg:shadow-md",
            "stg:max-h-[60vh]",
          )}
        >
          <AgentPicker
            org={org}
            value={value}
            onChange={onChange}
            onDisplayNameResolved={onDisplayNameResolved}
            disabled={disabled}
          />
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  );
}

function ChevronIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="stg:shrink-0 stg:text-muted-foreground"
      aria-hidden="true"
    >
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

