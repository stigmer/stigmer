"use client";

import { forwardRef, memo, useCallback, useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from "react";
import { cn } from "@stigmer/design-tokens";
import { getUserMessage, type ResourceRef } from "@stigmer/client";
import type { EnvVarInput } from "../vault/types.js";
import { BeforeSendCheckError, type BeforeSendAttachment, type BeforeSendHandler, type BeforeSendResult } from "./before-send.js";
import { useComposer } from "./useComposer.js";
import { ComposerToolbar } from "./ComposerToolbar.js";
import { type ConfigureMenuItem } from "./ConfigureMenu.js";
import type { HarnessOption } from "@stigmer/react-core";
import type { ModelReadinessLookup } from "../models/readiness.js";
import { FAST_SERVICE_TIER } from "@stigmer/react-core/internal";
import { type ServiceTierOption } from "@stigmer/react-core";
import { thinkingLocked, thinkingSelectable } from "@stigmer/react-core";
import { type ThinkingModeOption } from "@stigmer/react-core";
import type { InteractionModeOption } from "./InteractionModePicker.js";
import { parseModelKey } from "@stigmer/react-core";
import { useModelRegistry } from "../models/useModelRegistry.js";
import {
  assessVisionPreflight,
  visionPreflightMessage,
} from "../upload/vision-preflight.js";
import { WorkspaceEditor } from "../workspace/WorkspaceEditor.js";
import { AgentPicker } from "../agent/AgentPicker.js";
import { AgentEnvForm } from "../agent/AgentEnvForm.js";
import { PluginServerSignIn } from "../plugin/PluginServerSignIn.js";
import { SharedVaultSignIn } from "./SharedVaultSignIn.js";
import { PluginServerSignIns } from "../plugin/PluginServerSignIns.js";
import { PluginPicker } from "../plugin/PluginPicker.js";
import { PluginIcon } from "../plugin/PluginIcon.js";
import { UNSTYLED_LIST } from "../internal/element-resets.js";
import { useAgentSetup, type AgentResolution, type AgentSetupState, type PendingSignIn, type SignInVaults } from "../agent/useAgentSetup.js";
import type { AgentRunDefaults } from "../agent/run-defaults.js";
import { PersonalKeyDisclosure } from "./PersonalKeyDisclosure.js";
import { SecretFlowErrorGuide, isSecretFlowError } from "../error/SecretFlowErrorGuide.js";
import { SkillPicker } from "../skill/SkillPicker.js";
import type { UseWorkspaceEntriesReturn } from "../workspace/useWorkspaceEntries.js";
import type { UseGitHubConnectionReturn } from "../github/useGitHubConnection.js";
import { useFileUploads } from "../upload/useFileUploads.js";
import type { MessageFileView } from "../run/MessageFiles.js";
import { FileChipList } from "../upload/FileChipList.js";
import { extractClipboardFiles } from "../upload/clipboard.js";
import { useFileReferences } from "../file-reference/useFileReferences.js";
import { FileReferenceChipList } from "../file-reference/FileReferenceChipList.js";
import { FILE_REF_MIME } from "../internal/file-tree/index.js";
import { VaultPicker } from "../vault/VaultPicker.js";
import { conversationVaultsKey, type ConversationVaults } from "../vault/conversationVaults.js";
import { SYSTEM_ENV_VAR_KEYS } from "../vault/systemEnvVars.js";
import { useWhoAmI } from "@stigmer/react-core";
import { EnvironmentPicker } from "../environment/EnvironmentPicker.js";
import { describeEnvironmentChoice, inheritedRowLabel } from "../environment/copy.js";
import { resolveEnvironmentChoice, type EnvironmentReference } from "../environment/resolve.js";
import { environmentName, useEnvironmentList } from "../environment/useEnvironmentList.js";
import { useRenderTracer } from "../internal/dev/index.js";
import { Tooltip, TooltipContent, TooltipTrigger } from "../internal/tooltip.js";
import {
  AgentIcon,
  SkillIcon,
  SecretsIcon,
  EnvironmentIcon,
  AlertTriangleIcon,
  ChipSpinner,
  ResolveSpinner,
  XIcon,
} from "./icons.js";
import { Button } from "../button/Button.js";
import { HiddenFileInput, Select } from "../internal/form/index.js";

/**
 * Imperative handle exposed by {@link SessionComposer} via `ref`.
 *
 * Allows parent components to programmatically set the composer's
 * message text, focus the textarea, or submit a message directly.
 * Used for features like "Implement plan" where a CTA outside the
 * composer needs to run the agent in one click.
 *
 * @example
 * ```tsx
 * function PlanComposer({ onSubmit }: { onSubmit: SessionComposerProps["onSubmit"] }) {
 *   const composerRef = useRef<SessionComposerHandle>(null);
 *   // Switch to Agent mode and run at once, with no manual Send.
 *   const buildFromPlan = () =>
 *     composerRef.current?.submit("Build from plan", { interactionMode: "agent", buildFromPlan: true });
 *   return (
 *     <>
 *       <button onClick={buildFromPlan}>Build from plan</button>
 *       <SessionComposer ref={composerRef} onSubmit={onSubmit} />
 *     </>
 *   );
 * }
 * ```
 */
export interface SessionComposerHandle {
  /** Replace the composer's message text. */
  setMessage(message: string): void;
  /** Focus the composer's textarea. */
  focus(): void;
  /**
   * Submit a message programmatically through the composer's full submit
   * pipeline (the vault pick, the chat box's files, file references).
   *
   * Unlike calling the consumer's `onSubmit` directly, this guarantees the
   * same runtime context the user would get from pressing Send. No-ops when
   * the message is empty or the composer is disabled.
   *
   * @param message - The message to submit.
   * @param options.interactionMode - Force the interaction mode for this one
   *   submission, overriding the picker. Avoids the same-tick race when the
   *   caller also calls `onInteractionModeChange` just before submitting.
   * @param options.fileIds - Files, by id, to give with this one
   *   submission in addition to the chat box's. Used by "Build from plan"
   *   to deliver the approved plan, uploaded as a File of the
   *   conversation, to the implement run.
   * @param options.buildFromPlan - Marks this submission as the implement
   *   turn of a Plan → Build handoff (`RunSpec.build_from_plan`).
   *   The runner injects the implement-plan directive and the thread hides
   *   the turn's message; the message stays a short label for surfaces
   *   without that treatment (the CLI, history).
   */
  submit(
    message: string,
    options?: {
      interactionMode?: InteractionModeOption;
      fileIds?: string[];
      buildFromPlan?: boolean;
    },
  ): void;
}

/**
 * Context provided to `onSubmit` at the moment of submission.
 *
 * Carries the vaults the person picked for the conversation and the
 * per-message choices the composer manages. The consumer writes the
 * vault pick onto the session (`session_spec.include_my_vault` and
 * `vaults` on a first turn, a session update on a later one). A value the
 * person types never travels here: the setup forms save it in My vault.
 */
export interface SessionComposerSubmitContext {
  /**
   * The shared vaults the person picked for this conversation, in order,
   * or `undefined` when the picker was not touched or the conversation
   * already uses the pick (the conversation keeps what it uses). A pick
   * rides every send until the composer's `initialVaultRefs` and
   * `initialIncludeMyVault` show it. Set together with {@link includeMyVault}.
   */
  readonly vaults?: ResourceRef[];
  /**
   * Whether the person picked their own My vault for this conversation,
   * read first, ahead of {@link vaults}; `undefined` when the picker was
   * not touched or the conversation already uses the pick. Set together
   * with {@link vaults}.
   */
  readonly includeMyVault?: boolean;
  /**
   * The Environment the person picked for this conversation, or
   * `undefined` when they left it to the default (the agent's, else the
   * organization's). The consumer writes it onto the new conversation
   * (`session_spec.environment_ref`); the server fixes it once a turn has
   * run, so only a first message carries it.
   */
  readonly environmentRef?: ResourceRef;
  /**
   * The Files given with this message, by id, in the order they were
   * added: the chat box's ready uploads plus any the caller of
   * {@link SessionComposerHandle.submit} passed. Pass to run creation as
   * `fileIds` (`RunSpec.file_ids`).
   *
   * `undefined` when no files were given.
   */
  readonly fileIds?: string[];
  /**
   * The chat box's files as the optimistic bubble shows them. Pass to
   * `sendFollowUp` as `files` (it feeds
   * `MessageThread.pendingFiles`).
   */
  readonly files?: readonly MessageFileView[];
  /**
   * Call once the run naming {@link fileIds} exists. Before the first
   * message the chat box uploads the person's own Files; the run makes the
   * conversation its own copies, and this deletes the originals. Files
   * uploaded into the conversation are kept. Never call it before the run
   * exists: the run could no longer name them.
   */
  readonly releaseFiles?: () => Promise<void>;
  /**
   * Interaction mode selected by the user for this run.
   *
   * - `"agent"` (default): full tool access — read, write, create, delete.
   * - `"plan"`: read-only analysis — read, search, list only.
   *
   * `undefined` when no mode picker is shown (defaults to `"agent"`).
   * Pass to run creation as `interactionMode`
   * (`RunSpec.interaction_mode`).
   */
  readonly interactionMode?: InteractionModeOption;
  /**
   * Service tier the person chose for this message (stigmer/stigmer#357):
   * `"fast"` or `"standard"` once they touched the switch (an explicit
   * `"standard"` turns off a fast tier the agent's defaults would apply),
   * `undefined` while untouched, so the layer that chose the model keeps
   * its own tier. Pass to run creation as `serviceTier`
   * (`RunConfig.service_tier`).
   */
  readonly serviceTier?: ServiceTierOption;
  /**
   * Thinking mode the person chose for this message (stigmer/stigmer#772),
   * under {@link serviceTier}'s contract: explicit once touched (an
   * explicit `"disabled"` turns off thinking the agent's defaults would
   * apply), `undefined` while untouched. A model that always thinks is
   * sent as `"enabled"` whenever the message names it, what its locked
   * switch shows. Pass to run creation as `thinkingMode`
   * (`RunConfig.thinking_mode`).
   */
  readonly thinkingMode?: ThinkingModeOption;
  /**
   * Workspace-relative file paths the user referenced via drag-to-reference.
   *
   * These are lightweight "attention" signals — the agent reads the files
   * directly from the workspace filesystem. No upload, no injection.
   *
   * `undefined` when no file references are present.
   * Pass to run creation as `workspaceFileRefs`.
   */
  readonly workspaceFileRefs?: string[];
  /**
   * The submission is a Build-from-plan turn.
   *
   * Only ever set through {@link SessionComposerHandle.submit} (the thread
   * card / plan editor CTA) — there is no composer UI for it. Pass to
   * run creation as `buildFromPlan`; the runner
   * injects the implement-plan directive and the thread hides the turn's
   * machine-written message (the plan card above it is the visible cause).
   *
   * `undefined` for ordinary submissions.
   */
  readonly buildFromPlan?: boolean;
  /**
   * ID of the run this submission supersedes (edit-and-resubmit).
   *
   * Never set by the composer itself — the session viewer merges it into
   * the context when the user submits while the composer is in editing
   * mode (see `SessionComposerProps.isEditing`). Pass to run
   * creation as `supersedesRunId`; chat threads hide the superseded
   * run so the edited message replaces the original in place.
   *
   * `undefined` for ordinary submissions.
   */
  readonly supersedesRunId?: string;
}

/** A row the host adds to the composer's configure menu, and what it opens. */
export interface ComposerSetting {
  readonly item: ConfigureMenuItem;
  readonly panel: React.ReactNode;
}

/** Props for {@link SessionComposer}. */
export interface SessionComposerProps {
  /**
   * Called when the user submits a message.
   *
   * The optional `context` parameter carries aggregated runtime data
   * collected by the composer. When present, its `includeMyVault` and
   * `vaults` are written onto the conversation.
   */
  readonly onSubmit: (
    message: string,
    modelName?: string,
    context?: SessionComposerSubmitContext,
  ) => void;
  /**
   * Optional pre-send check invoked with the trimmed message and attached file
   * metadata before `onSubmit`. Returning `{ action: "block", reason }` keeps
   * the message in the box without sending it and shows `reason` below the
   * composer; `{ action: "rewrite", message }` sends the replacement text.
   * Rejections fail closed (the message is not sent).
   */
  readonly onBeforeSend?: BeforeSendHandler;
  /**
   * Called when an internal composer hook (such as `onBeforeSend`) throws or
   * rejects. Receives a user-facing message and the underlying {@link Error}.
   */
  readonly onError?: (message: string, error: Error) => void;
  /** Shows loading indicator on the send button. */
  readonly isSubmitting?: boolean;
  /**
   * Disables the entire composer (e.g., while a turn waits for an answer:
   * a message sent while a turn works waits for it, so a working turn
   * leaves the composer open).
   */
  readonly disabled?: boolean;
  /**
   * Why Send is held while the message can still be written, in words (the
   * chosen model cannot run here yet: "Connect Anthropic to run Claude
   * Sonnet 4.6."). Send stays disabled while it is set; the reason prints
   * as a line under the box, which Send names as its accessible
   * description.
   */
  readonly sendBlockedReason?: string;
  /**
   * Whether the host already shows {@link sendBlockedReason} beside the box,
   * as a notice above it: the line under the box is then kept for screen
   * readers alone, which hear it on Send, so nobody reads it twice.
   *
   * @default false
   */
  readonly sendBlockedReasonShown?: boolean;
  /**
   * Each model's readiness for this organization, from `useModelReadiness`:
   * the model picker marks a model that cannot run here ("Needs an
   * Anthropic key") and lists it after the ready ones. Omitted, nothing is
   * marked.
   */
  readonly modelReadinessOf?: ModelReadinessLookup;
  /**
   * The mark on a model that cannot run here, in place of the key it needs
   * ("Needs an Anthropic key"): for people who cannot add one, such as an
   * app's own users.
   */
  readonly modelNotReadyLabel?: string;

  /**
   * When provided, the Send button becomes a Stop control while a run
   * is in flight and nothing is typed — clicking it calls this handler
   * (graceful cancel, escalating to terminate on a repeat press). Once a
   * message is typed the button sends it, to wait for the working turn.
   * The card is not dimmed so Stop reads as live and clickable.
   *
   * Opt-in: when omitted, the composer behaves exactly as before. Typically
   * wired to `useSessionConversation`'s `stop`, gated on `isStoppable`.
   */
  readonly onStop?: () => void;
  /** `true` while a stop request is in flight — shows a spinner on the Stop button. */
  readonly isStopping?: boolean;

  /**
   * Marks the composer as editing a previously sent message
   * (edit-and-resubmit). Renders an "Editing message" banner above the
   * textarea with a cancel (X) affordance; Escape in the textarea also
   * cancels. The banner is purely presentational — the viewer owns the
   * editing state and attaches the supersede link on submit.
   *
   * Opt-in: when omitted, the composer behaves exactly as before.
   */
  readonly isEditing?: boolean;
  /**
   * Called when the user cancels editing (banner X or Escape).
   *
   * The consumer clears its editing state and typically clears the
   * prefilled text via {@link SessionComposerHandle.setMessage}.
   * Required for the editing banner to render its cancel affordance;
   * ignored when `isEditing` is false.
   */
  readonly onCancelEdit?: () => void;

  /**
   * Currently selected run harness.
   *
   * Controls which models appear in the model selector and flows
   * through to session creation. When omitted, defaults to `"stigmer"`.
   */
  readonly harness?: HarnessOption;
  /**
   * Called when the user switches the harness.
   *
   * Providing this callback enables the harness selector in the toolbar.
   */
  readonly onHarnessChange?: (harness: HarnessOption) => void;
  /** Show the harness selector in the toolbar. @default false */
  readonly showHarnessSelector?: boolean;
  /**
   * One line under the model picker's harness row saying why the harness
   * is fixed, as for an agent without a computer, which runs on Stigmer
   * alone (`claudeNotOfferedCopy`).
   */
  readonly harnessNote?: string;

  /**
   * Currently selected interaction mode.
   *
   * When `onInteractionModeChange` is provided, renders a mode picker
   * in the toolbar. Defaults to `"agent"` when omitted.
   */
  readonly interactionMode?: InteractionModeOption;
  /**
   * Called when the user switches the interaction mode.
   *
   * Providing this callback enables the mode picker in the toolbar.
   */
  readonly onInteractionModeChange?: (mode: InteractionModeOption) => void;
  /** Show the interaction mode picker in the toolbar. @default false */
  readonly showInteractionModePicker?: boolean;

  /**
   * Initial model ID for the model selector: a model the message asks for
   * unless the person picks another (the conversation's last pick, a
   * remembered one). Re-applied when it changes until the person picks.
   */
  readonly defaultModelId?: string;
  /**
   * The run defaults of the agent the message runs, when they apply to
   * this conversation's harness (`agentRunDefaultsFor`). While the person
   * has not picked a model and {@link defaultModelId} names none, the
   * picker reads "Agent default: <model>" with the agent's tier and
   * thinking as its switches' state, and an untouched send asks for no
   * model, tier or thinking, so the server applies the agent's. A model
   * remembered on the device does not belong here: the host passes it as
   * `defaultModelId` only where the agent names no model.
   *
   * Once the person picked a model, the picker lists "Agent default:
   * <model>" as the way back: choosing it drops their model, tier and
   * thinking picks (and calls {@link onModelPickCleared}). Every pick is
   * also dropped when {@link agentRef} names another agent, and a model
   * pick when the harness changes to one that does not list the model.
   */
  readonly agentRunDefaults?: AgentRunDefaults;
  /** Called when the user changes the selected model. */
  readonly onModelChange?: (modelId: string) => void;
  /**
   * Called when the person chooses the agent's default model back in the
   * picker (see {@link agentRunDefaults}). A host that remembers the
   * person's model pick and sends it when the composer names none (the
   * built-in session flows do) forgets the pick here, or the agent's
   * default the picker shows would not be what the send runs.
   */
  readonly onModelPickCleared?: () => void;
  /** Show the model selector. @default true */
  readonly showModelSelector?: boolean;

  /**
   * Workspace state managed by {@link useWorkspaceEntries}.
   * When provided, renders a workspace trigger in the toolbar
   * that opens a popover with the workspace editor.
   */
  readonly workspace?: UseWorkspaceEntriesReturn;
  /** GitHub connection state for the repo picker. */
  readonly gitHubConnection?: UseGitHubConnectionReturn;
  /** Show the GitHub Repo source button. @default true */
  readonly enableGitHub?: boolean;
  /** Show the Local Folder source button. @default false */
  readonly enableLocal?: boolean;
  /**
   * Native folder picker callback passed through to {@link WorkspaceEditor}.
   * When provided, clicking "Local Folder" opens a native dialog instead
   * of the inline text input. See {@link WorkspaceEditorProps.onBrowseLocalFolder}.
   */
  readonly onBrowseLocalFolder?: () => Promise<string | null>;

  /**
   * Organization id for agent, plugin, and skill searches (a slug is also accepted).
   * Required when agent, plugin, or skill pickers are enabled.
   */
  readonly org?: string;

  /**
   * Currently selected agent reference, or null if none.
   * When `onAgentRefChange` is provided, an agent trigger
   * appears in the toolbar (single-select).
   */
  readonly agentRef?: ResourceRef | null;
  /**
   * Name the agent the message goes to beside Configure: its slug while it
   * is read, its name once read. The console's launcher sets it, so Start
   * session from an agent's page says which agent it keeps; an app's own
   * chat, curated to its agent, leaves it off.
   * @default false
   */
  readonly nameAgent?: boolean;
  /** Called when the agent selection changes. Providing this enables the agent trigger. */
  readonly onAgentRefChange?: (ref: ResourceRef | null) => void;
  /**
   * Called when the agent setup flow resolves how the agent should
   * be used for session creation.
   *
   * Every {@link AgentResolution} starts the session on `agentRef`; the
   * mode says where the agent's declared keys come from:
   * - `"saved"` — the vaults the conversation uses hold them
   * - `"direct"` — nothing is needed from the user
   *
   * Set to `null` when the agent is deselected.
   */
  readonly onAgentResolutionChange?: (resolution: AgentResolution | null) => void;

  /**
   * Called whenever the agent setup's error changes: an {@link Error} when
   * resolution (or env submission) fails, `null` when the error clears.
   *
   * This is the ONLY way an embedder can observe a failed mount-time
   * resolution of {@link SessionComposerProps.initialAgentRef}: the failure
   * is captured internally and rendered inside the Configure popover's
   * agent panel — a surface a locked, end-user-facing embed never opens.
   * A parent that gates behavior on `onAgentResolutionChange` alone waits
   * forever on a resolution that already failed; wire this to surface the
   * reason instead.
   */
  readonly onAgentSetupErrorChange?: (error: Error | null) => void;

  /**
   * Agent to auto-select when the composer mounts.
   *
   * When provided, the composer runs the full agent resolution flow
   * on mount — exactly as if the user had picked this agent in the
   * {@link AgentPicker}. If the agent needs keys no vault of the
   * conversation holds, the form asking for them (saved in My vault)
   * appears automatically.
   *
   * One-time: consumed on mount; subsequent changes are ignored.
   * To change the agent after mount, use the picker or
   * `onAgentRefChange` externally.
   *
   * Send waits for this agent: until the parent holds an agent
   * ({@link SessionComposerProps.agentRef}, set through `onAgentRefChange`
   * once the agent's setup is ready; a parent that leaves `agentRef`
   * unset is taken to hold it once the setup is ready), or until the
   * person removes the agent themselves (clears it in the picker, or backs
   * out of its setup). The line under the box says why it waits: the agent
   * is loading; it owes a sign-in or a key, which its panel asks for; or
   * its read failed, in the error's words, with Try again. A first message
   * never starts a conversation with the default assistant in its place.
   *
   * Requires `org` and `onAgentRefChange` to be set (same
   * prerequisites as the agent picker).
   *
   * @example
   * ```tsx
   * <SessionComposer
   *   onSubmit={handleCreate}
   *   org="acme"
   *   agentRef={agentRef}
   *   onAgentRefChange={setAgentRef}
   *   onAgentResolutionChange={setResolution}
   *   initialAgentRef={{ org: "stigmer", slug: "agent-creator" }}
   * />
   * ```
   */
  readonly initialAgentRef?: ResourceRef;

  /**
   * Name, below the composer, the keys the selected agent declares
   * (`agent.spec.env`): a run of the agent reads those keys from the
   * person's My vault when the conversation includes it, so the person
   * sees what the agent can read before sending the first message of a
   * conversation on it. A disclosure, not a gate: nothing is withheld or
   * asked. Shown only when an agent is selected, declares at least one
   * key, and the conversation includes My vault.
   *
   * Opt-in: a host enables it where a conversation is about to start on
   * an agent (the new-session launcher, or a conversation moving to a
   * different agent), never for a guest, who has no vault.
   *
   * @default false
   */
  readonly disclosePersonalKeys?: boolean;

  /**
   * The agent version the conversation is pinned to, when the next
   * message runs on the session's own agent: the personal-key line names
   * the keys that version declares. Omitted when the next message starts
   * the agent fresh (its current version).
   */
  readonly personalKeysVersionHash?: string;

  /**
   * Offer a Vaults entry in the Configure menu, where the person picks the
   * vaults this conversation uses: My vault, a fixed first row they tick
   * or untick, then the shared vaults in order. The conversation uses
   * exactly these. Never for a guest: a chat link's visitor brings no
   * vaults.
   *
   * @default false
   */
  readonly enableVaultPicker?: boolean;

  /**
   * The shared vaults the conversation lists already, shown as the picker's
   * starting selection. Keep it equal to what the conversation uses as that
   * changes (reload the conversation after saving a pick): a pick is sent
   * with every message until this and {@link initialIncludeMyVault} show it.
   */
  readonly initialVaultRefs?: readonly ResourceRef[];

  /**
   * Whether the conversation includes its sender's My vault already, the
   * picker's starting tick. Also what the agent's setup and the plugins'
   * sign-ins weigh while the picker is untouched. Keep it current with
   * {@link initialVaultRefs}: a pick is sent until both show it.
   *
   * @default true
   */
  readonly initialIncludeMyVault?: boolean;

  /**
   * The identity that created the conversation this composer continues.
   * Only its creator may change which vaults it uses (the server refuses
   * anyone else's session update), so the picker is read-only for every
   * other viewer. Ignored while composing a new conversation, which the
   * person at the keyboard creates.
   */
  readonly vaultPickCreatorId?: string;

  /**
   * Offer an Environment entry in the Configure menu, where the person
   * picks the Environment a new conversation runs in (its sandbox's
   * packages and network). The entry says which one applies and why
   * ("data-science · the agent's default"). Only for a conversation's
   * first message, which fixes it; never for a guest, a conversation on
   * the person's own machine, or a server whose conversations no
   * Environment governs (`useEnvironmentsNotApplying`).
   *
   * @default false
   */
  readonly enableEnvironmentPicker?: boolean;

  /**
   * What applies when the person picks no Environment: the agent's
   * default, else the organization's. Read by the entry's preview and the
   * picker's first row; the server resolves the same order when the
   * conversation is created.
   */
  readonly environmentDefaults?: {
    readonly agent?: EnvironmentReference;
    readonly organization?: EnvironmentReference;
  };

  /**
   * The conversation this composer adds turns to, when it continues one.
   * A host that keeps the composer mounted across conversations (the
   * desktop app does) passes it, so a vault pick made for one conversation
   * is never sent with another.
   */
  readonly sessionId?: string;
  /**
   * Settings the host adds to the composer's configure menu, after its own
   * (the session view's run settings: engine, model, target, environment
   * and auto-approve). Each is a menu row and the panel it opens.
   */
  readonly extraSettings?: readonly ComposerSetting[];

  /**
   * Lock the current agent: the Agent entry is removed from the
   * Configure menu so the user cannot swap or deselect it.
   *
   * Locking does not unwire the agent machinery — `initialAgentRef`
   * resolution still runs on mount, and when the agent requires
   * keys the form asking for them stays reachable in the Configure
   * menu until setup completes (lock ≠ unwire). Pair with
   * `initialAgentRef` to pin a pre-configured agent in end-user-facing
   * embeds (see `SessionViewer` / `NewSessionViewer` `audience`).
   *
   * @default false
   */
  readonly lockAgent?: boolean;

  /**
   * Plugins the conversation uses, each whole: their skills, agents, hooks
   * and MCP servers. When `onPluginRefsChange` is provided, a Plugins entry
   * appears in the Configure menu, with a sign-in row for each of the
   * picked plugins' servers that signs in.
   */
  readonly pluginRefs?: ResourceRef[];
  /** Called when the plugin selection changes. Providing this enables the Plugins entry. */
  readonly onPluginRefsChange?: (refs: ResourceRef[]) => void;

  /**
   * Currently selected skill references.
   * When `onSkillRefsChange` is provided, a skill trigger
   * appears in the toolbar.
   */
  readonly skillRefs?: ResourceRef[];
  /** Called when the skill selection changes. Providing this enables the skill trigger. */
  readonly onSkillRefsChange?: (refs: ResourceRef[]) => void;

  /**
   * Enable file upload support in the composer.
   *
   * When `true`, renders an attach button in the toolbar and enables
   * drag-and-drop file upload plus clipboard paste on the textarea —
   * pasting a screenshot attaches it exactly like a picked file, with
   * a generated `pasted-image-*` filename. Each file is uploaded as a
   * Stigmer File the moment it is added (into the conversation when
   * `sessionId` is set, else as the person's own File, under `org`) and
   * named in `context.fileIds` on submit.
   *
   * @default true
   */
  readonly enableFiles?: boolean;

  /**
   * Enable workspace file-reference support via drag-to-reference.
   *
   * When `true`, dragging a file from the workspace tree into the
   * composer creates a file-reference chip (no upload). Referenced
   * paths are included in `context.workspaceFileRefs` on submit.
   *
   * @default true
   */
  readonly enableFileReferences?: boolean;

  /**
   * Called when a file is rejected (e.g., exceeds the 500 MB limit).
   * Consumers can use this for toast notifications.
   */
  readonly onFileValidationError?: (message: string) => void;

  /**
   * Files to attach programmatically when the composer mounts.
   *
   * When provided, the composer uploads these files via the same
   * upload pipeline as user-selected files. File chips appear in the
   * UI so the user sees what is attached.
   *
   * One-time: consumed when the value first becomes truthy.
   * Subsequent changes are ignored. This allows async resource
   * fetching — the effect waits for the files to be ready.
   *
   * Requires `enableFiles` to be `true` (default).
   *
   * @example
   * ```tsx
   * const yaml = serializeManifest(agent);
   * const file = new File([yaml], "my-agent.yaml", { type: "text/yaml" });
   *
   * <SessionComposer
   *   onSubmit={handleSubmit}
   *   initialFiles={[file]}
   *   initialAgentRef={{ org: "stigmer", slug: "agent-creator" }}
   * />
   * ```
   */
  readonly initialFiles?: File[];

  /**
   * The message the textarea starts with, read once on mount like
   * `initialFiles` and `initialAgentRef`: a first message written for the
   * person (the launcher's example pick), which they may send as it is or
   * change. A later value never replaces what they typed; mount a new
   * composer (a new `key`) for a new starting message.
   */
  readonly initialMessage?: string;

  /** Placeholder text for the textarea. @default "Reply\u2026" */
  readonly placeholder?: string;
  /** Initial number of visible rows. @default 1 */
  readonly initialRows?: number;
  /** Auto-focus the textarea on mount. @default false */
  readonly autoFocus?: boolean;
  /** ARIA label for the composer region. @default "Send message" */
  readonly ariaLabel?: string;

  /** Additional CSS class names for the root container. */
  readonly className?: string;
}

/**
 * Unified message composer for Stigmer sessions.
 *
 * Combines a self-resizing textarea, model selector, and context pickers
 * (agent, workspace, plugins, skills) into a single input card.
 *
 * The toolbar uses a two-group layout:
 * - **Left (primary state):** Interaction Mode, Model Selector
 * - **Right (secondary actions, icon-only):** Workspace, Attach, Configure (Agent, Plugins, Skills, Vaults, Environment), Send
 *
 * Selected items render as removable chips between the textarea and toolbar.
 *
 * Used for both new session creation (launcher) and follow-up messages
 * within an existing session. Layout positioning is the consumer's
 * responsibility.
 *
 * Uses `<div role="form">` instead of `<form>` so it can be embedded
 * inside host application forms without nesting violations.
 *
 * All visual properties flow through `--stgm-*` tokens.
 *
 * @example
 * ```tsx
 * // Launcher with all context types
 * <SessionComposer
 *   onSubmit={handleCreate}
 *   org={org}
 *   agentRef={agentRef}
 *   onAgentRefChange={setAgentRef}
 *   onAgentResolutionChange={setResolution}
 *   workspace={workspace}
 *   enableGitHub
 *   pluginRefs={pluginRefs}
 *   onPluginRefsChange={setPluginRefs}
 *   skillRefs={skillRefs}
 *   onSkillRefsChange={setSkillRefs}
 *   initialRows={3}
 *   placeholder="Describe what you need help with..."
 *   autoFocus
 * />
 *
 * // Pre-filled launcher (auto-selects agent on mount)
 * <SessionComposer
 *   onSubmit={handleCreate}
 *   org={org}
 *   agentRef={agentRef}
 *   onAgentRefChange={setAgentRef}
 *   onAgentResolutionChange={setResolution}
 *   initialAgentRef={{ org: "stigmer", slug: "agent-creator" }}
 *   placeholder="Describe the agent you want to create..."
 *   initialRows={3}
 *   autoFocus
 * />
 *
 * // Follow-up (compact, workspace only)
 * <SessionComposer
 *   onSubmit={(msg, model) => conv.sendFollowUp(msg, { modelName: model })}
 *   disabled={!conv.canSendFollowUp}
 *   isSubmitting={conv.isSending}
 *   workspace={workspace}
 * />
 * ```
 */
const SessionComposerInner = forwardRef<SessionComposerHandle, SessionComposerProps>(function SessionComposer({
  onSubmit,
  onBeforeSend,
  onError,
  isSubmitting = false,
  disabled = false,
  sendBlockedReason,
  sendBlockedReasonShown = false,
  modelReadinessOf,
  modelNotReadyLabel,
  onStop,
  isStopping = false,
  isEditing = false,
  onCancelEdit,
  harness,
  onHarnessChange,
  showHarnessSelector = false,
  harnessNote,
  interactionMode,
  onInteractionModeChange,
  showInteractionModePicker = false,
  defaultModelId,
  agentRunDefaults,
  onModelChange,
  onModelPickCleared,
  showModelSelector = true,
  workspace,
  gitHubConnection,
  enableGitHub = true,
  enableLocal = false,
  onBrowseLocalFolder,
  org,
  agentRef,
  nameAgent = false,
  onAgentRefChange,
  onAgentResolutionChange,
  onAgentSetupErrorChange,
  initialAgentRef,
  disclosePersonalKeys = false,
  personalKeysVersionHash,
  enableVaultPicker = false,
  initialVaultRefs,
  initialIncludeMyVault = true,
  vaultPickCreatorId,
  enableEnvironmentPicker = false,
  environmentDefaults,
  sessionId,
  extraSettings,
  lockAgent = false,
  pluginRefs,
  onPluginRefsChange,
  skillRefs,
  onSkillRefsChange,
  enableFiles = true,
  enableFileReferences = true,
  onFileValidationError,
  initialFiles,
  initialMessage,
  placeholder = "Reply\u2026",
  initialRows = 1,
  autoFocus = false,
  ariaLabel = "Send message",
  className,
}, ref) {
  useRenderTracer("SessionComposer", { disabled, isSubmitting });

  const [modelId, setModelIdRaw] = useState<string | undefined>(defaultModelId);
  const userOverrodeModel = useRef(false);

  // Sync internal modelId when the external defaultModelId prop changes
  // (e.g., the last pick resolves after runs load). Only sync if the
  // user hasn't made a local selection in this composer instance. A seed
  // that goes away is followed too: a remembered model the host withdraws
  // once the agent's defaults load must not linger as a pick.
  useEffect(() => {
    if (!userOverrodeModel.current) {
      setModelIdRaw(defaultModelId);
    }
  }, [defaultModelId]);

  const setModelId = useCallback((id: string | undefined) => {
    userOverrodeModel.current = true;
    setModelIdRaw(id);
  }, []);

  // Service tier (#357): the person's own choice, `undefined` until they
  // touch the switch. Untouched, the switch shows the tier of the layer
  // that chose the model (the agent's defaults, else standard) and the
  // send asks for none; touched, the send carries it explicitly, off as
  // well as on. The ModelSelector's fail-safe sets "standard" when the
  // person switches to a model without a fast tier. What actually rides
  // the submit is decided by the derived effective run selection below
  // (#663) — state here records the person's intent only.
  const [serviceTierPick, setServiceTierPick] = useState<ServiceTierOption | undefined>(undefined);

  // Thinking mode (#772): the tier's twin, same intent-vs-effective split.
  const [thinkingModePick, setThinkingModePick] = useState<ThinkingModeOption | undefined>(undefined);

  // The person's picks belong to the agent they were made for: a thinking
  // turned off for one agent sent to the next as an explicit off, under a
  // pill reading that agent's default, is a choice nobody made. A change
  // of agent drops every pick and follows the host's seed again. Keyed on
  // the agent itself, not its version: the setup bridge re-reports the
  // same agent as its resolution settles.
  const agentKey = agentRef ? `${agentRef.org}/${agentRef.slug}` : "";
  const picksAgentKeyRef = useRef(agentKey);
  useEffect(() => {
    if (picksAgentKeyRef.current === agentKey) return;
    picksAgentKeyRef.current = agentKey;
    userOverrodeModel.current = false;
    setModelIdRaw(defaultModelId);
    setServiceTierPick(undefined);
    setThinkingModePick(undefined);
  }, [agentKey, defaultModelId]);

  // A tier or thinking pick made with no model of the person's own adjusts
  // the model the picker showed. When the agent's default model arrives
  // or changes under it (the agent's spec loads after the composer), the
  // pick was made for another model, so it is dropped.
  const inheritedModel = agentRunDefaults?.modelName ?? "";
  const picksInheritedModelRef = useRef(inheritedModel);
  useEffect(() => {
    if (picksInheritedModelRef.current === inheritedModel) return;
    picksInheritedModelRef.current = inheritedModel;
    if (userOverrodeModel.current) return;
    setServiceTierPick(undefined);
    setThinkingModePick(undefined);
  }, [inheritedModel]);

  // Active harness mirror: controlled hosts (both viewers) keep the
  // `harness` prop current, but with `showHarnessSelector` the dropdown
  // lives inside ModelSelector and an uncontrolled host would leave the
  // prop stale — the mirror keeps the effective-model resolution scoped
  // to the harness the picker is actually showing.
  const [activeHarness, setActiveHarness] = useState<HarnessOption>(
    harness ?? "stigmer",
  );
  useEffect(() => {
    if (harness !== undefined) setActiveHarness(harness);
  }, [harness]);

  const [displayNames, setDisplayNames] = useState<Map<string, string>>(
    () => new Map(),
  );

  const [isCheckingBeforeSend, setIsCheckingBeforeSend] = useState(false);
  const isDisabled = disabled || isSubmitting || isCheckingBeforeSend;

  // Stop-mode: an in-flight, stoppable run. The person can still write: a
  // message sent now is queued for the agent's next step. Send gives way to
  // Stop, and the card stays un-dimmed so Stop reads as live.
  const stopMode = onStop != null;

  const showAgent = onAgentRefChange != null && org != null;
  const showPlugins = onPluginRefsChange != null && org != null;
  const showWorkspace = workspace != null;
  const showSkills = onSkillRefsChange != null && org != null;
  const showAttach = enableFiles;

  // ---------------------------------------------------------------------------
  // Configure menu state — drives the Tier 2 drill-down popover
  // ---------------------------------------------------------------------------

  const [configOpen, setConfigOpen] = useState(false);
  const [configActivePanel, setConfigActivePanel] = useState<string | null>(null);

  // ---------------------------------------------------------------------------
  // The vaults the conversation uses — My vault when included, then the
  // listed shared vaults; exactly what its runs read
  // ---------------------------------------------------------------------------

  // The person's pick: `undefined` while nothing is pending, so an
  // untouched picker never rewrites what the conversation uses. A pick is
  // pending until the conversation uses it: every send carries it, and
  // once the host's starting choice shows it (the host reloads the
  // conversation after its save), it is dropped and no later send carries
  // it. So a failed save is sent again, a change made in another tab shows
  // and is never overwritten, and a pick back to what the conversation
  // uses is no change. Compared by content, as the setup hooks key it. A
  // pick belongs to the conversation it was made in: another conversation
  // starts from what it uses.
  const [vaultPick, setVaultPick] = useState<ConversationVaults | undefined>(undefined);
  const [vaultPickSessionId, setVaultPickSessionId] = useState(sessionId);
  if (vaultPickSessionId !== sessionId) {
    setVaultPickSessionId(sessionId);
    setVaultPick(undefined);
  }
  const initialVaultsKey = (initialVaultRefs ?? []).map((ref) => `${ref.org}/${ref.slug}`).join(",");
  const initialChoice = useMemo<ConversationVaults>(
    () => ({ includeMyVault: initialIncludeMyVault, vaults: initialVaultRefs ?? [] }),
    // Keyed by content: hosts pass a fresh array per render.
    [initialIncludeMyVault, initialVaultsKey],
  );
  if (vaultPick !== undefined && conversationVaultsKey(vaultPick) === conversationVaultsKey(initialChoice)) {
    setVaultPick(undefined);
  }
  const shownVaults = vaultPick ?? initialChoice;
  const showVaults = enableVaultPicker && org != null;

  // The Environment the person picked for the new conversation:
  // `undefined` while it is left to the default. A pick belongs to the
  // conversation it was made in, as the vault pick does.
  const [environmentPick, setEnvironmentPick] = useState<ResourceRef | undefined>(undefined);
  const [environmentPickSessionId, setEnvironmentPickSessionId] = useState(sessionId);
  if (environmentPickSessionId !== sessionId) {
    setEnvironmentPickSessionId(sessionId);
    setEnvironmentPick(undefined);
  }
  const showEnvironment = enableEnvironmentPicker && org != null;
  const { environments } = useEnvironmentList(showEnvironment ? org : null);
  const environmentNameOf = useCallback(
    (ref: { readonly slug: string }) => {
      const found = environments.find((environment) => environment.metadata?.slug === ref.slug);
      return found ? environmentName(found) : ref.slug;
    },
    [environments],
  );
  const agentEnvironment = environmentDefaults?.agent;
  const organizationEnvironment = environmentDefaults?.organization;
  const inheritedEnvironment = useMemo(
    () => resolveEnvironmentChoice({ agent: agentEnvironment, organization: organizationEnvironment }),
    [agentEnvironment, organizationEnvironment],
  );
  const environmentPreview = useMemo(
    () =>
      describeEnvironmentChoice(
        resolveEnvironmentChoice({ own: environmentPick, agent: agentEnvironment, organization: organizationEnvironment }),
        environmentNameOf,
      ),
    [environmentPick, agentEnvironment, organizationEnvironment, environmentNameOf],
  );

  // Only a conversation's creator may change which vaults it uses: the
  // server refuses anyone else's session update, so the picker is
  // read-only for a teammate. A new conversation is the person's own.
  const continuesConversation = sessionId !== undefined;
  const { account: viewer } = useWhoAmI({ enabled: showVaults && continuesConversation });
  const viewerId = viewer?.metadata?.id ?? "";
  const canChangeVaults =
    !continuesConversation || (viewerId !== "" && viewerId === (vaultPickCreatorId ?? ""));

  // A value the person types, and a sign-in they make for a run that may
  // read My vault, are saved in My vault (a run that never reads it signs
  // in into a listed vault instead, `ClosedMyVaultSignIns`). A
  // conversation that leaves My vault out would never read them,
  // so the picker ticks My vault for its creator: the very next turn (which
  // carries the pick) uses them, and the person sees the tick and can undo
  // it. Without the picker the host decides, and nothing is ticked. A save
  // or a sign-in lands after a wait, so the tick is laid over the pick as
  // it stands then, keeping a vault the person picked meanwhile. Answers
  // whether the conversation now includes My vault.
  const initialChoiceRef = useRef(initialChoice);
  initialChoiceRef.current = initialChoice;
  const shownVaultsRef = useRef(shownVaults);
  shownVaultsRef.current = shownVaults;
  const canTickMyVault = showVaults && canChangeVaults;
  const includeMyVaultForSave = useCallback((): boolean => {
    if (!canTickMyVault) return shownVaultsRef.current.includeMyVault;
    setVaultPick((pick) => {
      const current = pick ?? initialChoiceRef.current;
      return current.includeMyVault ? pick : { includeMyVault: true, vaults: [...current.vaults] };
    });
    return true;
  }, [canTickMyVault]);

  // ---------------------------------------------------------------------------
  // Setup hooks — instantiated before handleSubmit so it can read their state
  // ---------------------------------------------------------------------------

  // The platform's own keys are filled in the runner, so the setups never
  // ask for them; every other key comes from the vaults the conversation
  // uses.
  const platformKeys = useMemo(() => new Set(SYSTEM_ENV_VAR_KEYS), []);

  const agentSetup = useAgentSetup(
    showAgent ? (org ?? null) : null,
    platformKeys,
    shownVaults,
  );

  // ---------------------------------------------------------------------------
  // Opened for an agent: Send waits for it
  // ---------------------------------------------------------------------------

  // A composer opened for an agent (the agent page's Start session, an
  // embedded chat's agent) never sends without it, for every audience: a
  // message sent while the parent holds no agent starts a conversation with
  // the default assistant, and nothing on screen says so (stigmer#3481,
  // stigmer#2748, stigmer#3550). Send waits until the parent holds an agent,
  // however the setup's reads end and in whatever order they answer, or
  // until the person removes the agent themselves. A parent that leaves
  // `agentRef` uncontrolled is taken to hold the agent once its setup is
  // ready.
  const [initialAgentRemoved, setInitialAgentRemoved] = useState(false);
  const holdsAgent = agentRef != null || (agentRef === undefined && agentSetup.state.status === "ready");
  const waitsForAgent = initialAgentRef !== undefined && showAgent && !holdsAgent && !initialAgentRemoved;

  // The error's own bridge, beside the resolution's: the setup error is
  // orthogonal to phase and is otherwise visible ONLY inside the Configure
  // popover -- which a locked end-user embed never opens. Without this, a
  // failed mount-time resolution of initialAgentRef is invisible to the
  // parent (the resolution callback never fires on failure) and any parent
  // gate waiting on it holds forever.
  useEffect(() => {
    onAgentSetupErrorChange?.(agentSetup.state.error ?? null);
  }, [agentSetup.state.error, onAgentSetupErrorChange]);

  // ---------------------------------------------------------------------------
  // Uploads — file upload state machine
  // ---------------------------------------------------------------------------

  const uploads = useFileUploads(
    enableFiles
      ? { org, sessionId, onValidationError: onFileValidationError }
      : undefined,
  );

  // -------------------------------------------------------------------------
  // Vision preflight (stigmer/stigmer#365, #386) — predicts which attached
  // images the runner will degrade to "not viewable inline" (per-image /
  // per-turn byte budget from the registry document) or that the selected
  // model is explicitly blind. Non-blocking by design: the files still
  // upload and mount fine, they just won't reach the model as pixels — so
  // this warns, it never gates the send.
  // -------------------------------------------------------------------------

  const {
    getByKey: registryGetByKey,
    getModel: registryGetModel,
    visionLimits,
    isLoading: isRegistryLoading,
  } = useModelRegistry();
  const { defaultModel: harnessDefaultModel, getModel: harnessGetModel } = useModelRegistry({
    harness: activeHarness,
  });

  // A model belongs to one engine. When the engine changes under a
  // model the person picked (their own engine pick, or an agent whose
  // engine loads after the pick), a model the new engine does not list
  // is dropped, with the tier and thinking chosen for it, and the host's
  // seed applies again: the unified lookup below would still find it and
  // send it with an engine that does not run it. A model the new engine
  // lists stays picked.
  const picksHarnessRef = useRef(activeHarness);
  useEffect(() => {
    if (picksHarnessRef.current === activeHarness) return;
    picksHarnessRef.current = activeHarness;
    if (!userOverrodeModel.current || modelId === undefined) return;
    const key = parseModelKey(modelId);
    const listed =
      (key === undefined || key.harness === activeHarness)
      && harnessGetModel(key?.modelId ?? modelId) !== undefined;
    if (listed) return;
    userOverrodeModel.current = false;
    setModelIdRaw(defaultModelId);
    setServiceTierPick(undefined);
    setThinkingModePick(undefined);
  }, [activeHarness, modelId, defaultModelId, harnessGetModel]);

  // -------------------------------------------------------------------------
  // Effective run selection (stigmer/stigmer#663) — the ONE resolution of
  // "which model and tier will this send actually run". The model pill,
  // the fast-tier gate, the vision preflight, and the submit payload all
  // read it, so the pill can never promise a selection the wire doesn't
  // carry (the #663 failure: a fallback pill with an armed fast tier over
  // an empty model — refused fail-closed at create).
  //
  // Adoption of the harness default is gated on `showModelSelector`: with
  // no pill there is no displayed promise, and whoever hid the picker owns
  // the model (the chat link's guest profile server-side, a host pin) — the
  // guest no-modelName invariant depends on this gate staying put.
  //
  // The agent's run defaults come before that adoption: while nothing
  // names a model, the agent's model is what runs, so the pill shows it
  // and the send names none (the server applies the agent's choice, which
  // a client copy would freeze into the message as if it were the
  // person's).
  // -------------------------------------------------------------------------

  const inheritsAgentModel = agentRunDefaults !== undefined && !modelId;

  const effective = useMemo(() => {
    // modelId may be a compound "harness/id" key (unified picker) or a
    // plain id — resolve through the unambiguous compound lookup first,
    // mirroring the submit path's parseModelKey handling.
    const stateModel = modelId
      ? (registryGetByKey(modelId) ?? registryGetModel(modelId))
      : undefined;

    let effectiveModelId = modelId;
    let effectiveModel = stateModel;
    if (inheritsAgentModel) {
      effectiveModelId = undefined;
      effectiveModel = harnessGetModel(agentRunDefaults.modelName);
    } else if (showModelSelector && !isRegistryLoading && stateModel === undefined) {
      // Empty state, or an id the registry no longer lists (e.g. a retired
      // model carried over from the last run): the pill falls back to
      // the harness default, so the submission adopts it too. While the
      // registry is still loading nothing can be classified — pass the raw
      // id through unmodified rather than misadopting the default.
      effectiveModelId = harnessDefaultModel?.modelId ?? modelId;
      effectiveModel = harnessDefaultModel;
    }

    // What the switches show: the person's choice, else the choice of the
    // layer that chose the model — the agent's while its model runs; a
    // model the message names gets no less specific layer's tier or
    // thinking (the server's rule), so it starts standard and off.
    const serviceTier: ServiceTierOption =
      serviceTierPick ?? (inheritsAgentModel ? agentRunDefaults.serviceTier : undefined) ?? "standard";
    const thinkingMode: ThinkingModeOption =
      thinkingModePick ?? (inheritsAgentModel ? agentRunDefaults.thinkingMode : undefined) ?? "disabled";

    // "fast" rides the submit only while the effective model prices the
    // variant — the same rule the trigger badge renders and the server
    // enforces fail-closed (#357). An armed tier surviving onto a model
    // with no fast variant (e.g. a prop-driven `defaultModelId` re-sync,
    // which bypasses ModelSelector's user-pick reset) is thereby
    // unsendable, not just unstyled.
    const effectiveServiceTier: ServiceTierOption =
      serviceTier === "fast"
        && (effectiveModel?.serviceTiers.includes(FAST_SERVICE_TIER) ?? false)
        ? "fast"
        : "standard";

    // "enabled" rides under the identical rule, keyed on the capability
    // (#772, #1280). A model that always thinks submits "enabled", what
    // its locked switch shows; "disabled" is refused for it at create.
    const effectiveThinkingMode: ThinkingModeOption =
      effectiveModel !== undefined
        && (thinkingLocked(effectiveModel)
          || (thinkingMode === "enabled" && thinkingSelectable(effectiveModel)))
        ? "enabled"
        : "disabled";

    return {
      modelId: effectiveModelId,
      model: effectiveModel,
      shownServiceTier: serviceTier,
      shownThinkingMode: thinkingMode,
      serviceTier: effectiveServiceTier,
      thinkingMode: effectiveThinkingMode,
    };
  }, [
    modelId,
    serviceTierPick,
    thinkingModePick,
    inheritsAgentModel,
    agentRunDefaults,
    harnessGetModel,
    showModelSelector,
    isRegistryLoading,
    registryGetByKey,
    registryGetModel,
    harnessDefaultModel,
  ]);

  // Vision preflight consumes the effective model — previously it kept a
  // third private resolution (unified-registry default) that could name a
  // different model than both the pill and the payload.
  const visionNotice = useMemo(() => {
    if (!enableFiles || uploads.entries.length === 0) return null;
    const preflight = assessVisionPreflight(
      uploads.entries
        // A `preparing` entry still carries pre-downscale bytes — judging
        // those would flash a false "too large" that vanishes when
        // preparation lands. Same tri-state discipline as the module
        // itself: silent while the real size is unknown.
        .filter((e) => e.phase !== "preparing")
        .map((e) => ({
          name: e.file.name,
          sizeBytes: e.file.size,
          contentType: e.contentType,
        })),
      { model: effective.model, limits: visionLimits },
    );
    return visionPreflightMessage(preflight, {
      limits: visionLimits,
      modelDisplayName: effective.model?.displayName,
    });
  }, [
    enableFiles,
    uploads.entries,
    effective.model,
    visionLimits,
  ]);

  const fileRefs = useFileReferences();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [isDragOverFileRef, setIsDragOverFileRef] = useState(false);

  const handleFileInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      if (e.target.files && e.target.files.length > 0) {
        uploads.addFiles(e.target.files);
      }
      if (fileInputRef.current) fileInputRef.current.value = "";
    },
    [uploads],
  );

  const handleDragOver = useCallback(
    (e: DragEvent) => {
      const hasFileRef = e.dataTransfer.types.includes(FILE_REF_MIME);
      if (hasFileRef && enableFileReferences && !isDisabled) {
        e.preventDefault();
        e.stopPropagation();
        setIsDragOverFileRef(true);
        setIsDragOver(true);
        return;
      }
      if (!enableFiles || isDisabled) {
        // Refused, but still prevented: an unprevented dragover leaves the
        // drop to the browser, which opens the file in the tab in place of
        // the host's page. "none" shows the person this is no drop target.
        e.preventDefault();
        e.dataTransfer.dropEffect = "none";
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      setIsDragOverFileRef(false);
      setIsDragOver(true);
    },
    [enableFiles, enableFileReferences, isDisabled],
  );

  const handleDragLeave = useCallback(
    (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDragOver(false);
      setIsDragOverFileRef(false);
    },
    [],
  );

  const handleDrop = useCallback(
    (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDragOver(false);
      setIsDragOverFileRef(false);

      if (isDisabled) return;

      const fileRefData = e.dataTransfer.getData(FILE_REF_MIME);
      if (fileRefData && enableFileReferences) {
        try {
          const { path } = JSON.parse(fileRefData) as { path: string };
          if (path) fileRefs.add(path);
        } catch {
          // Malformed payload — ignore silently
        }
        return;
      }

      if (!enableFiles) return;
      if (e.dataTransfer.files.length > 0) {
        uploads.addFiles(e.dataTransfer.files);
      }
    },
    [enableFiles, enableFileReferences, isDisabled, uploads, fileRefs],
  );

  // Clipboard paste — the Cursor-grade "screenshot straight into the chat"
  // gesture (#284). Scoped to the textarea, never the document: a global
  // clipboard listener would hijack paste for the host application.
  const handlePaste = useCallback(
    (e: ClipboardEvent<HTMLTextAreaElement>) => {
      if (!enableFiles || isDisabled) return;

      // Must stay synchronous through preventDefault: clipboard file
      // handles are only reliable during event dispatch (see clipboard.ts).
      const files = extractClipboardFiles(e);
      if (files.length === 0) return;

      // Files replace the default insert — a copied image usually carries
      // an HTML/text flavor that would paste as junk markup. A text-only
      // paste never reaches this point and proceeds untouched.
      e.preventDefault();

      // Pasted images (and only pasted — see prepare-image.ts) are bounded
      // to provider resolution before upload. The hook owns the whole
      // pipeline: chips appear immediately in the `preparing` phase
      // (stigmer/stigmer#369), then upload.
      const addFiles = uploads.addFiles;
      addFiles(files, { prepareImages: true });
    },
    [enableFiles, isDisabled, uploads.addFiles],
  );

  // ---------------------------------------------------------------------------
  // Submit — the vault pick and the per-message choices
  // ---------------------------------------------------------------------------

  const [beforeSendReason, setBeforeSendReason] = useState<string | null>(null);
  const checkingBeforeSendRef = useRef(false);
  const clearComposerRef = useRef<() => void>(() => {});
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const dispatchSubmit = useCallback(
    (
      message: string,
      overrides?: {
        interactionMode?: InteractionModeOption;
        fileIds?: string[];
        buildFromPlan?: boolean;
      },
    ) => {
      // The chat box's Files plus caller-supplied ones (the approved plan
      // of a Build-from-plan turn) travel as one list. The hand-off empties
      // the chat box without deleting: the run does not exist yet.
      const handOff = enableFiles ? uploads.handOff() : null;
      const fileIds = [...(handOff?.fileIds ?? []), ...(overrides?.fileIds ?? [])];

      const hasFiles = fileIds.length > 0;
      const effectiveMode =
        overrides?.interactionMode ??
        (showInteractionModePicker && interactionMode
          ? interactionMode
          : undefined);
      const hasFileRefs = enableFileReferences && fileRefs.hasRefs;
      const buildFromPlan = overrides?.buildFromPlan;
      // Carried only once the person touched the switch, as what is in
      // effect (chosen AND priced by the effective model — see the
      // effective run selection), off as explicitly as on: an untouched
      // tier leaves the choice to the layer that chose the model, and the
      // UNSPECIFIED-vs-explicit distinction is load-bearing telemetry
      // (#357).
      const submitServiceTier =
        serviceTierPick !== undefined ? effective.serviceTier : undefined;
      // The tier's #772 twin. A model that always thinks, named by this
      // message, is sent "enabled" untouched too: what its locked switch
      // shows.
      const submitThinkingMode =
        thinkingModePick !== undefined
          ? effective.thinkingMode
          : effective.modelId !== undefined
              && effective.model !== undefined
              && thinkingLocked(effective.model)
            ? "enabled"
            : undefined;

      const context: SessionComposerSubmitContext | undefined =
        hasFiles || effectiveMode || hasFileRefs || buildFromPlan
        || submitServiceTier || submitThinkingMode || vaultPick !== undefined
        || (showEnvironment && environmentPick !== undefined)
          ? {
              vaults: vaultPick ? [...vaultPick.vaults] : undefined,
              includeMyVault: vaultPick?.includeMyVault,
              environmentRef: showEnvironment ? environmentPick : undefined,
              fileIds: hasFiles ? fileIds : undefined,
              files: handOff && handOff.files.length > 0 ? handOff.files : undefined,
              releaseFiles: handOff && handOff.fileIds.length > 0 ? handOff.release : undefined,
              interactionMode: effectiveMode,
              serviceTier: submitServiceTier,
              thinkingMode: submitThinkingMode,
              workspaceFileRefs: hasFileRefs ? [...fileRefs.refs] : undefined,
              buildFromPlan,
            }
          : undefined;

      // The payload carries the effective model — exactly what the pill
      // displays (#663), stripped to a plain id when the state holds a
      // compound "harness/id" key.
      const resolvedModelId = effective.modelId
        ? (parseModelKey(effective.modelId)?.modelId ?? effective.modelId)
        : undefined;
      onSubmit(message, resolvedModelId, context);

      if (enableFileReferences) {
        fileRefs.clear();
      }
    },
    [onSubmit, effective, serviceTierPick, thinkingModePick, enableFiles, uploads.handOff, enableFileReferences, fileRefs.hasRefs, fileRefs.refs, fileRefs.clear, showInteractionModePicker, interactionMode, vaultPick, showEnvironment, environmentPick],
  );

  const handleSubmit = useCallback(
    (
      message: string,
      overrides?: {
        interactionMode?: InteractionModeOption;
        fileIds?: string[];
        buildFromPlan?: boolean;
      },
      source: "composer" | "imperative" = "composer",
    ): boolean => {
      if (!onBeforeSend) {
        dispatchSubmit(message, overrides);
        return true;
      }
      if (checkingBeforeSendRef.current) return false;

      const files: BeforeSendAttachment[] = enableFiles
        ? uploads.entries.map((entry) => ({
            name: entry.file.name,
            size: entry.file.size,
            contentType: entry.contentType || undefined,
            file: entry.file,
          }))
        : [];

      const applyResult = (result: BeforeSendResult | void): boolean => {
        if (result?.action === "block") {
          setBeforeSendReason(result.reason);
          return false;
        }
        let nextMessage = message;
        if (result?.action === "rewrite") {
          nextMessage = result.message.trim();
          if (!nextMessage) {
            setBeforeSendReason("Message could not be sent because the rewritten message was empty.");
            return false;
          }
        }
        setBeforeSendReason(null);
        dispatchSubmit(nextMessage, overrides);
        return true;
      };

      let outcome: BeforeSendResult | void | Promise<BeforeSendResult | void>;
      try {
        outcome = onBeforeSend({ message, files });
      } catch (err) {
        const reason = "Message could not be checked before sending.";
        setBeforeSendReason(reason);
        onError?.(reason, new BeforeSendCheckError(reason, err));
        return false;
      }

      if (isPromiseLike(outcome)) {
        checkingBeforeSendRef.current = true;
        setIsCheckingBeforeSend(true);
        void Promise.resolve(outcome)
          .then(
            (resolved) => {
              if (!mountedRef.current) return;
              if (applyResult(resolved) && source === "composer") {
                clearComposerRef.current();
              }
            },
            (err: unknown) => {
              if (!mountedRef.current) return;
              const reason = "Message could not be checked before sending.";
              setBeforeSendReason(reason);
              onError?.(reason, new BeforeSendCheckError(reason, err));
            },
          )
          .finally(() => {
            checkingBeforeSendRef.current = false;
            if (mountedRef.current) setIsCheckingBeforeSend(false);
          });
        return false;
      }

      return applyResult(outcome);
    },
    [onBeforeSend, onError, dispatchSubmit, enableFiles, uploads.entries],
  );

  const composer = useComposer({
    onSubmit: handleSubmit,
    disabled: isDisabled,
    initialMessage,
  });
  clearComposerRef.current = composer.clear;
  useEffect(() => {
    setBeforeSendReason(null);
  }, [composer.message]);

  useImperativeHandle(ref, () => ({
    setMessage: composer.setMessage,
    focus: () => composer.textareaRef.current?.focus(),
    submit: (message, options) => {
      const trimmed = message.trim();
      if (!trimmed || isDisabled) return;
      handleSubmit(trimmed, options, "imperative");
    },
  }), [composer.setMessage, composer.textareaRef, handleSubmit, isDisabled]);

  const handleModelChange = useCallback(
    (id: string) => {
      // Leaving the agent's default model keeps the tier and thinking the
      // switches showed: they become the person's choices for the model
      // they pick (the ModelSelector resets one the new model cannot
      // run), never a silent drop to the new model's base variant.
      if (inheritsAgentModel) {
        if (serviceTierPick === undefined && agentRunDefaults.serviceTier !== undefined) {
          setServiceTierPick(agentRunDefaults.serviceTier);
        }
        if (thinkingModePick === undefined && agentRunDefaults.thinkingMode !== undefined) {
          setThinkingModePick(agentRunDefaults.thinkingMode);
        }
      }
      setModelId(id);
      onModelChange?.(id);
    },
    [onModelChange, inheritsAgentModel, agentRunDefaults, serviceTierPick, thinkingModePick],
  );

  // The way back to the agent's default model: the person's model, tier
  // and thinking picks all go, so the send names none and the server
  // applies the agent's, exactly what the pill then shows. Recorded as
  // the person's choice, so a host seed arriving later does not replace it.
  const handleUseAgentDefault = useCallback(() => {
    setModelId(undefined);
    setServiceTierPick(undefined);
    setThinkingModePick(undefined);
    onModelPickCleared?.();
  }, [setModelId, onModelPickCleared]);

  const handleHarnessChange = useCallback(
    (h: HarnessOption) => {
      setActiveHarness(h);
      onHarnessChange?.(h);
    },
    [onHarnessChange],
  );

  const handleInteractionModeChange = useCallback(
    (mode: InteractionModeOption) => {
      onInteractionModeChange?.(mode);
    },
    [onInteractionModeChange],
  );

  const handleDisplayNameResolved = useCallback(
    (key: string, name: string) => {
      setDisplayNames((prev) => (prev.get(key) === name ? prev : new Map(prev).set(key, name)));
    },
    [],
  );

  // ---------------------------------------------------------------------------
  // Agent setup: state-machine-driven popover + the agent's key check
  // ---------------------------------------------------------------------------

  const showEnvForm = agentSetup.state.status === "needsEnvVars";
  const isAgentBusy =
    agentSetup.state.status === "resolving" ||
    agentSetup.state.status === "submitting";

  // Leaving the agent panel clears a pick's setup, but never the setup of
  // the agent the composer waits for: its failure stays the held line's,
  // with its retry, instead of a hold that no longer says why.
  const handleConfigOpenChange = useCallback(
    (open: boolean) => {
      setConfigOpen(open);
      if (!open) {
        if (
          configActivePanel === "agent" &&
          !waitsForAgent &&
          agentSetup.state.status !== "needsEnvVars" &&
          agentSetup.state.status !== "submitting"
        ) {
          agentSetup.reset();
        }
      }
    },
    [configActivePanel, waitsForAgent, agentSetup],
  );

  const handleConfigActivePanelChange = useCallback(
    (panel: string | null) => {
      if (
        configActivePanel === "agent" &&
        panel !== "agent" &&
        !waitsForAgent &&
        agentSetup.state.status !== "needsEnvVars" &&
        agentSetup.state.status !== "submitting"
      ) {
        agentSetup.reset();
      }
      setConfigActivePanel(panel);
    },
    [configActivePanel, waitsForAgent, agentSetup],
  );

  // ---------------------------------------------------------------------------
  // The ready bridge: the one path an agent reaches the parent by
  // ---------------------------------------------------------------------------

  // The setup's state is the truth, and only its newest resolution writes
  // it. A resolution's own answer can be overtaken (My vault's read landing
  // after the agent was judged, the conversation's vaults changing, a pool
  // resolve), so no handler acts on it: a hand-picked agent, the agent the
  // composer was opened for, a key saved in the panel and a sign-in
  // completed in its row all reach the parent here, with how the agent was
  // resolved and the name its chip shows (stigmer#3550).
  //
  // The panel closes once the resolution the person started (a pick, a
  // save) lands ready; a resolution the setup starts on its own (a vault
  // change) never closes it under them.
  const closeOnReadyRef = useRef(false);
  useEffect(() => {
    const setup = agentSetup.state;
    if (setup.status !== "ready") {
      if (setup.status === "needsEnvVars" || setup.error !== null) closeOnReadyRef.current = false;
      return;
    }
    onAgentRefChange?.(setup.agentRef);
    onAgentResolutionChange?.(setup.resolution);
    handleDisplayNameResolved(`${setup.agentRef.org}/${setup.agentRef.slug}`, setup.agentName);
    if (closeOnReadyRef.current) {
      closeOnReadyRef.current = false;
      setConfigOpen(false);
    }
  }, [agentSetup.state, onAgentRefChange, onAgentResolutionChange, handleDisplayNameResolved]);

  // A pick starts a resolution; the ready bridge hands the agent up once
  // the setup's newest resolution is ready. "needsEnvVars" switches the
  // panel to what the agent needs; an error shows in the panel (and on the
  // held line, for the agent the composer waits for).
  const resolveAgent = agentSetup.resolveAgent;
  const handleAgentSelect = useCallback(
    async (ref: ResourceRef | null) => {
      if (!ref) {
        // The person removed the agent themselves: the one way out of the
        // wait for the agent the composer was opened for.
        setInitialAgentRemoved(true);
        onAgentRefChange?.(null);
        onAgentResolutionChange?.(null);
        return;
      }
      closeOnReadyRef.current = true;
      try {
        await resolveAgent(ref);
      } catch {
        // The setup's state carries the error, and the panel shows it.
      }
    },
    [resolveAgent, onAgentRefChange, onAgentResolutionChange],
  );

  // The save resolves the agent again, and the ready bridge commits it. A
  // tick just made resolves it once more over the choice that now includes
  // My vault, so the panel closes at once; a conversation that still leaves
  // My vault out keeps the panel open on what it lacks.
  const submitEnvVars = agentSetup.submitEnvVars;
  const handleEnvFormSubmit = useCallback(
    async (values: Record<string, EnvVarInput>) => {
      closeOnReadyRef.current = true;
      try {
        await submitEnvVars(values);
        if (includeMyVaultForSave()) setConfigOpen(false);
      } catch {
        // The setup's state carries the error, and the panel shows it.
      }
    },
    [submitEnvVars, includeMyVaultForSave],
  );


  // ---------------------------------------------------------------------------
  // Initial agent: auto-resolve on mount when initialAgentRef is provided
  // ---------------------------------------------------------------------------

  const handleAgentSelectRef = useRef(handleAgentSelect);
  handleAgentSelectRef.current = handleAgentSelect;

  const initialAgentHandled = useRef(false);

  // Resolved once, however often this effect runs (StrictMode runs it
  // twice): the hold (`waitsForAgent`) reads the setup's state, never this
  // resolution's answer, which a newer resolution can overtake.
  useEffect(() => {
    if (!initialAgentRef || !showAgent || !org || initialAgentHandled.current) {
      return;
    }
    initialAgentHandled.current = true;
    void handleAgentSelectRef.current(initialAgentRef);
  }, [initialAgentRef, showAgent, org]);

  // ---------------------------------------------------------------------------
  // Initial agent: auto-open Configure > Agent when env vars are needed
  // ---------------------------------------------------------------------------

  const initialAgentConfigAutoOpened = useRef(false);

  useEffect(() => {
    if (initialAgentConfigAutoOpened.current) return;
    if (!initialAgentRef) return;
    if (agentSetup.state.status !== "needsEnvVars") return;

    initialAgentConfigAutoOpened.current = true;
    setConfigOpen(true);
    setConfigActivePanel("agent");
  }, [initialAgentRef, agentSetup.state.status]);

  // ---------------------------------------------------------------------------
  // Initial files: upload them on mount when provided
  // ---------------------------------------------------------------------------

  const initialFilesHandled = useRef(false);

  useEffect(() => {
    if (
      initialFiles &&
      initialFiles.length > 0 &&
      enableFiles &&
      !initialFilesHandled.current
    ) {
      initialFilesHandled.current = true;
      uploads.addFiles(initialFiles);
    }
  }, [initialFiles, enableFiles, uploads]);

  // Send waits for in-flight work: handOff() takes only
  // "ready" entries, so a send racing an upload would silently drop the
  // file the user just pasted — the worst failure for "what's wrong in
  // this screenshot?". Errored entries never gate (their chip offers
  // retry/remove); isUploading covers both the preparing and uploading
  // phases (see its doc — same drop class).
  const uploadsBlocked = enableFiles && uploads.isUploading;
  // The parent's reason wins (an end user's own words for an agent that
  // cannot be set up, a model that cannot run here); the wait for the agent
  // says where its setup stands, and offers a retry when its read failed.
  const agentWait = waitsForAgent ? agentWaitOf(agentSetup.state) : undefined;
  const heldReason = sendBlockedReason ?? agentWait?.reason;
  const retryAgent =
    sendBlockedReason === undefined && agentWait?.retry === true && agentSetup.state.status !== "idle"
      ? agentSetup.state.agentRef
      : undefined;
  const heldReasonId = useId();
  const canSend = composer.canSubmit && !uploadsBlocked && heldReason === undefined;

  // True when the upload gate is the OPERATIVE blocker — the message would
  // send right now if uploads were done. Drives the attempt-triggered wait
  // notice so it never claims "waiting for files" when the real
  // blocker is an empty message.
  const uploadWaitOperative = composer.canSubmit && uploadsBlocked;
  const [showUploadWaitNotice, setShowUploadWaitNotice] = useState(false);
  useEffect(() => {
    if (!uploadsBlocked) setShowUploadWaitNotice(false);
  }, [uploadsBlocked]);

  const handleTextareaKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      // Escape exits edit-and-resubmit mode — same reflex as dismissing a
      // popover. Only intercepted while editing so it never shadows other
      // Escape behaviors (e.g. closing an open picker above the textarea).
      if (isEditing && onCancelEdit && e.key === "Escape") {
        e.preventDefault();
        onCancelEdit();
        return;
      }
      if (!canSend && e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        // Disclose the block only on an actual send attempt: a sub-second
        // picker upload should never flash UI, and the per-chip spinner
        // already covers passive awareness.
        if (uploadWaitOperative) setShowUploadWaitNotice(true);
        return;
      }
      composer.textareaProps.onKeyDown(e);
    },
    [canSend, uploadWaitOperative, composer.textareaProps, isEditing, onCancelEdit],
  );

  const workspaceCount = workspace?.entries.length ?? 0;

  // When only one source type is enabled and no entries exist yet, bypass
  // the popover entirely (desktop) or auto-drill into the GitHub panel (web).
  const workspaceDirectAction = useMemo(() => {
    if (workspaceCount > 0) return undefined;
    if (enableLocal && !enableGitHub && onBrowseLocalFolder) {
      return async () => {
        const path = await onBrowseLocalFolder();
        if (path) workspace?.addLocalPath(path);
      };
    }
    return undefined;
  }, [workspaceCount, enableLocal, enableGitHub, onBrowseLocalFolder, workspace]);

  const workspaceInitialPanel = useMemo(
    () => {
      if (workspaceCount > 0) return null;
      if (enableGitHub && !enableLocal) return "github" as const;
      return null;
    },
    [workspaceCount, enableGitHub, enableLocal],
  );

  const pluginCount = showPlugins ? (pluginRefs?.length ?? 0) : 0;
  const skillCount = skillRefs?.length ?? 0;
  const vaultCount = shownVaults.vaults.length + (shownVaults.includeMyVault ? 1 : 0);

  // ---------------------------------------------------------------------------
  // Configure menu — Tier 2 items and panel renderer
  // ---------------------------------------------------------------------------

  // The agent the message goes to, named beside Configure when the host
  // asks (`nameAgent`, stigmer/stigmer#3666): its name once read, its slug
  // from the address while it is still being read. Only the picker's
  // remove clears it; the default assistant is named by nothing.
  const shownAgentName = !showAgent || !nameAgent
    ? undefined
    : agentRef
      ? (displayNames.get(agentKey) ?? agentRef.slug)
      : agentSetup.state.status === "idle"
        ? undefined
        : agentSetup.state.status === "resolving"
          ? agentSetup.state.agentRef.slug
          : agentSetup.state.agentName;

  const configureItems = useMemo((): ConfigureMenuItem[] => {
    const items: ConfigureMenuItem[] = [];
    if (showAgent) {
      const agentPending =
        !agentRef &&
        (agentSetup.state.status === "needsEnvVars" ||
          agentSetup.state.status === "resolving" ||
          agentSetup.state.status === "submitting");
      // A locked agent stays out of the menu unless setup is pending:
      // the env-collection form lives in this panel and must remain
      // reachable until the agent resolves (lock ≠ unwire). Once
      // resolved, the entry disappears and the agent cannot be swapped.
      if (!lockAgent || agentPending) {
        items.push({
          id: "agent",
          icon: <AgentIcon />,
          label: "Agent",
          detail: shownAgentName,
          count: agentRef || agentPending ? 1 : 0,
          hasWarning: agentPending && agentSetup.state.status === "needsEnvVars",
        });
      }
    }
    if (showPlugins) {
      items.push({
        id: "plugins",
        icon: <PluginIcon className="stg:size-3.5" />,
        label: "Plugins",
        count: pluginCount,
      });
    }
    if (showSkills) {
      items.push({
        id: "skills",
        icon: <SkillIcon />,
        label: "Skills",
        count: skillCount,
      });
    }
    if (showVaults) {
      items.push({
        id: "vaults",
        icon: <SecretsIcon />,
        label: "Vaults",
        count: vaultCount,
      });
    }
    if (showEnvironment) {
      items.push({
        id: "environment",
        icon: <EnvironmentIcon />,
        label: "Environment",
        count: environmentPick !== undefined ? 1 : 0,
        detail: environmentPreview,
      });
    }
    for (const setting of extraSettings ?? []) items.push(setting.item);
    return items;
  }, [showAgent, lockAgent, agentRef, agentSetup.state, shownAgentName, showPlugins, pluginCount, showSkills, skillCount, showVaults, vaultCount, showEnvironment, environmentPick, environmentPreview, extraSettings]);

  const renderConfigPanel = useCallback(
    (panelId: string): React.ReactNode => {
      switch (panelId) {
        case "agent":
          return showEnvForm && agentSetup.state.status === "needsEnvVars" ? (
            <div className="stg:flex stg:flex-col stg:gap-3">
              {/* Including My vault helps only a run that may read it. */}
              {!shownVaults.includeMyVault && agentSetup.state.signInVaults.kind === "my-vault" && (
                <MyVaultLeftOutNote
                  onInclude={showVaults && canChangeVaults ? includeMyVaultForSave : undefined}
                />
              )}
              {agentSetup.state.pendingSignIns.length > 0 && agentSetup.state.signInVaults.kind !== "my-vault" && (
                <ClosedMyVaultSignIns
                  agentName={agentSetup.state.agentName}
                  signIns={agentSetup.state.pendingSignIns}
                  signInVaults={agentSetup.state.signInVaults}
                  onSignedIn={(address) => {
                    void agentSetup.signInCompleted(address);
                  }}
                />
              )}
              {agentSetup.state.pendingSignIns.length > 0 && agentSetup.state.signInVaults.kind === "my-vault" && (
                <div className="stg:flex stg:flex-col stg:gap-2">
                  <p className="stg:text-sm stg:text-foreground">
                    {agentSetup.state.agentName} uses tools you have not signed in to yet.
                  </p>
                  <ul className={cn(UNSTYLED_LIST, SIGN_IN_LIST)} aria-label="Sign-ins this agent needs">
                    {agentSetup.state.pendingSignIns.map((signIn) => (
                      <li key={signIn.address} className={SIGN_IN_ROW}>
                        <span className={SIGN_IN_NAME}>{signIn.name}</span>
                        <PluginServerSignIn
                          org={org!}
                          server={signIn.server}
                          onSignedIn={(address) => {
                            includeMyVaultForSave();
                            void agentSetup.signInCompleted(address);
                          }}
                        />
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {/* Variables come after sign-ins: the form's submit resolves the agent, which a pending sign-in would only undo. */}
              {agentSetup.state.pendingSignIns.length === 0 && agentSetup.state.missingVariables.length > 0 && (
                <AgentEnvForm
                  agentName={agentSetup.state.agentName}
                  variables={agentSetup.state.missingVariables}
                  onSubmit={handleEnvFormSubmit}
                  onCancel={() => {
                    agentSetup.reset();
                    // Declining the agent the composer waits for removes it.
                    if (waitsForAgent) void handleAgentSelect(null);
                  }}
                  isSubmitting={isAgentBusy}
                  disabled={isDisabled}
                />
              )}
              {agentSetup.state.error && (
                <AgentSetupError error={agentSetup.state.error} />
              )}
            </div>
          ) : (
            <div className="stg:relative">
              <AgentPicker
                org={org!}
                value={agentRef ?? null}
                onChange={handleAgentSelect}
                onDisplayNameResolved={handleDisplayNameResolved}
                disabled={isDisabled || isAgentBusy}
              />
              {isAgentBusy && (
                <div className="stg:absolute stg:inset-0 stg:flex stg:items-center stg:justify-center stg:rounded-lg stg:bg-popover/80">
                  <ResolveSpinner />
                </div>
              )}
              {agentSetup.state.error && (
                <AgentSetupError error={agentSetup.state.error} />
              )}
            </div>
          );

        case "plugins":
          return (
            <div className="stg:flex stg:flex-col stg:gap-3">
              <PluginPicker
                org={org!}
                value={pluginRefs ?? []}
                onChange={onPluginRefsChange!}
                onDisplayNameResolved={handleDisplayNameResolved}
                disabled={isDisabled}
              />
              {/* A sign-in is saved in My vault, so it counts once the conversation includes it. */}
              <PluginServerSignIns
                org={org!}
                plugins={pluginRefs ?? []}
                onSignedIn={() => includeMyVaultForSave()}
              />
            </div>
          );

        case "skills":
          return (
            <SkillPicker
              org={org!}
              value={skillRefs ?? []}
              onChange={onSkillRefsChange!}
              onDisplayNameResolved={handleDisplayNameResolved}
              disabled={isDisabled}
            />
          );

        case "vaults":
          return (
            <div className="stg:flex stg:flex-col stg:gap-2">
              <p className="stg:text-xs stg:text-muted-foreground">
                {canChangeVaults
                  ? "This conversation uses exactly these vaults, in order."
                  : "This conversation uses exactly these vaults, in order. Only the person who started it can change them."}
              </p>
              <VaultPicker
                org={org!}
                value={shownVaults.vaults}
                onChange={(vaults) =>
                  setVaultPick({ includeMyVault: shownVaults.includeMyVault, vaults })
                }
                myVault={{
                  checked: shownVaults.includeMyVault,
                  onChange: (checked) =>
                    setVaultPick({ includeMyVault: checked, vaults: [...shownVaults.vaults] }),
                }}
                disabled={isDisabled || !canChangeVaults}
              />
            </div>
          );

        case "environment":
          return (
            <div className="stg:flex stg:flex-col stg:gap-2">
              <p className="stg:text-xs stg:text-muted-foreground">
                The packages and network this conversation&apos;s sandbox gets. It is fixed once the first message runs.
              </p>
              <EnvironmentPicker
                org={org!}
                value={environmentPick}
                onChange={setEnvironmentPick}
                defaultLabel={inheritedRowLabel(inheritedEnvironment, environmentNameOf)}
                disabled={isDisabled}
              />
            </div>
          );

        default:
          return extraSettings?.find((setting) => setting.item.id === panelId)?.panel ?? null;
      }
    },
    [
      extraSettings,
      environmentPick,
      inheritedEnvironment,
      environmentNameOf,
      showEnvForm,
      agentSetup,
      isAgentBusy,
      isDisabled,
      org,
      agentRef,
      handleAgentSelect,
      handleEnvFormSubmit,
      handleDisplayNameResolved,
      pluginRefs,
      onPluginRefsChange,
      skillRefs,
      onSkillRefsChange,
      shownVaults,
      showVaults,
      canChangeVaults,
      includeMyVaultForSave,
    ],
  );

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <div
      role="form"
      aria-label={ariaLabel}
      className={cn("stg:shrink-0", className)}
    >
      <div
        className={cn(
          "stg:rounded-xl stg:border stg:border-border stg:bg-card stg:shadow-sm",
          // A named container: in a narrow composer (a phone, a panel, a
          // popup) the box is rounder and its writing area taller, beside
          // the toolbar's narrow row.
          "stg:@container/composer stg:@max-md/composer:rounded-2xl",
          "stg:focus-within:ring-2 stg:focus-within:ring-ring",
          // Plan mode tints the frame so the active mode is visible at a
          // glance, without opening the picker. Themeable via --stgm-primary-muted.
          interactionMode === "plan" && "stg:border-primary-muted",
          isDisabled && !stopMode && "stg:opacity-50",
          isDragOver && "stg:ring-2 stg:ring-primary/50",
        )}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {/* Zone 0.5: Edit-and-resubmit banner. Rendered inside the card so the
            editing state visually owns the text below it — the user reads
            "Editing message" and the prefilled prompt as one unit. */}
        {isEditing && (
          <div
            role="status"
            className="stg:flex stg:items-center stg:justify-between stg:gap-2 stg:rounded-t-xl stg:border-b stg:border-border stg:bg-muted stg:px-3 stg:py-1.5"
          >
            <span className="stg:text-xs stg:font-medium stg:text-muted-foreground">
              Editing message
            </span>
            {onCancelEdit && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      onClick={onCancelEdit}
                      aria-label="Cancel editing"
                      className="stg:rounded stg:p-0.5 stg:text-muted-foreground stg:transition-colors stg:hover:bg-accent stg:hover:text-foreground stg:focus-visible:outline-none stg:focus-visible:ring-1 stg:focus-visible:ring-ring"
                    />
                  }
                >
                  <XIcon />
                </TooltipTrigger>
                <TooltipContent side="top">Cancel editing (Esc)</TooltipContent>
              </Tooltip>
            )}
          </div>
        )}

        {/* Zone 1: Textarea */}
        <div className="stg:relative">
          {/* eslint-disable-next-line stigmer/no-handrolled-field -- the session's message box draws its own frameless look, which passed as built; the composer's frame is the field */}
          <textarea
            {...composer.textareaProps}
            onKeyDown={handleTextareaKeyDown}
            onPaste={handlePaste}
            placeholder={placeholder}
            // The placeholder names the field for every reader, not only one
            // that falls back to it: a scene or a label query finds it by it.
            aria-label={placeholder}
            rows={initialRows}
            autoFocus={autoFocus}
            // Narrow, 16 px text, which also keeps a phone from zooming in on focus.
            className="stg:block stg:w-full stg:resize-none stg:bg-transparent stg:px-4 stg:pt-3 stg:pb-2 stg:text-sm stg:text-foreground stg:placeholder:text-muted-foreground stg:focus:outline-none stg:disabled:cursor-not-allowed stg:@max-md/composer:min-h-16 stg:@max-md/composer:text-base"
          />
          {isDragOver && (
            <div className="stg:pointer-events-none stg:absolute stg:inset-0 stg:flex stg:items-center stg:justify-center stg:rounded-t-xl stg:bg-primary-subtle">
              <span className="stg:text-xs stg:font-medium stg:text-primary">
                {isDragOverFileRef ? "Reference workspace file" : "Drop files to attach"}
              </span>
            </div>
          )}
        </div>

        {/* Hidden file input for the attach button */}
        {showAttach && (
          <HiddenFileInput
            ref={fileInputRef}
            multiple
            onChange={handleFileInputChange}
          />
        )}

        {/* Zone 2.5: Upload and file-reference chips */}
        {(showAttach && uploads.hasEntries) || (enableFileReferences && fileRefs.hasRefs) ? (
          <div className="stg:flex stg:flex-col stg:gap-1.5 stg:px-3 stg:pb-2">
            {showAttach && uploads.hasEntries && (
              <FileChipList
                entries={uploads.entries}
                onRemove={uploads.removeEntry}
                onRetry={uploads.retryEntry}
                disabled={isDisabled}
              />
            )}
            {enableFileReferences && fileRefs.hasRefs && (
              <FileReferenceChipList
                refs={fileRefs.refs}
                onRemove={fileRefs.remove}
                disabled={isDisabled}
              />
            )}
          </div>
        ) : null}

        {/* Zone 2.6: Upload-wait notice — shown only after an attempted send
            while files are still uploading (attempt-triggered; see
            uploadWaitOperative). Muted status styling, not warning: waiting
            is progress, not a problem. role="status" announces the row to
            screen readers when it appears. */}
        {showUploadWaitNotice && (
          <div
            role="status"
            className="stg:mx-3 stg:mb-2 stg:flex stg:items-center stg:gap-2 stg:rounded-md stg:bg-muted stg:px-2.5 stg:py-1.5 stg:text-xs stg:text-muted-foreground"
          >
            <ChipSpinner />
            <span>
              {uploads.isPreparing
                ? "Waiting for files to finish preparing…"
                : "Waiting for files to finish uploading…"}
            </span>
          </div>
        )}

        {/* Zone 2.65: Vision preflight warning (stigmer/stigmer#365, #386) —
            derives from the attached entries, so it appears the moment an
            image over the advertised budget lands (paste/drop/pick) or the
            selected model is explicitly blind, and disappears when the
            offending file is removed or the model changes. Drawn as the
            caution notice (not muted): unlike the upload wait, this is a problem
            the user can fix BEFORE spending the turn. Non-blocking — the
            files still upload and mount; they just won't reach the model
            as pixels. */}
        {visionNotice && (
          <div
            role="status"
            className="stg:mx-3 stg:mb-2 stg:flex stg:items-center stg:gap-2 stg:rounded-md stg:bg-status-degraded-subtle stg:px-2.5 stg:py-1.5 stg:text-xs stg:text-status-degraded"
          >
            <AlertTriangleIcon />
            <span>{visionNotice}</span>
          </div>
        )}

        {/* Zone 2.7: Agent setup warning, the same caution notice */}
        {showAgent &&
          agentSetup.state.status === "needsEnvVars" &&
          !agentRef && (
            <div
              role="status"
              className="stg:mx-3 stg:mb-2 stg:flex stg:items-center stg:gap-2 stg:rounded-md stg:bg-status-degraded-subtle stg:px-2.5 stg:py-1.5 stg:text-xs stg:text-status-degraded"
            >
              <AlertTriangleIcon />
              <span>Agent needs configuration before use</span>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => {
                  setConfigOpen(true);
                  setConfigActivePanel("agent");
                }}
                disabled={isDisabled}
                className="stg:ml-auto stg:text-status-degraded stg:hover:bg-status-degraded stg:hover:text-status-degraded-foreground"
              >
                Configure
              </Button>
            </div>
          )}

        {/* Zone 3: Toolbar */}
        <ComposerToolbar
          disabled={isDisabled}
          isSubmitting={isSubmitting || isCheckingBeforeSend}
          canSend={canSend}
          sendBlockedReasonId={heldReason === undefined ? undefined : heldReasonId}
          onSend={composer.submit}
          onStop={onStop}
          isStopping={isStopping}
          showWorkspace={showWorkspace}
          workspaceCount={workspaceCount}
          onWorkspaceDirectAction={workspaceDirectAction}
          workspaceContent={
            workspace
              ? <WorkspaceEditor
                    workspace={workspace}
                    disabled={isDisabled}
                    gitHubConnection={gitHubConnection}
                    enableGitHub={enableGitHub}
                    enableLocal={enableLocal}
                    onBrowseLocalFolder={onBrowseLocalFolder}
                    initialPanel={workspaceInitialPanel}
                  />
              : null
          }
          showAttach={showAttach}
          fileCount={uploads.entries.length}
          onAttachClick={() => fileInputRef.current?.click()}
          configureItems={configureItems}
          agentName={shownAgentName}
          configOpen={configOpen}
          onConfigOpenChange={handleConfigOpenChange}
          configActivePanel={configActivePanel}
          onConfigActivePanelChange={handleConfigActivePanelChange}
          renderConfigPanel={renderConfigPanel}
          showHarnessSelector={showHarnessSelector}
          harnessNote={harnessNote}
          harness={harness}
          onHarnessChange={handleHarnessChange}
          showInteractionModePicker={showInteractionModePicker}
          interactionMode={interactionMode}
          onInteractionModeChange={handleInteractionModeChange}
          showModelSelector={showModelSelector}
          // The pill renders the effective selection — the same value the
          // submit payload carries (#663), never a fallback of its own.
          modelId={effective.modelId}
          modelReadinessOf={modelReadinessOf}
          modelNotReadyLabel={modelNotReadyLabel}
          inheritedModel={
            agentRunDefaults
              ? { modelId: agentRunDefaults.modelName, source: "Agent default" }
              : undefined
          }
          onInheritedModelSelect={agentRunDefaults ? handleUseAgentDefault : undefined}
          onModelChange={handleModelChange}
          serviceTier={effective.shownServiceTier}
          onServiceTierChange={setServiceTierPick}
          thinkingMode={effective.shownThinkingMode}
          onThinkingModeChange={setThinkingModePick}
        />
      </div>
      {/* Why Send is held, where anyone can read it: under the box, the one
          element Send names as its description, so a sighted person and a
          screen reader get the same words, printed once. */}
      {heldReason !== undefined && (
        <div className={sendBlockedReasonShown ? "stg:sr-only" : "stg:mt-2 stg:flex stg:items-center stg:gap-2 stg:px-1"}>
          <p id={heldReasonId} role="status" className="stg:text-xs stg:text-muted-foreground">
            {heldReason}
          </p>
          {retryAgent !== undefined && (
            <Button variant="ghost" size="xs" onClick={() => void handleAgentSelect(retryAgent)} disabled={isDisabled}>
              Try again
            </Button>
          )}
        </div>
      )}
      {beforeSendReason !== null && (
        <p role="alert" className="stg:mt-2 stg:px-1 stg:text-xs stg:text-destructive">
          {beforeSendReason}
        </p>
      )}
      {disclosePersonalKeys && shownVaults.includeMyVault && agentRef && org && (
        <PersonalKeyDisclosure
          agentRef={agentRef}
          runOrg={org}
          versionHash={personalKeysVersionHash}
          className="stg:mt-2 stg:px-1"
        />
      )}
    </div>
  );
});

export const SessionComposer = memo(SessionComposerInner);


// ---------------------------------------------------------------------------
// The agent's owed sign-ins — the list both kinds of panel draw
// ---------------------------------------------------------------------------

/** Composed with `UNSTYLED_LIST` at each `<ul>`, where the list-reset lint reads it. */
/** Why Send is held while the agent the composer was opened for is still being read. */
const AGENT_LOADING_REASON = "Loading the agent\u2026";

/** Type guard for thenable values returned by async hooks such as `onBeforeSend`. */
function isPromiseLike<T>(value: T | PromiseLike<T>): value is PromiseLike<T> {
  return typeof value === "object" && value !== null && "then" in value && typeof value.then === "function";
}

/**
 * Why Send waits for the agent the composer was opened for, by where its
 * setup stands: still being read; owed a sign-in or a key, which the
 * agent's panel (opened for it) asks for; or failed, in the error's words,
 * with a retry when it was the read that failed.
 */
function agentWaitOf(setup: AgentSetupState): { readonly reason: string; readonly retry: boolean } {
  if (setup.error !== null) return { reason: getUserMessage(setup.error), retry: setup.status === "resolving" };
  if (setup.status === "needsEnvVars" || setup.status === "submitting") {
    return { reason: `Finish setting up ${setup.agentName} first.`, retry: false };
  }
  return { reason: AGENT_LOADING_REASON, retry: false };
}

const SIGN_IN_LIST = "stg:flex stg:flex-col stg:divide-y stg:divide-border stg:rounded-md stg:border stg:border-border";
const SIGN_IN_ROW = "stg:flex stg:items-center stg:justify-between stg:gap-3 stg:px-3 stg:py-2";
const SIGN_IN_NAME = "stg:text-sm stg:font-medium stg:text-foreground";

/** "A", "A or B", "A, B or C". */
function orList(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
}

/**
 * The owed sign-ins of a run that never reads My vault (`signInVaults`
 * is `shared` or `nowhere`; `useAgentSetup` decides it). A sign-in into My
 * vault would land where the run never looks, so no row here saves there,
 * and none shows a My vault login's "Signed in".
 *
 * - `shared`: the heading names the vault the sign-ins are saved to, and
 *   each row signs in into it. The logins of one conversation go
 *   together, so with several vaults one select above the rows chooses
 *   for all of them, the first listed chosen until the person picks.
 * - `nowhere`: the rows name the tools, with nothing to click, and the
 *   heading says who can sign in: someone who can edit a listed vault, or,
 *   with none listed, a shared vault holding the logins added to the
 *   conversation.
 */
function ClosedMyVaultSignIns({
  agentName,
  signIns,
  signInVaults,
  onSignedIn,
}: {
  readonly agentName: string;
  readonly signIns: readonly PendingSignIn[];
  readonly signInVaults: Exclude<SignInVaults, { readonly kind: "my-vault" }>;
  readonly onSignedIn: (address: string) => void;
}) {
  const [chosenId, setChosenId] = useState<string | null>(null);
  const editable = signInVaults.kind === "shared" ? signInVaults.vaults : [];
  const chosen = editable.find((vault) => vault.id === chosenId) ?? editable[0];
  const heading =
    chosen !== undefined
      ? `${agentName} needs you to sign in to these tools. Sign-ins are saved to ${chosen.name}.`
      : signInVaults.kind === "nowhere" && signInVaults.listed.length > 0
        ? `${agentName}'s conversations never use your personal vault. Someone who can edit ${orList(signInVaults.listed.map((vault) => vault.name))} needs to sign in to these tools there.`
        : `${agentName}'s conversations never use your personal vault. Add a shared vault that holds these sign-ins to this conversation.`;
  return (
    <div className="stg:flex stg:flex-col stg:gap-2">
      <p className="stg:text-sm stg:text-foreground">{heading}</p>
      {chosen !== undefined && editable.length > 1 && (
        <Select
          aria-label="Vault for these sign-ins"
          value={chosen.id}
          onChange={(event) => setChosenId(event.target.value)}
          wrapperClassName="stg:self-start"
        >
          {editable.map((vault) => (
            <option key={vault.id} value={vault.id}>
              {vault.name}
            </option>
          ))}
        </Select>
      )}
      <ul className={cn(UNSTYLED_LIST, SIGN_IN_LIST)} aria-label="Sign-ins this agent needs">
        {signIns.map((signIn) => (
          <li key={signIn.address} className={SIGN_IN_ROW}>
            <span className={SIGN_IN_NAME}>{signIn.name}</span>
            {chosen !== undefined && <SharedVaultSignIn signIn={signIn} vault={chosen} onSignedIn={onSignedIn} />}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// My vault left out — where a typed key or a sign-in goes, and how to use it
// ---------------------------------------------------------------------------

/**
 * Said above the agent's setup when the conversation leaves My vault out
 * and the run may read My vault (never for a run that never reads it,
 * where including My vault would not help): every key and sign-in the
 * setup asks for is saved in My vault, which the
 * conversation then does not read. A sign-in row reads My vault's own
 * grant, so a tool can read "Signed in" there and still be owed here; the
 * note says why. Its creator can include My vault here (saving or signing
 * in also includes it); anyone else is told who can.
 */
function MyVaultLeftOutNote({ onInclude }: { readonly onInclude?: () => void }) {
  return (
    <div className="stg:flex stg:items-start stg:justify-between stg:gap-3 stg:rounded-md stg:border stg:border-border stg:px-3 stg:py-2">
      <p className="stg:text-xs stg:text-muted-foreground">
        {onInclude
          ? "Keys and sign-ins are saved in My vault, which this conversation does not use yet: a tool that reads Signed in is signed in there. Saving a key or signing in includes it."
          : "Keys and sign-ins are saved in My vault, which this conversation does not use: a tool that reads Signed in is signed in there. Only the person who started it can change its vaults."}
      </p>
      {onInclude && (
        <Button variant="ghost" size="xs" onClick={onInclude}>
          Use My vault
        </Button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Agent setup error — secret-flow guidance or generic fallback
// ---------------------------------------------------------------------------

function AgentSetupError({ error }: { error: Error }) {
  if (isSecretFlowError(error)) {
    return <SecretFlowErrorGuide error={error} className="stg:mt-2" />;
  }
  return (
    <p className="stg:mt-2 stg:text-xs stg:text-destructive">
      {getUserMessage(error)}
    </p>
  );
}
