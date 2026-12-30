"use client";

/**
 * The "Run defaults" section of the agent detail view: the engine and
 * model a conversation on the agent runs when nobody picks one, with that
 * model's speed tier and thinking, and a per-message cost cap.
 *
 * The engine and model are picked together, the composer's pairing: the
 * engine with the engine selector, the model with the model selector
 * locked to that engine, because a model name belongs to one engine (the
 * server refuses a model with no engine, or one its engine does not
 * list). An engine alone is valid: a new conversation starts on it, and
 * the engine's own default model runs. Tier and thinking ride the model
 * (the server refuses them without one), so clearing the model clears
 * them, and picking one that lacks Fast or thinking turns it off, the
 * model selector's rule (a stale tier is refused at create, #357): what
 * is shown is what is saved. The tool-round and tool-result bounds are API-only: shown when
 * set, never edited here, and carried through a save untouched.
 *
 * The editor is drawn as the agent page's other editors are: the engine
 * and model side by side, then speed and thinking as their own switches,
 * shown once a model that offers them is picked, then the cost cap. A save
 * writes `spec.run_config` and `spec.harness` together through the host's
 * `onSave`, with the shared save foot (saving, kept changing, refused).
 *
 * Pinned by `__tests__/AgentRunDefaultsSection.test.tsx`.
 */

import { useState, type ReactNode } from "react";
import type { AgentSpec } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/spec_pb";
import type { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import {
  ServiceTier,
  ThinkingMode,
} from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import type { RunConfigInput } from "@stigmer/client";
import { Section } from "../resource-detail/Section.js";
import { HarnessSelector } from "../models/HarnessSelector.js";
import { ModelSelector } from "../models/ModelSelector.js";
import { useModelRegistry } from "../models/useModelRegistry.js";
import { toProtoHarness, type HarnessOption } from "@stigmer/react-core";
import { HARNESS_META } from "@stigmer/react-core/internal";
import type { ServiceTierOption } from "@stigmer/react-core";
import { thinkingLocked, thinkingSelectable } from "@stigmer/react-core";
import { type ThinkingModeOption } from "@stigmer/react-core";
import { agentHarnessOf } from "./run-defaults.js";
import { agentHasComputer, claudeNotOfferedCopy, harnessesFor } from "./computer.js";
import { Button } from "../button/Button.js";
import { ChoiceGroup, Field, TextInput } from "../internal/form/index.js";
import { FAST_SERVICE_TIER } from "@stigmer/react-core/internal";
import { EditorFoot, type SaveTrouble } from "./editors/EditorFoot.js";

/** What a save writes: the two spec fields, together. */
export interface AgentRunDefaultsSave {
  /** `AgentSpec.harness`; `undefined` names no engine. */
  readonly harness: Harness | undefined;
  /** `AgentSpec.run_config`; `undefined` when nothing is set. */
  readonly runConfig: RunConfigInput | undefined;
}

/** Props for {@link AgentRunDefaultsSection}. */
export interface AgentRunDefaultsSectionProps {
  readonly spec: AgentSpec | undefined;
  readonly editable: boolean;
  readonly isSaving: boolean;
  /** The server's message for the last failed save of this section. */
  readonly error?: string;
  /** The last failed save, with its kind (stale, kept changing, refused). */
  readonly trouble?: SaveTrouble | null;
  /** Persist both fields; resolves `true` on success. */
  readonly onSave: (save: AgentRunDefaultsSave) => Promise<boolean>;
  /** Called when editing starts, so a stale error from an earlier attempt clears. */
  readonly onEditStart?: () => void;
  /** Open in the editor when it mounts: an empty part's Add, on the agent's overview, opened it. */
  readonly startOpen?: boolean;
  /** Called when an editor opened with `startOpen` closes. */
  readonly onClose?: () => void;
}

/**
 * Shows an agent's run defaults, and edits them when `editable`.
 *
 * @example
 * ```tsx
 * <AgentRunDefaultsSection
 *   spec={agent.spec}
 *   editable
 *   isSaving={isUpdating}
 *   onSave={({ harness, runConfig }) => saveFields("runConfig", { harness, runConfig })}
 * />
 * ```
 */
export function AgentRunDefaultsSection({
  spec,
  editable,
  isSaving,
  error,
  trouble,
  onSave,
  onEditStart,
  startOpen = false,
  onClose,
}: AgentRunDefaultsSectionProps) {
  const [isEditing, setEditing] = useState(startOpen);
  const setIsEditing = (next: boolean) => {
    setEditing(next);
    if (!next) onClose?.();
  };
  const hasDefaults = agentHarnessOf(spec) !== undefined || spec?.runConfig !== undefined;
  if (!editable && !hasDefaults) return null;

  const startEdit = () => {
    onEditStart?.();
    setIsEditing(true);
  };

  return (
    <Section
      title="Run defaults"
      onEdit={editable && !isEditing ? startEdit : undefined}
    >
      {isEditing ? (
        <RunDefaultsEditor
          spec={spec}
          isSaving={isSaving}
          error={error}
          trouble={trouble}
          onCancel={() => setIsEditing(false)}
          onSave={async (save) => {
            const ok = await onSave(save);
            if (ok) setIsEditing(false);
          }}
        />
      ) : (
        <RunDefaultsSummary spec={spec} />
      )}
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Read view
// ---------------------------------------------------------------------------

function RunDefaultsSummary({ spec }: { readonly spec: AgentSpec | undefined }) {
  const engine = agentHarnessOf(spec);
  const config = spec?.runConfig;
  const { getModel } = useModelRegistry({ harness: engine });
  const modelName = config?.modelName ?? "";
  const model = modelName !== "" ? getModel(modelName) : undefined;

  return (
    <dl className="stg:grid stg:grid-cols-[auto_1fr] stg:gap-x-4 stg:gap-y-1.5 stg:text-sm">
      <SummaryRow label="Engine">
        {engine ? HARNESS_META[engine].label : "None (the conversation's engine)"}
      </SummaryRow>
      <SummaryRow label="Model">
        {modelName !== "" ? (model?.displayName ?? modelName) : "None (the engine's default)"}
      </SummaryRow>
      {modelName !== "" && (
        <>
          <SummaryRow label="Speed">
            {config?.serviceTier === ServiceTier.FAST ? "Fast" : "Standard"}
          </SummaryRow>
          <SummaryRow label="Thinking">
            {config?.thinkingMode === ThinkingMode.ENABLED ? "On" : "Off"}
          </SummaryRow>
        </>
      )}
      <SummaryRow label="Cost cap">
        {config && config.maxCostUsd > 0 ? `$${config.maxCostUsd.toFixed(2)} a message` : "None"}
      </SummaryRow>
      {config && config.maxToolRounds > 0 && (
        <SummaryRow label="Tool rounds">{`At most ${config.maxToolRounds} per message`}</SummaryRow>
      )}
      {config && config.maxToolResultChars > 0 && (
        <SummaryRow label="Tool result size">
          {`At most ${config.maxToolResultChars.toLocaleString()} characters`}
        </SummaryRow>
      )}
    </dl>
  );
}

function SummaryRow({
  label,
  children,
}: {
  readonly label: string;
  readonly children: React.ReactNode;
}) {
  return (
    <>
      <dt className="stg:text-xs stg:text-muted-foreground">{label}</dt>
      <dd className="stg:text-foreground">{children}</dd>
    </>
  );
}

// ---------------------------------------------------------------------------
// Edit view
// ---------------------------------------------------------------------------

function RunDefaultsEditor({
  spec,
  isSaving,
  error,
  trouble,
  onCancel,
  onSave,
}: {
  readonly spec: AgentSpec | undefined;
  readonly isSaving: boolean;
  readonly error?: string;
  readonly trouble?: SaveTrouble | null;
  readonly onCancel: () => void;
  readonly onSave: (save: AgentRunDefaultsSave) => Promise<void>;
}) {
  const stored = spec?.runConfig;
  const [engine, setEngine] = useState<HarnessOption | undefined>(agentHarnessOf(spec));
  const [modelName, setModelName] = useState(stored?.modelName ?? "");
  const [serviceTier, setServiceTier] = useState<ServiceTierOption>(
    stored?.serviceTier === ServiceTier.FAST ? "fast" : "standard",
  );
  const [thinkingMode, setThinkingMode] = useState<ThinkingModeOption>(
    stored?.thinkingMode === ThinkingMode.ENABLED ? "enabled" : "disabled",
  );
  const [costCap, setCostCap] = useState(
    stored && stored.maxCostUsd > 0 ? String(stored.maxCostUsd) : "",
  );
  const { getModel } = useModelRegistry({ harness: engine });

  const clearModel = () => {
    setModelName("");
    setServiceTier("standard");
    setThinkingMode("disabled");
  };
  // A model that lacks Fast or thinking turns it off, as the model
  // selector does; it survives a switch between models that offer it.
  const chooseModel = (next: string) => {
    setModelName(next);
    const model = getModel(next);
    if (model && !model.serviceTiers.includes(FAST_SERVICE_TIER)) setServiceTier("standard");
    if (model && !thinkingSelectable(model)) setThinkingMode("disabled");
  };
  // A model belongs to one engine: another engine starts with none.
  const changeEngine = (next: HarnessOption | undefined) => {
    if (next !== engine) clearModel();
    setEngine(next);
  };

  const cost = Number.parseFloat(costCap);
  const costValid = costCap.trim() === "" || (Number.isFinite(cost) && cost > 0);

  const handleSave = () => {
    const model = engine !== undefined ? modelName.trim() : "";
    const picked = model !== "" ? getModel(model) : undefined;
    // What the model selector shows is what is saved: a model that always
    // thinks shows thinking on, so it is saved on.
    const thinkingOn =
      model !== "" && (thinkingMode === "enabled" || (picked !== undefined && thinkingLocked(picked)));
    const config: RunConfigInput = {
      ...(model !== "" ? { modelName: model } : {}),
      ...(model !== "" && serviceTier === "fast" ? { serviceTier: ServiceTier.FAST } : {}),
      ...(thinkingOn ? { thinkingMode: ThinkingMode.ENABLED } : {}),
      ...(costCap.trim() !== "" ? { maxCostUsd: cost } : {}),
      // API-only bounds ride through untouched.
      ...(stored && stored.maxToolRounds > 0 ? { maxToolRounds: stored.maxToolRounds } : {}),
      ...(stored && stored.maxToolResultChars > 0
        ? { maxToolResultChars: stored.maxToolResultChars }
        : {}),
    };
    void onSave({
      harness: engine !== undefined ? toProtoHarness(engine) : undefined,
      runConfig: Object.keys(config).length > 0 ? config : undefined,
    });
  };

  const picked = engine !== undefined && modelName !== "" ? getModel(modelName) : undefined;
  const offersFast = picked?.serviceTiers.includes(FAST_SERVICE_TIER) ?? false;
  const offersThinking = picked?.thinkingCapable ?? false;
  const locked = picked !== undefined && thinkingLocked(picked);

  return (
    <div className="stg:flex stg:flex-col stg:gap-4">
      <p className="stg:m-0 stg:text-sm stg:text-muted-foreground">
        What a new conversation with it starts with. The person starting one can still change them.
      </p>
      <div className="stg:flex stg:flex-col stg:gap-4 stg:@min-[37rem]/detail:flex-row stg:@min-[37rem]/detail:items-start">
        <Labelled label="Engine" hint="What runs each conversation.">
          {engine === undefined ? (
            <div>
              <Button variant="outline" size="xs" onClick={() => changeEngine("stigmer")} disabled={isSaving} className="stg:border-dashed">
                Choose an engine
              </Button>
            </div>
          ) : (
            <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-2">
              <HarnessSelector value={engine} onValueChange={changeEngine} options={harnessesFor(spec)} disabled={isSaving} />
              <Button variant="ghost" size="xs" onClick={() => changeEngine(undefined)} disabled={isSaving}>
                No engine
              </Button>
            </div>
          )}
          {!agentHasComputer(spec) && <span className="stg:text-xs stg:text-muted-foreground">{claudeNotOfferedCopy()}</span>}
        </Labelled>
        {engine !== undefined && (
          <Labelled label="Model" hint="The models this engine runs.">
            <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-2">
              <ModelSelector value={modelName} onValueChange={chooseModel} harness={engine} placeholderLabel="Engine default model" disabled={isSaving} />
              {modelName !== "" && (
                <Button variant="ghost" size="xs" onClick={clearModel} disabled={isSaving}>
                  Clear model
                </Button>
              )}
            </div>
          </Labelled>
        )}
      </div>
      {/* Speed and thinking are saved with a model, so they show once one that offers them is picked. */}
      {(offersFast || offersThinking) && (
        <div className="stg:flex stg:flex-col stg:gap-4 stg:@min-[37rem]/detail:flex-row stg:@min-[37rem]/detail:items-start">
          {offersFast && (
            <Labelled label="Speed" hint="Fast costs more.">
              <ChoiceGroup
                aria-label="Speed"
                size="xs"
                value={serviceTier}
                onChange={setServiceTier}
                options={[
                  { value: "standard" as const, label: "Standard" },
                  { value: "fast" as const, label: "Fast" },
                ]}
                disabled={isSaving}
                className="stg:self-start"
              />
            </Labelled>
          )}
          {offersThinking && (
            <Labelled label="Thinking" hint={locked ? "This model always thinks." : "Slower, often better on hard work."}>
              <ChoiceGroup
                aria-label="Thinking"
                size="xs"
                value={locked ? "enabled" : thinkingMode}
                onChange={setThinkingMode}
                options={[
                  { value: "disabled" as const, label: "Off" },
                  { value: "enabled" as const, label: "On" },
                ]}
                disabled={isSaving || locked}
                className="stg:self-start"
              />
            </Labelled>
          )}
        </div>
      )}
      <Field label="Cost cap per message" hint="A message stops when it reaches this spend." error={costValid ? undefined : "The cost cap must be a positive number, or empty for no cap."}>
        <TextInput
          type="number"
          min="0"
          step="any"
          value={costCap}
          onChange={(e) => setCostCap(e.target.value)}
          placeholder="No cap"
          disabled={isSaving}
          className="stg:@min-[37rem]/detail:max-w-40"
        />
      </Field>
      <EditorFoot
        submitLabel="Save"
        onSubmit={handleSave}
        onCancel={onCancel}
        busy={isSaving}
        submitDisabled={!costValid}
        trouble={trouble ?? (error !== undefined ? { kind: "refused", message: error } : null)}
      />
    </div>
  );
}

/** A label over a control the form's Field can't wire (the engine and model menus), and its hint. */
function Labelled({ label, hint, children }: { readonly label: string; readonly hint: string; readonly children: ReactNode }) {
  return (
    <div className="stg:flex stg:min-w-0 stg:flex-1 stg:flex-col stg:gap-1.5">
      <span className="stg:text-xs stg:font-medium stg:text-foreground">{label}</span>
      {children}
      <span className="stg:text-xs stg:text-muted-foreground">{hint}</span>
    </div>
  );
}
