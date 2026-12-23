"use client";

import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { cn } from "@stigmer/design-tokens";
import { CountBadge } from "../internal/surface/CountBadge.js";
import {
  TooltipProvider,
} from "../internal/tooltip.js";
import { ContextPopover } from "./ContextPopover.js";
import { ConfigureMenu, type ConfigureMenuItem } from "./ConfigureMenu.js";
import { ModelSelector, type InheritedModel } from "../models/ModelSelector.js";
import { HarnessSelector } from "../models/HarnessSelector.js";
import type { HarnessOption } from "@stigmer/react-core";
import type { ServiceTierOption } from "@stigmer/react-core";
import type { ThinkingModeOption } from "@stigmer/react-core";
import type { ModelReadinessLookup } from "../models/readiness.js";
import { INTERACTION_MODES, InteractionModePicker, type InteractionModeOption } from "./InteractionModePicker.js";
import {
  AgentIcon,
  PaperclipIcon,
  WorkspaceIcon,
  ArrowUpIcon,
  StopIcon,
} from "./icons.js";
import { SpinnerIcon } from "../internal/SpinnerIcon.js";
import { IconButton } from "../button/IconButton.js";
import { PlusGlyph } from "../internal/thread-card/glyphs.js";

export interface ComposerToolbarProps {
  readonly disabled: boolean;
  readonly isSubmitting: boolean;
  readonly canSend: boolean;
  /**
   * The id of the line under the composer's box that says why Send is held
   * (the chosen model cannot run here yet, the agent is still being read).
   * The disabled Send button names it as its accessible description, so the
   * words a sighted person reads are the ones a screen reader hears.
   */
  readonly sendBlockedReasonId?: string;
  readonly onSend: () => void;
  /**
   * When provided, the primary button becomes a Stop control (enabled even
   * while the rest of the composer is disabled) while nothing can be sent;
   * once a message can be, it is the Send button again, and the message
   * waits for the working turn. Driven by the active run being stoppable.
   */
  readonly onStop?: () => void;
  /** `true` while a stop request is in flight — shows a spinner on the Stop button. */
  readonly isStopping?: boolean;

  // -- Left group: Primary state --------------------------------------------

  readonly showHarnessSelector: boolean;
  readonly harness?: HarnessOption;
  /** One line under the model picker's harness row saying why the harness is fixed. */
  readonly harnessNote?: string;
  readonly onHarnessChange: (harness: HarnessOption) => void;

  readonly showInteractionModePicker: boolean;
  readonly interactionMode?: InteractionModeOption;
  readonly onInteractionModeChange: (mode: InteractionModeOption) => void;

  readonly showModelSelector: boolean;
  readonly modelId?: string;
  /**
   * The model the send inherits while `modelId` is empty (the agent's run
   * defaults): the picker names it as "Agent default: <model>".
   */
  readonly inheritedModel?: InheritedModel;
  /** Chooses {@link inheritedModel} back; lists it in the picker as an entry. */
  readonly onInheritedModelSelect?: () => void;
  readonly onModelChange: (id: string) => void;
  /** Each model's readiness here, for the picker's "Needs an Anthropic key" marks. */
  readonly modelReadinessOf?: ModelReadinessLookup;
  /** The picker's mark on a model that cannot run, in place of the key it needs. */
  readonly modelNotReadyLabel?: string;
  /** Current service tier for the selected model (#357). */
  readonly serviceTier?: ServiceTierOption;
  /** Enables the fast-tier switch inside the model selector's options area. */
  readonly onServiceTierChange?: (tier: ServiceTierOption) => void;
  /** Current thinking mode for the selected model (#772). */
  readonly thinkingMode?: ThinkingModeOption;
  /** Enables the thinking switch inside the model selector's options area. */
  readonly onThinkingModeChange?: (mode: ThinkingModeOption) => void;

  // -- Right group: Secondary actions (icon-only) ---------------------------

  readonly showWorkspace: boolean;
  readonly workspaceCount: number;
  /** Pre-built workspace editor content for the popover. */
  readonly workspaceContent: React.ReactNode;
  /**
   * When provided, clicking the workspace icon invokes this callback
   * directly instead of opening the popover. Used when there is only
   * one possible action (e.g. desktop with zero entries → native folder
   * dialog) so the user skips the redundant intermediate menu.
   */
  readonly onWorkspaceDirectAction?: () => void;

  readonly showAttach: boolean;
  readonly fileCount: number;
  readonly onAttachClick: () => void;

  readonly configureItems: readonly ConfigureMenuItem[];
  readonly configOpen: boolean;
  readonly onConfigOpenChange: (open: boolean) => void;
  readonly configActivePanel: string | null;
  readonly onConfigActivePanelChange: (panel: string | null) => void;
  /** Render the picker content for a given configure panel id. */
  readonly renderConfigPanel: (itemId: string) => React.ReactNode;
  /**
   * The agent the message goes to, named beside Configure in the wide
   * toolbar; absent when it goes to the default assistant
   * (stigmer/stigmer#3666). A narrow toolbar keeps the model's whole name
   * beside Send, so there the name is Configure's Agent row's detail.
   */
  readonly agentName?: string;
}

/**
 * Composer toolbar — Zone 3 of the SessionComposer.
 *
 * Layout follows a two-group pattern inspired by Cursor's compact approach:
 *
 * **Left group (primary state):** Interaction Mode, Model Selector
 * **Right group (secondary actions, icon-only):** Workspace, Attach, Configure, Send
 *
 * Primary state indicators retain text labels (users glance at mode and model
 * frequently). Secondary actions use icon-only buttons with tooltips and
 * aria-labels — they are actions triggered occasionally, not state to monitor.
 *
 * This separation follows Fitts's Law (related actions clustered near Send),
 * Gestalt proximity (left = "what," right = "do"), and Nielsen H8 (minimal
 * visual weight for secondary controls).
 */
export function ComposerToolbar({
  disabled,
  isSubmitting,
  canSend,
  sendBlockedReasonId,
  onSend,
  onStop,
  isStopping = false,
  showAttach,
  fileCount,
  onAttachClick,
  showWorkspace,
  workspaceCount,
  workspaceContent,
  onWorkspaceDirectAction,
  configureItems,
  agentName,
  configOpen,
  onConfigOpenChange,
  configActivePanel,
  onConfigActivePanelChange,
  renderConfigPanel,
  showHarnessSelector,
  harnessNote,
  harness,
  onHarnessChange,
  showInteractionModePicker,
  interactionMode,
  onInteractionModeChange,
  showModelSelector,
  modelId,
  inheritedModel,
  onInheritedModelSelect,
  onModelChange,
  modelReadinessOf,
  modelNotReadyLabel,
  serviceTier,
  onServiceTierChange,
  thinkingMode,
  onThinkingModeChange,
}: ComposerToolbarProps) {
  const showHarnessSeparate = showHarnessSelector && !showModelSelector;

  const narrowRef = useRef<HTMLDivElement>(null);
  const narrow = useIsNarrow(narrowRef);

  const modelSelector = showModelSelector ? (
          <ModelSelector
            value={modelId}
            inheritedModel={inheritedModel}
            onInheritedModelSelect={onInheritedModelSelect}
            onValueChange={onModelChange}
            harness={showHarnessSelector ? undefined : harness}
            initialHarness={showHarnessSelector ? harness : undefined}
            onHarnessChange={showHarnessSelector ? onHarnessChange : undefined}
            harnessNote={harnessNote}
            serviceTier={serviceTier}
            onServiceTierChange={onServiceTierChange}
            thinkingMode={thinkingMode}
            onThinkingModeChange={onThinkingModeChange}
            readinessOf={modelReadinessOf}
            notReadyLabel={modelNotReadyLabel}
            disabled={disabled}
            // Narrow, the model reads as plain words beside Send.
            className={narrow ? NARROW_MODEL_CLASS : undefined}
          />
  ) : null;

  const sendOrStop = onStop && !canSend ? (
            // Circular container (vs. Send's rounded-square) gives the square glyph
            // a proper home — the canonical stop affordance — and the shape morph
            // from Send→Stop signals the running state at a glance. Always
            // enabled, so the button itself is the tooltip trigger (keyboard
            // focus opens it too).
            <IconButton
              variant="primary"
              label="Stop generating"
              icon={isStopping ? <SpinnerIcon /> : <StopIcon />}
              onClick={onStop}
              className="stg:rounded-full"
            />
          ) : (
            <IconButton
              variant="primary"
              label="Send message"
              icon={isSubmitting ? <SpinnerIcon /> : <ArrowUpIcon />}
              disabled={!canSend}
              onClick={onSend}
              aria-describedby={sendBlockedReasonId}
            />
          );

  const workspaceButton = showWorkspace && (
            onWorkspaceDirectAction
              ? <IconButton
                      label="Workspace"
                      disabled={disabled}
                      onClick={onWorkspaceDirectAction}
                      icon={
                        <span className="stg:relative">
                          <WorkspaceIcon />
                          {workspaceCount > 0 && (
                            <CountBadge size="sm" className="stg:absolute stg:-right-1.5 stg:-top-1.5">
                              {workspaceCount}
                            </CountBadge>
                          )}
                        </span>
                      }
                    />
              : <ContextPopover
                  icon={<WorkspaceIcon />}
                  label="Workspace"
                  count={workspaceCount}
                  disabled={disabled}
                >
                  {workspaceContent}
                </ContextPopover>
          );

  const attachButton = showAttach && (
            <IconButton
                      label="Attach files"
                      disabled={disabled}
                      onClick={onAttachClick}
                      icon={
                        <span className="stg:relative">
                          <PaperclipIcon />
                          {fileCount > 0 && (
                            <CountBadge size="sm" className="stg:absolute stg:-right-1.5 stg:-top-1.5">
                              {fileCount}
                            </CountBadge>
                          )}
                        </span>
                      }
                    />
          );

  if (narrow) {
    return (
      <NarrowToolbar
        containerRef={narrowRef}
        disabled={disabled}
        showAttach={showAttach}
        fileCount={fileCount}
        onAttachClick={onAttachClick}
        showWorkspace={showWorkspace}
        workspaceCount={workspaceCount}
        workspaceContent={workspaceContent}
        onWorkspaceDirectAction={onWorkspaceDirectAction}
        configureItems={configureItems}
        configOpen={configOpen}
        onConfigOpenChange={onConfigOpenChange}
        configActivePanel={configActivePanel}
        onConfigActivePanelChange={onConfigActivePanelChange}
        renderConfigPanel={renderConfigPanel}
        interactionMode={showInteractionModePicker ? (interactionMode ?? "agent") : undefined}
        onInteractionModeChange={onInteractionModeChange}
        harnessSelector={
          showHarnessSeparate ? (
            <HarnessSelector value={harness ?? "stigmer"} onValueChange={onHarnessChange} disabled={disabled} />
          ) : null
        }
        modelSelector={modelSelector}
        sendOrStop={sendOrStop}
      />
    );
  }

  return (
    // A named container: the controls size to the composer's width, not the
    // viewport's, so a 390-pixel panel or popup on a wide screen narrows
    // them too (stigmer#2709).
    <div ref={narrowRef} className="stg:@container/composer-toolbar stg:flex stg:items-center stg:justify-between stg:gap-2 stg:border-t stg:border-border-muted stg:px-3 stg:py-2">
      {/* ---- Left group: Primary state (Mode + Model) ---- */}

      <div className="stg:flex stg:min-w-0 stg:items-center stg:gap-1.5">
        {showInteractionModePicker && (
          <InteractionModePicker
            value={interactionMode ?? "agent"}
            onValueChange={onInteractionModeChange}
            disabled={disabled}
          />
        )}

        {showHarnessSeparate && (
          <HarnessSelector
            value={harness ?? "stigmer"}
            onValueChange={onHarnessChange}
            disabled={disabled}
          />
        )}

        {modelSelector}

      </div>

      {/* ---- Right group: Secondary actions (icon-only) + Send ----

          Icon-only actions carry house tooltips (never native `title` —
          OS-delayed and unreachable from keyboard/touch, dead entirely on
          disabled controls). Disabled-capable buttons put the trigger on a
          plain wrapper span: `disabled` adds `pointer-events-none`, so the
          span, not the button, must own the hover for the tooltip to keep
          working while disabled. The provider is context-only (no DOM node)
          and groups the buttons' hover delay. */}

      <TooltipProvider>
        <div className="stg:flex stg:shrink-0 stg:items-center stg:gap-1">
          {workspaceButton}
          {attachButton}

          <ConfigureMenu
            open={configOpen}
            onOpenChange={onConfigOpenChange}
            activePanel={configActivePanel}
            onActivePanelChange={onConfigActivePanelChange}
            items={configureItems}
            renderPanel={renderConfigPanel}
            disabled={disabled}
          />
          <AgentNameLabel name={agentName} />

          {sendOrStop}
        </div>
      </TooltipProvider>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The narrow composer: a phone, a docked panel or a popup
// ---------------------------------------------------------------------------

/** Below this width (28 rem) the toolbar takes its narrow layout. */
const NARROW_MAX_WIDTH = 448;

/**
 * Whether the element is narrower than {@link NARROW_MAX_WIDTH}, measured,
 * not read from the viewport: a 390-pixel panel on a wide screen is narrow.
 * Unmeasured (on the server, or where nothing lays out) it is wide.
 */
function useIsNarrow(ref: RefObject<HTMLElement | null>): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const width = element.getBoundingClientRect().width;
      setNarrow(width > 0 && width < NARROW_MAX_WIDTH);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  });
  return narrow;
}

/** The model picker as plain words: the narrow row gives it its whole name. */
const NARROW_MODEL_CLASS = "stg:border-transparent stg:bg-transparent stg:px-2 stg:text-sm stg:font-medium";

/** The "+" menu's trigger: what a person adds to the message. */
const ADD_TRIGGER = {
  icon: <PlusGlyph size={18} />,
  label: "Add files or a folder",
  tooltip: "Add",
  className:
    "stg:inline-flex stg:h-9 stg:w-9 stg:items-center stg:justify-center stg:rounded-full stg:border stg:border-border stg:text-foreground stg:transition-colors stg:hover:bg-accent-hover stg:disabled:pointer-events-none stg:disabled:opacity-50",
};

const MODE_ITEM_ID = "interaction-mode";

interface NarrowToolbarProps {
  readonly containerRef: RefObject<HTMLDivElement | null>;
  readonly disabled: boolean;
  readonly showAttach: boolean;
  readonly fileCount: number;
  readonly onAttachClick: () => void;
  readonly showWorkspace: boolean;
  readonly workspaceCount: number;
  readonly workspaceContent: ReactNode;
  readonly onWorkspaceDirectAction?: () => void;
  readonly configureItems: readonly ConfigureMenuItem[];
  readonly configOpen: boolean;
  readonly onConfigOpenChange: (open: boolean) => void;
  readonly configActivePanel: string | null;
  readonly onConfigActivePanelChange: (panel: string | null) => void;
  readonly renderConfigPanel: (itemId: string) => ReactNode;
  /** The mode, when the person picks it; it moves into Configure here. */
  readonly interactionMode: InteractionModeOption | undefined;
  readonly onInteractionModeChange: (mode: InteractionModeOption) => void;
  readonly harnessSelector: ReactNode;
  readonly modelSelector: ReactNode;
  readonly sendOrStop: ReactNode;
}

/**
 * The toolbar in a narrow composer: one "+" for what the person adds
 * (files, the workspace folder), Configure (with the mode in it), and the
 * model's whole name beside Send. Every control of the wide row is still
 * here, one tap further for the ones a person reaches for least.
 */
function NarrowToolbar({
  containerRef,
  disabled,
  showAttach,
  fileCount,
  onAttachClick,
  showWorkspace,
  workspaceCount,
  workspaceContent,
  onWorkspaceDirectAction,
  configureItems,
  configOpen,
  onConfigOpenChange,
  configActivePanel,
  onConfigActivePanelChange,
  renderConfigPanel,
  interactionMode,
  onInteractionModeChange,
  harnessSelector,
  modelSelector,
  sendOrStop,
}: NarrowToolbarProps) {
  const [addOpen, setAddOpen] = useState(false);
  const [addPanel, setAddPanel] = useState<string | null>(null);
  const addItems: ConfigureMenuItem[] = [
    ...(showAttach
      ? [{ id: "attach", icon: <PaperclipIcon />, label: "Attach files", count: fileCount, onSelect: onAttachClick }]
      : []),
    ...(showWorkspace
      ? [{ id: "workspace", icon: <WorkspaceIcon />, label: "Workspace", count: workspaceCount, onSelect: onWorkspaceDirectAction }]
      : []),
  ];
  const mode = INTERACTION_MODES.find((option) => option.value === interactionMode);
  const items: readonly ConfigureMenuItem[] =
    mode === undefined
      ? configureItems
      : [{ id: MODE_ITEM_ID, icon: <AgentIcon />, label: "Mode", detail: mode.label, count: 0 }, ...configureItems];
  const renderPanel = (id: string) =>
    id === MODE_ITEM_ID && interactionMode !== undefined ? (
      <ModeChoices
        value={interactionMode}
        onChange={(next) => {
          onInteractionModeChange(next);
          onConfigActivePanelChange(null);
        }}
      />
    ) : (
      renderConfigPanel(id)
    );
  return (
    <div
      ref={containerRef}
      className="stg:@container/composer-toolbar stg:flex stg:items-center stg:justify-between stg:gap-2 stg:px-2.5 stg:pt-1 stg:pb-2.5"
    >
      <TooltipProvider>
        <div className="stg:flex stg:shrink-0 stg:items-center stg:gap-1">
          <ConfigureMenu
            open={addOpen}
            onOpenChange={setAddOpen}
            activePanel={addPanel}
            onActivePanelChange={setAddPanel}
            items={addItems}
            renderPanel={() => workspaceContent}
            disabled={disabled}
            trigger={ADD_TRIGGER}
          />
          <ConfigureMenu
            open={configOpen}
            onOpenChange={onConfigOpenChange}
            activePanel={configActivePanel}
            onActivePanelChange={onConfigActivePanelChange}
            items={items}
            renderPanel={renderPanel}
            disabled={disabled}
          />
          {harnessSelector}
        </div>
        <div className="stg:flex stg:min-w-0 stg:items-center stg:gap-1">
          {modelSelector}
          {sendOrStop}
        </div>
      </TooltipProvider>
    </div>
  );
}

/** The two modes, as Configure's panel offers them in a narrow composer. */
function ModeChoices({
  value,
  onChange,
}: {
  readonly value: InteractionModeOption;
  readonly onChange: (mode: InteractionModeOption) => void;
}) {
  return (
    <div role="radiogroup" aria-label="Mode" className="stg:flex stg:w-64 stg:flex-col stg:gap-1">
      {INTERACTION_MODES.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          onClick={() => onChange(option.value)}
          className={cn(
            "stg:flex stg:flex-col stg:items-start stg:rounded-md stg:px-2.5 stg:py-2 stg:text-left stg:transition-colors stg:hover:bg-accent-hover",
            option.value === value && "stg:bg-accent",
          )}
        >
          <span className="stg:text-sm stg:font-medium stg:text-foreground">{option.label}</span>
          <span className="stg:text-xs stg:text-muted-foreground">{option.description}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * The agent a message goes to, named beside Configure, so the person sees
 * it is held (stigmer/stigmer#3666). Nothing for the default assistant.
 */
function AgentNameLabel({ name }: { readonly name: string | undefined }) {
  if (name === undefined || name === "") return null;
  return (
    <span
      data-stgm-composer-agent=""
      className="stg:max-w-40 stg:truncate stg:text-xs stg:text-muted-foreground"
    >
      {name}
    </span>
  );
}
