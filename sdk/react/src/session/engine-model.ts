/**
 * The model a new conversation runs on an engine when its agent names none:
 * the one this browser last picked there, then the account's, each only
 * while the registry still lists it. `undefined` leaves the engine's own
 * default. One rule for the launcher's flow and its connect step
 * (`ConnectStep.tsx`), so the key the step asks for is the one the first
 * message needs (stigmer/stigmer#4064).
 */

import type { HarnessOption } from "@stigmer/react-core";
import { accountDefaultModel, type AccountExecutionDefaults } from "../identity-account/useAccountExecutionDefaults.js";
import { modelStorageKey } from "./usePersistedModel.js";

/** What {@link engineModelOf} reads. */
export interface EngineModelSources {
  readonly harness: HarnessOption;
  /** The model this browser last picked on `harness`. */
  readonly remembered: string | undefined;
  readonly accountDefaults: AccountExecutionDefaults | undefined;
  /** The registry's lookup on `harness`; `undefined` for a model it does not list. */
  readonly getModel: (modelId: string) => unknown;
}

/** The model by the rule in this module's header. */
export function engineModelOf({ harness, remembered, accountDefaults, getModel }: EngineModelSources): string | undefined {
  return [remembered, accountDefaultModel(accountDefaults, harness)].find((id) => id !== undefined && id !== "" && getModel(id) !== undefined);
}

/** The model this browser last picked on `harness`. */
export function rememberedModel(harness: HarnessOption): string | undefined {
  try {
    return window.localStorage.getItem(modelStorageKey(harness)) ?? undefined;
  } catch {
    return undefined;
  }
}
