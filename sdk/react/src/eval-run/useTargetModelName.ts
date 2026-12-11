"use client";

/**
 * The hook that names an eval run's target the way a person reads it: the
 * model registry's display name for the target's `harness/model` key, else
 * the model's id, and "the platform's default model" for a target that
 * names none (`eval-view.ts`, `targetModelNameOf`). The Evals tab's case
 * table and Compare show it where the store's key ("stigmer/default")
 * read before; the key stays the cells' match key and the result
 * document's. Pinned through `__tests__/EvalRunsTab.agent.test.tsx`.
 */

import { useCallback } from "react";
import { useModelRegistry } from "../models/useModelRegistry.js";
import { targetModelNameOf } from "./eval-view.js";

/** A function from a target's key (`evalRunTargetLabel`) to its model's name in words. */
export function useTargetModelName(): (label: string) => string {
  const { getByKey } = useModelRegistry();
  return useCallback(
    (label: string) => targetModelNameOf(label, (key) => getByKey(key)?.displayName),
    [getByKey],
  );
}
