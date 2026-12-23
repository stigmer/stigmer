"use client";

/**
 * The launcher's step while nothing can run, in the message box's place.
 *
 * The message box is what tells the flow which agent it opens on, and this
 * stands where it would be, so the agent is read here: the step names the
 * provider that agent needs, not the engine's default (stigmer/stigmer#4012).
 * It is not handed to the flow, whose send also needs the setup the message
 * box runs. A component of its own so nothing is read while a model can run.
 *
 * The Console's people get the key form, held until the agent is read: its
 * provider must not change under someone's typing. An app's users cannot add
 * a key, so they read the plain sentence and the developer reads the provider
 * in the browser console.
 *
 * Pinned by `__tests__/NewSessionViewer-readiness.test.tsx`.
 */

import { lazy, Suspense } from "react";
import type { ResourceRef } from "@stigmer/client";
import type { HarnessOption } from "@stigmer/react-core";
import { agentHasComputer } from "../agent/computer.js";
import { agentHarnessOf, agentRunDefaultsFor } from "../agent/run-defaults.js";
import { useRunAgentSpec } from "../agent/useRunAgentSpec.js";
import { LoadingRegion } from "../internal/LoadingRegion.js";
import { ConnectProviderPanel, type ConnectProviderPanelProps } from "../models/ConnectProvider.js";
import { useModelRegistry } from "../models/useModelRegistry.js";
import type { AccountExecutionDefaults } from "../identity-account/useAccountExecutionDefaults.js";
import { asksForProviderKey, type SessionAudience } from "./audience.js";
import { engineModelOf, rememberedModel } from "./engine-model.js";

const MissingKeyNotice = lazy(() => import("../billing/ProviderKeyNotice.js").then((m) => ({ default: m.MissingKeyNotice })));

/** Props for {@link ConnectStep}: the panel's, as the launcher has them before the agent is read. */
export interface ConnectStepProps extends Omit<ConnectProviderPanelProps, "modelName" | "onKeySaved"> {
  readonly audience: SessionAudience;
  /** The model the launcher shows, as the flow has it. */
  readonly modelId: string;
  /** The model the host pinned, which wins over the agent's own. */
  readonly pinnedModelId: string | undefined;
  /** The person's own defaults, read where the agent runs another engine than the flow's. */
  readonly accountDefaults: AccountExecutionDefaults | undefined;
  /** The agent the message box would open on; `null` when there is none, or the flow already holds one. */
  readonly agentRef: ResourceRef | null;
  /** Called with the provider whose key was just saved. */
  readonly onKeySaved: (provider: string) => void;
}

/** The connect step for the agent the launcher opens on; see the module's header. */
export function ConnectStep({
  audience,
  hub,
  harness: flowHarness,
  provider: flowProvider,
  modelId: flowModelId,
  pinnedModelId,
  accountDefaults,
  agentRef,
  onKeySaved,
  ...panel
}: ConnectStepProps) {
  const { agent, spec, isLoading } = useRunAgentSpec(agentRef);
  const harness: HarnessOption = !agentHasComputer(spec) ? "stigmer" : (agentHarnessOf(spec) ?? flowHarness);
  const registry = useModelRegistry({ harness });
  // As the flow has it once it holds the agent: a remembered model gives way
  // to the agent's own, and never crosses to another engine, where the same
  // rule picks one.
  const modelId =
    pinnedModelId ??
    agentRunDefaultsFor(spec, harness)?.modelName ??
    (harness === flowHarness
      ? flowModelId
      : (engineModelOf({ harness, remembered: rememberedModel(harness), accountDefaults, getModel: registry.getModel }) ??
        registry.defaultModel?.modelId ??
        ""));
  const known = hub.readinessOf(harness, modelId)?.provider ?? "";
  // The form needs a provider, so an unknown one falls back to the flow's.
  const provider = known || flowProvider;

  if (!asksForProviderKey(audience)) {
    const availability = hub.providers?.find((report) => report.provider === known)?.availability;
    const runnersLackIt = availability?.state === "missing" && availability.scope === "runners";
    // An agent that could not be read names no provider, nor does a model
    // the server judges none for: the engine's default would be a guess.
    const unread = agentRef !== null && agent === null;
    return (
      <Suspense fallback={null}>
        <MissingKeyNotice
          holder={runnersLackIt ? "runners" : { org: hub.org }}
          provider={isLoading ? undefined : unread ? "" : known}
        />
      </Suspense>
    );
  }
  if (isLoading) {
    return <LoadingRegion label="Loading" className="stg:h-36 stg:animate-pulse stg:rounded-2xl stg:bg-muted" />;
  }
  return (
    <ConnectProviderPanel
      {...panel}
      hub={hub}
      harness={harness}
      provider={provider}
      modelName={registry.getModel(modelId)?.displayName || modelId}
      onKeySaved={() => onKeySaved(provider)}
    />
  );
}
