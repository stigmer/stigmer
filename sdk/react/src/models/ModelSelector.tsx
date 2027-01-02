"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { Ban, KeyRound, type LucideIcon } from "lucide-react";
import { cn } from "@stigmer/design-tokens";
import { useStigmerPortalContainer } from "../portal-container.js";
import { Button } from "../button/Button.js";
import { Switch } from "../switch/Switch.js";
import { useModelRegistry } from "./useModelRegistry.js";
import type { ModelInfo, CostTier } from "@stigmer/react-core";
import type { SpeedTier } from "@stigmer/react-core";
import { type HarnessOption } from "@stigmer/react-core";
import { HARNESS_META, HARNESS_OPTIONS } from "@stigmer/react-core/internal";
import { FAST_SERVICE_TIER } from "@stigmer/react-core/internal";
import { type ServiceTierOption } from "@stigmer/react-core";
import { thinkingLocked, thinkingSelectable } from "@stigmer/react-core";
import { type ThinkingModeOption } from "@stigmer/react-core";
import { needsKeyLabel } from "./provider-presentation.js";
import type { ModelReadinessLookup } from "./readiness.js";
import { isComposingKey } from "../internal/composing-key.js";
import { TextInput } from "../internal/form/index.js";

const COST_TIER_LABEL: Record<CostTier, string> = {
  economy: "$",
  standard: "$$",
  premium: "$$$",
};

const SPEED_TIER_LABEL: Record<SpeedTier, string> = {
  fastest: "Fastest",
  fast: "Fast",
  balanced: "Balanced",
  slow: "Powerful",
};

/** A model a run inherits from a less specific layer, and the layer's name. */
export interface InheritedModel {
  /** The inherited model's id, as the registry lists it on the active harness. */
  readonly modelId: string;
  /** Who chose it, as the trigger names it (for example `"Agent default"`). */
  readonly source: string;
}

/** Props for {@link ModelSelector}. */
export interface ModelSelectorProps {
  /** Currently selected model ID. */
  readonly value?: string;
  /** Called when the user picks a different model. Receives the `modelId`. */
  readonly onValueChange: (modelId: string) => void;
  /**
   * Current harness. When provided as a single value, locks the selector
   * to that harness (dropdown hidden). When omitted, shows the harness dropdown.
   */
  readonly harness?: HarnessOption;
  /**
   * Initial harness value for the internal state when `harness` prop is
   * undefined (unlocked mode). Prevents desync when the parent knows the
   * active harness but delegates the dropdown to this component.
   *
   * When `harness` is provided (locked mode), this prop is ignored.
   */
  readonly initialHarness?: HarnessOption;
  /** Called when user changes harness in the dropdown. */
  readonly onHarnessChange?: (harness: HarnessOption) => void;
  /**
   * Restrict which harnesses appear in the dropdown.
   * When omitted, shows every harness the platform runs (`HARNESS_OPTIONS`).
   */
  readonly availableHarnesses?: readonly HarnessOption[];
  /**
   * One line under the harness row saying why the harness is fixed or a
   * harness is missing ("Claude Agent isn't offered: ledger-answers has no
   * computer"); nothing when omitted.
   */
  readonly harnessNote?: string;
  /** Override the curated (featured) list for the current harness. */
  readonly curatedModels?: readonly string[];
  /** Grouping in the "Show All" expanded view. Default: "provider". */
  readonly groupBy?: "provider" | "tier" | "none";
  /** Show speed tier badge. Default: true. */
  readonly showSpeedBadge?: boolean;
  /** Show short descriptions in curated view. Default: true. */
  readonly showDescriptions?: boolean;
  /** Compact mode: smaller trigger, no descriptions. Default: false. */
  readonly compact?: boolean;
  /** Additional CSS class names for the trigger button. */
  readonly className?: string;
  /** When true, disables the selector. */
  readonly disabled?: boolean;
  /**
   * Trigger label shown while `value` is empty, instead of falling back
   * to the registry's default model. Lets a form distinguish "nothing
   * pinned — the platform default applies" from an actual selection
   * (the routine form's contract: an unset model inherits the
   * surface's platform default). The harness prefix is hidden while
   * the placeholder shows, since no harness is pinned either, and no
   * row of the list is checked.
   */
  readonly placeholderLabel?: string;
  /**
   * The model a run gets while `value` is empty because another layer
   * chooses it (an agent's run defaults): the trigger reads
   * `"<source>: <model>"`, the list marks that model, and the fast-tier
   * and thinking switches gate on it. Picking a model replaces it. Wins
   * over {@link placeholderLabel}; the trigger and switches ignore it
   * while `value` is set.
   */
  readonly inheritedModel?: InheritedModel;
  /**
   * Called when the person chooses {@link inheritedModel} back. Providing
   * it lists the inherited model as the first entry of the list
   * (`"<source>: <model>"`), checked while nothing is picked, so a person
   * who picked a model can return to what the other layer chooses. The
   * consumer clears `value` (and any tier or thinking it holds as the
   * person's choice).
   */
  readonly onInheritedModelSelect?: () => void;

  /**
   * Current service tier for the selected model (stigmer/stigmer#357).
   * Defaults to "standard". Only meaningful together with
   * {@link onServiceTierChange}.
   */
  readonly serviceTier?: ServiceTierOption;
  /**
   * Called when the user toggles the fast tier. Providing this enables the
   * "Fast tier" switch in the popover's options area (top of the popover,
   * beside the harness row — the Cursor options-panel convention), which
   * renders ONLY while the selected model prices a fast variant
   * ({@link ModelInfo.serviceTiers}) — no dead controls.
   *
   * An active fast tier persists across switches between fast-capable
   * models (the tier is always visible: trigger badge + options switch),
   * so "fast, but on that other model" is one action, not a re-toggle.
   * Selecting a model without a fast tier resets to "standard" through
   * this callback — an unsupported combination can never be submitted
   * (#357, refused at create time).
   */
  readonly onServiceTierChange?: (tier: ServiceTierOption) => void;

  /**
   * Current thinking mode for the selected model (stigmer/stigmer#772).
   * Defaults to "disabled". Only meaningful together with
   * {@link onThinkingModeChange}.
   */
  readonly thinkingMode?: ThinkingModeOption;
  /**
   * Called when the user toggles extended reasoning. Providing this enables
   * the "Thinking" switch as a sibling of the fast-tier switch in the
   * popover's options area, which renders ONLY while the selected model
   * declares a thinking form ({@link ModelInfo.thinkingCapable}), on either
   * harness — no dead controls. For a model that always thinks
   * ({@link ModelInfo.thinkingRequired}) the switch shows on and disabled,
   * whatever `thinkingMode` holds; the callback is not called for it.
   *
   * The same persistence rule as the fast tier: an active thinking mode
   * survives switches between thinking-capable models (trigger badge +
   * options switch keep it visible) and resets to "disabled" only when the
   * new model lacks the capability — an unsupported combination can never
   * be submitted (#772, refused at create time). Unlike fast, thinking
   * bills at base per-token rates; enabled turns consume more output
   * (reasoning) tokens.
   */
  readonly onThinkingModeChange?: (mode: ThinkingModeOption) => void;

  /**
   * Each model's readiness for the organization, from `useModelReadiness`.
   * A model whose provider is missing stays listed and selectable, marked
   * with what it needs ("Needs an Anthropic key"), and the featured list
   * puts it after the ready ones; the trigger carries the same mark for
   * the selection. A model the server reports unknown, or did not judge,
   * is not marked. Omitted, nothing is marked.
   */
  readonly readinessOf?: ModelReadinessLookup;
  /**
   * The mark on a model that cannot run here, in place of the key it needs
   * ("Needs an Anthropic key"): for people who cannot add one, such as an
   * app's own users.
   */
  readonly notReadyLabel?: string;
}

/**
 * Combined harness + model picker with a compact trigger button.
 *
 * Shows a harness dropdown at the top of the popover (when not locked
 * to a single harness), followed by a curated model list scoped to
 * the selected harness. Supports search and progressive disclosure
 * via "Show All Models."
 *
 * The trigger button displays the current selection in compact format:
 * `Harness · Model Name ▾` (or just `Model Name ▾` when harness is locked).
 *
 * **Service tier (#357).** When the consumer opts in via
 * {@link ModelSelectorProps.onServiceTierChange} and the selected model
 * prices a fast variant, a "Fast tier" switch renders in the options area
 * at the TOP of the popover — the first thing visible on open, mirroring
 * Cursor's own options panel (Jakob's Law: our users already know that
 * layout). Deliberately not a per-row affordance: row-level chips crowd
 * the rows and collide with the "Fast/Fastest" speed badge, and an
 * interactive element inside `role="option"` is an ARIA authoring error
 * (option children are presentational). An active fast tier persists
 * across switches between fast-capable models — the visible badge and
 * switch keep the state honest — and resets only for models with no fast
 * variant, where it would be refused at create time.
 *
 * **Thinking mode (#772).** The same options-area pattern for the second
 * variant dimension: opting in via
 * {@link ModelSelectorProps.onThinkingModeChange} renders a "Thinking"
 * switch for models declaring a thinking form, on either harness, shown on
 * and locked for a model that always thinks.
 * Capability-gated rather than priced-variant-gated — thinking bills at
 * base per-token rates and costs more only through extra reasoning
 * (output) tokens. Persistence and reset rules mirror the fast tier's.
 *
 * @example
 * ```tsx
 * function ModelPick() {
 *   const [modelId, setModelId] = useState<string>();
 *   const [harness, setHarness] = useState<HarnessOption>("stigmer");
 *   return <ModelSelector value={modelId} onValueChange={setModelId} harness={harness} onHarnessChange={setHarness} />;
 * }
 * ```
 */
export function ModelSelector({
  value,
  onValueChange,
  harness,
  initialHarness,
  onHarnessChange,
  availableHarnesses,
  harnessNote,
  curatedModels,
  groupBy = "provider",
  showSpeedBadge = true,
  showDescriptions = true,
  compact = false,
  className,
  disabled,
  placeholderLabel,
  inheritedModel,
  onInheritedModelSelect,
  serviceTier = "standard",
  onServiceTierChange,
  thinkingMode = "disabled",
  onThinkingModeChange,
  readinessOf,
  notReadyLabel,
}: ModelSelectorProps) {
  const portalContainer = useStigmerPortalContainer();

  const isHarnessLocked = harness !== undefined;
  const [internalHarness, setInternalHarness] = useState<HarnessOption>(
    harness ?? initialHarness ?? "stigmer",
  );
  const activeHarness = harness ?? internalHarness;

  useEffect(() => {
    if (!isHarnessLocked && initialHarness !== undefined) {
      setInternalHarness(initialHarness);
    }
  }, [initialHarness, isHarnessLocked]);

  const { models, featured, defaultModel, getModel, byProvider, isLoading, error, refetch } = useModelRegistry(
    { harness: activeHarness },
  );

  // What a model needs before it can run here, in words; undefined when
  // it can (or when nobody said).
  const needsOf = useCallback(
    (modelId: string): string | undefined => {
      const readiness = readinessOf?.(activeHarness, modelId);
      return readiness?.availability.state === "missing" ? (notReadyLabel ?? needsKeyLabel(readiness.provider)) : undefined;
    },
    [readinessOf, activeHarness, notReadyLabel],
  );

  // A key beside the mark only where the mark names one.
  const NeedsIcon = notReadyLabel === undefined ? KeyRound : Ban;

  const [open, setOpen] = useState(false);
  const [harnessOpen, setHarnessOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(-1);

  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const resolvedHarnesses = availableHarnesses ?? HARNESS_OPTIONS;

  // An inherited model is what the run gets, so it is the selection the
  // switches and the list read; one the registry no longer lists stays
  // unresolved rather than borrowing the registry default's capabilities.
  const inheriting = !value && inheritedModel !== undefined;
  const selectedModel = inheriting
    ? getModel(inheritedModel.modelId)
    : ((value ? getModel(value) : undefined) ?? defaultModel ?? undefined);

  const isSearching = searchQuery.length > 0;
  const lowerQuery = searchQuery.toLowerCase();

  // The way back to the inherited model, listed while browsing (a search
  // looks for a model by name). While it is the selection, it carries the
  // check, not the model row it names.
  const showInheritedEntry =
    inheritedModel !== undefined && onInheritedModelSelect !== undefined && !isSearching;
  const inheritedDisplayName =
    inheritedModel !== undefined
      ? (getModel(inheritedModel.modelId)?.displayName ?? inheritedModel.modelId)
      : "";
  // While the placeholder names the selection ("Platform default"), no row
  // is checked: the registry default the switches read is not what the
  // person picked (stigmer/stigmer#3673).
  const placeholderShown = !value && !inheriting && placeholderLabel !== undefined;
  const rowSelected = (model: ModelInfo): boolean =>
    !placeholderShown && !(inheriting && showInheritedEntry) && model.modelId === selectedModel?.modelId;

  const curatedSet = useMemo(() => {
    if (curatedModels) return new Set(curatedModels);
    return null;
  }, [curatedModels]);

  const featuredModels = useMemo(() => {
    if (curatedSet) {
      return models.filter((m) => curatedSet.has(m.modelId));
    }
    return featured;
  }, [models, featured, curatedSet]);

  const visibleModels: readonly ModelInfo[] = useMemo(() => {
    if (isSearching) {
      return models.filter((m) =>
        m.displayName.toLowerCase().includes(lowerQuery)
        || m.modelId.toLowerCase().includes(lowerQuery)
        || m.shortDescription.toLowerCase().includes(lowerQuery),
      );
    }
    if (showAll) return models;
    // The featured list puts a model that can run before one that cannot,
    // each in the registry's order (the sort is stable).
    const list = featuredModels.length > 0 ? featuredModels : models;
    return [...list].sort(
      (a, b) => Number(needsOf(a.modelId) !== undefined) - Number(needsOf(b.modelId) !== undefined),
    );
  }, [models, featuredModels, isSearching, showAll, lowerQuery, needsOf]);

  const groupedModels = useMemo(() => {
    if (!showAll || groupBy === "none" || isSearching) return null;
    const groups = new Map<string, ModelInfo[]>();
    for (const model of models) {
      const key = groupBy === "provider" ? model.provider : model.costTier;
      const group = groups.get(key);
      if (group) {
        group.push(model);
      } else {
        groups.set(key, [model]);
      }
    }
    return groups;
  }, [models, showAll, groupBy, isSearching]);

  useEffect(() => {
    setHighlightIdx(-1);
  }, [visibleModels]);

  useEffect(() => {
    if (!open) {
      setSearchQuery("");
      setShowAll(false);
      setHighlightIdx(-1);
      setHarnessOpen(false);
    }
  }, [open]);

  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  }, [open]);

  const handleHarnessChange = useCallback(
    (newHarness: HarnessOption) => {
      setInternalHarness(newHarness);
      onHarnessChange?.(newHarness);
      setShowAll(false);
      setSearchQuery("");
    },
    [onHarnessChange],
  );

  const selectModel = useCallback(
    (model: ModelInfo) => {
      onValueChange(model.modelId);
      // An active fast tier survives a switch between fast-capable models —
      // resetting it forced users to re-toggle on every model change, and
      // the tier is never silent (trigger badge + options switch both show
      // it). It resets ONLY when the new model prices no fast variant: a
      // stale tier there would be refused at create time (#357).
      if (
        serviceTier === "fast"
        && onServiceTierChange
        && !model.serviceTiers.includes(FAST_SERVICE_TIER)
      ) {
        onServiceTierChange("standard");
      }
      // The identical persistence rule for the thinking mode (#772):
      // survives between thinking-capable models, resets only where the
      // selection would be refused at create time.
      if (
        thinkingMode === "enabled"
        && onThinkingModeChange
        && !thinkingSelectable(model)
      ) {
        onThinkingModeChange("disabled");
      }
      setOpen(false);
    },
    [onValueChange, serviceTier, onServiceTierChange, thinkingMode, onThinkingModeChange],
  );

  const scrollHighlightIntoView = useCallback((idx: number) => {
    const container = listRef.current;
    if (!container) return;
    const items = container.querySelectorAll<HTMLElement>("[data-model-option]");
    items[idx]?.scrollIntoView({ block: "nearest" });
  }, []);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (isComposingKey(e)) return;
      const len = visibleModels.length;
      if (len === 0) return;

      switch (e.key) {
        case "ArrowDown": {
          e.preventDefault();
          const next = highlightIdx < len - 1 ? highlightIdx + 1 : 0;
          setHighlightIdx(next);
          scrollHighlightIntoView(next);
          break;
        }
        case "ArrowUp": {
          e.preventDefault();
          const prev = highlightIdx > 0 ? highlightIdx - 1 : len - 1;
          setHighlightIdx(prev);
          scrollHighlightIntoView(prev);
          break;
        }
        case "Enter": {
          e.preventDefault();
          const target = highlightIdx >= 0 ? visibleModels[highlightIdx] : visibleModels[0];
          if (target) selectModel(target);
          break;
        }
        case "Escape":
          e.preventDefault();
          setOpen(false);
          break;
      }
    },
    [visibleModels, highlightIdx, selectModel, scrollHighlightIntoView],
  );

  const showShowAllButton = !isSearching && !showAll && featuredModels.length > 0 && featuredModels.length < models.length;

  // The options-area switch exists only where it applies: a consumer opted
  // in AND the selected model prices a fast variant (recognition over
  // recall — never a dead control on models with no tier choice).
  const showServiceTierToggle =
    onServiceTierChange !== undefined
    && selectedModel !== undefined
    && selectedModel.serviceTiers.includes(FAST_SERVICE_TIER);
  // The trigger badge is display-only: fast is in effect iff the tier is
  // fast AND the selected model actually prices the variant.
  const fastActive =
    serviceTier === "fast"
    && (selectedModel?.serviceTiers.includes(FAST_SERVICE_TIER) ?? false);
  // The thinking switch renders under the same no-dead-controls rule,
  // gated on the capability instead of a priced variant (#772).
  const showThinkingToggle =
    onThinkingModeChange !== undefined
    && selectedModel !== undefined
    && thinkingSelectable(selectedModel);
  // A model that always thinks shows the switch on and locked: what the
  // switch shows is what the model does.
  const thinkingIsLocked = selectedModel !== undefined && thinkingLocked(selectedModel);
  const thinkingActive =
    thinkingIsLocked
    || (thinkingMode === "enabled"
      && (selectedModel !== undefined && thinkingSelectable(selectedModel)));

  const usingPlaceholder = placeholderShown;
  const triggerLabel = inheriting
    ? `${inheritedModel.source}: ${inheritedDisplayName}`
    : usingPlaceholder
      ? placeholderLabel
      : (selectedModel?.displayName ?? "Select model");
  const triggerHarness =
    !isHarnessLocked && !usingPlaceholder
      ? HARNESS_META[activeHarness].label
      : undefined;
  // The selection's own mark: the model the run gets (picked, inherited,
  // or the default) when its provider is missing.
  const selectedNeeds = usingPlaceholder || selectedModel === undefined ? undefined : needsOf(selectedModel.modelId);

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        disabled={disabled}
        // A failed turn's "Choose another model" opens the picker by this mark.
        data-model-picker=""
        className={cn(
          "stg:inline-flex stg:min-w-0 stg:items-center stg:gap-1.5 stg:overflow-hidden stg:rounded-md stg:border stg:border-border",
          "stg:bg-background stg:px-2.5 stg:py-1.5 stg:text-xs stg:text-foreground",
          "stg:hover:bg-accent-hover stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring",
          "stg:disabled:pointer-events-none stg:disabled:opacity-50",
          // A marked selection gets the room to show the model's name whole
          // beside its mark; on a phone, or in a narrow composer, the mark
          // shrinks to its icon. It may shrink below its label, which then
          // trims, so it never runs under the composer's buttons.
          selectedNeeds === undefined ? "stg:max-w-[20rem]" : "stg:max-w-[30rem]",
          "stg:transition-colors stg:max-sm:max-w-[12rem] stg:@max-md/composer-toolbar:max-w-[12rem]",
          className,
        )}
      >
        {/* In a narrow composer the model's name gets the room; the
            harness shows in the list. */}
        {triggerHarness && (
          <span className="stg:shrink-0 stg:text-muted-foreground stg:@max-md/composer-toolbar:sr-only">{triggerHarness}</span>
        )}
        {triggerHarness && (
          <span className="stg:shrink-0 stg:text-border stg:@max-md/composer-toolbar:hidden" aria-hidden>·</span>
        )}
        <span className={cn("stg:truncate", selectedNeeds !== undefined && "stg:sm:shrink-0 stg:@max-md/composer-toolbar:shrink")}>{triggerLabel}</span>
        {selectedNeeds !== undefined && (
          <span className="stg:inline-flex stg:min-w-0 stg:items-center stg:gap-1 stg:text-2xs stg:text-muted-foreground">
            <NeedsIcon aria-hidden className="stg:size-3 stg:shrink-0" />
            <span className="stg:truncate stg:max-sm:sr-only stg:@max-md/composer-toolbar:sr-only">{selectedNeeds}</span>
          </span>
        )}
        {fastActive && (
          <span
            className={cn(
              "stg:inline-flex stg:shrink-0 stg:items-center stg:gap-0.5 stg:rounded-full stg:border stg:border-primary stg:px-1.5 stg:py-px",
              "stg:text-2xs stg:font-medium stg:uppercase stg:tracking-wider stg:text-primary",
            )}
          >
            <BoltIcon />
            Fast
          </span>
        )}
        {thinkingActive && (
          <span
            className={cn(
              "stg:inline-flex stg:shrink-0 stg:items-center stg:gap-0.5 stg:rounded-full stg:border stg:border-primary stg:px-1.5 stg:py-px",
              "stg:text-2xs stg:font-medium stg:uppercase stg:tracking-wider stg:text-primary",
            )}
          >
            Thinking
          </span>
        )}
        <ChevronIcon />
      </Popover.Trigger>

      <Popover.Portal container={portalContainer}>
        <Popover.Positioner sideOffset={4}>
          <Popover.Popup
            role="dialog"
            aria-label="Model selector"
            className={cn(
              "stg:z-popover stg:w-72 stg:pb-2 stg:rounded-lg stg:border stg:border-border stg:bg-popover stg:shadow-md",
              "stg:text-popover-foreground",
            )}
          >
            {/* Harness selector — inline label + compact dropdown; disabled when locked */}
            <div className="stg:relative stg:flex stg:items-center stg:justify-between stg:border-b stg:border-border stg:px-3 stg:py-2">
              <span className="stg:text-xs stg:text-muted-foreground">Engine</span>
              <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={harnessOpen}
                aria-label={`Engine: ${HARNESS_META[activeHarness].label}`}
                disabled={isHarnessLocked}
                className={cn(
                  "stg:inline-flex stg:items-center stg:gap-1.5 stg:rounded-md stg:border stg:border-border",
                  "stg:bg-background stg:px-2.5 stg:py-1.5 stg:text-xs stg:text-foreground",
                  "stg:transition-colors",
                  "stg:focus-visible:outline-none stg:focus-visible:ring-2 stg:focus-visible:ring-ring",
                  isHarnessLocked
                    ? "stg:cursor-not-allowed stg:opacity-50"
                    : "stg:hover:bg-accent-hover",
                )}
                onClick={() => {
                  if (!isHarnessLocked) setHarnessOpen(!harnessOpen);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && harnessOpen) {
                    e.stopPropagation();
                    setHarnessOpen(false);
                  }
                }}
              >
                <span>{HARNESS_META[activeHarness].label}</span>
                {!isHarnessLocked && <ChevronIcon />}
              </button>

              {!isHarnessLocked && harnessOpen && (
                <div
                  role="listbox"
                  aria-label="Available engines"
                  className={cn(
                    "stg:absolute stg:right-3 stg:top-full stg:z-10 stg:mt-1 stg:overflow-hidden stg:rounded-md stg:border stg:border-border",
                    "stg:bg-popover stg:shadow-md",
                  )}
                >
                  {resolvedHarnesses.map((h) => {
                    const isActive = h === activeHarness;
                    return (
                      <button
                        key={h}
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        className={cn(
                          "stg:flex stg:w-full stg:items-center stg:gap-2 stg:px-2.5 stg:py-1.5 stg:text-xs stg:transition-colors",
                          "stg:hover:bg-accent-hover",
                          isActive && "stg:font-medium",
                        )}
                        onClick={() => {
                          handleHarnessChange(h);
                          setHarnessOpen(false);
                        }}
                      >
                        <span className="stg:flex-1 stg:text-left">{HARNESS_META[h].label}</span>
                        {isActive && <CheckIcon className="stg:shrink-0 stg:text-primary" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {harnessNote !== undefined && (
              <p className="stg:border-b stg:border-border stg:px-3 stg:py-1.5 stg:text-2xs stg:text-muted-foreground">
                {harnessNote}
              </p>
            )}

            {/* Options area — the Cursor options-panel convention: settings
                of the CURRENT selection sit at the top of the popover, the
                first thing visible on open, never buried under the list.
                Rendered only while the selected model prices a fast
                variant (#357). */}
            {showServiceTierToggle && (
              <div className="stg:flex stg:items-center stg:justify-between stg:border-b stg:border-border stg:px-3 stg:py-2">
                <div className="stg:flex stg:flex-col">
                  <span className="stg:text-xs stg:text-foreground">Fast tier</span>
                  <span className="stg:text-2xs stg:text-muted-foreground">
                    Faster responses at higher per-token rates
                  </span>
                </div>
                <Switch
                  checked={fastActive}
                  onCheckedChange={(next) =>
                    onServiceTierChange?.(next ? "fast" : "standard")
                  }
                  aria-label="Fast tier"
                />
              </div>
            )}

            {showThinkingToggle && (
              <div className="stg:flex stg:items-center stg:justify-between stg:border-b stg:border-border stg:px-3 stg:py-2">
                <div className="stg:flex stg:flex-col">
                  <span className="stg:text-xs stg:text-foreground">Thinking</span>
                  <span className="stg:text-xs stg:text-muted-foreground">
                    {thinkingIsLocked
                      ? "This model always reasons before it answers"
                      : "Extended reasoning; uses more output tokens"}
                  </span>
                </div>
                <Switch
                  checked={thinkingActive}
                  disabled={thinkingIsLocked}
                  onCheckedChange={(next) =>
                    onThinkingModeChange?.(next ? "enabled" : "disabled")
                  }
                  aria-label="Thinking"
                />
              </div>
            )}

            {/* Search input */}
            <div className="stg:border-b stg:border-border stg:px-3 stg:py-1.5">
              <TextInput
                ref={searchRef}
                role="searchbox"
                aria-label="Search models"
                placeholder="Search models…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={handleKeyDown}
                appearance="bare"
                size="xs"
                className="stg:w-full"
              />
            </div>

            {/* Model list: the options in the listbox, the "Show all models"
                button after it in the same scroll, since a listbox holds
                options only. */}
            <div ref={listRef} className="stg:max-h-72 stg:overflow-y-auto stg:px-1 stg:pt-1">
              <div role="listbox" aria-label="Available models">
                {visibleModels.length === 0 && isLoading && (
                  <div className="stg:flex stg:items-center stg:justify-center stg:gap-2 stg:px-2 stg:py-3">
                    <div className="stg:size-3 stg:animate-spin stg:rounded-full stg:border stg:border-muted stg:border-t-primary" />
                    <span className="stg:text-xs stg:text-muted-foreground">Loading models…</span>
                  </div>
                )}

                {visibleModels.length === 0 && !isLoading && error != null && (
                  <div className="stg:flex stg:flex-col stg:items-center stg:gap-1.5 stg:px-2 stg:py-3">
                    <span className="stg:text-xs stg:text-muted-foreground">Failed to load models</span>
                    <Button variant="outline" size="xs" onClick={refetch}>
                      Retry
                    </Button>
                  </div>
                )}

                {visibleModels.length === 0 && !isLoading && error == null && (
                  <div className="stg:px-2 stg:py-3 stg:text-center stg:text-xs stg:text-muted-foreground">
                    No models found
                  </div>
                )}

                {showInheritedEntry && (
                  <button
                    type="button"
                    role="option"
                    aria-selected={inheriting}
                    className={cn(
                      "stg:flex stg:w-full stg:cursor-pointer stg:items-center stg:gap-2 stg:rounded-md stg:px-2 stg:py-1.5 stg:text-xs stg:outline-none",
                      "stg:transition-colors stg:hover:bg-accent-hover",
                    )}
                    onClick={() => {
                      onInheritedModelSelect();
                      setOpen(false);
                    }}
                  >
                    <span className="stg:flex-1 stg:truncate stg:text-left stg:font-medium">
                      {`${inheritedModel.source}: ${inheritedDisplayName}`}
                    </span>
                    {inheriting && <CheckIcon className="stg:shrink-0 stg:text-primary" />}
                  </button>
                )}

                {/* Grouped rendering */}
                {groupedModels ? (
                  Array.from(groupedModels.entries()).map(([group, groupModels]) => (
                    <div key={group}>
                      <div className="stg:px-2 stg:pb-0.5 stg:pt-2 stg:text-2xs stg:font-medium stg:uppercase stg:tracking-wider stg:text-muted-foreground">
                        {group}
                      </div>
                      {groupModels.map((model) => (
                        <ModelRow
                          key={model.modelId}
                          model={model}
                          isSelected={rowSelected(model)}
                          showDescription={false}
                          showSpeedBadge={showSpeedBadge}
                          needs={needsOf(model.modelId)}
                          needsIcon={NeedsIcon}
                          onClick={() => selectModel(model)}
                        />
                      ))}
                    </div>
                  ))
                ) : (
                  visibleModels.map((model, idx) => (
                    <ModelRow
                      key={model.modelId}
                      model={model}
                      isSelected={rowSelected(model)}
                      isHighlighted={idx === highlightIdx}
                      showDescription={showDescriptions && !compact && !isSearching && !showAll}
                      showSpeedBadge={showSpeedBadge}
                      needs={needsOf(model.modelId)}
                      needsIcon={NeedsIcon}
                      onClick={() => selectModel(model)}
                      onMouseEnter={() => setHighlightIdx(idx)}
                    />
                  ))
                )}

              </div>

              {/* Show All Models */}
              {showShowAllButton && (
                <button
                  type="button"
                  className={cn(
                    "stg:mt-1 stg:flex stg:w-full stg:items-center stg:justify-center stg:rounded-md stg:border stg:border-dashed stg:border-border",
                    "stg:px-2 stg:py-1.5 stg:text-xs stg:text-muted-foreground",
                    "stg:hover:bg-accent-hover stg:hover:text-foreground stg:transition-colors stg:cursor-pointer",
                  )}
                  onClick={() => setShowAll(true)}
                >
                  Show all models
                </button>
              )}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

interface ModelRowProps {
  model: ModelInfo;
  isSelected: boolean;
  isHighlighted?: boolean;
  showDescription: boolean;
  showSpeedBadge: boolean;
  /** What the model needs before it can run here ("Needs an Anthropic key"); absent when it can. */
  needs?: string;
  /** The icon beside {@link needs}. */
  needsIcon: LucideIcon;
  onClick: () => void;
  onMouseEnter?: () => void;
}

function ModelRow({
  model,
  isSelected,
  isHighlighted,
  showDescription,
  showSpeedBadge,
  needs,
  needsIcon: NeedsIcon,
  onClick,
  onMouseEnter,
}: ModelRowProps) {
  return (
    <button
      data-model-option=""
      role="option"
      aria-selected={isSelected}
      type="button"
      className={cn(
        "stg:flex stg:w-full stg:cursor-pointer stg:flex-col stg:rounded-md stg:px-2 stg:py-1.5 stg:text-xs stg:outline-none",
        "stg:transition-colors",
        isHighlighted && "stg:bg-accent stg:text-accent-foreground",
        !isHighlighted && "stg:hover:bg-accent-hover",
      )}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
    >
      <div className="stg:flex stg:w-full stg:items-center stg:gap-2">
        <span
          className={cn("stg:flex-1 stg:truncate stg:text-left stg:font-medium", needs !== undefined && "stg:text-muted-foreground")}
        >
          {model.displayName}
        </span>

        {/* Explicit vision:false only (stigmer/stigmer#386) — an unassessed
            model (absent capabilities block) shows nothing, per the
            registry's tri-state convention. Visible text, not a tooltip:
            keyboard and touch users must see it before picking the model. */}
        {model.visionCapability === false && (
          <span className="stg:flex stg:shrink-0 stg:items-center stg:gap-0.5 stg:text-2xs stg:text-muted-foreground">
            <NoImageInputIcon />
            No image input
          </span>
        )}

        {/* A marked row says what it needs on its own line below, in the
            badge's place, so the model's name keeps the popover's width. */}
        {needs === undefined && (
          <span className="stg:shrink-0 stg:text-xs stg:text-muted-foreground">
            {showSpeedBadge
              ? `${SPEED_TIER_LABEL[model.speedTier]} ${COST_TIER_LABEL[model.costTier]}`
              : COST_TIER_LABEL[model.costTier]}
          </span>
        )}

        {isSelected && <CheckIcon className="stg:shrink-0 stg:text-primary" />}
      </div>

      {needs !== undefined && (
        <span className="stg:mt-0.5 stg:flex stg:items-center stg:gap-1 stg:text-left stg:text-2xs stg:text-muted-foreground">
          <NeedsIcon aria-hidden className="stg:size-3 stg:shrink-0" />
          {needs}
        </span>
      )}

      {showDescription && model.shortDescription && (
        <span className="stg:mt-0.5 stg:block stg:text-left stg:text-xs stg:text-muted-foreground">
          {model.shortDescription}
        </span>
      )}
    </button>
  );
}

function ChevronIcon() {
  return (
    <svg
      className="stg:shrink-0 stg:text-muted-foreground"
      width="10"
      height="10"
      viewBox="0 0 10 10"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2.5 3.75L5 6.25L7.5 3.75" />
    </svg>
  );
}

function CheckIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2 6L5 9L10 3" />
    </svg>
  );
}

/**
 * "Image with a slash" glyph for models explicitly assessed as unable to
 * see images. Decorative (`aria-hidden`) — the wrapping span carries the
 * accessible text.
 */
function NoImageInputIcon() {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="1.5" y="2" width="9" height="8" rx="1.2" />
      <path d="M1.5 8L4.2 5.6L6.4 7.6" />
      <circle cx="7.6" cy="4.6" r="0.8" fill="currentColor" stroke="none" />
      <path d="M1 1L11 11" />
    </svg>
  );
}

function BoltIcon() {
  return (
    <svg
      className="stg:shrink-0"
      width="8"
      height="10"
      viewBox="0 0 8 10"
      fill="currentColor"
      aria-hidden
    >
      <path d="M4.9 0.2L0.6 5.6h2.6L3.1 9.8l4.3-5.4H4.8L4.9 0.2z" />
    </svg>
  );
}
