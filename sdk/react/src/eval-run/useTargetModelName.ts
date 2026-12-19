"use client";

/**
 * The hook that names one table's targets the way a person reads them: the
 * model registry's display name for each target's `harness/model` key,
 * else the model's id; each named model with its harness when the table's
 * targets span harnesses ("Claude Opus 4.8 on Claude Agent"); a target
 * that names no model by its harness's default ("the platform's default
 * model" on Stigmer); and the key itself for any two that would still read
 * alike (`eval-view.ts`, `targetModelNamesOf`). The Evals tab's case table
 * and Compare show it where the store's key ("stigmer/default") read
 * before; the key stays the cells' match key and the result document's.
 * Pinned through `__tests__/EvalRunsTab.agent.test.tsx` and
 * `__tests__/eval-view.agent.test.ts`.
 */

import { useMemo } from "react";
import { useModelRegistry } from "../models/useModelRegistry.js";
import { targetModelNamesOf } from "./eval-view.js";

/** A function from each of `labels` (`evalRunTargetLabel` keys) to its model's name in words, unique among them. */
export function useTargetModelName(labels: readonly string[]): (label: string) => string {
  const { getByKey } = useModelRegistry();
  const key = labels.join("\u0000");
  return useMemo(() => {
    const names = targetModelNamesOf(key === "" ? [] : key.split("\u0000"), (target) => getByKey(target)?.displayName);
    return (label: string) => names.get(label) ?? label;
  }, [key, getByKey]);
}
