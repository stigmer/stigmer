// Resource creation for the run path: Run.
//
// We build the full proto messages and drive
// the generated command controllers directly — the fidelity rule
// resources/apply/handlers.ts states: the SDK's typed `create(input)` wrappers model a
// subset of fields, and the conversation's resources are already proto
// messages, so a round-trip through the input types would be lossy and pointless.

import type { Client } from "@connectrpc/connect";
import { create, type DescService, type JsonObject } from "@bufbuild/protobuf";
import { type Run, RunSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { RunCommandController } from "@stigmer/apis/ai/stigmer/agentic/run/v1/command_pb";
import { ApprovalMode, InteractionMode, ServiceTier, ThinkingMode } from "@stigmer/apis/ai/stigmer/agentic/run/v1/enum_pb";
import {
  type RunSpec,
  RunSpecSchema,
} from "@stigmer/apis/ai/stigmer/agentic/run/v1/spec_pb";
import {
  type RunConfig,
  RunConfigSchema,
} from "@stigmer/apis/ai/stigmer/agentic/run/v1/invocation_pb";
import { ENGINES } from "./engines.js";
import { type SessionSpec, SessionSpecSchema } from "@stigmer/apis/ai/stigmer/agentic/session/v1/spec_pb";
import type { SessionResource } from "@stigmer/apis/ai/stigmer/agentic/session/v1/resource_pb";
import { ApiResourceMetadataSchema } from "@stigmer/apis/ai/stigmer/commons/apiresource/metadata_pb";
import {
  type ApiResourceReference,
  ApiResourceReferenceSchema,
} from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import type { HarnessFlag, RunMode, ServiceTierFlag, ThinkingFlag } from "./prepare.js";

const API_VERSION = "agentic.stigmer.ai/v1";

// Accessor for a raw Connect client over a generated controller — the same seam
// the BackendClient exposes (client.ts) and apply uses (handlers.ts).
export type ControllerFn = <Desc extends DescService>(service: Desc) => Client<Desc>;

/**
 * The agent a new conversation starts on, by reference: the server resolves
 * it, pins the version on the session it creates, and checks every later turn
 * against that pin. An empty version pins the agent's current version.
 */
export interface AgentRefInput {
  readonly org: string;
  readonly slug: string;
  readonly version?: string;
}

/**
 * Inputs for creating a run. The turn's target is one of two
 * things: sessionId continues an existing conversation (whose agent the
 * session already pins), or a new conversation the backend creates from the
 * embedded session_spec. agentRef names the new conversation's agent; with
 * neither, the new conversation runs the built-in assistant.
 *
 * resources, harness, vaults, includeMyVault, plugins and environment
 * ride the one-call bootstrap (spec.session_spec, stigmer/stigmer#249) and
 * shape the auto-created session. A session's agent, harness, vault, plugin
 * and environment choice are set at creation, so with sessionId set they are
 * not sent: the target carries the session id alone, and the conversation
 * keeps the vaults it was started with. Files reach an existing conversation
 * through fileIds, or through an update of its own resources. A run carries
 * no keys of its own; they come from the vaults its conversation uses.
 */
export interface CreateRunInput {
  readonly agentRef?: AgentRefInput;
  readonly sessionId?: string;
  readonly orgId: string;
  readonly message: string;
  /** The shared vaults the new conversation uses, in order. */
  readonly vaults: readonly ApiResourceReference[];
  /** Whether each turn of the new conversation uses its sender's My vault first. */
  readonly includeMyVault: boolean;
  /** The plugins the new conversation uses: their skills, agents, MCP servers and hooks. */
  readonly plugins: readonly ApiResourceReference[];
  /** The Environment the new conversation names; undefined leaves its agent's or organization's default. */
  readonly environment?: ApiResourceReference;
  /** The Files the message carries, by id. */
  readonly fileIds: readonly string[];
  readonly workspaceFileRefs: readonly string[];
  /** The new conversation's repositories, folders and Files. */
  readonly resources: readonly SessionResource[];
  readonly model: string;
  readonly mode: RunMode;
  readonly serviceTier: ServiceTierFlag;
  readonly thinking: ThinkingFlag;
  readonly autoApproveAll: boolean;
  /** Nobody will answer the turn's asks (answer.ts `whoAnswers`): it runs unattended, and a call that would ask is skipped. */
  readonly unattended?: boolean;
  readonly harness: HarnessFlag;
  /** The `--json-schema` object the answer must match; undefined asks for no structured output. */
  readonly structuredOutputSchema?: JsonObject;
}

/** Create a run. */
export async function createAgentRun(
  controller: ControllerFn,
  input: CreateRunInput,
): Promise<Run> {
  const run = create(RunSchema, {
    apiVersion: API_VERSION,
    kind: "Run",
    metadata: create(ApiResourceMetadataSchema, { name: runName(), org: input.orgId }),
    spec: create(RunSpecSchema, {
      message: input.message === "" ? "execute" : input.message,
      fileIds: [...input.fileIds],
      workspaceFileRefs: [...input.workspaceFileRefs],
      autoApproveAll: input.autoApproveAll,
      approvalMode: input.unattended === true ? ApprovalMode.UNATTENDED : ApprovalMode.UNSPECIFIED,
      target: buildTarget(input),
      runConfig: buildRunConfig(input.model, input.serviceTier, input.thinking),
      // Only "plan" maps to a non-default mode; "agent"/"" leave it
      // unspecified (agent).
      interactionMode: input.mode === "plan" ? InteractionMode.PLAN : InteractionMode.UNSPECIFIED,
      ...(input.structuredOutputSchema === undefined ? {} : { structuredOutputSchema: input.structuredOutputSchema }),
    }),
  });
  return controller(RunCommandController).create(run);
}

// The turn's target: an existing session by id, or the session_spec of the
// conversation the backend creates for it.
function buildTarget(input: CreateRunInput): RunSpec["target"] {
  const sessionId = input.sessionId ?? "";
  if (sessionId !== "") return { case: "sessionId", value: sessionId };
  return { case: "sessionSpec", value: buildSessionSpec(input) };
}

// Build the embedded session spec for the one-call bootstrap
// (stigmer/stigmer#249). It is always sent, even for a plain built-in
// assistant run: a conversation the server creates from no spec has every
// field at its default, and include_my_vault's default is off, so a person's
// run would lose their own My vault. The agent reference names the
// conversation's agent. A resolved harness is stamped explicitly,
// including "stigmer": the value may be a deliberate per-run escape from the
// account's default_harness preference, so it must survive any future change
// to the server-side default. Empty means "no opinion" and stays off the wire
// (server defaults to Stigmer). Subject is left empty: the server defaults its
// sentinel and the async title activity replaces it. The server clones this
// spec onto the auto-created session and then clears it from the persisted
// run — the Session resource stays the single source of truth.
function buildSessionSpec(input: CreateRunInput): SessionSpec {
  const { agentRef, harness } = input;
  const spec = create(SessionSpecSchema, {
    resources: [...input.resources],
    vaults: [...input.vaults],
    includeMyVault: input.includeMyVault,
    plugins: [...input.plugins],
  });
  if (input.environment !== undefined) spec.environmentRef = input.environment;
  if (agentRef !== undefined) {
    spec.agentRef = create(ApiResourceReferenceSchema, {
      kind: ApiResourceKind.agent,
      org: agentRef.org,
      slug: agentRef.slug,
      version: agentRef.version ?? "",
    });
  }
  if (harness !== "") spec.harness = ENGINES[harness].harness;
  return spec;
}

// Build the RunConfig this message asks for, or undefined when no flag is set
// so the less specific layers (the agent's run defaults, the operator profile)
// choose. An explicit --service-tier or --thinking value maps to the enum even
// for the base choice ("standard"/"disabled"): sent alone it adjusts the model
// another layer chose (thinking off for one message on an agent whose
// defaults turn it on), and unspecified vs explicit is a load-bearing
// usage-record distinction (#357/#772).
function buildRunConfig(
  model: string,
  serviceTier: ServiceTierFlag,
  thinking: ThinkingFlag,
): RunConfig | undefined {
  if (model === "" && serviceTier === "" && thinking === "") return undefined;
  const cfg = create(RunConfigSchema);
  if (model !== "") cfg.modelName = model;
  if (serviceTier === "fast") cfg.serviceTier = ServiceTier.FAST;
  else if (serviceTier === "standard") cfg.serviceTier = ServiceTier.STANDARD;
  if (thinking === "enabled") cfg.thinkingMode = ThinkingMode.ENABLED;
  else if (thinking === "disabled") cfg.thinkingMode = ThinkingMode.DISABLED;
  return cfg;
}

// Unique-enough placeholder name (microseconds since the epoch); the backend
// owns final identity.
function runName(): string {
  return `run-${Date.now() * 1000}`;
}
