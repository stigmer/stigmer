"use client";

import { useCallback, useState } from "react";
import type { JsonObject } from "@bufbuild/protobuf";
import { mergeSessionContext, type CustomToolInput, type ResourceRef, type RunConfigInput, type SessionResourceInput } from "@stigmer/client";
import { useStigmer } from "../hooks.js";
import { toError } from "../internal/toError.js";
import { useToolTokens, withToolTokens } from "../tool-tokens/tool-tokens.js";
import { toProtoInteractionMode } from "../composer/interaction-mode.js";
import { toProtoServiceTier, type ServiceTierOption } from "../models/service-tier.js";
import { toProtoThinkingMode, type ThinkingModeOption } from "../models/thinking-mode.js";
import { toProtoHarness, type HarnessOption } from "../models/harness.js";
import {
  toProtoExecutionTarget,
  type ExecutionTargetOption,
} from "../session/execution-target.js";

/**
 * Spec for the session the server auto-creates on the one-call bootstrap
 * path (maps to `RunSpec.session_spec` in the proto).
 *
 * Carries the session shape — workspace, harness, execution target,
 * plugins, skills — alongside the first message, so starting a session
 * with a configured workspace is a single API call (stigmer/stigmer#249).
 *
 * `agentRef` names the agent the new conversation runs; the server pins
 * the version it names (the agent's current version when it names none).
 * Omit it for a conversation with the built-in assistant.
 */
export interface BootstrapSessionSpec {
  /** The agent the new conversation runs. Omit for the built-in assistant. */
  readonly agentRef?: ResourceRef;
  /** Initial conversation subject. Omit for an async LLM-generated title. */
  readonly subject?: string;
  /**
   * What the conversation holds: git repositories and local folders (each
   * named), and Files (`{ file: { fileId } }`), found under
   * `.stigmer/uploads/`. A File given with the first message belongs in
   * `fileIds` instead, which also shows it to the model with the message.
   */
  readonly resources?: SessionResourceInput[];
  /** Plugins the conversation uses, each whole: their skills, agents, hooks and MCP servers. */
  readonly plugins?: ResourceRef[];
  /** Skill references to enable for runs in this session. */
  readonly skillRefs?: ResourceRef[];
  /**
   * The vaults the conversation's runs use, in order: the first holding a
   * key or login wins. The conversation uses exactly these, after the
   * sender's My vault when {@link includeMyVault} is set.
   */
  readonly vaults?: ResourceRef[];
  /**
   * Whether each turn also uses its sender's own My vault, first, ahead of
   * {@link vaults}. Off unless set: each person who sends a turn uses their
   * own My vault, never another's.
   */
  readonly includeMyVault?: boolean;
  /**
   * The Environment the conversation runs in: the packages and network its
   * sandbox gets. Omit to take the agent's default, else the
   * organization's. A conversation on the person's own machine refuses
   * one. Fixed once a turn has run.
   */
  readonly environmentRef?: ResourceRef;
  /**
   * Whether each turn's file edits are offered for review, Keep or Undo,
   * after the turn. Off unless set. Review never makes a turn wait: the
   * edits are applied, and an Undo puts a file back.
   */
  readonly fileReview?: boolean;
  /**
   * The app's own tools the conversation offers its agent (`custom_tools`;
   * make each with `defineCustomTool` from `@stigmer/client`). A call of one
   * waits for the app's answer (`answerCustomToolUse`). Read once, when the
   * conversation is created: the tools are fixed once a turn has run. The
   * server refuses a declaration it cannot offer, naming the rule.
   */
  readonly customTools?: readonly CustomToolInput[];
  /**
   * Custom key-value pairs stored on the created session's
   * `SessionSpec.metadata`.
   *
   * A passthrough for embedder-owned keys (correlation IDs, tenant tags)
   * and for platform-reserved `stigmer.ai/*` keys set explicitly. For the
   * common case — standing user context injected into the agent's prompt —
   * prefer the typed {@link sessionContext} field, which maps onto the
   * reserved `stigmer.ai/session-context` key and wins over a raw entry
   * under that key when both are provided.
   */
  readonly metadata?: Record<string, string>;
  /**
   * Standing, per-user context the agent receives on every turn but the
   * conversation UI never renders — who the caller is, their experience
   * level, their standing instructions (stigmer/stigmer#286).
   *
   * Stored on the created session's `SessionSpec.metadata` under
   * `stigmer.ai/session-context`; the agent runner injects it into the
   * system prompt as already-known background, so agents can greet the
   * user by name and calibrate depth/defaults from the first turn without
   * a visible context preamble.
   *
   * Personalization, not authorization: anyone who can create the session
   * can set this (the same trust level as authoring the first message).
   * Hidden from the conversation thread, not from the API — `session.get`
   * returns it, so never put secrets here; secrets belong in a vault.
   * Large values bloat every prompt.
   */
  readonly sessionContext?: string;
  /** Run harness. Immutable after the first run runs. */
  readonly harness?: HarnessOption;
  /** Where session activities execute. Immutable after the first run runs. */
  readonly executionTarget?: ExecutionTargetOption;
}

/** Fields shared by both variants of {@link CreateRunInput}. */
export interface SharedRunFields {
  /** Id of the organization that owns the session (a slug is also accepted). */
  readonly org: string;
  /** User message that initiates the run. */
  readonly message: string;
  /**
   * The model this message asks for. Omit it to run the model a less
   * specific layer chooses: the agent's run defaults when the conversation
   * runs the agent's harness, else the operator profile, else the harness's
   * own default. Maps to `RunConfig.model_name` on
   * `RunSpec.run_config`.
   */
  readonly modelName?: string;
  /**
   * Files given with this message, by id (`"file_01j…"`), at most 20:
   * `stigmer.file.uploadFile` returns them. Each that is not yet the
   * conversation's becomes its own copy and joins the conversation's
   * resources, so the agent finds it under `.stigmer/uploads/` on this
   * turn and every later one; the message shows an image to the model as
   * an image and any other file as a document. Maps to `RunSpec.file_ids`.
   */
  readonly fileIds?: string[];
  /**
   * Interaction mode for this run.
   *
   * - `"agent"` (default): full tool access.
   * - `"plan"`: read-only analysis, no file mutations.
   *
   * Maps to `RunSpec.interaction_mode` in the proto.
   */
  readonly interactionMode?: "agent" | "plan";
  /**
   * Service tier this message asks for (stigmer/stigmer#357). Omit it to
   * keep the tier of the layer that chose the model (an agent's default
   * may turn fast on); set it to choose explicitly, with or without
   * {@link modelName} — alone it adjusts the model a less specific layer
   * chose.
   *
   * - `"standard"`: the model's base-priced configuration. Sent
   *   explicitly, it turns off a fast tier an agent default would apply.
   * - `"fast"`: the provider's fast variant at fast rates. Valid only for
   *   models whose registry entry prices a fast variant — the backend
   *   refuses the create otherwise, so gate the option on
   *   `ModelInfo.serviceTiers`.
   *
   * Maps to `RunConfig.service_tier` on `RunSpec.run_config`.
   */
  readonly serviceTier?: ServiceTierOption;
  /**
   * Thinking mode this message asks for (stigmer/stigmer#772). Omit it to
   * keep the mode of the layer that chose the model; set it, with or
   * without {@link modelName}, to choose explicitly.
   *
   * - `"disabled"`: the model's base variant. Sent explicitly, it turns
   *   off thinking an agent default would apply. Refused for a model that
   *   always thinks (`ModelInfo.thinkingRequired`); leave the mode unset or
   *   send `"enabled"` for it.
   * - `"enabled"`: the model's extended-reasoning variant, billed at base
   *   per-token rates (reasoning tokens bill as output). Valid only for
   *   models whose registry entry, on the harness the run runs on,
   *   declares a thinking form — the backend refuses the create otherwise,
   *   so gate the option on `thinkingSelectable(model)`.
   *
   * Maps to `RunConfig.thinking_mode` on `RunSpec.run_config`.
   */
  readonly thinkingMode?: ThinkingModeOption;
  /**
   * Marks this run as a Build-from-plan turn: the user approved a
   * plan from a prior Plan-mode run and asked the agent to implement
   * it. The runner injects the implement-plan directive (pointing at the
   * attached approved plan when present); the thread hides the turn's
   * machine-written message entirely — the plan card above it is the
   * visible cause. Surfaces without that treatment (the CLI, history)
   * show the message text as-is.
   *
   * Maps to `RunSpec.build_from_plan` in the proto.
   */
  readonly buildFromPlan?: boolean;
  /**
   * Auto-approve every tool call for this run.
   *
   * When `true`, the human-in-the-loop approval gate is bypassed and no tool
   * waits for approval. When `false` (default), mutating/destructive tools
   * require approval per the configured policies. Maps to
   * `RunSpec.auto_approve_all` in the proto.
   */
  readonly autoApproveAll?: boolean;
  /**
   * JSON Schema that the agent's final output must conform to.
   *
   * When set, the runner enforces structured output:
   * - Stigmer harness: ToolStrategy adds an extract tool; agent must call it
   *
   * The validated data is the turn's `stigmer.agent.structured_output`
   * event, folded as `Turn.structuredOutput` (see `useSessionEvents`).
   * Maps to `RunSpec.structured_output_schema` in the proto.
   */
  readonly structuredOutputSchema?: JsonObject;
  /**
   * Workspace-relative file paths the user wants the agent to focus on.
   *
   * These are lightweight "attention" signals — the agent reads the files
   * directly from the workspace filesystem. No upload, no injection.
   * Populated by the drag-to-reference feature in SessionComposer.
   */
  readonly workspaceFileRefs?: string[];
  /**
   * ID of the run this one supersedes via edit-and-resubmit.
   *
   * Set when the user stopped an in-flight turn, edited its message, and
   * resubmitted. Chat threads hide the superseded run so the edited
   * message replaces the original in place; history surfaces keep the full
   * record. Maps to `RunSpec.supersedes_run_id`.
   *
   * Display-level only — the runner does not rewind model context.
   */
  readonly supersedesRunId?: string;
}

/**
 * Input for {@link UseCreateRunReturn.create}. Exactly one
 * session strategy must be provided:
 *
 * - **`sessionId`** — Create the run within an existing session.
 * - **`sessionSpec`** — One-call bootstrap: the server creates a session
 *   from the embedded spec and dispatches this run in it. The new
 *   session's ID is returned on {@link CreateRunResult.sessionId}.
 *
 * The two map onto the execution's `target` oneof, which carries one;
 * providing both is a type error.
 */
export type CreateRunInput = SharedRunFields &
  (
    | {
        /** Session to create the run within. */
        readonly sessionId: string;
        /** @internal Discriminant — excluded when `sessionId` is provided. */
        readonly sessionSpec?: never;
      }
    | {
        /** Spec for the session to auto-create (one-call bootstrap). */
        readonly sessionSpec: BootstrapSessionSpec;
        /** @internal Discriminant — excluded when `sessionSpec` is provided. */
        readonly sessionId?: never;
      }
  );

/** Resolved output of {@link UseCreateRunReturn.create}. */
export interface CreateRunResult {
  /** Server-assigned identifier for the newly created run. */
  readonly runId: string;
  /**
   * Session the run belongs to. On the `sessionId` path this echoes
   * the input; on the `sessionSpec` bootstrap path it is the server-created
   * session's ID.
   */
  readonly sessionId: string;
}

/** Input for {@link UseCreateRunReturn.send}: a message to an existing session. */
export type SendMessageInput = SharedRunFields & {
  /** Session the message is sent to. */
  readonly sessionId: string;
};

/** Resolved output of {@link UseCreateRunReturn.send}. */
export interface SendMessageResult {
  /** The message's `user.message` id: the fold lists it under this id, queued or read. */
  readonly messageId: string;
  /**
   * The turn the message started, or `null` when it waits in the session's
   * queue for the turn that works (read at its next step, or by the turn
   * after it).
   */
  readonly runId: string | null;
}

/** Return value of {@link useCreateRun}. */
export interface UseCreateRunReturn {
  /** Create a run within a session. Resolves with the new run ID. */
  readonly create: (
    input: CreateRunInput,
  ) => Promise<CreateRunResult>;
  /**
   * Send a message to an existing session (`run.sendMessage`): it starts
   * the session's turn when nothing holds the session, or waits in its
   * queue while a turn works. Refused while a turn waits for an answer or
   * is paused.
   */
  readonly send: (input: SendMessageInput) => Promise<SendMessageResult>;
  /** `true` while the create or send RPC is in flight. */
  readonly isCreating: boolean;
  /** Error from the last failed create attempt, or `null` when healthy. */
  readonly error: Error | null;
  /** Reset the error state to `null`. */
  readonly clearError: () => void;
}

/**
 * What a message asks for, and nothing it leaves to a less specific layer:
 * an absent field is "not set here", so the agent's defaults and the
 * operator profile still apply to it.
 */
function runConfigOf(input: SharedRunFields): RunConfigInput | undefined {
  return input.modelName || input.serviceTier || input.thinkingMode
    ? {
        ...(input.modelName ? { modelName: input.modelName } : {}),
        ...(input.serviceTier ? { serviceTier: toProtoServiceTier(input.serviceTier) } : {}),
        ...(input.thinkingMode ? { thinkingMode: toProtoThinkingMode(input.thinkingMode) } : {}),
      }
    : undefined;
}

/**
 * Behavior hook that wraps `run.create()` and `run.sendMessage()` with
 * loading/error state.
 *
 * Maps 1:1 to the Run aggregate — a single run of an agent.
 * Two session strategies are supported, mirroring the RPC contract:
 * pass `sessionId` to execute within an existing session (use
 * {@link useCreateSession} to create one), or pass `sessionSpec` to
 * bootstrap a new session (workspace, harness, execution target) and
 * dispatch the first message in a single call.
 *
 * A run's logins and secrets come from the vaults its conversation uses,
 * never from the run request: the sender's My vault when the conversation
 * includes it (`sessionSpec.includeMyVault`), then the vaults it lists
 * (`sessionSpec.vaults`), in order. On an existing conversation, change
 * them with a session update (see `useSessionConversation`'s
 * `sendFollowUp`). Under a `ToolTokensProvider`, the host's tool tokens
 * are written as the sender's own logins first, and a token function that
 * fails sends nothing (`ToolTokenUnavailableError`).
 *
 * @example
 * ```tsx
 * // A follow-up: keys come from the vaults the conversation uses
 * const { create } = useCreateRun();
 * await create({ org: "acme", sessionId: "ses_abc", message: "Review the PR" });
 * ```
 *
 * @example
 * ```tsx
 * // A new conversation on the person's own keys and a team vault
 * const { create } = useCreateRun();
 * await create({
 *   org: "acme",
 *   message: "Deploy to production",
 *   sessionSpec: {
 *     agentRef: { org: "acme", slug: "deployer" },
 *     includeMyVault: true,
 *     vaults: [{ org: "acme", slug: "deploy-keys" }],
 *   },
 * });
 * ```
 *
 * @example
 * ```tsx
 * // One-call bootstrap: session with a workspace + first message
 * const { create } = useCreateRun();
 * const { sessionId } = await create({
 *   org: "acme",
 *   message: "Customize the landing page",
 *   sessionSpec: {
 *     agentRef: { org: "acme", slug: "site-builder" },
 *     resources: [{ name: "site", localPath: { path: "/repos/site" } }],
 *     executionTarget: "local",
 *   },
 * });
 * ```
 */
export function useCreateRun(): UseCreateRunReturn {
  const stigmer = useStigmer();
  const toolTokens = useToolTokens();
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const clearError = useCallback(() => setError(null), []);

  const create = useCallback(
    async (
      input: CreateRunInput,
    ): Promise<CreateRunResult> => {
      setIsCreating(true);
      setError(null);

      try {
        const runConfig = runConfigOf(input);

        const sessionSpec = input.sessionSpec
          ? {
              agentRef: input.sessionSpec.agentRef,
              subject: input.sessionSpec.subject,
              resources: input.sessionSpec.resources,
              plugins: input.sessionSpec.plugins,
              skillRefs: input.sessionSpec.skillRefs,
              vaults: input.sessionSpec.vaults,
              includeMyVault: input.sessionSpec.includeMyVault,
              environmentRef: input.sessionSpec.environmentRef,
              fileReview: input.sessionSpec.fileReview,
              customTools: input.sessionSpec.customTools ? [...input.sessionSpec.customTools] : undefined,
              metadata: mergeSessionContext(
                input.sessionSpec.metadata,
                input.sessionSpec.sessionContext,
              ),
              harness: input.sessionSpec.harness
                ? toProtoHarness(input.sessionSpec.harness)
                : undefined,
              executionTarget: input.sessionSpec.executionTarget
                ? toProtoExecutionTarget(input.sessionSpec.executionTarget)
                : undefined,
            }
          : undefined;

        const execution = await withToolTokens(toolTokens, () => stigmer.run.create({
          name: `run-${Date.now()}`,
          org: input.org,
          sessionId: input.sessionId,
          sessionSpec,
          message: input.message,
          runConfig,
          interactionMode: input.interactionMode
            ? toProtoInteractionMode(input.interactionMode)
            : undefined,
          buildFromPlan: input.buildFromPlan || undefined,
          structuredOutputSchema: input.structuredOutputSchema,
          autoApproveAll: input.autoApproveAll,
          fileIds: input.fileIds?.length ? input.fileIds : undefined,
          workspaceFileRefs: input.workspaceFileRefs,
          supersedesRunId: input.supersedesRunId,
        }));

        // On the bootstrap path the server assigns the session and points
        // the execution's target at it; trust the response first so both
        // variants report the real session.
        const target = execution.spec?.target;
        return {
          runId: execution.metadata!.id,
          sessionId:
            target?.case === "sessionId" ? target.value : (input.sessionId ?? ""),
        };
      } catch (err) {
        setError(toError(err));
        throw err;
      } finally {
        setIsCreating(false);
      }
    },
    [stigmer, toolTokens],
  );

  const send = useCallback(
    async (input: SendMessageInput): Promise<SendMessageResult> => {
      setIsCreating(true);
      setError(null);
      try {
        const response = await withToolTokens(toolTokens, () => stigmer.run.sendMessage({
          name: `run-${Date.now()}`,
          org: input.org,
          sessionId: input.sessionId,
          message: input.message,
          runConfig: runConfigOf(input),
          interactionMode: input.interactionMode
            ? toProtoInteractionMode(input.interactionMode)
            : undefined,
          buildFromPlan: input.buildFromPlan || undefined,
          structuredOutputSchema: input.structuredOutputSchema,
          autoApproveAll: input.autoApproveAll,
          fileIds: input.fileIds?.length ? input.fileIds : undefined,
          workspaceFileRefs: input.workspaceFileRefs,
          supersedesRunId: input.supersedesRunId,
        }));
        const event = response.message?.event;
        return {
          messageId: event?.case === "userMessage" ? event.value.id : "",
          runId: response.run?.metadata?.id || null,
        };
      } catch (err) {
        setError(toError(err));
        throw err;
      } finally {
        setIsCreating(false);
      }
    },
    [stigmer, toolTokens],
  );

  return { create, send, isCreating, error, clearError };
}
