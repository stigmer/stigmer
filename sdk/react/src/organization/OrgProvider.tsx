"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { create } from "@bufbuild/protobuf";
import { isNotFound, isPermissionDenied } from "@stigmer/client";
import type { Organization } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/api_pb";
import { ListMyOrganizationsInputSchema } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/io_pb";
import { useStigmer } from "@stigmer/react-core";
import { useFetchCache } from "@stigmer/react-core/internal";
import { LIST_PAGE_MAX, readEveryPage } from "@stigmer/react-core/internal";

/** Value exposed by {@link OrgProvider} via {@link useOrg}. */
export interface OrgContextValue {
  /** All organizations the authenticated user belongs to. */
  readonly orgs: Organization[];
  /**
   * The currently selected organization. Null while loading or if the user
   * has no orgs.
   *
   * Usually one of `orgs`, but it may be an organization outside them that
   * the person opened and can read: a child organization its parent's
   * admin opened from the parent's Child organizations list. Such an
   * organization is never added to `orgs`.
   */
  readonly activeOrg: Organization | null;
  /**
   * Switch the active organization: one of `orgs`, or any organization the
   * person can read. Persisted to localStorage, and restored on the next
   * load while the person can still read it.
   */
  readonly setActiveOrg: (org: Organization) => void;
  /**
   * True while a fetch that starts over is in flight: the first one, one
   * for a new client, one after a failure that left no organizations, and
   * one that moves the person to another organization. A {@link refresh}
   * that leaves them where they are runs with this false.
   */
  readonly isLoading: boolean;
  /**
   * Non-null when the last fetch failed. `orgs` and `activeOrg` are then
   * empty, unless the fetch was a {@link refresh} that leaves the person
   * where they are: they keep what they held.
   */
  readonly error: string | null;
  /** The caught error when the fetch failed (its kind says why), beside {@link error}'s words. */
  readonly errorCause: Error | null;
  /** Re-attempt the organization fetch after a failure. */
  readonly retry: () => void;
  /**
   * Refetch the organization list. If `target` is provided, the org it
   * names — by id or by slug — is selected after the fetch completes
   * (useful after creating or renaming an organization), read from the
   * server when it is not one of `orgs`, as a remembered one is.
   *
   * With no `target`, or with the active organization as the target, the
   * person stays where they are: the list they see stands until the new one
   * arrives, and an organization they switch to meanwhile stays active. Only
   * when they can no longer open the active organization does the fetch start
   * over, to move them to another.
   */
  readonly refresh: (target?: string) => void;
}

const OrgContext = createContext<OrgContextValue | null>(null);

// The active org is remembered by its id: an id never changes, while a
// slug can be renamed and would then restore nothing.
const STORAGE_KEY = "stigmer:activeOrg";

/**
 * The remembered org's id. An empty value remembers nothing, so it falls
 * through like an absent one.
 */
function readPersistedOrgId(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

function persistOrgId(id: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // SSR or private browsing — silently ignore.
  }
}

/**
 * Remember `orgId` as the active organization for the next load of an
 * {@link OrgProvider} in this browser, from a page outside its tree.
 *
 * The provider restores the organization it remembers when it mounts, so a
 * page that lives outside the provider (a public invite page that has just
 * made the visitor a member) calls this before it navigates into the
 * console, and the person lands in the organization they joined. An empty
 * id remembers nothing. Storage that is unavailable (private browsing, a
 * server render) is ignored, and the provider then selects its first
 * organization as it always does.
 *
 * @param orgId - The organization's id (`metadata.id`), never its slug: a
 *   slug can be renamed and would then restore nothing.
 */
export function rememberActiveOrg(orgId: string): void {
  if (orgId !== "") {
    persistOrgId(orgId);
  }
}

/**
 * Find the org a reference names. A reference is an id or a slug; ids and
 * slugs are each unique, so an id match is tried first and a slug match
 * second.
 */
export function findOrgByRef(
  orgs: readonly Organization[],
  ref: string,
): Organization | undefined {
  if (!ref) return undefined;
  return (
    orgs.find((o) => o.metadata?.id === ref) ??
    orgs.find((o) => o.metadata?.slug === ref)
  );
}

/**
 * The organizations the console can name by id or slug: the person's own,
 * plus the active one when it is outside them (an organization the person
 * opened, see {@link OrgContextValue.activeOrg}). Answers `orgs` itself when
 * nothing is added.
 */
function knownOrgs(
  orgs: readonly Organization[],
  activeOrg: Organization | null,
): readonly Organization[] {
  const id = activeOrg?.metadata?.id;
  if (!activeOrg || !id || orgs.some((o) => o.metadata?.id === id)) return orgs;
  return [...orgs, activeOrg];
}

/**
 * Provides organization context to the component tree.
 *
 * Fetches the authenticated user's organizations via
 * `stigmer.organization.listMine()` (every page), manages the active
 * organization selection, and persists the choice to `localStorage`
 * under the key `stigmer:activeOrg` by the organization's id.
 *
 * The active organization may be one outside that list which the person
 * can read: a parent organization's admins are admins in each of its
 * children without belonging to them, and open one from the parent's
 * Child organizations list. A remembered (or `refresh`-named) organization
 * the list does not hold is read once with `stigmer.organization.get()`:
 * answered, it stays active; refused (the person can no longer read it,
 * or it is gone), the first listed organization is selected; any other
 * failure is the provider's `error`, so the person is never moved quietly
 * into another organization.
 *
 * Must be rendered inside a {@link StigmerProvider}. Mount it BELOW
 * `FetchCacheProvider` (when one is used): switching the active org clears
 * the nearest fetch cache, so view state cached under the previous org
 * context — session and run entries are keyed by id, not org — can
 * never bleed into the new one. Navigation on switch stays the host's
 * responsibility via `OrgSwitcher`'s `onOrgChanged` callback.
 *
 * @example
 * ```tsx
 * function Providers({ children }: { children: ReactNode }) {
 *   return (
 *     <StigmerProvider client={client}>
 *       <FetchCacheProvider>
 *         <OrgProvider>{children}</OrgProvider>
 *       </FetchCacheProvider>
 *     </StigmerProvider>
 *   );
 * }
 * ```
 */
export function OrgProvider({ children }: { children: ReactNode }) {
  const stigmer = useStigmer();
  const fetchCache = useFetchCache();
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [activeOrg, setActiveOrgState] = useState<Organization | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorCause, setErrorCause] = useState<Error | null>(null);

  const fetchIdRef = useRef(0);

  // The active organization as a fetch reads it, a ref so that switching is
  // not a reason to fetch again. None while a fetch starts over: nothing is
  // left standing then, and what a former client read may be another
  // person's.
  const activeOrgRef = useRef<Organization | null>(null);
  const select = useCallback((org: Organization | null) => {
    activeOrgRef.current = org;
    setActiveOrgState(org);
  }, []);

  // An organization outside the person's list, read by reference: the
  // answer, or undefined when the server refuses it (not found also
  // answers an organization being deleted). Any other failure throws.
  const readOpenedOrg = useCallback(
    async (ref: string): Promise<Organization | undefined> => {
      try {
        return await stigmer.organization.get(ref);
      } catch (err: unknown) {
        if (isNotFound(err) || isPermissionDenied(err)) return undefined;
        throw err;
      }
    },
    [stigmer],
  );

  // `staying` is the organization the person is in and stays in: the fetch
  // then runs behind the page. Without it the fetch starts over, and a gate
  // shows its loading or error screen in the page's place, so what was being
  // typed there is gone (stigmer#3691).
  const load = useCallback(
    async (target?: string, staying?: Organization) => {
      const fetchId = ++fetchIdRef.current;
      if (!staying) {
        activeOrgRef.current = null;
        setIsLoading(true);
      }
      setError(null);
      setErrorCause(null);

      try {
        // The switcher offers every organization the caller is in, so the
        // provider walks every page of the list.
        const entries = await readEveryPage((pageToken) =>
          stigmer.organization.listMine(
            create(ListMyOrganizationsInputSchema, { pageSize: LIST_PAGE_MAX, pageToken }),
          ),
        );

        if (fetchId !== fetchIdRef.current) return;

        if (entries.length === 0) {
          setOrgs(entries);
          select(null);
          return;
        }

        const preferred = staying
          ? staying.metadata?.id
          : (target ?? readPersistedOrgId());
        let restored = preferred ? findOrgByRef(entries, preferred) : undefined;
        if (!restored && preferred) {
          const opened = await readOpenedOrg(preferred);
          if (fetchId !== fetchIdRef.current) return;
          // A slug the organization was renamed away from resolves to one
          // of the person's own: the list's entry is selected, never a
          // second object for it.
          restored = opened
            ? (findOrgByRef(entries, opened.metadata?.id ?? "") ?? opened)
            : undefined;
        }

        if (staying) {
          // Switched while this was in flight: that choice stands.
          if (activeOrgRef.current !== staying) {
            setOrgs(entries);
            return;
          }
          // They can no longer open it, so they move, and a move starts over.
          if (!restored) {
            load();
            return;
          }
        }

        const selected = restored ?? entries[0];
        setOrgs(entries);
        select(selected);
        if (selected.metadata?.id) {
          persistOrgId(selected.metadata.id);
        }
      } catch (err: unknown) {
        if (fetchId !== fetchIdRef.current) return;

        const message =
          err instanceof Error ? err.message : "Failed to load organizations";
        setError(message);
        setErrorCause(err instanceof Error ? err : new Error(message));
        if (staying) return;
        setOrgs([]);
        select(null);
      } finally {
        if (fetchId === fetchIdRef.current) {
          setIsLoading(false);
        }
      }
    },
    [stigmer, readOpenedOrg, select],
  );

  // A new client may act for another person, so it starts over, as every
  // read keyed on the client does (`useFetch`).
  useEffect(() => {
    load();
  }, [load]);

  const refresh = useCallback(
    (target?: string) => {
      const active = activeOrgRef.current;
      const stays =
        active !== null &&
        (target === undefined || findOrgByRef([active], target) !== undefined);
      load(target, stays ? active : undefined);
    },
    [load],
  );

  // Takes no target of its own: a button hands its click to `retry`.
  const retry = useCallback(() => refresh(), [refresh]);

  const setActiveOrg = useCallback(
    (org: Organization) => {
      select(org);
      if (org.metadata?.id) {
        persistOrgId(org.metadata.id);
      }
    },
    [select],
  );

  // Org-switch invariant: view state cached under one org context must not
  // survive into another. Covers every path that changes the active org
  // (explicit switch, post-create refresh) while skipping the initial
  // restore (previous id is null). Keyed on the id, so renaming the active
  // org is not a switch. Cache keys for sessions/executions are id-scoped,
  // not org-scoped, so a TTL'd entry would otherwise outlive the switch.
  // No-op when no FetchCacheProvider is mounted.
  const previousIdRef = useRef<string | null>(null);
  const activeId = activeOrg?.metadata?.id ?? null;
  useEffect(() => {
    const previous = previousIdRef.current;
    previousIdRef.current = activeId;
    if (previous !== null && activeId !== null && previous !== activeId) {
      fetchCache?.clear();
    }
  }, [activeId, fetchCache]);

  const value = useMemo<OrgContextValue>(
    () => ({
      orgs,
      activeOrg,
      setActiveOrg,
      isLoading,
      error,
      errorCause,
      retry,
      refresh,
    }),
    [orgs, activeOrg, setActiveOrg, isLoading, error, errorCause, retry, refresh],
  );

  return <OrgContext.Provider value={value}>{children}</OrgContext.Provider>;
}

/**
 * Access the active organization context from the nearest
 * {@link OrgProvider}.
 *
 * Throws if called outside an `<OrgProvider>` — this surfaces wiring
 * mistakes immediately during development.
 */
export function useOrg(): OrgContextValue {
  const ctx = useContext(OrgContext);
  if (!ctx) {
    throw new Error(
      "useOrg must be used within <OrgProvider>. " +
        "Wrap your component tree with <OrgProvider> inside a <StigmerProvider>.",
    );
  }
  return ctx;
}

/**
 * The org context from the nearest {@link OrgProvider}, or `null` when none
 * is mounted. For SDK helpers that work with or without the provider.
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */
export function useOptionalOrg(): OrgContextValue | null {
  return useContext(OrgContext);
}

/**
 * The organizations an id or slug can be resolved against: the person's
 * own and the one they have open (see {@link OrgContextValue.activeOrg}),
 * or `undefined` when no {@link OrgProvider} is mounted. Stable while
 * neither changes. Read `orgs` instead where the person's own list is
 * meant (the switcher, the gate).
 *
 * @internal Not part of the public `@stigmer/react-sdk` API.
 */
export function useKnownOrgs(): readonly Organization[] | undefined {
  const ctx = useOptionalOrg();
  const orgs = ctx?.orgs;
  const activeOrg = ctx?.activeOrg ?? null;
  return useMemo(
    () => (orgs ? knownOrgs(orgs, activeOrg) : undefined),
    [orgs, activeOrg],
  );
}

/**
 * Convenience accessor: returns the active org's slug for display text and
 * URLs, or an empty string when no org is selected. A request names the
 * org by id ({@link useActiveOrgId}): the slug can be renamed.
 */
export function useActiveOrgSlug(): string {
  const { activeOrg } = useOrg();
  return activeOrg?.metadata?.slug ?? "";
}

/**
 * Convenience accessor: returns the active org's system ID (`metadata.id`),
 * or an empty string when no org is selected.
 *
 * Every request field that names the active org (`org`, `metadata.org`, a
 * reference's `org`) carries this id, and stored resources name their org
 * by it, so comparisons against `metadata.org` use it too. It never
 * changes, unlike the human-readable slug returned by
 * {@link useActiveOrgSlug}, which is for display and URLs.
 */
export function useActiveOrgId(): string {
  const { activeOrg } = useOrg();
  return activeOrg?.metadata?.id ?? "";
}
