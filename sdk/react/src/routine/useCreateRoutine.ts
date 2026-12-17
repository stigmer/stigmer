"use client";

import { useCallback, useState } from "react";
import type { RoutineInput } from "@stigmer/client";
import type { Routine } from "@stigmer/apis/ai/stigmer/agentic/routine/v1/api_pb";
import { useStigmer } from "@stigmer/react-core";
import { toError } from "@stigmer/react-core/internal";

/** Return value of {@link useCreateRoutine}. */
export interface UseCreateRoutineReturn {
  /**
   * Create a routine from a {@link RoutineInput}. Resolves with the stored
   * `Routine` (its id and slug set, and the platform-computed
   * `status.next_fire_at`); rejects with the server's refusal. A name the
   * organization already has is refused with the code `already-exists`, and
   * the routine that has it is left as it was.
   */
  readonly create: (input: RoutineInput) => Promise<Routine>;
  /** `true` while the create request is in flight. */
  readonly isCreating: boolean;
  /** Error from the last failed create, or `null` when healthy. */
  readonly error: Error | null;
  /** Reset `error` to `null`. */
  readonly clearError: () => void;
}

/**
 * Behavior hook that wraps `routine.create()` with loading and error
 * state. Create, not apply: a form names a new routine, and a name already
 * taken is refused rather than overwriting the routine that has it. To
 * update the routine of that name when there is one, as `stigmer apply`
 * does, call `stigmer.routine.apply()`.
 *
 * Follows the established SDK mutation hook pattern: `isCreating` flag,
 * `error` state, `clearError` reset, result returned from the promise
 * (not stored in hook state).
 *
 * NOTE: this hook is for CREATION. Editing an existing routine must
 * NOT go through `RoutineInput` — the input type cannot express every
 * metadata field (tags, description), and the server replaces spec and
 * mutable metadata wholesale on update, so a down-converting edit would
 * silently wipe them. Edit flows use the full-proto path instead (see
 * `useSetRoutineEnabled` for the pattern).
 *
 * @example
 * ```tsx
 * const { create, isCreating, error, clearError } = useCreateRoutine();
 *
 * const routine = await create({
 *   name: "daily-fee-reminders",
 *   org: "acme",
 *   cron: "0 9 * * *",
 *   timeZone: "Asia/Kolkata",
 *   enabled: false,
 *   agent: {
 *     agentRef: { org: "acme", slug: "billing-assistant" },
 *     message: "Send today's fee reminders.",
 *   },
 * });
 * // routine.metadata?.slug → "daily-fee-reminders"
 * ```
 */
export function useCreateRoutine(): UseCreateRoutineReturn {
  const stigmer = useStigmer();
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const clearError = useCallback(() => setError(null), []);

  const create = useCallback(
    async (input: RoutineInput): Promise<Routine> => {
      setIsCreating(true);
      setError(null);

      try {
        return await stigmer.routine.create(input);
      } catch (err) {
        setError(toError(err));
        throw err;
      } finally {
        setIsCreating(false);
      }
    },
    [stigmer],
  );

  return { create, isCreating, error, clearError };
}
