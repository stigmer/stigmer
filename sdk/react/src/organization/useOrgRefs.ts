"use client";

/**
 * Translating between an organization's two names: its id, which never
 * changes and which every request and stored resource carries, and its
 * slug, which a person reads and which console URLs put in their org
 * segment.
 *
 * The hooks answer from the person's organizations (the list
 * {@link OrgProvider} loaded), the one they have open (a child
 * organization its parent's admin opened, which that list does not hold),
 * and the parents those organizations name (a child organization's read
 * carries its parent's slug and name, `org-parents.ts`). For any other
 * organization, or when no provider is mounted, `useOrgSlugForId` and
 * `useOrgIdForRef` hand back their input unchanged: the server accepts a
 * slug or an id wherever an org is named, so an unmapped value still works
 * in a request or a link. Text a person reads uses `useKnownOrgSlug` or
 * `useQualifiedSlug`, which leave such an organization out. Ids and slugs are opaque, each unique;
 * an older organization's id equals its slug.
 */
import { useCallback } from "react";
import { findOrgByRef, useKnownOrgs } from "./OrgProvider.js";
import { parentBySlug, parentOf } from "./org-parents.js";
import type { ResourceRef } from "@stigmer/client";

/**
 * Returns a function answering the slug of the organization an id names,
 * for display text and URL segments.
 *
 * The answer is the org's current slug when it is one of the person's
 * organizations, the one they have open, or the parent of one of them, and
 * the id unchanged otherwise.
 *
 * @example
 * ```tsx
 * // A stored `metadata.org` is an id; links read the organization's slug.
 * function AgentLink({ org, slug, name }: { org: string; slug: string; name: string }) {
 *   const slugForOrg = useOrgSlugForId();
 *   return <a href={`/library/agents/${slugForOrg(org)}/${slug}`}>{name}</a>;
 * }
 * ```
 */
export function useOrgSlugForId(): (orgId: string) => string {
  const slugOf = useKnownOrgSlug();
  return useCallback((orgId: string) => slugOf(orgId) ?? orgId, [slugOf]);
}

/**
 * Returns a function answering the slug of the organization an id names
 * when the person can name it (one of theirs, the one they have open, or a
 * parent of one of theirs), and `undefined` otherwise: for a view that
 * shows nothing rather than an id it can't name.
 */
export function useKnownOrgSlug(): (orgId: string) => string | undefined {
  const orgs = useKnownOrgs();
  return useCallback(
    (orgId: string) => {
      if (!orgId || !orgs) return undefined;
      const match = orgs.find((o) => o.metadata?.id === orgId);
      return match?.metadata?.slug || parentOf(orgs, orgId)?.slug || undefined;
    },
    [orgs],
  );
}

/**
 * Returns a function writing a resource of another organization as a person
 * reads it: `<org>/<slug>` when they can name the organization (by id or by
 * slug, as a reference just picked may), and the resource's slug alone
 * otherwise. Never an organization's id. A link's address keeps the id
 * instead ({@link useOrgSlugForId}), which the server accepts.
 */
export function useQualifiedSlug(): (orgRef: string, slug: string) => string {
  const orgs = useKnownOrgs();
  return useCallback(
    (orgRef: string, slug: string) => {
      if (!orgRef || !orgs) return slug;
      const org = findOrgByRef(orgs, orgRef)?.metadata?.slug || parentOf(orgs, orgRef)?.slug || parentBySlug(orgs, orgRef)?.slug;
      return org ? `${org}/${slug}` : slug;
    },
    [orgs],
  );
}

/**
 * Returns a function answering the id of the organization a reference
 * names, where the reference is a slug or an id (a URL's org segment, for
 * one). Use it before comparing a reference with a stored `metadata.org`,
 * which is an id.
 *
 * The answer is the org's id when the reference names one of the person's
 * organizations, the one they have open, or the parent of one of them, by
 * id or current slug, and the reference unchanged otherwise.
 *
 * @example
 * ```tsx
 * import type { Agent } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/api_pb";
 *
 * // The route's org segment may be a slug; the agent stores an id.
 * function OwnAgentBadge({ agent, routeOrg }: { agent: Agent; routeOrg: string }) {
 *   const orgIdFor = useOrgIdForRef();
 *   return agent.metadata?.org === orgIdFor(routeOrg) ? <span>Yours</span> : null;
 * }
 * ```
 */
export function useOrgIdForRef(): (orgRef: string) => string {
  const orgs = useKnownOrgs();
  return useCallback(
    (orgRef: string) => {
      if (!orgRef || !orgs) return orgRef;
      return findOrgByRef(orgs, orgRef)?.metadata?.id || parentBySlug(orgs, orgRef)?.id || orgRef;
    },
    [orgs],
  );
}

/**
 * Whether two references name the same resource. A stored reference holds
 * its target's id, and one whose target was deleted holds no slug, so two
 * references are one by id when either holds one; references just picked by
 * name are one when they name the same slug in the same organization, which
 * either may name by slug or by id.
 */
export function useSameResourceRef(): (a: ResourceRef, b: ResourceRef) => boolean {
  const orgIdFor = useOrgIdForRef();
  return useCallback(
    (a: ResourceRef, b: ResourceRef) =>
      a.id || b.id ? a.id === b.id : orgIdFor(a.org) === orgIdFor(b.org) && a.slug === b.slug,
    [orgIdFor],
  );
}
