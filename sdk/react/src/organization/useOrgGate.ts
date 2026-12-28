"use client";

import { useOrg } from "./OrgProvider.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * Options passed to {@link useOrgGate} by the host application.
 *
 * `isBypassed` is computed by the consumer using framework-specific APIs
 * (e.g. `usePathname()` in Next.js, `useLocation()` in react-router) so
 * that the hook itself has zero framework dependencies.
 */
export interface UseOrgGateOptions {
  /** True when the current route should bypass the gate (e.g. `/invite/` links). */
  readonly isBypassed: boolean;
}

/**
 * Discriminated union representing the current state of the org gate.
 *
 * Narrow on `status` to access variant-specific data:
 *
 * ```ts
 * // `message` exists only on "error".
 * function gateError(state: OrgGateState): string | null {
 *   return state.status === "error" ? state.message : null;
 * }
 * ```
 */
export type OrgGateState =
  | {
      /** Gate is bypassed for the current route. */
      readonly status: "bypassed";
    }
  | {
      /** Organization list fetch is in progress, with no page to leave standing. */
      readonly status: "loading";
    }
  | {
      /** Organization fetch failed with no list to show, and user action is required. */
      readonly status: "error";
      /** Human-readable failure message suitable for UI display. */
      readonly message: string;
      /** The caught error itself, so a view can say the failure from its kind. */
      readonly error: Error;
    }
  | {
      /** No organizations are available for the current user. */
      readonly status: "no-orgs";
    }
  | {
      /** At least one organization is available and the app can render. */
      readonly status: "ready";
    };

/**
 * Return value of {@link useOrgGate}.
 *
 * `retry` and `refresh` are always available; the consumer invokes them
 * in the appropriate state (`retry` when `status === "error"`, `refresh`
 * when `status === "no-orgs"` after creating an organization).
 */
export interface UseOrgGateReturn {
  /** Current gate state. Discriminated union on `status`. */
  readonly state: OrgGateState;
  /** Re-attempt the organization fetch after a failure. */
  readonly retry: () => void;
  /** Refetch orgs (e.g. after creating one). Optionally auto-select one by id or slug. */
  readonly refresh: (target?: string) => void;
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

/**
 * Headless behavior hook that derives the org-gate state from
 * {@link useOrg}.
 *
 * 1. **`bypassed`** — `isBypassed` is true; the gate is inactive.
 * 2. **`loading`** — the org list fetch is in flight, unless it is a
 *    refresh that leaves the person where they are.
 * 3. **`error`** — the org fetch failed with no list to show; `message`
 *    carries the reason.
 * 4. **`no-orgs`** — no organizations exist; the consumer should show an
 *    onboarding form.
 * 5. **`ready`** — at least one org exists; render the app. A refresh that
 *    leaves the person where they are keeps the gate ready, so the app under
 *    it keeps what is being typed. So does that refresh failing: the list
 *    still stands, and `OrgSwitcher` shows the failure.
 *
 * A pure derivation, deliberately: the organization list is final by the
 * time this hook runs. Where a server creates an organization on first
 * sign-in (Stigmer Cloud), it does so inside `provisionMyAccount`,
 * before the identity gate ahead of this one reports ready — so there is
 * nothing to wait for, and an empty list means the person creates their
 * first organization now. (The hook once polled for that organization for
 * ten seconds, a relic of an earlier asynchronous provisioner; on a server
 * that never provisions one, every first sign-in paid the full wait.)
 *
 * The consumer computes `isBypassed` using framework-specific APIs and
 * passes it in, keeping this hook free of routing dependencies.
 *
 * @example
 * ```tsx
 * function OrgGate({ children }: { children: ReactNode }) {
 *   const { state, retry, refresh } = useOrgGate({ isBypassed: false });
 *   if (state.status === "loading") return <p>Loading…</p>;
 *   if (state.status === "error") return <p>{state.message} <button onClick={retry}>Try again</button></p>;
 *   if (state.status === "no-orgs") return <CreateOrganizationForm onCreated={(org) => refresh(org.metadata?.id)} />;
 *   return <>{children}</>;
 * }
 * ```
 */
export function useOrgGate(options: UseOrgGateOptions): UseOrgGateReturn {
  const { isBypassed } = options;
  const { orgs, isLoading, error, errorCause, retry, refresh } = useOrg();

  let state: OrgGateState;
  if (isBypassed) {
    state = { status: "bypassed" };
  } else if (isLoading) {
    state = { status: "loading" };
  } else if (error && orgs.length === 0) {
    state = { status: "error", message: error, error: errorCause ?? new Error(error) };
  } else if (orgs.length === 0) {
    state = { status: "no-orgs" };
  } else {
    state = { status: "ready" };
  }

  return { state, retry, refresh };
}
