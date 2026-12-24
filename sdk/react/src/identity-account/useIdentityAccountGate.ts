"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { IdentityAccount } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { ensureMyIdentityAccount } from "@stigmer/client";
import { useStigmer } from "@stigmer/react-core";
import { toError } from "@stigmer/react-core/internal";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * Discriminated union representing the current state of the identity
 * account gate.
 *
 * Narrow on `status` to access variant-specific data:
 *
 * ```ts
 * function accountIdOf(state: IdentityAccountGateState): string | undefined {
 *   return state.status === "ready" ? state.account.metadata?.id : undefined;
 * }
 * ```
 */
export type IdentityAccountGateState =
  | {
      /** Resolving the caller's identity account via whoAmI. */
      readonly status: "checking";
    }
  | {
      /** whoAmI returned NOT_FOUND; provisionMyAccount is in flight. */
      readonly status: "provisioning";
    }
  | {
      /** Identity account is resolved and available. */
      readonly status: "ready";
      /** The resolved identity account. */
      readonly account: IdentityAccount;
    }
  | {
      /** A non-recoverable error occurred. */
      readonly status: "error";
      /** Human-readable failure message suitable for UI display. */
      readonly message: string;
      /**
       * The caught error itself, so a view can say the failure from its kind
       * (signed out, the server didn't answer) rather than from its words.
       */
      readonly error: Error;
    };

/**
 * Return value of {@link useIdentityAccountGate}.
 *
 * `retry` is always available; the consumer invokes it when
 * `status === "error"`.
 */
export interface UseIdentityAccountGateReturn {
  /** Current gate state. Discriminated union on `status`. */
  readonly state: IdentityAccountGateState;
  /** Re-attempt the identity resolution from scratch. */
  readonly retry: () => void;
  /**
   * Makes the person an account of their own although their email already
   * has one. For the `error` that `getExistingAccount` (`@stigmer/client`)
   * recognizes, once the person chose it: the gate goes to `provisioning`
   * and then `ready`.
   */
  readonly startSeparateAccount: () => void;
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

/**
 * Headless behavior hook that ensures the authenticated caller has an
 * identity account before the application renders.
 *
 * The flow itself is `@stigmer/client`'s {@link ensureMyIdentityAccount} — the
 * same one the `stigmer` CLI runs on `auth login` and `auth whoami`, and the
 * one a platform builder without React calls directly. This hook adds the
 * React lifecycle around it: a state machine, a `retry`, and the discipline
 * that a retry issued mid-flight discards the earlier attempt's outcome.
 *
 * The hook drives the following lifecycle:
 *
 * 1. **`checking`** — `whoAmI()` looks up the caller's account.
 * 2. **`provisioning`** — `whoAmI` returned NOT_FOUND (first login after
 *    signup); `provisionMyAccount()` creates the account (and, on Stigmer
 *    Cloud, the person's first organization).
 * 3. **`ready`** — an identity account is available (either pre-existing
 *    or freshly provisioned).
 * 4. **`error`** — a non-recoverable failure occurred; `message` carries
 *    the reason. Call `retry()` to restart from step 1. One error is a
 *    question: the person's email already has an account, made by signing in
 *    another way. `getExistingAccount(state.error)` recognizes it, and
 *    `startSeparateAccount()` goes on without that account.
 *
 * The hook is a no-op when `isEnabled` is false — it immediately reports
 * `ready` with a `null`-account shortcut so that disabled-auth deployments
 * skip the gate entirely.
 *
 * @example
 * ```tsx
 * function AccountGate({ children }: { children: ReactNode }) {
 *   const { state, retry } = useIdentityAccountGate({ isEnabled: true });
 *   if (state.status === "ready") return <>{children}</>;
 *   if (state.status !== "error") return <p>Setting up your account…</p>;
 *   return (
 *     <p>
 *       {state.message} <button onClick={retry}>Try again</button>
 *     </p>
 *   );
 * }
 * ```
 */
export function useIdentityAccountGate(options: {
  /** Set to `true` when OIDC auth is active. When `false`, the gate is bypassed. */
  readonly isEnabled: boolean;
}): UseIdentityAccountGateReturn {
  const { isEnabled } = options;
  const stigmer = useStigmer();

  const [state, setState] = useState<IdentityAccountGateState>(
    isEnabled ? { status: "checking" } : BYPASSED_STATE,
  );

  const attemptRef = useRef(0);

  // Every setState below is guarded by `attempt`: a retry() issued while
  // this attempt is in flight bumps the counter, and this attempt's
  // outcome — whichever RPC it was waiting on — is discarded.
  const run = useCallback(
    async (
      first: "checking" | "provisioning",
      account: (onProvisioning: () => void) => Promise<IdentityAccount>,
    ) => {
      const attempt = ++attemptRef.current;
      const settle = (next: IdentityAccountGateState) => {
        if (attempt === attemptRef.current) setState(next);
      };
      settle({ status: first });
      try {
        settle({
          status: "ready",
          account: await account(() => settle({ status: "provisioning" })),
        });
      } catch (err: unknown) {
        const error = toError(err);
        settle({ status: "error", message: error.message, error });
      }
    },
    [],
  );

  const resolve = useCallback(
    () =>
      run("checking", async (onProvisioning) => {
        const { account } = await ensureMyIdentityAccount(stigmer, {
          onProvisioning,
        });
        return account;
      }),
    [run, stigmer],
  );

  useEffect(() => {
    if (!isEnabled) {
      setState(BYPASSED_STATE);
      return;
    }
    resolve();
  }, [isEnabled, resolve]);

  const retry = useCallback(() => {
    if (isEnabled) resolve();
  }, [isEnabled, resolve]);

  const startSeparateAccount = useCallback(() => {
    if (isEnabled)
      void run("provisioning", () =>
        stigmer.identityAccount.provisionMySeparateAccount(),
      );
  }, [isEnabled, run, stigmer]);

  return { state, retry, startSeparateAccount };
}

/**
 * Sentinel state used when the gate is disabled. The consumer must treat
 * `status === "ready"` without accessing `account` when auth is disabled
 * (there is no real identity in that mode).
 */
const BYPASSED_STATE: IdentityAccountGateState = Object.freeze({
  status: "ready",
  account: null as unknown as IdentityAccount,
});
