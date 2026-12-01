"use client";

import { useCallback, useMemo, useRef } from "react";
import type { Run } from "@stigmer/apis/ai/stigmer/agentic/run/v1/api_pb";
import { create } from "@bufbuild/protobuf";
import {
  TerminateRunInputSchema,
  PauseRunInputSchema,
  RecoverRunInputSchema,
  ResumeRunInputSchema,
} from "@stigmer/apis/ai/stigmer/agentic/run/v1/io_pb";
import { useStigmer } from "../hooks.js";
import { toError } from "../internal/toError.js";
import { useKeyedState } from "../internal/useKeyedState.js";
import { useToolTokens, withToolTokens } from "../tool-tokens/tool-tokens.js";

/** Options for {@link useRunActions}. */
export interface UseRunActionsOptions {
  /**
   * Called after any lifecycle action (terminate, pause, resume, recover)
   * succeeds. Receives the updated run returned by the server.
   * Useful for triggering a refetch so the UI reflects the new phase.
   */
  readonly onSuccess?: (execution: Run) => void;
}

/** Return value of {@link useRunActions}. */
export interface UseRunActionsReturn {
  /** Terminate a running run immediately (PENDING or IN_PROGRESS only). */
  readonly terminate: (reason?: string) => Promise<Run | null>;
  /** Pause a running run (PENDING or IN_PROGRESS only). */
  readonly pause: (reason?: string) => Promise<Run | null>;
  /**
   * Resume a paused run. Under a `ToolTokensProvider`, the host's tool
   * tokens are written first (as for {@link recover}).
   */
  readonly resume: () => Promise<Run | null>;
  /**
   * Pick a FAILED run up where it stopped: the same turn runs again, steps
   * that worked are not run again, and its values (a key fixed meanwhile)
   * are read again. Needs `can_edit` on the run; refused for a run that was
   * stopped (TERMINATED or CANCELLED) or while another turn of its session
   * is unfinished.
   */
  readonly recover: () => Promise<Run | null>;
  /** `true` while an action on this run is in flight. */
  readonly isSubmitting: boolean;
  /**
   * Error from the last failed action on this run, or `null`. Both belong
   * to the run the hook was called for: another run starts clean, and an
   * action that settles after the run changed writes neither.
   */
  readonly error: Error | null;
  /** Reset `error` to `null`. */
  readonly clearError: () => void;
}

/**
 * Behavior hook that encapsulates one run's lifecycle actions: terminate,
 * pause, resume and recover.
 *
 * Each action calls the corresponding RPC and returns the updated run, or
 * `null` on failure (with `error` populated).
 *
 * Pass `null` for `executionId` to disable all actions (they become no-ops
 * that return `null`).
 *
 * Stopping a conversation's turn is the session's interrupt, not a run
 * action: {@link useSessionConversation}'s `stop` interrupts the session
 * and escalates to {@link UseRunActionsReturn.terminate} on a repeat press.
 *
 * @example
 * ```tsx
 * function PauseButton({ executionId, onPaused }: { executionId: string; onPaused: () => void }) {
 *   const actions = useRunActions(executionId, { onSuccess: onPaused });
 *   return (
 *     <button onClick={() => actions.pause()} disabled={actions.isSubmitting}>
 *       Pause
 *     </button>
 *   );
 * }
 * ```
 */
export function useRunActions(
  executionId: string | null,
  options?: UseRunActionsOptions,
): UseRunActionsReturn {
  const stigmer = useStigmer();
  // Keyed by the run: a host that keeps this hook mounted while the run
  // changes (the session viewer, moving between conversations) never shows
  // one run's failure or action in flight on another (stigmer/stigmer#3226).
  const runKey = executionId ?? "";
  const [isSubmitting, setIsSubmitting] = useKeyedState(runKey, false);
  const [error, setError] = useKeyedState<Error | null>(runKey, null);

  const executionIdRef = useRef(executionId);
  executionIdRef.current = executionId;
  const stigmerRef = useRef(stigmer);
  stigmerRef.current = stigmer;
  const onSuccessRef = useRef(options?.onSuccess);
  onSuccessRef.current = options?.onSuccess;
  const toolTokens = useToolTokens();
  const toolTokensRef = useRef(toolTokens);
  toolTokensRef.current = toolTokens;

  const clearError = useCallback(() => setError(null), [setError]);

  const wrap = useCallback(
    async (
      fn: () => Promise<Run>,
    ): Promise<Run | null> => {
      if (!executionIdRef.current) return null;
      setIsSubmitting(true);
      setError(null);
      try {
        const result = await fn();
        onSuccessRef.current?.(result);
        return result;
      } catch (err) {
        setError(toError(err));
        return null;
      } finally {
        setIsSubmitting(false);
      }
    },
    [setIsSubmitting, setError],
  );

  const terminate = useCallback(
    (reason?: string) =>
      wrap(() =>
        stigmerRef.current.run.terminate(
          create(TerminateRunInputSchema, {
            id: executionIdRef.current!,
            reason: reason ?? "",
          }),
        ),
      ),
    [wrap],
  );

  const pause = useCallback(
    (reason?: string) =>
      wrap(() =>
        stigmerRef.current.run.pause(
          create(PauseRunInputSchema, {
            id: executionIdRef.current!,
            reason: reason ?? "",
          }),
        ),
      ),
    [wrap],
  );

  // Resume and recover start work on the turn again, which reads its
  // values afresh: the host's tool tokens are written first. Terminate and
  // pause start nothing.
  const resume = useCallback(
    () =>
      wrap(() =>
        withToolTokens(toolTokensRef.current, () =>
          stigmerRef.current.run.resume(
            create(ResumeRunInputSchema, {
              id: executionIdRef.current!,
            }),
          ),
        ),
      ),
    [wrap],
  );

  const recover = useCallback(
    () =>
      wrap(() =>
        withToolTokens(toolTokensRef.current, () =>
          stigmerRef.current.run.recover(
            create(RecoverRunInputSchema, {
              id: executionIdRef.current!,
            }),
          ),
        ),
      ),
    [wrap],
  );

  return useMemo(
    () => ({ terminate, pause, resume, recover, isSubmitting, error, clearError }),
    [terminate, pause, resume, recover, isSubmitting, error, clearError],
  );
}
